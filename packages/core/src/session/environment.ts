/** Process-local Session snapshots and exact native-Scope temporary overlays. No filesystem allocation/deletion or process.env mutation. */
export * as SessionEnvironment from "./environment.js"

import { Context, Effect, Exit, Layer, Scope } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { SessionSchema } from "./schema.js"
import { NativeResources } from "./native-resources.js"

/** Complete defined shell-variable snapshot; absence means ambient inheritance. */
export type Variables = Readonly<Record<string, string>>

/** Exact overlay fact. Only released proves that this overlay no longer aliases its directory; retained never authorizes deletion. */
export interface ScratchLease {
  readonly state: Effect.Effect<"active" | "released" | "retained">
}

/** Host-local snapshot owner. Persistent replacement is independent of exact native resource closure. */
export interface Interface {
  /** Read the observational current snapshot, including active/retained overlays, without starting work. Undefined retains ambient inheritance; this is not an execution view or cleanup proof. */
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<Variables | undefined>
  /** Read a Session's local Shell environment in the executing caller's context. Only the matching optional NativeResources generation sees leased temporary keys; other callers receive their unscoped baseline, preserving unrelated/current explicit values. Undefined still means ambient inheritance, including explicit clearing. Never mutates snapshots, closes resources or changes lease/cleanup facts; retained persistent aliases remain aliases. No typed failures. */
  readonly getForExecution: (sessionID: SessionSchema.ID) => Effect.Effect<Variables | undefined>
  /** Replace the complete snapshot with a detached map. Scratch finalizers preserve unrelated/newer explicit values. */
  readonly set: (sessionID: SessionSchema.ID, variables: Variables) => Effect.Effect<void>
  /** Merge a trusted overlay into a new child's inherited parent snapshot, or a continuation's own snapshot, falling back to defined ambient values. Detaches maps and never mutates parent/global state. New-child leased temporary keys retain their unscoped baseline; exact native preparation separately inherits scratch. No I/O or typed failure. */
  readonly overlay: (input: {
    readonly sessionID: SessionSchema.ID
    readonly parentID: SessionSchema.ID
    readonly newChild: boolean
    readonly variables: Variables
  }) => Effect.Effect<void>
  /** Remove a snapshot. A scratch finalizer never recreates an explicitly cleared snapshot. */
  readonly clear: (sessionID: SessionSchema.ID) => Effect.Effect<void>
  /** Read the exact native generation retaining this Session's temporary keys, including failed closure. Used only to refuse incompatible native child dispatch; it grants no execution/cleanup authority. */
  readonly scratchGeneration: (sessionID: SessionSchema.ID) => Effect.Effect<string | undefined>
  /** Acquire TMPDIR/TMP/TEMP in the exact child Scope before admission. New children inherit the parent's effective snapshot but restore its unscoped temp values; continuations use their own snapshot or ambient values. Overlapping leases defect before mutation. Finalization awaits the exact native closure gate, restoring only owned keys on success; failed/interrupted closure retains overlays and facts. No directory I/O occurs. */
  readonly scratch: (input: {
    readonly sessionID: SessionSchema.ID
    readonly parentID: SessionSchema.ID
    readonly newChild: boolean
    readonly directory: string
    readonly generation: string
    readonly closed: Effect.Effect<void>
  }) => Effect.Effect<ScratchLease, never, Scope.Scope>
  /** Apply only a live parent's scratch temp keys to a new ordinary descendant, fenced by its inherited native generation. Existing persistent variables remain independent. Restoration belongs to the root's exact closure, including this descendant; absent/mismatched ownership does nothing. Overlapping overlays defect rather than overwrite. */
  readonly inheritScratch: (input: {
    readonly sessionID: SessionSchema.ID
    readonly parentID: SessionSchema.ID
    readonly generation: string
  }) => Effect.Effect<void>
}

/** Global snapshot and temporary-key owner; plugin unload does not clear native facts. */
export class Service extends Context.Service<Service, Interface>()("@opencode/SessionEnvironment") {}

const layer = Layer.sync(Service, () => {
  const environments = new Map<SessionSchema.ID, Variables>()
  const keys = ["TMPDIR", "TMP", "TEMP"] as const
  type Overlay = { sessionID: SessionSchema.ID; previous: Record<string, string | undefined> }
  type Lease = { directory: string; generation: string; overlays: Overlay[] }
  const leases = new Map<SessionSchema.ID, Lease>()
  const ambient = () =>
    Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  const apply = (lease: Lease, sessionID: SessionSchema.ID, current: Variables, previous: Overlay["previous"]) => {
    if (leases.has(sessionID)) throw new Error("Session scratch environment is already leased")
    leases.set(sessionID, lease)
    lease.overlays.push({ sessionID, previous })
    environments.set(sessionID, { ...current, TMPDIR: lease.directory, TMP: lease.directory, TEMP: lease.directory })
  }
  const restoreTemporaryKeys = (current: Variables, lease: Lease, previous: Overlay["previous"]) => {
    const restored = { ...current }
    for (const key of keys) {
      if (restored[key] !== lease.directory) continue
      if (previous[key] === undefined) delete restored[key]
      else restored[key] = previous[key]
    }
    return restored
  }

  return Service.of({
    get: (sessionID) => Effect.sync(() => environments.get(sessionID)),
    getForExecution: Effect.fn("SessionEnvironment.getForExecution")(function* (sessionID) {
      const owner = yield* Effect.serviceOption(NativeResources.Service)
      const current = environments.get(sessionID)
      const lease = leases.get(sessionID)
      if (!current || !lease || (owner._tag === "Some" && owner.value.generation === lease.generation)) return current
      const overlay = lease.overlays.find((overlay) => overlay.sessionID === sessionID)
      return overlay ? restoreTemporaryKeys(current, lease, overlay.previous) : current
    }),
    set: (sessionID, variables) =>
      Effect.sync(() => {
        environments.set(sessionID, { ...variables })
      }),
    overlay: (input) =>
      Effect.sync(() => {
        const source = input.newChild ? input.parentID : input.sessionID
        const current = environments.get(source) ?? ambient()
        const lease = input.newChild ? leases.get(source) : undefined
        const baseline = lease?.overlays.find((overlay) => overlay.sessionID === source)
        environments.set(input.sessionID, {
          ...(lease && baseline ? restoreTemporaryKeys(current, lease, baseline.previous) : current),
          ...input.variables,
        })
      }),
    clear: (sessionID) =>
      Effect.sync(() => {
        environments.delete(sessionID)
      }),
    scratchGeneration: (sessionID) => Effect.sync(() => leases.get(sessionID)?.generation),
    scratch: Effect.fn("SessionEnvironment.scratch")(function* (input) {
      const parent = environments.get(input.parentID) ?? ambient()
      const current = environments.get(input.sessionID) ?? (input.newChild ? parent : ambient())
      const ancestor = input.newChild ? leases.get(input.parentID) : undefined
      const baseline = ancestor?.overlays.find((overlay) => overlay.sessionID === input.parentID)?.previous
      const previous = Object.fromEntries(
        keys.map((key) => [key, ancestor && parent[key] === ancestor.directory ? baseline?.[key] : current[key]]),
      )
      const lease: Lease = { directory: input.directory, generation: input.generation, overlays: [] }
      let state: "active" | "released" | "retained" = "active"
      apply(lease, input.sessionID, current, previous)
      yield* Effect.addFinalizer(() =>
        input.closed.pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (Exit.isFailure(exit)) {
                state = "retained"
                return
              }
              for (const overlay of lease.overlays) {
                const latest = environments.get(overlay.sessionID)
                if (latest !== undefined) {
                  environments.set(overlay.sessionID, restoreTemporaryKeys(latest, lease, overlay.previous))
                }
                leases.delete(overlay.sessionID)
              }
              state = lease.overlays.some((overlay) =>
                keys.some((key) => (environments.get(overlay.sessionID) ?? ambient())[key] === lease.directory),
              )
                ? "retained"
                : "released"
            }),
          ),
        ),
      )
      return { state: Effect.sync(() => state) }
    }, Effect.uninterruptible),
    inheritScratch: (input) =>
      Effect.sync(() => {
        const lease = leases.get(input.parentID)
        if (!lease || lease.generation !== input.generation) return
        const current = environments.get(input.sessionID) ?? ambient()
        apply(lease, input.sessionID, current, Object.fromEntries(keys.map((key) => [key, current[key]])))
      }),
  })
})

/** Provide one process-local owner; rebuilding a host never reconstructs old cleanup proof. */
export const node = makeGlobalNode({ service: Service, layer, deps: [] })
