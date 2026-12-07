/** Scoped MkChad host operations; native execution remains owned by Core. */
export * as PluginMkChad from "./mkchad.js"

import type { MkChadDomain } from "@opencode/plugin/effect/mkchad"
import { Effect, Schema, Scope } from "effect"
import { Session } from "../session.js"
import { SubagentJob } from "../session/subagent-job.js"
import { SubagentCompletion } from "../session/subagent-completion.js"
import { Tool } from "../tool.js"
import type { PluginHooks } from "./hooks.js"

const EnvironmentInput = Schema.Struct({
  sessionID: Session.ID,
  variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

/** Compose host-local access from native owners. Session is required; optional subagents and hooks expose tracking/rule/scratch flags and projection respectively, absent otherwise. Native tracking validates/detaches bindings and owns execution; unsupported preparation fields refuse. Settled completed output is projected only from its retained exact assistant ID, never history scans; missing output fails. Environment writes replace the full detached snapshot, without acquiring leases or cleanup ownership. Malformed/unknown Session inputs fail. Bind activation lifetime separately with scoped(). */
export function make(
  sessions: Session.Interface,
  subagents?: SubagentJob.Interface,
  hooks?: PluginHooks.Interface,
): MkChadDomain {
  const output = Effect.fn("PluginMkChad.output")(function* (value: SubagentJob.Observation) {
    if (value.state !== "settled" || value.info?.status !== "completed") return value
    const serving = value.serving.at(-1)
    if (!serving) return { ...value, info: { ...value.info, output: undefined } }
    // Modern Jobs use an empty output sentinel. Resolve only the exact completed
    // assistant retained by the native drain, never a latest-message/history scan.
    const message = yield* sessions.message({
      sessionID: value.reference.childSessionID,
      messageID: serving.assistantMessageID,
    })
    if (message?.type !== "assistant" || message.time.completed === undefined || message.error)
      return yield* Effect.fail(new Error("Exact native assistant output is unavailable"))
    return { ...value, info: { ...value.info, output: SubagentCompletion.text(message) } }
  })
  return {
    ...(subagents
      ? ({
          subagentPermissions: true,
          subagentScratch: true,
          trackSubagent: (execute, binding) =>
            subagents.track(execute, (context) =>
              binding(context).pipe(
                Effect.flatMap((value) =>
                  Schema.decodeUnknownEffect(SubagentJob.Binding)(value, { onExcessProperty: "error" }),
                ),
                Effect.mapError((error) =>
                  error instanceof Tool.Error
                    ? error
                    : new Tool.Error({ message: "Invalid native subagent binding", error }),
                ),
              ),
            ),
          observeSubagent: (reference) =>
            Schema.decodeUnknownEffect(SubagentJob.Reference)(reference).pipe(
              Effect.flatMap(subagents.observe),
              Effect.flatMap(output),
            ),
          reconcileSubagent: (correlation) =>
            Schema.decodeUnknownEffect(SubagentJob.Correlation)(correlation).pipe(
              Effect.flatMap(subagents.reconcile),
              Effect.flatMap(output),
            ),
          retireSubagent: (reference) =>
            Schema.decodeUnknownEffect(SubagentJob.Reference)(reference).pipe(Effect.flatMap(subagents.retire)),
        } satisfies Partial<MkChadDomain>)
      : {}),
    ...(hooks
      ? ({
          projectText: (callback) =>
            hooks.register("session", "text.project", (event) => callback(event).pipe(Effect.orDie)),
        } satisfies Partial<MkChadDomain>)
      : {}),
    delivery: Effect.fn("PluginMkChad.delivery")(function* (input) {
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Struct({ sessionID: Session.ID }))(input)
      return yield* sessions.delivery(decoded.sessionID)
    }),
    environment: Effect.fn("PluginMkChad.environment")(function* (input) {
      const decoded = yield* Schema.decodeUnknownEffect(EnvironmentInput)(input)
      const variables = yield* sessions.environment(decoded)
      return variables === undefined
        ? Object.fromEntries(
            Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
          )
        : { ...variables }
    }),
  }
}

/** Bind a host domain to the caller's activation Scope. Finalization invalidates retained accessors without clearing delivery, environment or submission facts. Calls after unload fail; active calls preserve the supplied host's behavior. Returns the scoped domain and registers its invalidation finalizer. */
export const scoped = Effect.fn("PluginMkChad.scoped")(function* (host: MkChadDomain) {
  const scope = yield* Scope.Scope
  let active = true
  const unloaded = () => new Error("MkChad plugin host is unloaded")
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      active = false
    }),
  )
  return {
    ...(host.subagentPermissions === true ? { subagentPermissions: true } : {}),
    ...(host.subagentScratch === true ? { subagentScratch: true } : {}),
    ...(host.projectText
      ? ({
          projectText: (callback) =>
            Effect.gen(function* () {
              if (!active) return yield* Effect.fail(unloaded())
              const project = host.projectText
              if (!project) return yield* Effect.fail(unloaded())
              const registration = yield* project((event) =>
                Effect.gen(function* () {
                  if (!active) return yield* Effect.fail(unloaded())
                  const draft = structuredClone(event)
                  const sources = draft.sources.slice()
                  yield* callback(draft)
                  if (!active) return yield* Effect.fail(unloaded())
                  event.sources.forEach((entry, index) => {
                    entry.text = sources[index].text
                  })
                }),
              )
              yield* Scope.addFinalizer(scope, registration.dispose)
              if (!active) {
                yield* registration.dispose
                return yield* Effect.fail(unloaded())
              }
              return registration
            }).pipe(Effect.uninterruptible),
        } satisfies Partial<MkChadDomain>)
      : {}),
    ...(host.trackSubagent
      ? ({
          trackSubagent: (execute, binding) => {
            const track = host.trackSubagent
            if (!track) return () => Effect.fail(new Tool.Error({ message: unloaded().message }))
            const tracked = track(execute, (context) =>
              binding(context).pipe(
                Effect.flatMap((value) =>
                  active ? Effect.succeed(value) : Effect.fail(new Tool.Error({ message: unloaded().message })),
                ),
              ),
            )
            return (input, context) =>
              Effect.suspend(() =>
                active
                  ? tracked(input, context).pipe(
                      Effect.provideService(SubagentJob.TrackingLifetime, { available: () => active }),
                    )
                  : Effect.fail(new Tool.Error({ message: unloaded().message })),
              )
          },
        } satisfies Partial<MkChadDomain>)
      : {}),
    ...(host.observeSubagent
      ? ({
          observeSubagent: (reference) =>
            Effect.suspend(() =>
              active && host.observeSubagent ? host.observeSubagent(reference) : Effect.fail(unloaded()),
            ),
        } satisfies Partial<MkChadDomain>)
      : {}),
    ...(host.reconcileSubagent
      ? ({
          reconcileSubagent: (correlation) =>
            Effect.suspend(() =>
              active && host.reconcileSubagent ? host.reconcileSubagent(correlation) : Effect.fail(unloaded()),
            ),
        } satisfies Partial<MkChadDomain>)
      : {}),
    ...(host.retireSubagent
      ? ({
          retireSubagent: (reference) =>
            Effect.suspend(() =>
              active && host.retireSubagent ? host.retireSubagent(reference) : Effect.fail(unloaded()),
            ),
        } satisfies Partial<MkChadDomain>)
      : {}),
    delivery: (input) =>
      Effect.suspend(() => (active ? host.delivery(input) : Effect.fail(new Error("MkChad plugin host is unloaded")))),
    environment: (input) =>
      Effect.suspend(() =>
        active ? host.environment(input) : Effect.fail(new Error("MkChad plugin host is unloaded")),
      ),
  } satisfies MkChadDomain
})
