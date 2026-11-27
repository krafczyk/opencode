import { Context, Deferred, Effect, Exit, Layer, LayerMap, MutableHashMap, Option, RcMap, Scope } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Node } from "@opencode/util/effect/app-node"
import { AbsolutePath } from "@opencode/schema/schema"
import path from "path"
import { Location } from "./location.js"
import type { Instance } from "./instance.js"
import { Plugin } from "./plugin/service.js"

export class Service extends Context.Service<
  Service,
  LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>
>()("@opencode/example/LocationServiceMap") {
  static get(ref: Location.Ref) {
    return Layer.unwrap(Effect.map(Service, (locations) => locations.get(ref)))
  }
}

export const node = LayerNode.unbound(Service, Node.tags.values.global)

const controlGates = new WeakMap<object, MutableHashMap.MutableHashMap<Location.Ref, Deferred.Deferred<void>>>()
const UnguardedReload = Context.Reference("@opencode/LocationServiceMap/UnguardedReload", { defaultValue: () => false })

/**
 * Order a native map acquisition against an active U35 transition for this exact
 * canonical ref. Waiting is interruptible and starts no lookup. Outside U35 this
 * delegates unchanged; native unguarded global reload explicitly bypasses it.
 * The supplied acquisition retains its native value, errors and Scope ownership.
 */
export function withControlAcquisition<A, E, R>(
  locations: LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>,
  ref: Location.Ref,
  acquisition: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
  return Effect.flatMap(UnguardedReload, (unguarded) =>
    Effect.suspend(() => {
      // Consume the global caller's bypass before a lookup captures its Context.
      if (unguarded) return acquisition.pipe(Effect.provideService(UnguardedReload, false))
      const gates = controlGates.get(locations.rcMap)
      const waiting = gates && Option.getOrUndefined(MutableHashMap.get(gates, canonical(ref)))
      return waiting
        ? Deferred.await(waiting).pipe(Effect.andThen(withControlAcquisition(locations, ref, acquisition)))
        : acquisition
    }),
  )
}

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

/**
 * Native unguarded all-Location reload. Invalidate cached refs and await every
 * replacement build, propagating the first build failure Cause. Existing native
 * borrowed-owner/shutdown semantics apply; this does not acquire U35 ownership.
 */
export const reload = Effect.fn("LocationServiceMap.reload")(
  function* () {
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
  },
  Effect.provideService(UnguardedReload, true),
)

/**
 * U35 lifecycle transition under the caller's exact-Location admission fence.
 * Gate ordinary exact-ref acquisitions and pin the ready native entry before
 * detaching routing, so departing borrowers cannot start the first Scope.close.
 * Retire that captured Shell owner before disposal so delayed native preparation
 * refuses final spawn admission even after this transition restores admission.
 * Await that actual close (including its failure) before releasing the pin.
 * Only after successful closure acquire the replacement and await native plugin
 * activation. Missing entries bootstrap once; acquiring entries are not eligible.
 * Native disposal/bootstrap failures propagate, including defects. The caller owns
 * bounded observation and must retain its fence while this transition is unsettled.
 * This does not change the separately named, unguarded all-Location reload.
 */
export const invalidateForControl = Effect.fn("LocationServiceMap.invalidateForControl")(function* (
  locations: LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>,
  ref: Location.Ref,
) {
  yield* Effect.acquireUseRelease(
    Effect.gen(function* () {
      const state = locations.rcMap.state
      if (state._tag === "Closed") return yield* Effect.die("Location owner closed")
      const key = canonical(ref)
      const entry = Option.getOrUndefined(MutableHashMap.get(state.map, key))
      if (entry && !Deferred.isDoneUnsafe(entry.deferred)) return yield* Effect.die("Location owner still acquiring")
      const gates = controlGates.get(locations.rcMap) ?? MutableHashMap.empty<Location.Ref, Deferred.Deferred<void>>()
      controlGates.set(locations.rcMap, gates)
      if (MutableHashMap.has(gates, key)) return yield* Effect.die("Location transition already owned")
      const gate = Deferred.makeUnsafe<void>()
      MutableHashMap.set(gates, key, gate)
      if (entry) entry.refCount++
      return { entry, gates, key, gate }
    }),
    ({ entry, key }) =>
      Effect.gen(function* () {
        if (entry) {
          const { Shell } = yield* Effect.promise(() => import("./shell.js"))
          const context = yield* Deferred.await(entry.deferred)
          yield* Context.get(context, Shell.Service).retireForControl?.() ?? Effect.void
        }
        yield* locations.invalidate(ref)
        if (entry) yield* Scope.close(entry.scope, Exit.void)
        yield* Effect.scoped(
          RcMap.get(locations.rcMap, key).pipe(
            Effect.flatMap((context) => Context.get(context, Plugin.Service).awaitActivation),
          ),
        )
      }),
    ({ entry, gates, key, gate }) =>
      (entry?.finalizer ?? Effect.void).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            MutableHashMap.remove(gates, key)
            Deferred.doneUnsafe(gate, Exit.void)
          }),
        ),
      ),
  )
})

/** Normalize equivalent placements before they become resource-cache keys. */
export function canonical(ref: Location.Ref) {
  return Location.Ref.make({
    directory: AbsolutePath.make(process.platform === "win32" ? path.normalize(ref.directory) : ref.directory),
    workspaceID: ref.workspaceID,
  })
}

export * as LocationServiceMap from "./location-service-map.js"
