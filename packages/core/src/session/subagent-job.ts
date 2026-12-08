/** Global native Subagent Job owner: validate/detach trusted rules/scratch inputs and retain exact child/Job/resource closure facts. Scoped temp overlays are acquired before admission and restored inside the exact child Scope before successor ownership. Native never deletes consumer scratch. Malformed bindings fail Tool.Error before the leaf; authorization remains leaf-owned. */
export * as SubagentJob from "./subagent-job.js"

import { Context, Deferred, Effect, Exit, Layer, Schema, Scope, Semaphore } from "effect"
import { randomUUID, createHash } from "node:crypto"
import type {
  MkChadDomain,
  SubagentBinding,
  SubagentCorrelation,
  SubagentObservation,
  SubagentReference,
  SubagentServing,
} from "@opencode/plugin/effect/mkchad"
import { Node } from "@opencode/util/effect/app-node"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import { Job } from "../job.js"
import { Bus } from "../bus.js"
import { Session } from "../session.js"
import { SessionEvent } from "./event.js"
import { SubagentCompletion } from "./subagent-completion.js"
import { SessionExecution } from "./execution.js"
import { SessionRunCoordinator } from "./run-coordinator.js"
import { SessionRunner } from "./runner/index.js"
import { SessionMessage } from "./message.js"
import { AssistantObservation } from "./assistant-observation.js"
import { Tool } from "../tool.js"
import { ToolInvocation } from "../tool/invocation.js"
import { KV } from "../kv.js"
import { PromptInput } from "@opencode/schema/prompt-input"
import { Permission } from "@opencode/schema/permission"
import { NativeResources } from "./native-resources.js"
import { SessionEnvironment } from "./environment.js"
import { AbsolutePath } from "../schema.js"
import path from "node:path"

type Recovery = Extract<Job.Recovery, { kind: "subagent" }>

export interface Interface {
  /** Start or join the ordinary native child Job. Returns visible Info; native resume and output selection retain their existing semantics and allocate no tracking slots. When called within a tracked attempt, carry its resource owner through the global Job and child drain. */
  start: (recovery: Recovery) => Effect.Effect<Job.Info>
  /** Background the native child and register completion delivery. Optional generation pins tracked ownership; a successor is left unchanged. Errors remain native defects, and the global observer outlives plugins. */
  background: (recovery: Recovery, generation?: string) => Effect.Effect<void>
  /** Register one global notification observer. Tracked callers supply exact Job UUID and notification ID; ordinary callers retain timestamp-based native behavior. Returns after registration, not resource retirement. A fenced completion hands its resource gate to the persisted marker/global observer before waiting for admission; actual child/Job gates still require closure. Deferred retry keeps identity, acknowledges only successful admission and preserves stopped-attempt wake suppression without extending the old resource lifetime. */
  notify: (
    recovery: Recovery,
    startedAt: number,
    generation?: string,
    notificationID?: SessionMessage.ID,
  ) => Effect.Effect<void>
  /** Wrap one preceding native executor; callback returns SubagentBinding whose optional child.permissions is validated/detached with native Permission.Rule in exact order and retained with owner facts. Binding validation/reservation happens before the native leaf can create/admit child work. No derived/subset policy is added. Returns unchanged native Tool result/Cause; malformed bindings and ownership failures remain Tool.Error. */
  track: MkChadDomain["trackSubagent"]
  /** Consume optional canonical tracking once, refusing inflight children before native side effects. Ordinary invocations return undefined and allocate no retention. */
  prepare: (context: Tool.Context, childID?: Session.ID) => Effect.Effect<ClaimState | undefined, Tool.Error>
  /** Bind the native-created or continuing child and persist its exact parent-tool navigation link before progress/admission. Refuses competing tracked ownership; never admits, resumes or persists serving/settlement authority. */
  bindChild: (claim: ClaimState, childID: Session.ID) => Effect.Effect<void, Tool.Error>
  /** Start one tracked native Job with admit-only input then one exclusive child drain. Optional child.scratch acquires temp keys in that exact Scope before admission; its restoration finalizer follows descendant/background closure but precedes successor ownership. An early owned-drain failure cannot strand admission waiting for scratch readiness. Carry only the caller's optional native resource owner into global launch, never activation Scope. Retain exact Job/drain and scratch-state facts through unload/cancellation; failed closure remains unsettled. No filesystem cleanup occurs. Errors refuse admission or preserve native Job/Cause outcomes. */
  startTracked: (
    recovery: Recovery,
    claim: ClaimState,
    inputID: SessionMessage.ID,
    admit: Effect.Effect<unknown, unknown>,
  ) => Effect.Effect<Job.Info, Tool.Error>
  /** Exact detached retained owner facts; unknown never proves cleanup. No wake, wait or execution. */
  observe: MkChadDomain["observeSubagent"]
  /** Read-only exact correlation lookup after response loss; never restores dispatch authority. */
  reconcile: MkChadDomain["reconcileSubagent"]
  /** Acknowledge one settled Job/child resource receipt; unsettled/unknown retains resources and retention. No filesystem cleanup. */
  retire: MkChadDomain["retireSubagent"]
}

/** Internal one-use claim supplied by the wrapper, never reconstructed from model-visible input. */
export type ClaimState = {
  readonly correlation: SubagentCorrelation
  readonly binding: SubagentBinding
  readonly available: () => boolean
  used: boolean
  reference?: SubagentReference
  job?: Job.Execution
  completion?: Effect.Effect<Job.Info>
  drain?: SessionRunCoordinator.Owned<SessionRunner.RunError>
  serving: SubagentServing[]
  childID?: Session.ID
  newChild?: boolean
  scratch?: SessionEnvironment.ScratchLease
}
class Claim extends Context.Service<Claim, ClaimState>()("@opencode/SubagentJob/Claim") {}

/** Read validated/detached SubagentChild, including ordered native Session rules, for the supplied canonical Tool.Context without consuming dispatch ownership. Returns undefined for ordinary calls; mismatched/already-consumed contexts fail Tool.Error. The leaf must call prepare after all parent/placement/reference permissions finish to recheck lifetime and generations before side effects, then apply new-child rules or refuse unequal continuation rules. No admission, mutation or model work occurs here. */
export const childInput = Effect.fn("SubagentJob.childInput")(function* (context: Tool.Context) {
  const optional = yield* Effect.serviceOption(Claim)
  if (optional._tag === "None") return undefined
  const claim = optional.value
  if (
    claim.used ||
    claim.correlation.parentSessionID !== context.sessionID ||
    claim.correlation.messageID !== context.messageID ||
    claim.correlation.toolCallID !== context.id
  )
    return yield* failure()
  return claim.binding.child
})

/** In-process activation lifetime, supplied by PluginMkChad.scoped. `available` only invalidates unused claims; it grants no execution/permission authority and has no side effects. */
export class TrackingLifetime extends Context.Service<TrackingLifetime, { readonly available: () => boolean }>()(
  "@opencode/SubagentJob/TrackingLifetime",
) {}
const Binding = Schema.Struct({
  requestID: Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  request: Schema.Record(Schema.String, Schema.Json),
  delivery: Schema.Struct({
    epoch: Schema.String,
    generation: Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0))),
  }),
  direct: Schema.optionalKey(
    Schema.Struct({
      epoch: Schema.String,
      generation: Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0))),
    }),
  ),
  child: Schema.optionalKey(
    Schema.Struct({
      directory: Schema.optionalKey(Schema.String),
      environment: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      resolveReferences: Schema.optionalKey(Schema.Boolean),
      files: PromptInput.Prompt.fields.files,
      agents: PromptInput.Prompt.fields.agents,
      permissions: Schema.optionalKey(Permission.Ruleset),
      scratch: Schema.optionalKey(
        Schema.Struct({
          directory: AbsolutePath.check(Schema.makeFilter((directory: string) => path.isAbsolute(directory))),
        }),
      ),
    }),
  ),
})
const Correlation = Schema.Struct({
  parentSessionID: Schema.String,
  messageID: Schema.String,
  toolCallID: Schema.String,
  requestID: Schema.String,
})
const Reference = Schema.Struct({
  ...Correlation.fields,
  id: Schema.String,
  childSessionID: Schema.String,
  inputMessageID: Schema.String,
})
const key = (value: SubagentCorrelation) =>
  JSON.stringify([value.parentSessionID, value.messageID, value.toolCallID, value.requestID])
const failure = () => new Tool.Error({ message: "Subagent tracking ownership conflict or unavailable" })
const nativeExecutors = new WeakSet<Parameters<MkChadDomain["trackSubagent"]>[0]>()

/** Mark the executor at its native producer, without wrapping or storing an executable registry entry. Returns the same function identity; no permission or dispatch is granted. Tracking accepts only that captured leaf plus canonical ToolInvocation context, regardless of its registered alias. Model JSON cannot create this provenance. */
export function nativeExecutor<T extends Parameters<MkChadDomain["trackSubagent"]>[0]>(execute: T): T {
  nativeExecutors.add(execute)
  return execute
}

/** Process-global owner. Its retained facts and native jobs survive Location/plugin disposal; process loss yields no durable settlement receipt. */
export class Service extends Context.Service<Service, Interface>()("@opencode/SubagentJob") {}

const make = Effect.gen(function* () {
  const sessions = yield* Session.Service
  const jobs = yield* Job.Service
  const executions = yield* SessionExecution.Service
  const kv = yield* KV.Service
  const environments = yield* SessionEnvironment.Service
  const bus = yield* Bus.Service
  const scope = yield* Scope.Scope
  // Jobs and their completion observers outlive the plugin that launched them.
  // Fork with the global context too, rather than retaining the caller's location.
  const context = yield* Effect.context<never>()
  // One observer per job generation, including continuations of the same child.
  const notifications = new Set<string>()
  const retained = new Map<string, ClaimState>()
  const children = new Set<Session.ID>()
  const claims = Semaphore.makeUnsafe(1)
  const observe = (claim: ClaimState | undefined): Effect.Effect<SubagentObservation> =>
    Effect.gen(function* () {
      if (!claim?.reference) return { state: "unknown" }
      const job = claim.job ? yield* jobs.observeExecution(claim.job) : undefined
      if (job?.state === "unknown") return { state: "unknown" }
      return structuredClone({
        state: job?.state === "settled" ? "settled" : "unsettled",
        reference: claim.reference,
        binding: claim.binding,
        jobGeneration: claim.job?.generation,
        drainGeneration: claim.drain?.generation,
        info: job ? { status: job.info.status, output: job.info.output, error: job.info.error } : undefined,
        serving: claim.serving,
        ...(claim.binding.child?.scratch
          ? {
              scratch: {
                directory: claim.binding.child.scratch.directory,
                environment: claim.scratch ? yield* claim.scratch.state : ("unapplied" as const),
              },
            }
          : {}),
      })
    })
  const lookup = (reference: SubagentReference) => {
    if (!Schema.is(Reference)(reference)) return undefined
    const claim = retained.get(key(reference))
    return claim?.reference &&
      Object.keys(Reference.fields).every(
        (field) => reference[field as keyof SubagentReference] === claim.reference![field as keyof SubagentReference],
      )
      ? claim
      : undefined
  }

  const notify = Effect.fn("SubagentJob.notify")(function* (
    recovery: Recovery,
    startedAt: number,
    generation?: string,
    notificationID?: SessionMessage.ID,
  ) {
    const owner = yield* Effect.serviceOption(NativeResources.Service)
    const tracked = generation
      ? [...retained.values()].find(
          (claim) =>
            claim.job?.generation === generation && claim.reference?.childSessionID === recovery.childSessionID,
        )
      : undefined
    if (generation && !tracked?.completion) return
    const key = `${recovery.childSessionID}:${generation ?? startedAt}`
    if (notifications.has(key)) return
    notifications.add(key)
    const closed = yield* Deferred.make<void, Effect.Error<ReturnType<Session.Interface["synthetic"]>>>()
    if (owner._tag === "Some") owner.value.retain(Deferred.await(closed).pipe(Effect.orDie))
    yield* Effect.gen(function* () {
      const info = tracked?.completion
        ? yield* tracked.completion
        : (yield* jobs.wait({ id: recovery.childSessionID })).info
      if (!info) return
      const deliver = (deferred = false) =>
        SubagentCompletion.deliver(sessions, jobs, {
          ...info,
          ...(tracked ? { notificationID } : {}),
          recovery,
          ...(deferred && owner._tag === "Some" && owner.value.stopped() ? { resume: false } : {}),
        })
      const retry = Effect.suspend(() =>
        sessions
          .whenAdmissionOpen({ sessionID: recovery.parentSessionID })
          .pipe(Effect.andThen(Effect.suspend(() => deliver(true)))),
      ).pipe(Effect.retry({ while: (error) => error._tag === "MkChadControls.InProgress" }))
      yield* deliver().pipe(
        Effect.catchTag("MkChadControls.InProgress", () =>
          // Keep the observer key until retry exits, but release the draining attempt's gate now.
          Deferred.succeed(closed, undefined).pipe(
            Effect.andThen(
              retry.pipe(
                Effect.updateContext((context: Context.Context<never>) =>
                  context.pipe(Context.omit(NativeResources.Service)),
                ),
              ),
            ),
          ),
        ),
      )
    }).pipe(
      Effect.onExit((exit) => Deferred.done(closed, exit)),
      Effect.ensuring(Effect.sync(() => notifications.delete(key))),
      Effect.forkIn(scope, { startImmediately: true }),
      Effect.setContext(owner._tag === "Some" ? Context.add(context, NativeResources.Service, owner.value) : context),
    )
  })

  return Service.of({
    track: (execute, binding) => (input, context) =>
      Effect.gen(function* () {
        const invocation = yield* Effect.serviceOption(ToolInvocation.Service)
        if (
          invocation._tag === "None" ||
          !nativeExecutors.has(execute) ||
          invocation.value.context.sessionID !== context.sessionID ||
          invocation.value.context.messageID !== context.messageID ||
          invocation.value.context.id !== context.id
        )
          return yield* failure()
        const lifetime = yield* Effect.serviceOption(TrackingLifetime)
        const frozen = yield* binding(invocation.value.context).pipe(
          Effect.mapError(() => failure()),
          Effect.flatMap((value) => Schema.decodeUnknownEffect(Binding)(value)),
          Effect.mapError(() => failure()),
        )
        const delivered = yield* sessions.delivery(context.sessionID).pipe(Effect.mapError(() => failure()))
        if (
          delivered.epoch !== frozen.delivery.epoch ||
          delivered.generation !== frozen.delivery.generation ||
          (frozen.direct &&
            (delivered.epoch !== frozen.direct.epoch || delivered.direct.generation !== frozen.direct.generation)) ||
          retained.size >= Job.TRACKED_LIMIT
        )
          return yield* failure()
        const correlation = {
          parentSessionID: context.sessionID,
          messageID: context.messageID,
          toolCallID: context.id,
          requestID: frozen.requestID,
        }
        if (
          [...retained.values()].some(
            (claim) =>
              claim.correlation.requestID === correlation.requestID ||
              (claim.correlation.parentSessionID === correlation.parentSessionID &&
                claim.correlation.messageID === correlation.messageID &&
                claim.correlation.toolCallID === correlation.toolCallID),
          )
        )
          return yield* failure()
        const claim: ClaimState = {
          correlation,
          binding: structuredClone(frozen),
          available: lifetime._tag === "Some" ? lifetime.value.available : () => true,
          used: false,
          serving: [],
        }
        retained.set(key(correlation), claim)
        return yield* execute(input, invocation.value.context).pipe(
          Effect.provideService(Claim, claim),
          Effect.ensuring(
            Effect.sync(() => {
              if (!claim.job) {
                retained.delete(key(correlation))
                if (claim.childID) children.delete(claim.childID)
              }
            }),
          ),
        )
      }),
    prepare: (context, childID) =>
      Effect.gen(function* () {
        const optional = yield* Effect.serviceOption(Claim)
        if (optional._tag === "None") return undefined
        const claim = optional.value
        if (
          claim.used ||
          claim.correlation.parentSessionID !== context.sessionID ||
          claim.correlation.messageID !== context.messageID ||
          claim.correlation.toolCallID !== context.id
        )
          return yield* failure()
        if (
          childID &&
          (children.has(childID) ||
            (yield* executions.isActive(childID)) ||
            (yield* jobs.get(childID))?.status === "running")
        )
          return yield* failure()
        if (!executions.startOwned) return yield* failure()
        if (childID) {
          children.add(childID)
          claim.childID = childID
        }
        const markers = [
          key(claim.correlation),
          `request:${claim.correlation.requestID}`,
          JSON.stringify([context.sessionID, context.messageID, context.id]),
        ].map((value) => `mkchad.subagent/${createHash("sha256").update(value).digest("hex")}`)
        for (const marker of markers) if ((yield* kv.get(marker)) !== undefined) return yield* failure()
        const delivered = yield* sessions.delivery(context.sessionID).pipe(Effect.mapError(() => failure()))
        if (
          !claim.available() ||
          delivered.epoch !== claim.binding.delivery.epoch ||
          (claim.binding.direct
            ? delivered.epoch !== claim.binding.direct.epoch ||
              delivered.direct.generation !== claim.binding.direct.generation
            : delivered.generation !== claim.binding.delivery.generation)
        )
          return yield* failure()
        claim.used = true
        claim.newChild = childID === undefined
        for (const marker of markers) yield* kv.set(marker, true)
        return claim
      }).pipe(claims.withPermit, Effect.uninterruptible),
    bindChild: (claim, childID) =>
      Effect.gen(function* () {
        if (claim.childID !== childID) {
          if (children.has(childID)) return yield* failure()
          children.add(childID)
          claim.childID = childID
        }
        yield* bus.publish(SessionEvent.Tool.ChildLinked, {
          sessionID: Session.ID.make(claim.correlation.parentSessionID),
          assistantMessageID: SessionMessage.ID.make(claim.correlation.messageID),
          id: claim.correlation.toolCallID,
          childSessionID: childID,
        })
      }).pipe(Effect.uninterruptible),
    startTracked: (recovery, claim, inputID, admit) =>
      Effect.gen(function* () {
        const owner = yield* Effect.serviceOption(NativeResources.Service)
        const childID = recovery.childSessionID
        claim.reference = { ...claim.correlation, id: randomUUID(), childSessionID: childID, inputMessageID: inputID }
        children.add(childID)
        const started = yield* jobs
          .startTracked({
            id: childID,
            type: "subagent",
            title: recovery.description,
            metadata: {},
            recovery,
            run: Effect.gen(function* () {
              const assistants: Array<{ id: SessionMessage.ID; delivery: SubagentServing["delivery"] }> = []
              const admitted = yield* Deferred.make<void>()
              const scratchReady = claim.binding.child?.scratch ? yield* Deferred.make<void>() : undefined
              let accepted = false
              const collect = Effect.gen(function* () {
                const completed = yield* Effect.forEach(assistants, (item) =>
                  sessions.message({ sessionID: childID, messageID: item.id }).pipe(
                    Effect.map((message) =>
                      message?.type === "assistant" &&
                      message.time.completed !== undefined &&
                      message.error === undefined
                        ? { message, delivery: item.delivery }
                        : undefined,
                    ),
                    Effect.orDie,
                  ),
                )
                claim.serving = completed.flatMap((item) =>
                  item
                    ? [
                        {
                          assistantMessageID: item.message.id,
                          model: item.message.model,
                          variant:
                            item.message.model.variant === undefined
                              ? ("unverified" as const)
                              : ("host-observed" as const),
                          physicalProvider: "unverified" as const,
                          evidence: "native-assistant" as const,
                          delivery: item.delivery,
                        },
                      ]
                    : [],
                )
                return completed.filter((item) => item !== undefined).at(-1)?.message
              })
              yield* Effect.addFinalizer(() =>
                claim.drain
                  ? claim.drain.resources.pipe(
                      Effect.andThen(collect),
                      Effect.tap(() => Effect.sync(() => children.delete(childID))),
                    )
                  : Effect.sync(() => children.delete(childID)),
              )
              const owned = yield* executions.startOwned!(childID, (drain, generation) => {
                const resources = NativeResources.make(generation)
                const scratch = claim.binding.child?.scratch
                const acquire = scratch
                  ? environments
                      .scratch({
                        sessionID: childID,
                        parentID: recovery.parentSessionID,
                        directory: scratch.directory,
                        newChild: claim.newChild === true,
                        persistent: claim.binding.child?.environment,
                      })
                      .pipe(
                        Effect.tap((lease) =>
                          Effect.sync(() => {
                            claim.scratch = lease
                          }),
                        ),
                        Effect.asVoid,
                      )
                  : Effect.void
                return acquire.pipe(
                  Effect.andThen(Effect.addFinalizer(() => resources.await)),
                  Effect.andThen(scratchReady ? Deferred.succeed(scratchReady, undefined) : Effect.void),
                  Effect.andThen(Deferred.await(admitted)),
                  Effect.andThen(drain),
                  Effect.onExit((exit) => (Exit.isFailure(exit) ? Effect.sync(resources.stop) : Effect.void)),
                  Effect.provideService(NativeResources.Service, resources),
                  Effect.provideService(AssistantObservation.Service, {
                    started: (id) =>
                      sessions.delivery(childID).pipe(
                        Effect.orDie,
                        Effect.tap((delivery) =>
                          Effect.sync(() => {
                            accepted ||= delivery.batch.some((item) => item.messageID === inputID)
                            if (accepted)
                              assistants.push({
                                id,
                                delivery: { epoch: delivery.epoch, generation: delivery.generation },
                              })
                          }),
                        ),
                        Effect.asVoid,
                      ),
                  }),
                )
              })
              if (!owned) return yield* failure()
              claim.drain = owned
              if (scratchReady) yield* Deferred.await(scratchReady).pipe(Effect.raceFirst(owned.completion))
              yield* admit
              yield* Deferred.succeed(admitted, undefined)
              yield* owned.completion
              return SubagentCompletion.text(yield* collect)
            }).pipe(
              Effect.onExit((exit) =>
                Exit.isFailure(exit) && claim.drain ? claim.drain.interrupt.pipe(Effect.asVoid) : Effect.void,
              ),
              Effect.interruptible,
            ),
          })
          .pipe(
            Effect.setContext(
              owner._tag === "Some" ? Context.add(context, NativeResources.Service, owner.value) : context,
            ),
            Effect.mapError(() => failure()),
            Effect.tapError(() => Effect.sync(() => children.delete(childID))),
          )
        claim.job = started.execution
        claim.completion = started.completion
        return started.info
      }).pipe(Effect.uninterruptible),
    observe: (reference) => observe(lookup(reference)),
    reconcile: (correlation) =>
      observe(Schema.is(Correlation)(correlation) ? retained.get(key(correlation)) : undefined),
    retire: (reference) =>
      Effect.gen(function* () {
        const claim = lookup(reference)
        if (!claim?.job) return { state: claim ? ("unsettled" as const) : ("unknown" as const) }
        const result = yield* jobs.retireExecution(claim.job)
        if (result.state === "retired") retained.delete(key(claim.correlation))
        return result
      }).pipe(Effect.uninterruptible),
    start: (recovery: Recovery) =>
      Effect.gen(function* () {
        const owner = yield* Effect.serviceOption(NativeResources.Service)
        return yield* jobs
          .start({
            id: recovery.childSessionID,
            type: "subagent",
            title: recovery.description,
            metadata: {},
            recovery,
            run: Effect.gen(function* () {
              yield* sessions.resume(recovery.childSessionID)
              const messages = yield* sessions.messages({
                sessionID: recovery.childSessionID,
                order: "desc",
                limit: 20,
              })
              const assistant = messages.find(
                (message) =>
                  message.type === "assistant" && message.time.completed !== undefined && message.error === undefined,
              )
              return SubagentCompletion.text(assistant)
            }),
          })
          .pipe(
            Effect.setContext(
              owner._tag === "Some" ? Context.add(context, NativeResources.Service, owner.value) : context,
            ),
          )
      }),
    background: Effect.fn("SubagentJob.background")(function* (recovery: Recovery, generation?: string) {
      const info = yield* jobs.background(recovery.childSessionID, generation)
      if (info) yield* notify(recovery, info.started_at, generation, info.notificationID)
    }),
    notify,
  })
})

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer: Layer.effect(Service, make),
  deps: [Session.node, Job.node, SessionExecution.node, KV.node, SessionEnvironment.node, Bus.node],
})
