/** Scoped MkChad host operations; native execution remains owned by Core. */
export * as PluginMkChad from "./mkchad.js"

import type { MkChadDomain } from "@opencode/plugin/effect/mkchad"
import { Effect, Schema } from "effect"
import { Session } from "../session.js"

const EnvironmentInput = Schema.Struct({
  sessionID: Session.ID,
  variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

/** Compose detached delivery and environment accessors from the native Session service. Inputs are validated once; malformed/unknown Sessions fail. Environment writes replace the full local snapshot; absent snapshots fall back to defined host values, matching native Shell behavior. Snapshot writes do not acquire scratch leases or prove resource closure; native exact-Scope leases restore only still-owned temporary keys. Does not admit, execute, resume, persist or clean up work. Activation lifetime is bound separately by scoped(). */
export function make(sessions: Session.Interface): MkChadDomain {
  return {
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
  let active = true
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      active = false
    }),
  )
  return {
    delivery: (input) =>
      Effect.suspend(() => (active ? host.delivery(input) : Effect.fail(new Error("MkChad plugin host is unloaded")))),
    environment: (input) =>
      Effect.suspend(() =>
        active ? host.environment(input) : Effect.fail(new Error("MkChad plugin host is unloaded")),
      ),
  } satisfies MkChadDomain
})
