import { Context, Deferred, Effect, Exit, Layer, LayerMap, MutableHashMap, Option, RcMap } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Node } from "@opencode/util/effect/app-node"
import { AbsolutePath } from "@opencode/schema/schema"
import path from "path"
import { Location } from "./location.js"
import type { Instance } from "./instance.js"

export class Service extends Context.Service<
  Service,
  LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>
>()("@opencode/example/LocationServiceMap") {
  static get(ref: Location.Ref) {
    return Layer.unwrap(Effect.map(Service, (locations) => locations.get(ref)))
  }
}

export const node = LayerNode.unbound(Service, Node.tags.values.global)

/**
 * Borrow only an already-completed graph from the supplied native map for the
 * canonical Location ref in the caller's Scope. Missing, acquiring, or closed
 * entries return None without starting or awaiting a build. Completed native
 * build errors propagate.
 * The exact observed entry stays retained until the caller's Scope closes.
 */
export const contextEffectReadyOption = Effect.fn("LocationServiceMap.contextEffectReadyOption")(function* (
  locations: LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>,
  ref: Location.Ref,
) {
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const state = locations.rcMap.state
      if (state._tag === "Closed") return Effect.succeedNone
      const entry = Option.getOrUndefined(MutableHashMap.get(state.map, canonical(ref)))
      if (!entry || !Deferred.isDoneUnsafe(entry.deferred)) return Effect.succeedNone
      // Retain this ready entry, rather than relooking up a possibly acquiring replacement.
      entry.refCount++
      return Effect.addFinalizer(() => entry.finalizer).pipe(
        Effect.andThen(restore(Deferred.await(entry.deferred))),
        Effect.asSome,
      )
    }),
  )
})

export const reload = Effect.fn("LocationServiceMap.reload")(function* () {
  const locations = yield* Service
  const refs = Array.from(yield* RcMap.keys(locations.rcMap))
  yield* Effect.forEach(refs, (ref) => locations.invalidate(ref), {
    discard: true,
    concurrency: "unbounded",
  })
  // Boot every replacement now and let all builds settle even if one fails.
  const results = yield* Effect.forEach(
    refs,
    (ref) => Effect.scoped(locations.contextEffect(ref)).pipe(Effect.asVoid, Effect.exit),
    { concurrency: "unbounded" },
  )
  const failure = results.find(Exit.isFailure)
  if (failure) return yield* Effect.failCause(failure.cause)
  yield* Effect.logInfo("location services reloaded", { count: refs.length })
})

/** Normalize equivalent placements before they become resource-cache keys. */
export function canonical(ref: Location.Ref) {
  return Location.Ref.make({
    directory: AbsolutePath.make(process.platform === "win32" ? path.normalize(ref.directory) : ref.directory),
    workspaceID: ref.workspaceID,
  })
}

export * as LocationServiceMap from "./location-service-map.js"
