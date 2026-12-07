/** Native background-only child Job ownership and host-local exact correlation. Tracking never replaces native leaf authorization, durable reporting or restart recovery. */
export * as SubagentJob from "./subagent-job.js"

import { Cause, Context, Deferred, Effect, Exit, Layer, Schema, Semaphore } from "effect"
import { createHash, randomUUID } from "node:crypto"
import { Tool } from "@opencode/schema/tool"
import { Node } from "@opencode/util/effect/app-node"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import { Job } from "../job.js"
import { KV } from "../kv.js"
import { Session } from "../session.js"
import { Invocation } from "../tool/runtime.js"
import { SessionExecution } from "./execution.js"
import { SessionMessage } from "./message.js"
import { SessionSchema } from "./schema.js"
import { NativeResources } from "./native-resources.js"
import type { SessionRunCoordinator } from "./run-coordinator.js"
import type { SessionRunner } from "./runner/index.js"

type Recovery = Extract<Job.Recovery, { kind: "subagent" }>

const Generation = Schema.Struct({
  epoch: Schema.String,
  generation: Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0))),
})

/** Trusted consumer binding for one invocation. Request is opaque JSON, not serving evidence. Delivery/direct fence unused dispatch against native delivered-input generations. Unsupported child/scratch fields are rejected, not silently ignored. */
export const Binding = Schema.Struct({
  requestID: Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  request: Schema.Record(Schema.String, Schema.Json),
  delivery: Generation,
  direct: Schema.optionalKey(Generation),
})
export type Binding = typeof Binding.Type

/** Exact parent invocation and consumer request identity. Lookup is read-only and cannot grant dispatch authority. */
export const Correlation = Schema.Struct({
  parentSessionID: SessionSchema.ID,
  messageID: SessionMessage.ID,
  toolCallID: Tool.CallID,
  requestID: Schema.String,
})
export type Correlation = typeof Correlation.Type

/** Host-issued reference to one native child/input reservation, observable even during admission. Presence alone proves neither admission nor serving. Its UUID is process-local; transcript/history data cannot recreate it. */
export const Reference = Schema.Struct({
  ...Correlation.fields,
  id: Schema.String,
  childSessionID: SessionSchema.ID,
  inputMessageID: SessionMessage.ID,
})
export type Reference = typeof Reference.Type

/** Detached owner facts, with no inferred serving evidence. Only the exact Job's successful child/descendant/resource closure permits settled. Missing, retired and other-host references are unknown. */
export type Observation =
  | { readonly state: "unknown" }
  | {
      readonly state: "unsettled" | "settled"
      readonly reference: Reference
      readonly binding: Binding
      readonly jobGeneration?: string
      readonly drainGeneration?: string
      readonly info?: Job.Info
    }

type Execute = Tool.Info["execute"]
type ClaimState = {
  readonly correlation: Correlation
  readonly binding: Binding
  readonly available: () => boolean
  used: boolean
  reference?: Reference
  job?: Job.Execution
  drain?: SessionRunCoordinator.Owned<SessionRunner.RunError>
}
class Claim extends Context.Service<Claim, ClaimState>()("@opencode/SubagentJob/Claim") {}

/** Optional activation lifetime. Invalidates unused dispatch only; active Jobs and observations remain host-owned. The trusted plugin host supplies it, never model input. */
export class TrackingLifetime extends Context.Service<TrackingLifetime, { readonly available: () => boolean }>()(
  "@opencode/SubagentJob/TrackingLifetime",
) {}

const nativeExecutors = new WeakSet<Execute>()

/** Mark the native producer's leaf, returning its unchanged identity. No executor registration or authorization is added; tracking accepts this leaf only, including captured aliases. */
export function nativeExecutor<T extends Execute>(execute: T): T {
  nativeExecutors.add(execute)
  return execute
}

const key = (value: Correlation) =>
  JSON.stringify([value.parentSessionID, value.messageID, value.toolCallID, value.requestID])
const failure = () => new Tool.Error({ message: "Subagent tracking ownership conflict or unavailable" })

/** Process-global native subagent owner. Tracking is opt-in, bounded by Job retention and independent of plugin activation, background notification acknowledgement and transcript history. */
export interface Interface {
  /** Start/join ordinary native background work without tracking slots. Inherited resource ownership follows its Job and child drain; continued restart recovery uses the standalone start below. */
  readonly start: (recovery: Recovery) => Effect.Effect<Job.Info>
  /** Wrap only a producer-marked native leaf. Binding callback receives the runtime's canonical context. Validate/detach and reserve before leaf execution; stale, malformed, duplicate or unavailable claims fail Tool.Error. Returns the unchanged native result/Cause and never authorizes the leaf. */
  readonly track: (execute: Execute, binding: (context: Tool.Context) => Effect.Effect<Binding, Tool.Error>) => Execute
  /** Native leaf dispatch after authorization/resolution. Ordinary admission remains unchanged. Tracked dispatch reserves the exact native Job before invoking admit, passes its input ID and an exclusive ownership gate which the leaf must await before mutations/progress/input admission. Returns Job.Info only after awaited progress/admission, not child completion; read-only correlation can see the reservation earlier. Conflicts fail Tool.Error before admission; leaf failures preserve their native Causes. Writes durable refusal-only KV markers before child effects; markers survive retirement/restart but grant no authority. Admission failures terminalize the child, while native Job shutdown preserves restart recovery. No second registry executor is created. */
  readonly dispatch: (
    context: Tool.Context,
    recovery: Recovery,
    admit: (
      inputID: SessionMessage.ID | undefined,
      own: Effect.Effect<void, Tool.Error>,
    ) => Effect.Effect<void, Tool.Error>,
  ) => Effect.Effect<Job.Info, Tool.Error>
  /** Exact read-only detached observation. Never dispatches, wakes, waits for work, or reads transcript history. */
  readonly observe: (reference: Reference) => Effect.Effect<Observation>
  /** Read-only response-loss reconciliation. Wrong correlation is unknown; never resumes, redispatches or recreates consumed authority. */
  readonly reconcile: (correlation: Correlation) => Effect.Effect<Observation>
  /** Acknowledge only exact successful native settlement. Releases retained facts/Job slot; unknown/unsettled references change nothing. No notification acknowledgement, cancellation, wake or filesystem cleanup occurs. */
  readonly retire: (reference: Reference) => Effect.Effect<Job.Retirement>
}

/** Native owner service; only live process-local references can observe or retire its exact Jobs. */
export class Service extends Context.Service<Service, Interface>()("@opencode/SubagentJob") {}

/** Start/join the existing native background Job using the supplied Job/execution owners and durable child recovery description. Options retain an existing notification ID and select continued restart position. Returns visible Job.Info without waiting for the child; native failures are reported by the Job, not raised by admission. It never reconstructs host-local tracking authority. Native cancellation versus shutdown semantics remain distinct. */
export function start(
  jobs: Job.Interface,
  execution: SessionExecution.Interface,
  recovery: Recovery,
  options?: {
    readonly notificationID?: Job.Background["notificationID"]
    /** Restart recovery continues the child's interrupted turn. */
    readonly continued?: boolean
  },
) {
  const id = recovery.childSessionID
  return jobs.start({
    id,
    type: "subagent",
    title: recovery.description,
    metadata: options?.notificationID === undefined ? {} : undefined,
    recovery,
    notificationID: options?.notificationID,
    background: true,
    run: execution.resume(id, { continued: options?.continued }).pipe(
      // Only an explicit caller cancel releases the child's claim. A server shutdown
      // interrupts this job but must leave the child resumable on the next start.
      Effect.onInterrupt(() =>
        jobs.isCancelled(id).pipe(Effect.flatMap((cancelled) => (cancelled ? execution.interrupt(id) : Effect.void))),
      ),
      Effect.as(""),
    ),
  })
}

const make = Effect.gen(function* () {
  const execution = yield* SessionExecution.Service
  const jobs = yield* Job.Service
  const sessions = yield* Session.Service
  const kv = yield* KV.Service
  // Jobs outlive the plugin that launched them. Fork with the global context too, rather
  // than retaining the caller's location.
  const context = yield* Effect.context<never>()
  const retained = new Map<string, ClaimState>()
  const children = new Set<SessionSchema.ID>()
  const claims = Semaphore.makeUnsafe(1)
  const current = (claim: ClaimState) =>
    sessions.delivery(claim.correlation.parentSessionID).pipe(
      Effect.mapError(() => failure()),
      Effect.flatMap((delivery) =>
        claim.available() &&
        delivery.epoch === claim.binding.delivery.epoch &&
        (claim.binding.direct
          ? delivery.epoch === claim.binding.direct.epoch &&
            delivery.direct.generation === claim.binding.direct.generation
          : delivery.generation === claim.binding.delivery.generation)
          ? Effect.void
          : failure(),
      ),
    )
  const lookup = (reference: Reference) => {
    if (!Schema.is(Reference)(reference)) return undefined
    const claim = retained.get(key(reference))
    return claim?.reference &&
      claim.reference.id === reference.id &&
      claim.reference.childSessionID === reference.childSessionID &&
      claim.reference.inputMessageID === reference.inputMessageID
      ? claim
      : undefined
  }
  const observe = (claim: ClaimState | undefined): Effect.Effect<Observation> =>
    Effect.gen(function* () {
      if (!claim?.reference || !claim.job) return { state: "unknown" }
      const job = yield* jobs.observeExecution(claim.job)
      if (job.state === "unknown") return job
      return structuredClone({
        state: job.state,
        reference: claim.reference,
        binding: claim.binding,
        jobGeneration: claim.job.generation,
        drainGeneration: claim.drain?.generation,
        info: job.info,
      })
    })

  return Service.of({
    start: (recovery) =>
      Effect.gen(function* () {
        const owner = yield* Effect.serviceOption(NativeResources.Service)
        return yield* start(jobs, execution, recovery).pipe(
          Effect.setContext(
            owner._tag === "Some" ? Context.add(context, NativeResources.Service, owner.value) : context,
          ),
        )
      }),
    track: (execute, binding) => (input, call) =>
      Effect.gen(function* () {
        const invocation = yield* Effect.serviceOption(Invocation)
        if (invocation._tag === "None" || invocation.value.context !== call || !nativeExecutors.has(execute))
          return yield* failure()
        const lifetime = yield* Effect.serviceOption(TrackingLifetime)
        const frozen = yield* binding(call).pipe(
          Effect.flatMap((value) => Schema.decodeUnknownEffect(Binding)(value, { onExcessProperty: "error" })),
          Effect.mapError(() => failure()),
        )
        const correlation = {
          parentSessionID: call.sessionID,
          messageID: call.messageID,
          toolCallID: call.id,
          requestID: frozen.requestID,
        }
        const claim: ClaimState = {
          correlation,
          binding: structuredClone(frozen),
          available: lifetime._tag === "Some" ? lifetime.value.available : () => true,
          used: false,
        }
        yield* current(claim)
        if (
          retained.size >= Job.TRACKED_LIMIT ||
          [...retained.values()].some(
            (item) =>
              item.correlation.requestID === correlation.requestID ||
              (item.correlation.parentSessionID === call.sessionID &&
                item.correlation.messageID === call.messageID &&
                item.correlation.toolCallID === call.id),
          )
        )
          return yield* failure()
        retained.set(key(correlation), claim)
        return yield* execute(input, call).pipe(
          Effect.provideService(Claim, claim),
          Effect.ensuring(
            Effect.sync(() => {
              if (!claim.job) retained.delete(key(correlation))
            }),
          ),
        )
      }),
    dispatch: (call, recovery, admit) =>
      Effect.gen(function* () {
        const optional = yield* Effect.serviceOption(Claim)
        if (optional._tag === "None") {
          yield* admit(undefined, Effect.void)
          const owner = yield* Effect.serviceOption(NativeResources.Service)
          return yield* start(jobs, execution, recovery).pipe(
            Effect.setContext(
              owner._tag === "Some" ? Context.add(context, NativeResources.Service, owner.value) : context,
            ),
          )
        }
        const claim = optional.value
        const childID = recovery.childSessionID
        const inherited = yield* Effect.serviceOption(NativeResources.Service)
        const accepted = yield* Deferred.make<void, Tool.Error>()
        const admitted = yield* Deferred.make<void>()
        const prepare = Effect.gen(function* () {
          const startOwned = execution.startOwned
          if (
            claim.used ||
            claim.correlation.parentSessionID !== call.sessionID ||
            claim.correlation.messageID !== call.messageID ||
            claim.correlation.toolCallID !== call.id ||
            !startOwned ||
            children.has(childID) ||
            (yield* execution.isActive(childID)) ||
            (yield* jobs.get(childID))?.status === "running"
          )
            return yield* failure()
          yield* current(claim)
          const markers = [
            key(claim.correlation),
            `request:${claim.correlation.requestID}`,
            JSON.stringify([call.sessionID, call.messageID, call.id]),
          ].map((value) => `mkchad.subagent/${createHash("sha256").update(value).digest("hex")}`)
          for (const marker of markers) if ((yield* kv.get(marker)) !== undefined) return yield* failure()
          const inputID = SessionMessage.ID.create()
          claim.reference = { ...claim.correlation, id: randomUUID(), childSessionID: childID, inputMessageID: inputID }
          children.add(childID)
          const own = Effect.gen(function* () {
            const owned = yield* startOwned(childID, (drain, generation) => {
              const resources = NativeResources.make(generation)
              return Effect.addFinalizer(() => resources.await).pipe(
                Effect.andThen(Deferred.await(admitted)),
                Effect.andThen(drain),
                Effect.onExit((exit) => (Exit.isFailure(exit) ? Effect.sync(resources.stop) : Effect.void)),
                Effect.provideService(NativeResources.Service, resources),
              )
            })
            if (!owned) return yield* failure()
            claim.drain = owned
          })
          const tracked = yield* jobs
            .startTracked({
              id: childID,
              type: "subagent",
              title: recovery.description,
              recovery,
              background: true,
              cancel: Effect.suspend(() => claim.drain?.interrupt.pipe(Effect.asVoid) ?? Effect.void),
              run: Effect.gen(function* () {
                yield* Effect.addFinalizer(() =>
                  claim.drain
                    ? claim.drain.resources.pipe(Effect.ensuring(Effect.sync(() => children.delete(childID))))
                    : Effect.sync(() => children.delete(childID)),
                )
                // Consume durable refusal markers before native child side effects, but only after Job capacity accepted.
                claim.used = true
                for (const marker of markers) yield* kv.set(marker, true)
                yield* admit(inputID, own).pipe(Effect.onExit((exit) => Deferred.done(accepted, exit)))
                if (!claim.drain) return yield* failure()
                yield* Deferred.succeed(admitted, undefined)
                const completed = yield* claim.drain.completion.pipe(Effect.exit)
                // The coordinator can shut down before the Job registry. Do not turn its
                // shutdown Exit into a terminal Job/report before the Job owner tears down.
                if (
                  Exit.isFailure(completed) &&
                  Cause.hasInterruptsOnly(completed.cause) &&
                  !(yield* jobs.isCancelled(childID))
                )
                  yield* Effect.never
                yield* completed
                return ""
              }).pipe(
                Effect.onExit((exit) =>
                  Exit.isFailure(exit)
                    ? Deferred.failCause(
                        accepted,
                        Cause.map(exit.cause, () => failure()),
                      )
                    : Effect.void,
                ),
                // Admission defects must not leave an empty child resumable. Only interruption
                // of the native Job (not a leaf failure) preserves host-shutdown recovery.
                Effect.onExit((exit) =>
                  Exit.isFailure(exit) && claim.drain
                    ? (Cause.hasInterrupts(exit.cause) ? claim.drain.shutdown : claim.drain.interrupt).pipe(
                        Effect.asVoid,
                      )
                    : Effect.void,
                ),
                Effect.interruptible,
              ),
            })
            .pipe(
              Effect.setContext(
                inherited._tag === "Some" ? Context.add(context, NativeResources.Service, inherited.value) : context,
              ),
              Effect.mapError(() => failure()),
              Effect.tapError(() => Effect.sync(() => children.delete(childID))),
            )
          claim.job = tracked.execution
          return tracked.info
        }).pipe(claims.withPermit, Effect.uninterruptible)
        const info = yield* prepare
        yield* Deferred.await(accepted)
        return info
      }),
    observe: (reference) => observe(lookup(reference)),
    reconcile: (correlation) =>
      observe(Schema.is(Correlation)(correlation) ? retained.get(key(correlation)) : undefined),
    retire: (reference) =>
      Effect.gen(function* () {
        const claim = lookup(reference)
        if (!claim?.job) return { state: "unknown" as const }
        const result = yield* jobs.retireExecution(claim.job)
        if (result.state === "retired") retained.delete(key(claim.correlation))
        return result
      }).pipe(Effect.uninterruptible),
  })
})

/** Build host-local tracking from the native execution, Job, Session and durable KV owners. Closing the host does not grant successful settlement or restore tracking on the next host. */
export const layer = Layer.effect(Service, make)

/** Process-global graph provider; child execution and leaf authorization remain Location-scoped. */
export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer,
  deps: [SessionExecution.node, Job.node, Session.node, KV.node],
})
