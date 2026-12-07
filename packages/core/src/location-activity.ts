export * as LocationActivity from "./location-activity.js"

import { Clock, Context, Duration, Effect, Layer, RcMap, Schema } from "effect"
import { Bus } from "./bus.js"
import { Form } from "./form.js"
import { Location } from "./location.js"
import { LocationServiceMap } from "./location-service-map.js"
import { Permission } from "./permission.js"
import { SessionEvent } from "./session/event.js"
import { SessionExecution } from "./session/execution.js"
import { SessionSchema } from "./session/schema.js"
import { SessionStore } from "./session/store.js"
import { makeGlobalNode } from "@opencode/util/effect/app-node"

const isSessionEvent = Schema.is(SessionEvent.Durable)

/** Server-owned inactivity eviction; retains pending human interactions and their Session ancestors. */
export class Service extends Context.Service<Service, {}>()("@opencode/LocationActivity") {}

/**
 * Observe durable Session activity and interaction changes, then sweep cached Locations.
 * `options` overrides the default 60-minute inactivity window and one-minute sweep.
 * Pending Forms/permissions retain their native Location and ancestor Locations without
 * booting graphs; other expired executions are interrupted and settled before eviction.
 * Returns the scoped observer layer; worker failures are not retried. Disposing the
 * layer stops its subscription and sweep, not the retained interactions.
 */
export function layer(options: { readonly timeToLive?: Duration.Input; readonly sweepInterval?: Duration.Input } = {}) {
  return Layer.effect(
    Service,
    Effect.gen(function* () {
      const clock = yield* Clock.Clock
      const bus = yield* Bus.Service
      const locations = yield* LocationServiceMap.Service
      const execution = yield* SessionExecution.Service
      const sessions = yield* SessionStore.Service
      const timeToLive = Duration.toMillis(options.timeToLive ?? "60 minutes")
      const entries = new Map<string, { readonly ref: Location.Ref; expiresAt: number }>()
      const key = (ref: Location.Ref) => `${LocationServiceMap.canonical(ref).directory}\0${ref.workspaceID ?? ""}`
      const touch = (ref: Location.Ref) =>
        Effect.sync(() => {
          entries.set(key(ref), { ref, expiresAt: clock.currentTimeMillisUnsafe() + timeToLive })
        })

      const unsubscribe = yield* bus.listen((event) => {
        if (
          !isSessionEvent(event) &&
          event.type !== Form.Event.Created.type &&
          event.type !== Form.Event.Replied.type &&
          event.type !== Form.Event.Cancelled.type &&
          event.type !== Permission.Event.Asked.type &&
          event.type !== Permission.Event.Replied.type
        )
          return Effect.void
        const location = event.location
        if (!location) return Effect.void
        return RcMap.has(locations.rcMap, location).pipe(
          Effect.flatMap((active) => (active ? touch(location) : Effect.void)),
        )
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* Effect.gen(function* () {
        yield* Effect.sleep(options.sweepInterval ?? "1 minute")
        const refs = Array.from(yield* RcMap.keys(locations.rcMap))
        const cached = new Set(refs.map(key))
        yield* Effect.forEach(refs, (ref) => (entries.has(key(ref)) ? Effect.void : touch(ref)), { discard: true })
        for (const id of entries.keys()) {
          if (!cached.has(id)) entries.delete(id)
        }
        const now = clock.currentTimeMillisUnsafe()
        const expired = Array.from(entries.values()).filter((entry) => entry.expiresAt <= now)
        const retained = new Set<string>()
        const waiting = new Set<SessionSchema.ID>()
        for (const ref of refs) {
          yield* Effect.gen(function* () {
            const local = yield* LocationServiceMap.contextEffectReadyOption(locations, ref)
            if (local._tag === "None") {
              retained.add(key(ref))
              return
            }
            const forms = Context.get(local.value, Form.Service)
            const permission = Context.get(local.value, Permission.Service)
            const owners = [
              ...(yield* forms.list()).map((form) => form.sessionID),
              ...(yield* permission.list()).map((request) => request.sessionID),
            ]
            if (owners.length === 0) return
            retained.add(key(ref))
            for (const id of owners) if (Schema.is(SessionSchema.ID)(id)) waiting.add(id)
          }).pipe(Effect.scoped)
        }
        // A foreground parent's own graph can be quiet while a child in another
        // Location awaits input. Preserve the whole ancestor chain, not just the asker's graph.
        for (const id of waiting) {
          const session = yield* sessions.get(id)
          if (!session) continue
          retained.add(key(session.location))
          if (session.parentID) waiting.add(session.parentID)
        }
        yield* Effect.forEach(refs, (ref) => (retained.has(key(ref)) ? touch(ref) : Effect.void), { discard: true })
        if (expired.length === 0) return
        const active = yield* Effect.forEach(yield* execution.active, (sessionID) => sessions.get(sessionID))
        yield* Effect.forEach(
          expired,
          (entry) =>
            Effect.gen(function* () {
              if (retained.has(key(entry.ref))) return
              if ((entries.get(key(entry.ref))?.expiresAt ?? 0) > now) return
              const owners = active.flatMap((session) =>
                session && key(session.location) === key(entry.ref) ? [session] : [],
              )
              // Invalidation only detaches the cache entry; borrowers retain the old
              // graph. Stop its executions and settle tool cleanup before detaching it.
              yield* Effect.forEach(
                owners,
                (session) => execution.interrupt(session.id, { reason: "inactivity", awaitSettlement: true }),
                {
                  discard: true,
                  concurrency: "unbounded",
                },
              )
              const remaining = yield* Effect.forEach(yield* execution.active, (sessionID) => sessions.get(sessionID))
              // New work admitted during cleanup may now own the cached graph.
              if (remaining.some((session) => session && key(session.location) === key(entry.ref))) {
                yield* touch(entry.ref)
                return
              }
              entries.delete(key(entry.ref))
              yield* Effect.logInfo("location services evicted", {
                directory: entry.ref.directory,
                workspaceID: entry.ref.workspaceID,
              }).pipe(Effect.andThen(locations.invalidate(entry.ref)))
            }),
          { discard: true, concurrency: "unbounded" },
        )
      }).pipe(Effect.forever, Effect.forkScoped)

      return Service.of({})
    }),
  )
}

/** Global observer dependencies; interaction owners are borrowed only from already-ready Location graphs. */
export const node = makeGlobalNode({
  service: Service,
  layer: layer(),
  deps: [Bus.node, LocationServiceMap.node, SessionExecution.node, SessionStore.node],
})
