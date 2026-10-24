/** Process-local Session environment snapshots and exact-scope temporary-key leases. Persistent replacement remains unchanged; scratch restoration precedes execution-owner release and preserves unrelated concurrent updates. */
export * as SessionEnvironment from "./environment.js"

import { Context, Effect, Layer, Scope } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { SessionSchema } from "./schema.js"

/** Complete defined environment string map. Undefined snapshots retain host inheritance. */
export type Variables = Readonly<Record<string, string>>

/** Native scratch lease state. Released means no effective temporary key aliases its directory; retained never authorizes consumer deletion. */
export interface ScratchLease {
  readonly state: Effect.Effect<"active" | "released" | "retained">
}

export interface Interface {
  /** Read the current process-local snapshot for a Session ID, or undefined for ambient inheritance; no mutation or work. */
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<Variables | undefined>
  /** Replace the complete process-local snapshot with a detached string map. Existing scratch scopes restore only their still-owned temp keys; unrelated or newer explicit values survive. */
  readonly set: (sessionID: SessionSchema.ID, variables: Variables) => Effect.Effect<void>
  /** Erase the snapshot, restoring ambient inheritance. A later scratch finalizer cannot recreate a cleared snapshot. */
  readonly clear: (sessionID: SessionSchema.ID) => Effect.Effect<void>
  /** Acquire TMPDIR/TMP/TEMP for one Session in the caller's exact Scope. New children inherit effective parent variables but restore unscoped parent temp values unless persistent overrides were explicit. Existing children keep their own baseline. Same-child overlapping leases defect before mutation. Scope closure restores only still-owned keys atomically, without overwriting unrelated changes, and reports retained if an effective temp key still aliases directory. No filesystem allocation/deletion, admission or execution occurs. */
  readonly scratch: (input: {
    readonly sessionID: SessionSchema.ID
    readonly parentID: SessionSchema.ID
    readonly directory: string
    readonly newChild: boolean
    readonly persistent?: Variables
  }) => Effect.Effect<ScratchLease, never, Scope.Scope>
}

/** Global process-local environment owner. Snapshots survive plugin unload; exact native scopes own temporary overlays, never serialized model data. */
export class Service extends Context.Service<Service, Interface>()("@opencode/SessionEnvironment") {}

const layer = Layer.sync(Service, () => {
  const environments = new Map<SessionSchema.ID, Variables>()
  const keys = ["TMPDIR", "TMP", "TEMP"] as const
  const leases = new Map<SessionSchema.ID, { directory: string; previous: Record<string, string | undefined> }>()
  const ambient = () => Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))

  return Service.of({
    get: (sessionID) => Effect.sync(() => environments.get(sessionID)),
    set: (sessionID, variables) =>
      Effect.sync(() => {
        environments.set(sessionID, { ...variables })
      }),
    clear: (sessionID) =>
      Effect.sync(() => {
        environments.delete(sessionID)
      }),
    scratch: Effect.fn("SessionEnvironment.scratch")(function* (input: Parameters<Interface["scratch"]>[0]) {
      if (leases.has(input.sessionID)) return yield* Effect.die(new Error("Session scratch environment is already leased"))
      const parent = environments.get(input.parentID) ?? ambient()
      const current = environments.get(input.sessionID) ?? (input.newChild ? parent : ambient())
      const ancestor = input.newChild ? leases.get(input.parentID) : undefined
      const previous = Object.fromEntries(keys.map((key) => [key,
        input.newChild && input.persistent?.[key] !== undefined ? input.persistent[key]
          : ancestor && parent[key] === ancestor.directory ? ancestor.previous[key] : current[key],
      ]))
      const lease = { directory: input.directory, previous }
      let state: "active" | "released" | "retained" = "active"
      leases.set(input.sessionID, lease)
      environments.set(input.sessionID, { ...current, TMPDIR: input.directory, TMP: input.directory, TEMP: input.directory })
      yield* Effect.addFinalizer(() => Effect.sync(() => {
        const latest = environments.get(input.sessionID)
        if (latest !== undefined) {
          const restored = { ...latest }
          for (const key of keys) {
            if (restored[key] !== input.directory) continue
            if (previous[key] === undefined) delete restored[key]
            else restored[key] = previous[key]
          }
          environments.set(input.sessionID, restored)
        }
        leases.delete(input.sessionID)
        const effective = environments.get(input.sessionID) ?? ambient()
        state = keys.some((key) => effective[key] === input.directory) ? "retained" : "released"
      }))
      return { state: Effect.sync(() => state) }
    }, Effect.uninterruptible),
  })
})

export const node = makeGlobalNode({ service: Service, layer, deps: [] })
