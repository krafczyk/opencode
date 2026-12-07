/** Host-local exact-attempt resource gates, carried through native execution rather than IDs or model data. */
export * as NativeResources from "./native-resources.js"

import { Context, Effect } from "effect"

/** Native producers retain their actual closure Effects before launching independent work. Gates must fail when closure is unproven; visible completion is insufficient. This service carries no executor, permissions, or filesystem cleanup authority. */
export interface Owner {
  /** Exact root drain UUID, supplied by its native owner. Descendant drains inherit this owner without replacing their own UUIDs. */
  readonly generation: string
  /** Retain a producer-owned successful closure gate before returning independent native work. The Effect observes closure only, never initiates it. */
  readonly retain: (closed: Effect.Effect<void>) => void
  /** Await retained closures, including gates added by native notifications/descendants during the wait. Original failure propagates and leaves retention unproven. */
  readonly await: Effect.Effect<void>
  /** Whether the root attempt failed or was interrupted; only its automatic continuation wakes are suppressed. */
  readonly stopped: () => boolean
  /** Mark root failure/interruption. Does not cancel native processes, clear gates, or authorize cleanup. */
  readonly stop: () => void
}

/** Optional in-process execution ownership. Ordinary native work has no owner and keeps its existing lifetime. */
export class Service extends Context.Service<Service, Owner>()("@opencode/NativeResources") {}

/** Make one exact drain's closure-gate set from its native UUID. Returns an in-process Owner; await drains newly retained descendant gates too. Failed gates preserve failure and cannot grant settlement. No work, global registration, or cleanup is started by constructing or awaiting it. */
export function make(generation: string): Owner {
  const gates: Effect.Effect<void>[] = []
  let stopped = false
  const wait: Effect.Effect<void> = Effect.suspend(() => {
    const gate = gates[0]
    if (!gate) return Effect.void
    return gate.pipe(Effect.andThen(Effect.sync(() => gates.shift())), Effect.andThen(wait))
  })
  return {
    generation,
    retain: (closed) => gates.push(closed),
    await: wait,
    stopped: () => stopped,
    stop: () => {
      stopped = true
    },
  }
}
