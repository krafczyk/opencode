/** Process-global native Job execution, durable background reporting and exact host-local resource retention. */
export * as Job from "./job.js"

import { and, asc, eq, exists, isNull, or } from "drizzle-orm"
import { randomUUID } from "node:crypto"
import {
  Array,
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Ref,
  Schema,
  Scope,
  SynchronizedRef,
} from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Event } from "@opencode/schema/job"
import type { Info as JobInfo } from "@opencode/schema/job"
import { Bus } from "./bus.js"
import { Database } from "./database/database.js"
import { JobList } from "./job/list.js"
import { type Recovery, RecoverySchema } from "./job/recovery.js"
import { JobTable } from "./job/sql.js"
import { SessionMessage } from "./session/message.js"
import { SessionInboxTable, SessionTable } from "./session/sql.js"
import { SessionSchema } from "./session/schema.js"
import { NativeResources } from "./session/native-resources.js"

export type { Recovery }

/** A session-wide background request releases the outer blocker; its nested waits keep their own deadlines. */
export const BlockingParent = Context.Reference<string | undefined>("@opencode/Job/BlockingParent", {
  defaultValue: () => undefined,
})

const Background = Schema.Struct({
  id: Schema.String,
  notificationID: SessionMessage.ID,
  recovery: RecoverySchema,
  status: Schema.Literals(["running", "completed", "error", "cancelled"]),
  output: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

export type Background = typeof Background.Type
export type Status = Background["status"]

export type SubagentReportState =
  | {
      readonly mode: "background"
      readonly notificationID: SessionMessage.ID
      readonly recovery: Extract<Recovery, { kind: "subagent" }>
      readonly startedAt: number
    }
  | { readonly mode: "none" }

export type SubagentOutboxReport = {
  readonly notificationID: SessionMessage.ID
  readonly recovery: Extract<Recovery, { kind: "subagent" }>
  readonly status: Exclude<Status, "running">
  readonly output?: string
  readonly error?: string
  readonly startedAt?: number
}

const decodeBackground = Schema.decodeUnknownResult(Background)
const COMPLETED_LIMIT = 25

/** Maximum unacknowledged tracked generations per host registry, including settled records. Ordinary Jobs use no slots. */
export const TRACKED_LIMIT = 256

/** Host-issued exact Job identity. The UUID is process-local retention identity, separate from native numeric report generations; it is not durable authority. */
export const Execution = Schema.Struct({ id: Schema.String, generation: Schema.String })
export type Execution = typeof Execution.Type

/** Tracked admission refused before resources, SQLite admission or execution: the live ID is owned or retention is full. */
export class TrackingConflict extends Schema.TaggedError<TrackingConflict>()("Job.TrackingConflict", {}) {}

/** Detached lifecycle facts for one exact generation. Only successful native resource closure grants settlement; shutdown, missing history and closure defects do not. */
export type ExecutionObservation = { state: "unknown" } | { state: "unsettled" | "settled"; info: Info }

/** Exact acknowledgement outcome. Only `retired` releases a retained slot; no outcome starts, cancels or waits for work. */
export type Retirement = { state: "unknown" | "unsettled" | "retired" }

type Tracked = {
  readonly execution: Execution
  readonly scope: Scope.Closeable
  info: Info
  settled: boolean
}

export type Info = {
  id: string
  type: string
  title?: string
  status: Status
  started_at: number
  completed_at?: number
  output?: string
  error?: string
  metadata?: Record<string, unknown>
  notificationID?: SessionMessage.ID
  /** Cancelled with `quiet`: the caller reported the cancel itself, so no completion notice follows. */
  quiet?: true
}

type Active = {
  info: Info
  readonly observation: { readonly sessions: Set<SessionSchema.ID>; notificationID?: SessionMessage.ID }
  done: Deferred.Deferred<Info>
  backgrounded: Deferred.Deferred<Info>
  scope: Scope.Closeable
  close: Effect.Effect<void>
  generation: number
  blockingSessions: Map<SessionSchema.ID, number>
  isBackgrounded: boolean
  settling: boolean
  consumed: boolean
  reported: boolean
  cancelledByCaller: boolean
  recovery?: Recovery
  cancel?: Effect.Effect<void>
  tracking?: Tracked
}

type State = {
  jobs: SynchronizedRef.SynchronizedRef<Map<string, Active>>
  resources: Set<Active>
  generations: Ref.Ref<number>
  scope: Scope.Scope
  executions: Map<string, Tracked>
}

type FinishResult = {
  info?: Info
  done?: Deferred.Deferred<Info>
  cancel?: Effect.Effect<void>
  scope?: Scope.Closeable
  close?: Effect.Effect<void>
  generation?: Scope.Closeable
  listed?: JobInfo
}

type BackgroundResult = {
  info?: Info
  backgrounded?: Deferred.Deferred<Info>
}

type StartResult = { info: Info } | { info: Info; job: Active }

type BlockWait = {
  done: Deferred.Deferred<Info>
  backgrounded: Deferred.Deferred<Info>
  generation: Scope.Closeable
}

type BlockStart =
  | { type: "missing" }
  | { type: "finished"; info: Info; generation: Scope.Closeable }
  | { type: "backgrounded"; info: Info }
  | { type: "wait"; wait: BlockWait }

/** Native Job input. The owner provides `run` with its resource Scope; failures remain native terminal outcomes. Inherited attempts observe actual closure independently of visible completion. */
export type StartInput = {
  id: string
  type: string
  title?: string
  metadata?: Record<string, unknown>
  recovery?: Recovery
  notificationID?: SessionMessage.ID
  background?: boolean
  run: Effect.Effect<string, unknown, Scope.Scope>
  // Runs when the job is cancelled (`cancel`, `cancelSession`), before its work is interrupted. Teardown, such as
  // a server shutdown, interrupts the work without it.
  cancel?: Effect.Effect<void>
}

export type WaitInput = {
  id: string
  timeout?: number
}

export type WaitResult = {
  info?: Info
  timedOut: boolean
}

export type BlockInput = {
  id: string
  sessionID: SessionSchema.ID
}

export type BlockResult = { type: "finished"; info: Info } | { type: "backgrounded"; info: Info }

export type BackgroundAllInput = {
  sessionID: SessionSchema.ID
  type?: string
}

/** Native Job owner and observational history API. Opt-in retention is host-local and independent of durable notification acknowledgement. */
export interface Interface {
  /** Whether an exact background completion may automatically wake its parent. Explicit context controls park only selected notifications; omission preserves ordinary behavior. Acknowledgement clears the hint; it is not durable ownership. */
  readonly completionMayResume?: (notificationID: SessionMessage.ID) => boolean
  /** Under an external admission fence, cancel and join captured native Job generations and transitive Job-selected Sessions. Composed execution/Shell closure runs concurrently in this owner's Scope so caller timeout cannot abandon identities or block on uninterruptible finalizers. Verification runs after closure; failures retain descendant identity and original Causes. No tracked receipt is consumed or fabricated; caller owns the deadline. */
  readonly quiesceForControl?: (
    sessionID: SessionSchema.ID,
    settleSession: (sessionID: SessionSchema.ID) => Effect.Effect<void>,
    verifySettled: (sessionIDs: ReadonlySet<SessionSchema.ID>) => Effect.Effect<void>,
    interrupted: () => void,
  ) => Effect.Effect<void>
  /** Count exact unclosed native Job generations associated with this Session, including foreground/descendant ownership and failed closure. Optional background notification IDs from a caller's durable snapshot add unrecovered running rows without double-counting live generations. Returns counts only, never output/metadata; absent on hand-built owners means unknown. */
  readonly activeCount?: (
    sessionID: SessionSchema.ID,
    background?: readonly SessionMessage.ID[],
  ) => Effect.Effect<number>
  readonly get: (id: string) => Effect.Effect<Info | undefined>
  /** Starts native work or joins a running ID. Returns visible Info without waiting for completion; the registry owns run resources independently of the caller's Scope. */
  readonly start: (input: StartInput) => Effect.Effect<Info>
  /** Starts through the native owner with bounded opt-in retention. Returns detached Info, a host-issued Execution and exact terminal completion (not resource settlement). TrackingConflict refuses a live duplicate or full retention before admission. Retention outlives caller Scope, reporting and history eviction; ordinary numeric report generations are unchanged. */
  readonly startTracked: (input: StartInput) => Effect.Effect<
    {
      info: Info
      execution: Execution
      completion: Effect.Effect<Info>
    },
    TrackingConflict
  >
  /** Reads detached lifecycle facts for the exact host-issued Execution without waiting or starting work. Wrong, retired or other-registry references return unknown, never settlement. */
  readonly observeExecution: (execution: Execution) => Effect.Effect<ExecutionObservation>
  /** Acknowledges only this exact successfully settled record, releasing one slot and consuming only matching native history. Unknown/unsettled references change nothing; no cancellation, wake, notification acknowledgement or filesystem cleanup occurs. */
  readonly retireExecution: (execution: Execution) => Effect.Effect<Retirement>
  readonly wait: (input: WaitInput) => Effect.Effect<WaitResult>
  readonly block: (input: BlockInput) => Effect.Effect<BlockResult | undefined>
  readonly background: (id: string) => Effect.Effect<Info | undefined>
  readonly backgroundAll: (input: BackgroundAllInput) => Effect.Effect<Info[]>
  /** Cancels running work and awaits shared resource closure, propagating closure defects. Already-terminal work returns visible Info without waiting for outstanding finalizers. With `quiet`, no completion notice follows and the outbox row is removed. Neither visible completion nor shutdown grants an inherited settlement receipt. */
  readonly cancel: (id: string, options?: { readonly quiet?: boolean }) => Effect.Effect<Info | undefined>
  /** With `quiet`, like a quiet `cancel` for each job: none of them sends a notice. */
  readonly cancelSession: (sessionID: SessionSchema.ID, options?: { readonly quiet?: boolean }) => Effect.Effect<Info[]>
  readonly pendingBackground: Effect.Effect<readonly Background[]>
  readonly runningBackground: Effect.Effect<readonly Recovery[]>
  readonly backgroundJobs: Effect.Effect<readonly JobList.Item[]>
  readonly completeBackground: (notificationID: SessionMessage.ID, wakeParent?: SessionSchema.ID) => Effect.Effect<void>
  /** Whether an explicit caller cancellation stopped this job (not shutdown teardown). */
  readonly isCancelled: (id: string) => Effect.Effect<boolean>
  readonly currentGeneration: (
    id: string,
  ) => Effect.Effect<{ readonly generation: number; readonly running: boolean } | undefined>
  readonly prepareSubagentReport: (id: string, boundGeneration?: number) => Effect.Effect<SubagentReportState>
  readonly recordSubagentReport: (report: SubagentOutboxReport) => Effect.Effect<void>
  readonly deleteBackgroundRow: (notificationID: SessionMessage.ID) => Effect.Effect<void>
}

/** Global native Job owner; host Scope teardown preserves running durable work for restart recovery. */
export class Service extends Context.Service<Service, Interface>()("@opencode/Job") {}

function snapshot(job: Active): Info {
  if (job.tracking) return structuredClone(job.info)
  return {
    ...job.info,
    ...(job.info.metadata ? { metadata: { ...job.info.metadata } } : {}),
  }
}

function ownerSessionID(recovery: Recovery): SessionSchema.ID {
  return recovery.kind === "subagent" ? recovery.parentSessionID : recovery.sessionID
}

function recoveryTitle(job: Active, recovery: Recovery): string | null {
  if (job.info.title !== undefined) return job.info.title
  if (recovery.kind === "shell") return recovery.command
  if (recovery.kind === "subagent") return recovery.description
  if (recovery.kind === "codemode") return "Code Mode script"
  return recovery.path
}

function matchesSession(job: Active, sessionID: SessionSchema.ID) {
  if (job.observation.sessions.has(sessionID)) return true
  if (job.info.metadata?.sessionID === sessionID) return true
  if (job.blockingSessions.has(sessionID)) return true
  if (!job.recovery) return false
  if (job.recovery.kind === "subagent")
    return job.recovery.parentSessionID === sessionID || job.recovery.childSessionID === sessionID
  return job.recovery.sessionID === sessionID
}

function errorText(cause: Cause.Cause<unknown>) {
  const render = (error: Error): string => {
    const message = error.message || error.name || "Unknown error"
    if (!(error.cause instanceof Error)) return message
    const detail = render(error.cause)
    return detail === message || detail.startsWith(`${message}\n`) ? detail : `${message}\nCaused by: ${detail}`
  }
  return Cause.prettyErrors(cause).map(render).join("\n") || "Unknown error"
}

function incrementSession(input: Map<SessionSchema.ID, number>, sessionID: SessionSchema.ID) {
  return new Map(input).set(sessionID, (input.get(sessionID) ?? 0) + 1)
}

function decrementSession(input: Map<SessionSchema.ID, number>, sessionID: SessionSchema.ID) {
  const count = input.get(sessionID)
  if (count === undefined) return input
  const next = new Map(input)
  if (count <= 1) next.delete(sessionID)
  else next.set(sessionID, count - 1)
  return next
}

/**
 * Makes one scoped, process-local registry backed by the durable SQLite `job` table for
 * backgrounded work until its completion notification is admitted.
 * Optional inherited attempts retain each newly started generation's actual closure
 * gate, not its visible terminal result. Failed closure and registry shutdown never
 * prove settlement, and same-ID history replacement cannot replace a captured gate.
 * Opt-in tracked starts retain detached generation facts independently of native
 * reporting/history until exact successful-settlement acknowledgement. Full retention
 * refuses before admission; registry recreation never reconstructs these records.
 */
export const make = Effect.gen(function* () {
  const db = (yield* Database.Service).db
  const ancestry = new Map<SessionSchema.ID, SessionSchema.ID>()
  const controlSessions = new Map<SessionSchema.ID, Set<SessionSchema.ID>>()
  const parkedNotifications = new Set<SessionMessage.ID>()
  const state: State = {
    jobs: yield* SynchronizedRef.make(new Map()),
    resources: new Set(),
    generations: yield* Ref.make(0),
    scope: yield* Scope.Scope,
    executions: new Map(),
  }
  const pruneAncestry = () => {
    if (ancestry.size === 0) return
    const retained = new Set<SessionSchema.ID>([...controlSessions.values()].flatMap((ids) => [...ids]))
    for (const job of state.resources) {
      for (const id of job.observation.sessions) retained.add(id)
      if (job.recovery?.kind === "subagent") retained.add(job.recovery.childSessionID)
      if (job.recovery && job.recovery.kind !== "subagent") retained.add(job.recovery.sessionID)
    }
    for (let size = -1; size !== retained.size; ) {
      size = retained.size
      for (const [child, parent] of ancestry) if (retained.has(child)) retained.add(parent)
    }
    for (const child of ancestry.keys()) if (!retained.has(child)) ancestry.delete(child)
  }
  const bus = Option.getOrUndefined(yield* Effect.serviceOption(Bus.Service))

  // Clients follow listed jobs through this instead of polling the list.
  const updated = (listed: JobInfo | undefined) =>
    bus && listed ? bus.publish(Event.Updated, { info: listed }).pipe(Effect.asVoid) : Effect.void
  const listed = (info: Info, recovery: Recovery | undefined) => (recovery ? JobList.item(info, recovery) : undefined)

  const consume = (id: string, generation: Scope.Closeable) =>
    SynchronizedRef.update(state.jobs, (jobs) => {
      const job = jobs.get(id)
      if (!job || job.scope !== generation || job.info.status === "running" || job.consumed) return jobs
      const next = new Map(jobs)
      // Order history by first consumption, not by start time or subsequent reads.
      next.delete(id)
      next.set(id, { ...job, consumed: true })
      const completed = [...next].filter(([, job]) => job.consumed && !job.info.notificationID)
      for (const [id] of completed.slice(0, -COMPLETED_LIMIT)) next.delete(id)
      return next
    })

  // Pure SQL: `recordSubagentReport` runs it inside Bus.publish's commit callback. Every column is required so the
  // conflict update never silently skips one.
  const upsertBackground = (values: typeof JobTable.$inferSelect) =>
    db
      .insert(JobTable)
      .values(values)
      .onConflictDoUpdate({
        target: JobTable.notification_id,
        set: {
          status: values.status,
          output: values.output,
          error: values.error,
          recovery: values.recovery,
          time_updated: values.time_updated,
        },
      })
      .run()
      .pipe(Effect.orDie)

  const persistBackground = Effect.fnUntraced(function* (job: Active) {
    if (!job.recovery || !job.info.notificationID) return
    const now = yield* Clock.currentTimeMillis
    yield* upsertBackground({
      notification_id: job.info.notificationID,
      id: job.info.id,
      session_id: ownerSessionID(job.recovery),
      child_session_id: job.recovery.kind === "subagent" ? job.recovery.childSessionID : null,
      kind: job.recovery.kind,
      title: recoveryTitle(job, job.recovery),
      status: job.info.status,
      output: job.info.output ?? null,
      error: job.info.error ?? null,
      recovery: job.recovery,
      time_created: job.info.started_at,
      time_updated: now,
    })
  })

  const settle = Effect.fnUntraced(function* (id: string, active: Active, exit: Exit.Exit<string, unknown>) {
    const completed_at = yield* Clock.currentTimeMillis
    const status: Exclude<Status, "running"> = Exit.isSuccess(exit)
      ? "completed"
      : Cause.hasInterruptsOnly(exit.cause)
        ? "cancelled"
        : "error"
    const output = Exit.isSuccess(exit) ? exit.value : undefined
    const error = Exit.isFailure(exit) ? errorText(exit.cause) : undefined
    const terminal = (job: Active): Active => ({
      ...job,
      blockingSessions: new Map<SessionSchema.ID, number>(),
      info: {
        ...job.info,
        status,
        completed_at,
        ...(output !== undefined ? { output } : {}),
        ...(error !== undefined ? { error } : {}),
      },
    })
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<readonly [FinishResult, Map<string, Active>]> {
        const job = jobs.get(id)
        // Teardown (this registry closing) is not a terminal outcome: leave the job and its durable row running for
        // the next server. The scope's own finalizer interrupts its observers. A cancel has already settled the job
        // as cancelled before interrupting its work.
        if (status === "cancelled" && active.scope.state._tag === "Closed") return [{}, jobs]
        // A newer generation may already have replaced this one in the registry. Its waiters still
        // need their deferred resolved and its scope closed, so never drop the settlement on the floor.
        if (!job || job.scope !== active.scope) {
          return [{ info: snapshot(terminal(active)), done: active.done, close: active.close }, jobs]
        }
        if (job.info.status !== "running") return [{ info: snapshot(job) }, jobs]
        const next = terminal(job)
        if (job.consumed) {
          const remaining = new Map(jobs)
          remaining.delete(id)
          return [{ info: snapshot(next), done: job.done, close: job.close }, remaining]
        }
        // A consumed job's notification row is gone; persisting here would resurrect it.
        // A settling generation's row belongs to the settlement commit; leaving it alone keeps
        // conflict-retained markers and late settlements consistent.
        if (status !== "cancelled" && !job.settling && !job.consumed) yield* persistBackground(next)
        return [{ info: snapshot(next), done: job.done, close: job.close }, new Map(jobs).set(id, next)]
      }),
    )
    if (result.info && result.done) {
      // A superseded run still carries its start snapshot; retain later background admission facts too.
      if (active.tracking) active.tracking.info = structuredClone({ ...active.tracking.info, ...result.info })
      yield* Deferred.succeed(result.done, result.info)
    }
    if (result.done && result.info) yield* updated(listed(result.info, active.recovery))
    if (result.close) {
      yield* result.close.pipe(Effect.forkIn(state.scope, { startImmediately: true }))
    }
    return result.info
  })

  const get: Interface["get"] = Effect.fn("Job.get")(function* (id) {
    const job = (yield* SynchronizedRef.get(state.jobs)).get(id)
    if (!job) return undefined
    return snapshot(job)
  })

  const startNative = Effect.fnUntraced(function* (input: StartInput, tracked: boolean) {
    const resourceOwner = yield* Effect.serviceOption(NativeResources.Service)
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const started_at = yield* Clock.currentTimeMillis
        const done = yield* Deferred.make<Info>()
        const backgrounded = yield* Deferred.make<Info>()
        const result = yield* SynchronizedRef.modifyEffect(
          state.jobs,
          Effect.fnUntraced(function* (jobs): Effect.fn.Return<
            readonly [StartResult, Map<string, Active>],
            TrackingConflict
          > {
            const existing = jobs.get(input.id)
            // A settling generation is already reporting; new work starts a fresh generation.
            if (existing?.info.status === "running" && !existing.settling) {
              if (tracked) return yield* new TrackingConflict({})
              return [{ info: snapshot(existing) }, jobs]
            }
            if (tracked && state.executions.size >= TRACKED_LIMIT) return yield* new TrackingConflict({})
            const owner = yield* Scope.fork(state.scope)
            const scope = yield* Scope.make("parallel")
            const closed = yield* Deferred.make<void>()
            const notificationID =
              input.notificationID ?? (input.background && input.recovery ? SessionMessage.ID.create() : undefined)
            const info: Info = {
              id: input.id,
              type: input.type,
              title: input.title,
              status: "running",
              started_at,
              metadata: tracked ? structuredClone(input.metadata) : input.metadata,
              ...(notificationID ? { notificationID } : {}),
            }
            const tracking: Tracked | undefined = tracked
              ? {
                  execution: { id: input.id, generation: randomUUID() },
                  scope,
                  info: structuredClone(info),
                  settled: false,
                }
              : undefined
            let receipt = false
            if (resourceOwner._tag === "Some")
              resourceOwner.value.retain(
                Deferred.await(closed).pipe(
                  Effect.andThen(
                    Effect.suspend(() => (receipt ? Effect.void : Effect.die("Native Job shutdown is not settlement"))),
                  ),
                ),
              )
            let closing = false
            const close = (exit: Exit.Exit<unknown, unknown>, shutdown = false): Effect.Effect<void> =>
              Effect.gen(function* () {
                if (closing) return yield* Deferred.await(closed)
                closing = true
                receipt = !shutdown && state.scope.state._tag !== "Closed"
                // Scope.close marks Closed before finalizers finish. Every observer
                // must join this shared operation, never infer closure from that tag.
                const result = yield* Scope.close(scope, exit).pipe(Effect.exit)
                if (Exit.isSuccess(result)) {
                  state.resources.delete(job)
                  pruneAncestry()
                }
                if (Exit.isSuccess(result) && receipt && tracking) tracking.settled = true
                yield* Deferred.done(closed, result)
                // Detach completed work from registry teardown without replacing its gate.
                yield* Scope.close(owner, Exit.void).pipe(Effect.exit)
                return yield* result
              }).pipe(Effect.uninterruptible)
            yield* Scope.addFinalizerExit(owner, (exit) => close(exit, true))
            // Closing the registry interrupts the work without settling it; interrupt its observers too.
            yield* Scope.addFinalizer(scope, Deferred.interrupt(done))
            const job: Active = {
              info,
              observation: { sessions: new Set(), notificationID },
              done,
              backgrounded,
              scope,
              close: close(Exit.void),
              generation: yield* Ref.updateAndGet(state.generations, (generation) => generation + 1),
              blockingSessions: new Map<SessionSchema.ID, number>(),
              isBackgrounded: input.background === true,
              settling: false,
              consumed: false,
              reported: false,
              cancelledByCaller: false,
              recovery: input.recovery,
              cancel: input.cancel,
              tracking,
            }
            // Background work becomes durable before its run is forked, so no drain can observe
            // an unmarked period.
            if (job.isBackgrounded) yield* persistBackground(job)
            state.resources.add(job)
            if (input.recovery?.kind === "subagent")
              ancestry.set(input.recovery.childSessionID, input.recovery.parentSessionID)
            if (tracking) state.executions.set(tracking.execution.generation, tracking)
            return [{ info: snapshot(job), job }, new Map(jobs).set(input.id, job)]
          }),
        )
        if ("job" in result && result.job.isBackgrounded) yield* updated(listed(result.info, result.job.recovery))
        if ("job" in result)
          yield* restore(input.run).pipe(
            Effect.provideService(Scope.Scope, result.job.scope),
            Effect.exit,
            Effect.flatMap((exit) => settle(input.id, result.job, exit)),
            Effect.asVoid,
            Effect.forkIn(result.job.scope, { startImmediately: true }),
          )
        return result
      }),
    )
  })

  const start: Interface["start"] = (input) =>
    startNative(input, false).pipe(
      Effect.map((result) => result.info),
      Effect.orDie,
    )

  const startTracked: Interface["startTracked"] = (input) =>
    startNative(input, true).pipe(
      Effect.map((result) => {
        if (!("job" in result) || !result.job.tracking) throw new Error("Tracked native start lost its generation")
        return {
          info: result.info,
          execution: { ...result.job.tracking.execution },
          completion: Deferred.await(result.job.done),
        }
      }),
    )

  const lookup = (execution: Execution) => {
    const tracked = state.executions.get(execution.generation)
    return tracked?.execution.id === execution.id ? tracked : undefined
  }

  const observeExecution: Interface["observeExecution"] = (execution) =>
    Effect.sync(() => {
      const tracked = lookup(execution)
      return tracked
        ? { state: tracked.settled ? "settled" : "unsettled", info: structuredClone(tracked.info) }
        : { state: "unknown" }
    })

  const retireExecution: Interface["retireExecution"] = (execution) =>
    Effect.gen(function* () {
      const tracked = lookup(execution)
      if (!tracked) return { state: "unknown" as const }
      if (!tracked.settled) return { state: "unsettled" as const }
      state.executions.delete(execution.generation)
      yield* consume(execution.id, tracked.scope)
      return { state: "retired" as const }
    }).pipe(Effect.uninterruptible)

  const wait: Interface["wait"] = Effect.fn("Job.wait")(function* (input) {
    const job = (yield* SynchronizedRef.get(state.jobs)).get(input.id)
    if (!job) return { timedOut: false }
    return yield* Effect.gen(function* (): Effect.fn.Return<WaitResult> {
      if (job.info.status !== "running") return { info: snapshot(job), timedOut: false }
      if (input.timeout === undefined) return { info: yield* Deferred.await(job.done), timedOut: false }
      if (input.timeout <= 0) return { info: snapshot(job), timedOut: true }
      const info = yield* Deferred.await(job.done).pipe(Effect.timeoutOption(input.timeout))
      if (info._tag === "Some") return { info: info.value, timedOut: false }
      return { info: snapshot(job), timedOut: true }
    }).pipe(
      // Recoverable wait -> background is a supported handoff, even after failure.
      Effect.tap((result) =>
        result.info?.status === "running" || job.recovery ? Effect.void : consume(input.id, job.scope),
      ),
      // A quietly cancelled job is gone, as if it had been acknowledged: its caller reported it, so no one else does.
      Effect.map((result) => (result.info?.quiet ? { timedOut: false } : result)),
    )
  })

  const removeBlock = Effect.fnUntraced(function* (input: BlockInput) {
    yield* SynchronizedRef.update(state.jobs, (jobs) => {
      const job = jobs.get(input.id)
      if (!job || job.info.status !== "running" || job.isBackgrounded) return jobs
      return new Map(jobs).set(input.id, {
        ...job,
        blockingSessions: decrementSession(job.blockingSessions, input.sessionID),
      })
    })
  })

  const block: Interface["block"] = Effect.fnUntraced(function* (input) {
    const parent = yield* BlockingParent
    const tracksSession = parent === undefined || parent === input.id
    const result = yield* SynchronizedRef.modify(state.jobs, (jobs): readonly [BlockStart, Map<string, Active>] => {
      const job = jobs.get(input.id)
      if (!job) return [{ type: "missing" }, jobs]
      if (tracksSession) job.observation.sessions.add(input.sessionID)
      if (job.info.status !== "running") return [{ type: "finished", info: snapshot(job), generation: job.scope }, jobs]
      if (job.isBackgrounded) return [{ type: "backgrounded", info: snapshot(job) }, jobs]
      return [
        { type: "wait", wait: { done: job.done, backgrounded: job.backgrounded, generation: job.scope } },
        tracksSession
          ? new Map(jobs).set(input.id, {
              ...job,
              blockingSessions: incrementSession(job.blockingSessions, input.sessionID),
            })
          : jobs,
      ]
    })
    if (result.type === "missing") return undefined
    if (result.type === "finished") {
      yield* consume(input.id, result.generation)
      return { type: "finished", info: result.info }
    }
    if (result.type === "backgrounded") return { type: "backgrounded", info: result.info }
    return yield* Effect.raceFirst(
      Deferred.await(result.wait.done).pipe(Effect.map((info) => ({ type: "finished" as const, info }))),
      Deferred.await(result.wait.backgrounded).pipe(Effect.map((info) => ({ type: "backgrounded" as const, info }))),
    ).pipe(
      Effect.tap((outcome) => (outcome.type === "finished" ? consume(input.id, result.wait.generation) : Effect.void)),
      Effect.ensuring(tracksSession ? removeBlock(input) : Effect.void),
    )
  })

  const markBackground = Effect.fnUntraced(function* (job: Active) {
    const next = {
      ...job,
      isBackgrounded: true,
      blockingSessions: new Map<SessionSchema.ID, number>(),
      info: {
        ...job.info,
        ...(job.recovery ? { notificationID: job.info.notificationID ?? SessionMessage.ID.create() } : {}),
      },
    }
    yield* persistBackground(next)
    job.observation.notificationID = next.info.notificationID
    if (job.tracking) job.tracking.info = structuredClone(next.info)
    return next
  })

  const background: Interface["background"] = Effect.fn("Job.background")(function* (id) {
    let moved: JobInfo | undefined
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<readonly [BackgroundResult, Map<string, Active>]> {
        const job = jobs.get(id)
        // Recoverable work may finish before the caller backgrounds it.
        if (!job || (job.info.status !== "running" && !job.recovery)) return [{}, jobs]
        if (job.isBackgrounded) return [{ info: snapshot(job) }, jobs]
        const next = yield* markBackground(job)
        moved = listed(next.info, next.recovery)
        return [{ info: snapshot(next), backgrounded: job.backgrounded }, new Map(jobs).set(id, next)]
      }),
    )
    if (result.info && result.backgrounded) yield* Deferred.succeed(result.backgrounded, result.info)
    yield* updated(moved)
    return result.info
  })

  const backgroundAll: Interface["backgroundAll"] = Effect.fn("Job.backgroundAll")(function* (input) {
    const moved: (JobInfo | undefined)[] = []
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<
        readonly [Required<BackgroundResult>[], Map<string, Active>]
      > {
        const results: Required<BackgroundResult>[] = []
        const next = new Map(jobs)
        for (const [id, job] of jobs) {
          if (job.info.status !== "running") continue
          if (job.isBackgrounded) continue
          if (input.type !== undefined && job.info.type !== input.type) continue
          if (!job.blockingSessions.has(input.sessionID)) continue
          const updated = yield* markBackground(job)
          results.push({ info: snapshot(updated), backgrounded: job.backgrounded })
          moved.push(listed(updated.info, updated.recovery))
          next.set(id, updated)
        }
        return [results, next]
      }),
    )
    yield* Effect.forEach(result, (item) => Deferred.succeed(item.backgrounded, item.info), { discard: true })
    yield* Effect.forEach(moved, updated, { discard: true })
    return result.map((item) => item.info)
  })

  // "caller" saves a cancelled outbox row for its notice, "quiet" leaves no row and no entry because the caller
  // reports the cancel itself, and "teardown" (cancelSession) only stops the work.
  // Uninterruptible: once the entry says cancelled, the rest must run, or waiters hang and the work keeps going.
  const cancelInternal = Effect.fnUntraced(function* (
    id: string,
    mode: "caller" | "quiet" | "teardown",
    generation?: Scope.Closeable,
  ) {
    const quiet = mode === "quiet"
    const completed_at = yield* Clock.currentTimeMillis
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<readonly [FinishResult, Map<string, Active>]> {
        const job = jobs.get(id)
        if (generation && job?.scope !== generation) return [{}, jobs]
        if (!job) return [{}, jobs]
        if (job.info.status !== "running") return [{ info: snapshot(job), generation: job.scope }, jobs]
        // Settling work is already reporting its outcome, so a quiet cancel can't keep it from notifying.
        if (quiet && job.settling) return [{ info: snapshot(job) }, jobs]
        const next = {
          ...job,
          blockingSessions: new Map<SessionSchema.ID, number>(),
          cancelledByCaller: mode !== "teardown",
          info: {
            ...job.info,
            status: "cancelled" as const,
            completed_at,
            ...(quiet ? { quiet: true as const } : {}),
          },
        }
        // Settling work owns its outbox row: the settlement commit writes or deletes it.
        if (quiet && job.info.notificationID) yield* deleteBackgroundRow(job.info.notificationID)
        else if (mode === "caller" && !job.settling) yield* persistBackground(next)
        if (job.tracking) job.tracking.info = structuredClone(next.info)
        return [
          {
            info: snapshot(next),
            done: job.done,
            scope: job.scope,
            close: job.close,
            generation: job.scope,
            cancel: job.cancel,
            listed: listed(next.info, job.recovery),
          },
          new Map(jobs).set(id, next),
        ]
      }),
    )
    // A failing hook must not keep the job from settling.
    if (result.cancel) yield* Effect.ignoreCause(result.cancel)
    if (result.info && result.done) yield* Deferred.succeed(result.done, result.info)
    if (result.done) yield* updated(result.listed)
    if (result.close) yield* result.close
    if (result.generation) yield* consume(id, result.generation)
    // Nothing acknowledges a quiet cancel, so its entry goes now. Notifiers already waiting got its info above.
    if (result.info?.quiet && result.scope) {
      const scope = result.scope
      yield* SynchronizedRef.update(state.jobs, (jobs) => {
        if (jobs.get(id)?.scope !== scope) return jobs
        const next = new Map(jobs)
        next.delete(id)
        return next
      })
    }
    return result.info
  }, Effect.uninterruptible)

  const cancel: Interface["cancel"] = Effect.fn("Job.cancel")((id, options) =>
    cancelInternal(id, options?.quiet ? "quiet" : "caller"),
  )

  const cancelSession: Interface["cancelSession"] = Effect.fn("Job.cancelSession")(function* (sessionID, options) {
    const ids = [...(yield* SynchronizedRef.get(state.jobs)).values()]
      .filter((job) => job.info.status === "running" && matchesSession(job, sessionID))
      .map((job) => job.info.id)
    const cancelled = yield* Effect.forEach(ids, (id) => cancelInternal(id, options?.quiet ? "quiet" : "teardown"))
    yield* db
      .delete(JobTable)
      .where(or(eq(JobTable.session_id, sessionID), eq(JobTable.child_session_id, sessionID)))
      .run()
      .pipe(Effect.orDie)
    yield* SynchronizedRef.update(state.jobs, (jobs) => {
      const next = new Map(jobs)
      for (const [id, job] of jobs) {
        if (matchesSession(job, sessionID)) next.delete(id)
      }
      return next
    })
    return cancelled.filter((info): info is Info => info !== undefined)
  })

  const pendingBackground: Interface["pendingBackground"] = Effect.gen(function* () {
    const rows = yield* db
      .select()
      .from(JobTable)
      .orderBy(asc(JobTable.time_created), asc(JobTable.notification_id))
      .all()
      .pipe(Effect.orDie)
    return Array.filterMap(rows, (row) =>
      decodeBackground({
        id: row.id,
        notificationID: row.notification_id,
        recovery: row.recovery,
        status: row.status,
        ...(row.output !== null ? { output: row.output } : {}),
        ...(row.error !== null ? { error: row.error } : {}),
      }),
    )
  }).pipe(Effect.withSpan("Job.pendingBackground"))

  const runningBackground: Interface["runningBackground"] = SynchronizedRef.get(state.jobs).pipe(
    Effect.map((jobs) =>
      [...jobs.values()].flatMap((job) =>
        job.isBackgrounded && job.info.status === "running" && !job.settling && !job.consumed && job.recovery
          ? [job.recovery]
          : [],
      ),
    ),
    Effect.withSpan("Job.runningBackground"),
  )

  const acknowledge = (notificationID: SessionMessage.ID, wakeParent?: SessionSchema.ID) => {
    const remove = db.delete(JobTable).where(eq(JobTable.notification_id, notificationID)).run()
    if (!wakeParent) return remove.pipe(Effect.orDie)

    // Transfer the wake to the admitted row before losing the outbox. Promotion and
    // inbox cancellation both consume the row, so neither can leave a stale wake.
    const parent = db
      .select({ id: SessionTable.id })
      .from(SessionTable)
      .where(and(eq(SessionTable.id, wakeParent), isNull(SessionTable.revert)))
    return db
      .transaction((tx) =>
        tx
          .update(SessionInboxTable)
          .set({ wake_on_restart: true })
          .where(
            and(
              eq(SessionInboxTable.id, notificationID),
              eq(SessionInboxTable.session_id, wakeParent),
              eq(SessionInboxTable.type, "synthetic"),
              exists(parent),
            ),
          )
          .run()
          .pipe(Effect.andThen(remove)),
      )
      .pipe(Effect.orDie)
  }

  const completeBackground: Interface["completeBackground"] = Effect.fn("Job.completeBackground")(
    (notificationID, wakeParent) =>
      SynchronizedRef.updateEffect(state.jobs, (jobs) =>
        Effect.gen(function* () {
          yield* acknowledge(notificationID, wakeParent)
          parkedNotifications.delete(notificationID)
          const entry = [...jobs].find(([, job]) => job.info.notificationID === notificationID)
          if (!entry) return jobs
          // Still-running work keeps its entry, but must not persist its row again when it settles.
          if (entry[1].info.status === "running") return new Map(jobs).set(entry[0], { ...entry[1], consumed: true })
          const next = new Map(jobs)
          next.delete(entry[0])
          return next
        }),
      ),
  )

  const currentGeneration: Interface["currentGeneration"] = Effect.fn("Job.currentGeneration")(function* (id) {
    const job = (yield* SynchronizedRef.get(state.jobs)).get(id)
    if (!job) return undefined
    return { generation: job.generation, running: job.info.status === "running" && !job.settling }
  })

  const isCancelled: Interface["isCancelled"] = Effect.fn("Job.isCancelled")(function* (id) {
    return (yield* SynchronizedRef.get(state.jobs)).get(id)?.cancelledByCaller === true
  })

  const prepareSubagentReport: Interface["prepareSubagentReport"] = Effect.fn("Job.prepareSubagentReport")(
    function* (id, boundGeneration) {
      return yield* SynchronizedRef.modify(state.jobs, (jobs): readonly [SubagentReportState, Map<string, Active>] => {
        const job = jobs.get(id)
        // A generation reports at most once, even when an earlier attempt only observed a cancel.
        if (!job?.isBackgrounded || job.reported || !job.info.notificationID || job.recovery?.kind !== "subagent") {
          return [{ mode: "none" }, jobs]
        }
        const live = job.info.status === "running" && !job.settling
        // A cancel within this busy period already consumed the live entry, but it still belongs
        // here. A creation-tick interruption never bound a generation, so any cancel matches.
        const cancelled =
          job.info.status === "cancelled" && (boundGeneration === undefined || job.generation === boundGeneration)
        if (!live && !cancelled) return [{ mode: "none" }, jobs]
        const updated: Active = {
          ...job,
          reported: true,
          ...(job.info.status === "running" ? { settling: true } : {}),
        }
        const next = new Map(jobs).set(id, updated)
        return [
          {
            mode: "background",
            notificationID: job.info.notificationID,
            recovery: job.recovery,
            startedAt: job.info.started_at,
          },
          next,
        ]
      })
    },
  )

  // Called from inside Bus.publish's BEGIN IMMEDIATE commit callback: pure SQL only, never state.jobs.
  const recordSubagentReport: Interface["recordSubagentReport"] = Effect.fn("Job.recordSubagentReport")(
    function* (report) {
      const now = yield* Clock.currentTimeMillis
      yield* upsertBackground({
        notification_id: report.notificationID,
        id: report.recovery.childSessionID,
        session_id: report.recovery.parentSessionID,
        child_session_id: report.recovery.childSessionID,
        kind: "subagent",
        title: report.recovery.description,
        status: report.status,
        output: report.output ?? null,
        error: report.error ?? null,
        recovery: report.recovery,
        time_created: report.startedAt ?? now,
        time_updated: now,
      })
    },
  )

  const deleteBackgroundRow: Interface["deleteBackgroundRow"] = Effect.fn("Job.deleteBackgroundRow")((notificationID) =>
    db.delete(JobTable).where(eq(JobTable.notification_id, notificationID)).run().pipe(Effect.orDie, Effect.asVoid),
  )

  const selectedSessions = (
    sessionID: SessionSchema.ID,
    retained: Iterable<SessionSchema.ID> = [],
    background: readonly Background[] = [],
  ) => {
    const sessions = new Set([sessionID, ...retained])
    for (let size = -1; size !== sessions.size; ) {
      size = sessions.size
      for (const [child, parent] of ancestry) if (sessions.has(parent)) sessions.add(child)
      for (const [parent, children] of controlSessions)
        if (sessions.has(parent)) for (const id of children) sessions.add(id)
      for (const item of background)
        if (item.recovery.kind === "subagent" && sessions.has(item.recovery.parentSessionID))
          sessions.add(item.recovery.childSessionID)
    }
    return sessions
  }
  const selectedJobs = (sessions: ReadonlySet<SessionSchema.ID>) =>
    [...state.resources].filter((job) => [...sessions].some((id) => matchesSession(job, id)))

  const quiesceForControl: NonNullable<Interface["quiesceForControl"]> = (
    sessionID,
    settleSession,
    verifySettled,
    interrupted,
  ) =>
    Effect.gen(function* () {
      const sessions = selectedSessions(sessionID)
      controlSessions.set(sessionID, sessions)
      const closing = yield* Effect.gen(function* () {
        const background = yield* pendingBackground
        for (const id of selectedSessions(sessionID, sessions, background)) sessions.add(id)
        for (const item of background)
          if (sessions.has(ownerSessionID(item.recovery))) parkedNotifications.add(item.notificationID)
        const selected = selectedJobs(sessions)
        if (selected.length > 0) interrupted()
        if (
          background.some(
            (item) =>
              item.status === "running" &&
              sessions.has(ownerSessionID(item.recovery)) &&
              !selected.some((job) => job.observation.notificationID === item.notificationID),
          )
        )
          return yield* Effect.die("Native background owner unavailable")
        yield* Effect.all(
          [
            Effect.forEach(sessions, settleSession, { concurrency: "unbounded", discard: true }),
            Effect.forEach(
              selected,
              (job) => cancelInternal(job.info.id, "caller", job.scope).pipe(Effect.andThen(job.close)),
              { concurrency: "unbounded", discard: true },
            ),
          ],
          { concurrency: "unbounded", discard: true },
        )
        // A timed-out caller may already have reopened admission. Never rescan to
        // cancel a successor; newly observed activity requires fresh reconciliation.
        if (selectedJobs(selectedSessions(sessionID, sessions)).length > 0)
          return yield* Effect.die("Native activity changed during selected control")
        yield* verifySettled(sessions)
        if (controlSessions.get(sessionID) === sessions) controlSessions.delete(sessionID)
        pruneAncestry()
      }).pipe(Effect.forkIn(state.scope))
      yield* Fiber.join(closing)
    })

  return Service.of({
    completionMayResume: (notificationID) => !parkedNotifications.has(notificationID),
    quiesceForControl,
    activeCount: (sessionID, background = []) =>
      Effect.sync(() => {
        const resources = selectedJobs(selectedSessions(sessionID))
        const notifications = new Set(resources.map((job) => job.observation.notificationID))
        return resources.length + background.filter((id) => !notifications.has(id)).length
      }),
    get,
    start,
    startTracked,
    observeExecution,
    retireExecution,
    wait,
    block,
    background,
    backgroundAll,
    cancel,
    cancelSession,
    pendingBackground,
    runningBackground,
    backgroundJobs: JobList.read(db, state.jobs),
    completeBackground,
    isCancelled,
    currentGeneration,
    prepareSubagentReport,
    recordSubagentReport,
    deleteBackgroundRow,
  })
})

const layer = Layer.effect(Service, make)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node] })
