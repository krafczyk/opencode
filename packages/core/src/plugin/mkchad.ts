/** Scoped MkChad host operations and observable native child-rule support; native validation, authorization and execution remain owned by Core. Unload invalidates operations without clearing consumed facts. */
export * as PluginMkChad from "./mkchad.js"

import type { MkChadDomain } from "@opencode/plugin/effect/mkchad"
import { Effect, Schema, Scope } from "effect"
import { Session } from "../session.js"
import { SubagentJob } from "../session/subagent-job.js"
import { Tool } from "../tool.js"
import type { PluginHooks } from "./hooks.js"

const EnvironmentInput = Schema.Struct({
  sessionID: Session.ID,
  variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

/**
 * Create environment, accepted-delivery and correlated execution accessors from the native Session
 * service. Delivery reads validate Session identity and return detached ordered
 * facts; no work is admitted or resumed. Both accessors fail on malformed or
 * unknown Sessions and are bound to activation lifetime by scoped().
 * Reads return detached effective local environment maps. Writes replace
 * the full session snapshot only after schema validation and session lookup.
 * Unknown sessions and malformed input fail; no work is scheduled, persisted or
 * resumed. Host ambient values are used only when the
 * session has no snapshot, matching local Shell.create's native replacement rule.
 * `subagents` is the optional process-global native owner: tracked wrapping/reads
 * fail when unavailable (durable-only embedders), never fabricate receipts. Its
 * supplied executor is wrapped inside the existing registry, and observations
 * perform no wakeup/provider work. Returned accessors acquire no resource scope.
 * `hooks`, when supplied, exposes pre-flattening projectText registration through
 * the existing Session registry. Callback errors become derivation defects;
 * registration owns no authority, provider work or persistent input mutation.
 * Omission leaves the optional capability absent.
 * The readonly subagentPermissions/subagentScratch flags are true only when
 * `subagents` is supplied. They advertise validated child rules and exact native
 * scoped-temp restoration/retained proof, not dispatch or deletion authority.
 * They are not wire/version capabilities; durable-only hosts leave them absent.
 */
export function make(
  sessions: Session.Interface,
  subagents?: SubagentJob.Interface,
  hooks?: PluginHooks.Interface,
): MkChadDomain {
  return {
    ...(subagents ? { subagentPermissions: true as const } : {}),
    ...(subagents ? { subagentScratch: true as const } : {}),
    ...(hooks
      ? {
          projectText: (callback) =>
            hooks.register("session", "text.project", (event) => callback(event).pipe(Effect.orDie)),
        }
      : {}),
    trackSubagent: (execute, binding) =>
      subagents
        ? subagents.track(execute, binding)
        : () => Effect.fail(new Tool.Error({ message: "Native Subagent owner is unavailable" })),
    observeSubagent: (reference) =>
      subagents ? subagents.observe(reference) : Effect.fail(new Error("Native Subagent owner is unavailable")),
    reconcileSubagent: (correlation) =>
      subagents ? subagents.reconcile(correlation) : Effect.fail(new Error("Native Subagent owner is unavailable")),
    retireSubagent: (reference) =>
      subagents ? subagents.retire(reference) : Effect.fail(new Error("Native Subagent owner is unavailable")),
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
  } satisfies MkChadDomain
}

/**
 * Bind a host domain to one plugin activation's Scope. Closing that activation
 * invalidates retained accessors and unclaimed wrappers/binding callbacks without clearing environment, delivery or strict
 * submission facts. Calls
 * after unload fail; successful calls retain the supplied domain's behavior.
 * Returns a scoped MkChadDomain and registers its invalidation finalizer.
 * Claimed executions and retained receipts remain native-owner resources; a new
 * activation may reconcile them read-only without recovering dispatch authority.
 * Projection registration is disposed by either the caller or activation Scope,
 * or explicit disposal, using the same idempotent registration. Registration that
 * finishes after activation closure is disposed and fails. Each callback receives
 * a detached text-only draft; completion after unload fails before copying edits
 * into the hook chain. Absent host capabilities remain absent.
 * Optional readonly child-rule and scoped-scratch flags are forwarded only when
 * true; reading them performs no work and cannot bypass activation invalidation.
 */
export const scoped = Effect.fn("PluginMkChad.scoped")(function* (host: MkChadDomain) {
  const activationScope = yield* Scope.Scope
  let active = true
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      active = false
    }),
  )
  return {
    ...(host.subagentPermissions === true ? { subagentPermissions: true as const } : {}),
    ...(host.subagentScratch === true ? { subagentScratch: true as const } : {}),
    ...(host.projectText
      ? {
          projectText: (callback) =>
            Effect.gen(function* () {
              if (!active) return yield* Effect.fail(new Error("MkChad plugin host is unloaded"))
              // Registering and attaching activation cleanup form one uninterruptible handoff.
              const registration = yield* host.projectText!((event) =>
                Effect.gen(function* () {
                  if (!active) return yield* Effect.fail(new Error("MkChad plugin host is unloaded"))
                  const entries = event.sources.map((entry) => ({
                    entry,
                    draft: { source: { ...entry.source }, text: entry.text },
                  }))
                  yield* callback({
                    sessionID: event.sessionID,
                    kind: event.kind,
                    sources: entries.map((entry) => entry.draft),
                  })
                  if (!active) return yield* Effect.fail(new Error("MkChad plugin host is unloaded"))
                  entries.forEach(({ entry, draft }) => {
                    entry.text = draft.text
                  })
                }),
              )
              yield* Scope.addFinalizer(activationScope, registration.dispose)
              if (!active) {
                yield* registration.dispose
                return yield* Effect.fail(new Error("MkChad plugin host is unloaded"))
              }
              return registration
            }).pipe(Effect.uninterruptible),
        }
      : {}),
    trackSubagent: (execute, binding) => {
      const tracked = host.trackSubagent(execute, (context) =>
        binding(context).pipe(
          Effect.flatMap((value) =>
            active ? Effect.succeed(value) : Effect.fail(new Error("MkChad plugin host is unloaded")),
          ),
        ),
      )
      return (input, context) =>
        Effect.suspend(() =>
          active
            ? tracked(input, context).pipe(
                Effect.provideService(SubagentJob.TrackingLifetime, { available: () => active }),
              )
            : Effect.fail(new Tool.Error({ message: "MkChad plugin host is unloaded" })),
        )
    },
    observeSubagent: (reference) =>
      Effect.suspend(() =>
        active ? host.observeSubagent(reference) : Effect.fail(new Error("MkChad plugin host is unloaded")),
      ),
    reconcileSubagent: (correlation) =>
      Effect.suspend(() =>
        active ? host.reconcileSubagent(correlation) : Effect.fail(new Error("MkChad plugin host is unloaded")),
      ),
    retireSubagent: (reference) =>
      Effect.suspend(() =>
        active ? host.retireSubagent(reference) : Effect.fail(new Error("MkChad plugin host is unloaded")),
      ),
    delivery: (input) =>
      Effect.suspend(() => (active ? host.delivery(input) : Effect.fail(new Error("MkChad plugin host is unloaded")))),
    environment: (input) =>
      Effect.suspend(() =>
        active ? host.environment(input) : Effect.fail(new Error("MkChad plugin host is unloaded")),
      ),
  } satisfies MkChadDomain
})
