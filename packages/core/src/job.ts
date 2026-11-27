/** Process-global native Job owner, visible history and opt-in exact execution retirement. */
export * as Job from "./job.js"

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
  Schema,
  Scope,
  SynchronizedRef,
} from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { randomUUID } from "node:crypto"
import { KV } from "./kv.js"
import { SessionMessage } from "./session/message.js"
import { SessionSchema } from "./session/schema.js"
import { NativeResources } from "./session/native-resources.js"

const Background = Schema.Struct({
  id: Schema.String,
  notificationID: SessionMessage.ID,
  recovery: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("shell"),
      sessionID: SessionSchema.ID,
      shellID: Schema.String,
      command: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("subagent"),
      parentSessionID: SessionSchema.ID,
      childSessionID: SessionSchema.ID,
      agent: Schema.String,
      description: Schema.String,
    }),
  ]),
  status: Schema.Literals(["running", "completed", "error", "cancelled"]),
  output: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

export type Background = typeof Background.Type
export type Recovery = Background["recovery"]
export type Status = Background["status"]

const decodeBackground = Schema.decodeUnknownResult(Background)
const backgroundPrefix = "job.background/"
const COMPLETED_LIMIT = 25

/** Maximum unacknowledged opt-in executions, including settled ones. Ordinary Jobs do not use these slots. */
export const TRACKED_LIMIT = 256

/** Exact process-local Job generation, allocated by its native owner rather than a clock or caller. Not durable authority. */
export const Execution = Schema.Struct({ id: Schema.String, generation: Schema.String })
export type Execution = typeof Execution.Type

/** Tracked admission refused before starting work: a running ID is already owned or retention is full. */
export class TrackingConflict extends Schema.TaggedError<TrackingConflict>()("Job.TrackingConflict", {}) {}

/** Unknown never proves quiescence; settled records successful owner-managed run/resource closure. Owner-initiated shutdown never grants settlement. */
export type ExecutionObservation = { state: "unknown" } | { state: "unsettled" | "settled"; info: Info }

/** Acknowledgement removes only proven settled retention; it never cancels, waits for, or starts execution. */
export type Retirement = { state: "unknown" | "unsettled" | "retired" }

type Tracked = {
  execution: Execution
  info: Info
  settled: boolean
  scope: Scope.Closeable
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
}

type Active = {
  info: Info
  done: Deferred.Deferred<Info>
  backgrounded: Deferred.Deferred<Info>
  scope: Scope.Closeable
  close: Effect.Effect<void>
  blockingSessions: Map<SessionSchema.ID, number>
  isBackgrounded: boolean
  consumed: boolean
  recovery?: Recovery
  tracking?: Tracked
}

type State = {
  jobs: SynchronizedRef.SynchronizedRef<Map<string, Active>>
  scope: Scope.Scope
  executions: Map<string, Tracked>
}

type FinishResult = {
  info?: Info
  done?: Deferred.Deferred<Info>
  close?: Effect.Effect<void>
  generation?: Scope.Closeable
}

type BackgroundResult = {
  info?: Info
  backgrounded?: Deferred.Deferred<Info>
}

type StartResult = { info: Info; scope?: Scope.Closeable; tracking?: Tracked; done?: Deferred.Deferred<Info> }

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

/** Native Job input. `run` receives a Job-owned resource Scope; its failures remain visible native outcomes. An inherited native attempt retains the generation's shared successful closure gate without allocating an opt-in Job slot. */
export type StartInput = {
  id: string
  type: string
  title?: string
  metadata?: Record<string, unknown>
  recovery?: Recovery
  notificationID?: SessionMessage.ID
  run: Effect.Effect<string, unknown, Scope.Scope>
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
  /** Optional host-issued generation pins the waiter to this native execution, including after same-ID history replacement. Wrong references return no result. */
  execution?: Execution
}

export type BlockResult = { type: "finished"; info: Info } | { type: "backgrounded"; info: Info }

export type BackgroundAllInput = {
  sessionID: SessionSchema.ID
  type?: string
}

/** Native process-local owner and observational history API. Tracked admission is opt-in; only exact settled acknowledgement releases retained execution facts. */
export interface Interface {
  /** Native completion observer hint for an exact notification parked by explicit context reload. False suppresses only its automatic wake; admission/acknowledgement still occur. Omission preserves ordinary native observers. Read-only, process-local, and cleared on acknowledgement. */
  readonly completionMayResume?: (notificationID: SessionMessage.ID) => boolean
  /** MkChad-only drain of the selected Session's unsettled Jobs and transitive descendants. Parks exact pending notification wakes before interruption. Optional settleSession composes native execution/Shell settlement for each selected ID concurrently with Job closure; verifySettled checks all captured IDs after both gates, without depending on those services here. Retains descendant identity through settlement/verification, including failure and caller timeout; only success releases it. Native-owned closure continues after caller interruption. Returns whether Jobs needed draining; original failures propagate and tracked receipts remain unconsumed. Caller owns the admission fence and deadline. */
  readonly quiesceForControl?: (
    sessionID: SessionSchema.ID,
    settleSession?: (sessionID: SessionSchema.ID) => Effect.Effect<void>,
    verifySettled?: (sessionIDs: ReadonlySet<SessionSchema.ID>) => Effect.Effect<void>,
  ) => Effect.Effect<boolean>
  /** Count this Session's native jobs (including descendants) still running or closing. Session ancestry survives settled intermediates while their subtree has unsettled Jobs or an explicit control retains descendants for native settlement. This counts Jobs, not independently owned Session executions. Reads owner metadata/closure gates only, never outputs, and starts no work. */
  readonly activeCount: (sessionID: SessionSchema.ID) => Effect.Effect<number>
  readonly get: (id: string) => Effect.Effect<Info | undefined>
  /** Start native work or join an already-running ID. Returns visible Info without awaiting completion. The owner provides the run's resource Scope; run failures become native terminal outcomes. Ordinary history needs native consumption, not tracked acknowledgement. */
  readonly start: (input: StartInput) => Effect.Effect<Info>
  /**
   * Start through the same native owner with opt-in retention. Returns the visible
   * Info, exact generated Execution, and a native terminal completion Effect pinned
   * to that generation (terminal is not resource settlement). Refuses duplicate running IDs/capacity with
   * TrackingConflict before provider/resource work. Retention outlives caller Scope
   * and normal history eviction until retireExecution acknowledges settlement.
   */
  readonly startTracked: (
    input: StartInput,
  ) => Effect.Effect<{ info: Info; execution: Execution; completion: Effect.Effect<Info> }, TrackingConflict>
  /** Detached exact-generation observation. Unknown/wrong/malformed references return unknown, never quiescence. No wakeup or wait. */
  readonly observeExecution: (execution: Execution) => Effect.Effect<ExecutionObservation>
  /** Acknowledge settled retention and consume the matching native history entry. Unknown/unsettled references retain ownership. No cancel, wakeup, execution wait or filesystem cleanup; notification acknowledgement remains separate. */
  readonly retireExecution: (execution: Execution) => Effect.Effect<Retirement>
  readonly wait: (input: WaitInput) => Effect.Effect<WaitResult>
  /**
   * Wait for native foreground completion or background handoff for `id` and blocking
   * `sessionID`. Optional `execution` pins exact tracked ownership after same-ID history
   * replacement; wrong/retired references return undefined. Returns BlockResult and
   * consumes only the matching terminal history. Cleanup unregisters only the captured
   * native generation's waiter, including for ordinary calls; interruption does not
   * itself cancel work or alter a same-ID successor's blocking registration.
   */
  readonly block: (input: BlockInput) => Effect.Effect<BlockResult | undefined>
  /** Mark the current native Job backgrounded. Optional tracked generation refuses same-ID successors without mutation. */
  readonly background: (id: string, generation?: string) => Effect.Effect<Info | undefined>
  readonly backgroundAll: (input: BackgroundAllInput) => Effect.Effect<Info[]>
  /**
   * Cancel a running Job and await its generation's shared resource closure, including
   * closure already initiated by owner shutdown; closure defects retain their native
   * Cause. An already-terminal Job returns visible Info without awaiting outstanding
   * finalizers. Missing IDs or a mismatched optional tracked generation return undefined
   * without cancelling a same-ID successor. The result is not a settlement receipt:
   * tracked callers must use observeExecution/retireExecution for exact cleanup proof.
   */
  readonly cancel: (id: string, generation?: string) => Effect.Effect<Info | undefined>
  readonly pendingBackground: Effect.Effect<readonly Background[]>
  readonly completeBackground: (notificationID: SessionMessage.ID) => Effect.Effect<void>
}

/** Global Job service; its host Scope owns execution and finalizer lifetime, independently of callers and plugins. */
export class Service extends Context.Service<Service, Interface>()("@opencode/Job") {}

function snapshot(job: Active): Info {
  return {
    ...job.info,
    ...(job.info.metadata ? { metadata: { ...job.info.metadata } } : {}),
  }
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
 * Makes one scoped, process-local registry. Explicitly recoverable background
 * work also owns a durable notification marker until its notification is admitted.
 * Unconsumed results survive the start-to-wait handoff. Foreground block/cancel
 * and non-recoverable wait results enter a 25-entry consumed history. Recoverable
 * wait results stay available for background registration and acknowledgment.
 * Opt-in startTracked uses a separate bounded retention read model over these same
 * executions, not another executor. Visible outcomes can precede resource Scope
 * closure; only observeExecution reports that exact settlement. Owner-initiated
 * shutdown never marks settlement, and process loss supplies no cleanup receipt.
 * No plugin owns this lifecycle.
 * An optional inherited NativeResources owner retains this same actual closure
 * gate for ordinary descendant Jobs too. Shutdown/failed closure cannot authorize
 * the enclosing attempt's retirement; history replacement cannot replace the gate.
 */
export const make = Effect.gen(function* () {
  const kv = yield* KV.Service
  const unsettled = new Set<Active>()
  const parkedNotifications = new Set<SessionMessage.ID>()
  const ancestry = new Map<SessionSchema.ID, SessionSchema.ID>()
  const controlSessions = new Map<SessionSchema.ID, Set<SessionSchema.ID>>()
  const state: State = {
    jobs: yield* SynchronizedRef.make(new Map()),
    scope: yield* Scope.Scope,
    executions: new Map(),
  }

  const pruneAncestry = () => {
    // A control keeps the same IDs while independently owned child executions close,
    // even after their resume-waiter Jobs (or intermediate bridges) have settled.
    const sessions = new Set<string>([...controlSessions.values()].flatMap((ids) => [...ids]))
    for (const active of unsettled) {
      sessions.add(active.info.id)
      sessions.add(String(active.info.metadata?.sessionID ?? ""))
      if (active.recovery?.kind === "subagent") sessions.add(active.recovery.childSessionID)
      if (active.recovery?.kind === "shell") sessions.add(active.recovery.sessionID)
    }
    for (let size = -1; size !== sessions.size; ) {
      size = sessions.size
      for (const [child, parent] of ancestry) if (sessions.has(child)) sessions.add(parent)
    }
    for (const child of ancestry.keys()) if (!sessions.has(child)) ancestry.delete(child)
  }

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

  const persistBackground = Effect.fnUntraced(function* (job: Active) {
    if (!job.recovery || !job.info.notificationID) return
    yield* kv.set(`${backgroundPrefix}${job.info.notificationID}`, {
      id: job.info.id,
      notificationID: job.info.notificationID,
      recovery: job.recovery,
      status: job.info.status,
      ...(job.info.output !== undefined ? { output: job.info.output } : {}),
      ...(job.info.error !== undefined ? { error: job.info.error } : {}),
    })
  })

  const settle = Effect.fnUntraced(function* (id: string, scope: Scope.Closeable, exit: Exit.Exit<string, unknown>) {
    const completed_at = yield* Clock.currentTimeMillis
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<readonly [FinishResult, Map<string, Active>]> {
        const job = jobs.get(id)
        if (!job) return [{}, jobs]
        if (job.scope !== scope) return [{}, jobs]
        if (job.info.status !== "running") return [{ info: snapshot(job) }, jobs]
        const status: Exclude<Status, "running"> = Exit.isSuccess(exit)
          ? "completed"
          : Cause.hasInterruptsOnly(exit.cause)
            ? "cancelled"
            : "error"
        const next = {
          ...job,
          blockingSessions: new Map<SessionSchema.ID, number>(),
          info: {
            ...job.info,
            status,
            completed_at,
            ...(Exit.isSuccess(exit) ? { output: exit.value } : {}),
            ...(Exit.isFailure(exit) ? { error: errorText(exit.cause) } : {}),
          },
        }
        if (job.tracking) job.tracking.info = snapshot(next)
        if (status !== "cancelled") yield* persistBackground(next)
        return [{ info: snapshot(next), done: job.done, close: job.close }, new Map(jobs).set(id, next)]
      }),
    )
    if (result.info && result.done) yield* Deferred.succeed(result.done, result.info)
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
            if (existing?.info.status === "running") {
              if (tracked) return yield* new TrackingConflict({})
              return [{ info: snapshot(existing) }, jobs]
            }
            if (tracked && state.executions.size >= TRACKED_LIMIT) return yield* new TrackingConflict({})
            const owner = yield* Scope.fork(state.scope)
            const scope = yield* Scope.make("parallel")
            const closed = yield* Deferred.make<void>()
            let receipt = false
            if (resourceOwner._tag === "Some")
              resourceOwner.value.retain(
                Deferred.await(closed).pipe(
                  Effect.andThen(
                    Effect.suspend(() => (receipt ? Effect.void : Effect.die("Native Job shutdown is not settlement"))),
                  ),
                ),
              )
            const info: Info = {
              id: input.id,
              type: input.type,
              title: input.title,
              status: "running",
              started_at,
              metadata: input.metadata,
              ...(input.notificationID ? { notificationID: input.notificationID } : {}),
            }
            const tracking: Tracked | undefined = tracked
              ? {
                  execution: { id: input.id, generation: randomUUID() },
                  info: { ...info, ...(info.metadata ? { metadata: { ...info.metadata } } : {}) },
                  settled: false,
                  scope,
                }
              : undefined
            let closing = false
            const close = (exit: Exit.Exit<unknown, unknown>, shutdown = false): Effect.Effect<void> =>
              Effect.gen(function* () {
                if (closing) return yield* Deferred.await(closed)
                closing = true
                // Parent teardown may be waiting on an earlier finalizer before it
                // reaches this Job. Closed here suppresses receipts, never proves cleanup.
                receipt = !shutdown && state.scope.state._tag !== "Closed"
                // Scope.close itself is not a completion barrier once another caller
                // has marked it Closed. Only this operation closes the resource Scope.
                const result = yield* Scope.close(scope, exit).pipe(Effect.exit)
                if (Exit.isSuccess(result) && receipt && tracking) tracking.settled = true
                yield* Deferred.done(closed, result)
                // Detach the parent registration after completion, so ordinary Job
                // history does not accumulate shutdown finalizers. Its callback shares
                // the completed gate; the original resource Exit remains authoritative.
                yield* Scope.close(owner, Exit.void).pipe(Effect.exit)
                if (Exit.isSuccess(result)) {
                  unsettled.delete(job)
                  pruneAncestry()
                }
                return yield* result
              }).pipe(Effect.uninterruptible)
            yield* Scope.addFinalizerExit(owner, (exit) => close(exit, true))
            const job: Active = {
              info,
              done,
              backgrounded,
              scope,
              close: close(Exit.void),
              blockingSessions: new Map(),
              isBackgrounded: false,
              consumed: false,
              recovery: input.recovery,
              tracking,
            }
            unsettled.add(job)
            if (input.recovery?.kind === "subagent")
              ancestry.set(input.recovery.childSessionID, input.recovery.parentSessionID)
            if (tracking) state.executions.set(tracking.execution.generation, tracking)
            return [{ info: snapshot(job), scope, tracking, done }, new Map(jobs).set(input.id, job)]
          }),
        )
        if (result.scope) {
          const scope = result.scope
          yield* restore(input.run).pipe(
            Effect.provideService(Scope.Scope, scope),
            Effect.exit,
            Effect.flatMap((exit) => settle(input.id, scope, exit)),
            Effect.asVoid,
            Effect.forkIn(scope, { startImmediately: true }),
          )
        }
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
        if (!result.tracking || !result.done) throw new Error("Tracked native start lost its generation")
        return {
          info: result.info,
          execution: { ...result.tracking.execution },
          completion: Deferred.await(result.done),
        }
      }),
    )
  const lookup = (execution: Execution) => {
    if (!Schema.is(Execution)(execution)) return undefined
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
      const job = (yield* SynchronizedRef.get(state.jobs)).get(execution.id)
      if (job?.tracking === tracked) yield* consume(execution.id, job.scope)
      return { state: "retired" as const }
    }).pipe(Effect.uninterruptible)

  const wait: Interface["wait"] = Effect.fn("Job.wait")(function* (input) {
    const job = (yield* SynchronizedRef.get(state.jobs)).get(input.id)
    if (!job) return { timedOut: false }
    return yield* Effect.gen(function* () {
      if (job.info.status !== "running") return { info: snapshot(job), timedOut: false }
      if (input.timeout === undefined) return { info: yield* Deferred.await(job.done), timedOut: false }
      if (input.timeout <= 0) return { info: snapshot(job), timedOut: true }
      const info = yield* Deferred.await(job.done).pipe(Effect.timeoutOption(input.timeout))
      if (info._tag === "Some") return { info: info.value, timedOut: false }
      return { info: snapshot(job), timedOut: true }
    }).pipe(
      // Recoverable wait -> background is a supported handoff, even after failure.
      Effect.tap((result) =>
        result.info.status === "running" || job.recovery ? Effect.void : consume(input.id, job.scope),
      ),
    )
  })

  const removeBlock = Effect.fnUntraced(function* (input: BlockInput, generation: Scope.Closeable) {
    yield* SynchronizedRef.update(state.jobs, (jobs) => {
      const job = jobs.get(input.id)
      if (!job || job.scope !== generation || job.info.status !== "running" || job.isBackgrounded) return jobs
      return new Map(jobs).set(input.id, {
        ...job,
        blockingSessions: decrementSession(job.blockingSessions, input.sessionID),
      })
    })
  })

  const block: Interface["block"] = Effect.fnUntraced(function* (input) {
    const result = yield* SynchronizedRef.modify(state.jobs, (jobs): readonly [BlockStart, Map<string, Active>] => {
      const job = jobs.get(input.id)
      const tracked = input.execution ? lookup(input.execution) : undefined
      if (input.execution && (!tracked || input.execution.id !== input.id)) return [{ type: "missing" }, jobs]
      if (tracked && job?.tracking !== tracked)
        return [{ type: "finished", info: structuredClone(tracked.info), generation: tracked.scope }, jobs]
      if (!job) return [{ type: "missing" }, jobs]
      if (job.info.status !== "running") return [{ type: "finished", info: snapshot(job), generation: job.scope }, jobs]
      if (job.isBackgrounded) return [{ type: "backgrounded", info: snapshot(job) }, jobs]
      return [
        { type: "wait", wait: { done: job.done, backgrounded: job.backgrounded, generation: job.scope } },
        new Map(jobs).set(input.id, {
          ...job,
          blockingSessions: incrementSession(job.blockingSessions, input.sessionID),
        }),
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
      Effect.ensuring(removeBlock(input, result.wait.generation)),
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
    return next
  })

  const background: Interface["background"] = Effect.fn("Job.background")(function* (id, generation) {
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<readonly [BackgroundResult, Map<string, Active>]> {
        const job = jobs.get(id)
        if (generation !== undefined && job?.tracking?.execution.generation !== generation) return [{}, jobs]
        // Recoverable work may finish before the caller backgrounds it.
        if (!job || (job.info.status !== "running" && !job.recovery)) return [{}, jobs]
        if (job.isBackgrounded) return [{ info: snapshot(job) }, jobs]
        const next = yield* markBackground(job)
        return [{ info: snapshot(next), backgrounded: job.backgrounded }, new Map(jobs).set(id, next)]
      }),
    )
    if (result.info && result.backgrounded) yield* Deferred.succeed(result.backgrounded, result.info)
    return result.info
  })

  const backgroundAll: Interface["backgroundAll"] = Effect.fn("Job.backgroundAll")(function* (input) {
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
          next.set(id, updated)
        }
        return [results, next]
      }),
    )
    yield* Effect.forEach(result, (item) => Deferred.succeed(item.backgrounded, item.info), { discard: true })
    return result.map((item) => item.info)
  })

  const cancel: Interface["cancel"] = Effect.fn("Job.cancel")(function* (id, generation) {
    const completed_at = yield* Clock.currentTimeMillis
    const result = yield* SynchronizedRef.modifyEffect(
      state.jobs,
      Effect.fnUntraced(function* (jobs): Effect.fn.Return<readonly [FinishResult, Map<string, Active>]> {
        const job = jobs.get(id)
        if (generation !== undefined && job?.tracking?.execution.generation !== generation) return [{}, jobs]
        if (!job) return [{}, jobs]
        if (job.info.status !== "running") return [{ info: snapshot(job), generation: job.scope }, jobs]
        const next = {
          ...job,
          blockingSessions: new Map<SessionSchema.ID, number>(),
          info: {
            ...job.info,
            status: "cancelled" as const,
            completed_at,
          },
        }
        if (job.tracking) job.tracking.info = snapshot(next)
        yield* persistBackground(next)
        return [
          { info: snapshot(next), done: job.done, close: job.close, generation: job.scope },
          new Map(jobs).set(id, next),
        ]
      }),
    )
    if (result.info && result.done) yield* Deferred.succeed(result.done, result.info)
    if (result.close) yield* result.close
    if (result.generation) yield* consume(id, result.generation)
    return result.info
  })

  const pendingBackground: Interface["pendingBackground"] = Effect.gen(function* () {
    const recovered: Background[] = []
    let after: string | undefined
    do {
      const page = yield* kv.scan({ prefix: backgroundPrefix, after })
      recovered.push(...Array.filterMap(page.entries, (entry) => decodeBackground(entry.value)))
      after = page.next
    } while (after)
    return recovered
  }).pipe(Effect.withSpan("Job.pendingBackground"))

  const completeBackground: Interface["completeBackground"] = Effect.fn("Job.completeBackground")((notificationID) =>
    SynchronizedRef.updateEffect(state.jobs, (jobs) =>
      Effect.gen(function* () {
        yield* kv.remove(`${backgroundPrefix}${notificationID}`)
        parkedNotifications.delete(notificationID)
        const entry = [...jobs].find(([, job]) => job.info.notificationID === notificationID)
        if (!entry || entry[1].info.status === "running") return jobs
        const next = new Map(jobs)
        next.delete(entry[0])
        return next
      }),
    ),
  )

  const selectedSessions = (
    sessionID: SessionSchema.ID,
    retained: Iterable<SessionSchema.ID> = [],
    background: readonly Background[] = [],
  ) => {
    const sessions = new Set<SessionSchema.ID>([sessionID, ...retained])
    for (let size = -1; size !== sessions.size; ) {
      size = sessions.size
      for (const [child, parent] of ancestry) if (sessions.has(parent)) sessions.add(child)
      for (const [parent, children] of controlSessions)
        if (sessions.has(parent)) for (const child of children) sessions.add(child)
      for (const item of background)
        if (item.recovery.kind === "subagent" && sessions.has(item.recovery.parentSessionID))
          sessions.add(item.recovery.childSessionID)
    }
    return sessions
  }

  const selectedJobs = (sessions: ReadonlySet<string>) =>
    [...unsettled].filter(
      (job) =>
        sessions.has(job.info.id) ||
        sessions.has(String(job.info.metadata?.sessionID ?? "")) ||
        (job.recovery?.kind === "subagent" && sessions.has(job.recovery.parentSessionID)) ||
        (job.recovery?.kind === "shell" && sessions.has(job.recovery.sessionID)),
    )

  const quiesceForControl: NonNullable<Interface["quiesceForControl"]> = (sessionID, settleSession, verifySettled) =>
    Effect.gen(function* () {
      const sessions = selectedSessions(sessionID)
      controlSessions.set(sessionID, sessions)
      // Keep cancellation and composed native closure in this owner. The bounded
      // caller joins; it cannot abandon child identity by timing out mid-finalizer.
      const closing = yield* Effect.gen(function* () {
        let active = false
        do {
          const background = yield* pendingBackground
          for (const id of selectedSessions(sessionID, sessions, background)) sessions.add(id)
          for (const item of background)
            if (sessions.has(item.recovery.kind === "shell" ? item.recovery.sessionID : item.recovery.parentSessionID))
              parkedNotifications.add(item.notificationID)
          const selected = selectedJobs(sessions)
          active ||= selected.length > 0
          yield* Effect.all(
            [
              Effect.forEach(sessions, (id) => settleSession?.(id) ?? Effect.void, {
                concurrency: "unbounded",
                discard: true,
              }),
              Effect.forEach(
                selected,
                (job) =>
                  Effect.gen(function* () {
                    const current = (yield* SynchronizedRef.get(state.jobs)).get(job.info.id)
                    if (current?.scope === job.scope) yield* cancel(job.info.id)
                    yield* job.close
                  }),
                { concurrency: "unbounded", discard: true },
              ),
            ],
            { concurrency: "unbounded", discard: true },
          )
        } while (selectedJobs(selectedSessions(sessionID, sessions)).length > 0)
        yield* verifySettled?.(sessions) ?? Effect.void
        if (controlSessions.get(sessionID) === sessions) controlSessions.delete(sessionID)
        pruneAncestry()
        return active
      }).pipe(Effect.forkIn(state.scope))
      return yield* Fiber.join(closing)
    })

  return Service.of({
    completionMayResume: (notificationID) => !parkedNotifications.has(notificationID),
    quiesceForControl,
    activeCount: (sessionID) =>
      Effect.gen(function* () {
        return selectedJobs(selectedSessions(sessionID)).length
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
    pendingBackground,
    completeBackground,
  })
})

const layer = Layer.effect(Service, make)

export const node = makeGlobalNode({ service: Service, layer, deps: [KV.node] })
