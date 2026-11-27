/** Guarded selected exact-Location reload; native global reload is independent compatibility behavior. */
export * as MkChadLocationReload from "./mkchad-location-reload.js"

import { and, eq, isNull } from "drizzle-orm"
import { Context, Effect, Fiber, Layer, Option, RcMap } from "effect"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Database } from "./database/database.js"
import { Form } from "./form.js"
import { LocationServiceMap } from "./location-service-map.js"
import { Permission } from "./permission.js"
import { Shell } from "./shell.js"
import { NotFoundError } from "./session/error.js"
import { MkChadAdmission } from "./session/mkchad-admission.js"
import { MkChadInspect } from "./session/mkchad-inspect.js"
import { SessionStore } from "./session/store.js"
import { SessionTable } from "./session/sql.js"

/** Reload one durable Session's exact expected Location. Missing Session fails natively. Under compatible Session/Location leases, drain earlier claims, refuse resident work/unknown observations and whole-owner interactions/Shells, then close the actual old native Scope and await replacement activation. History/baselines/placement and other Locations remain intact; no provider work or mutation retry is created. Observation is bounded to ten seconds (including admission drain). An interrupted/lost caller does not release a destructive transition's fence: the native service owner retains it until terminality, and timeout returns uncertain. Confirmed results follow synchronous admission restoration. */
export interface Interface {
  readonly reload: (
    input: MkChadControls.ReloadLocationInput,
  ) => Effect.Effect<MkChadControls.ReloadLocationResult, NotFoundError>
}

/** Process-global trusted-operator control; adds no authentication/permission policy. */
export class Service extends Context.Service<Service, Interface>()("@opencode/MkChadLocationReload") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const sessions = yield* SessionStore.Service
    const inspect = yield* MkChadInspect.Service
    const locations = yield* LocationServiceMap.Service
    const owner = yield* Effect.scope
    const admission = MkChadAdmission.make(db)
    const refused = (
      reason: "stale_context" | "blocked" | "control_in_progress",
    ): MkChadControls.ReloadLocationResult => ({ type: "refused", reason })
    return Service.of({
      reload: Effect.fn("MkChadLocationReload.reload")(function* (input) {
        const transition = admission
          .withSession(
            input.sessionID,
            Effect.gen(function* () {
              const selected = yield* sessions.get(input.sessionID)
              if (!selected) return yield* new NotFoundError({ sessionID: input.sessionID })
              const target = LocationServiceMap.canonical(selected.location)
              const expected = LocationServiceMap.canonical(input.expectedLocation)
              const matches = (location: typeof target) =>
                location.directory === target.directory && location.workspaceID === target.workspaceID
              if (!matches(expected)) return refused("stale_context")
              return yield* admission.withLocationReload(
                target,
                Effect.gen(function* () {
                  const current = yield* sessions.get(input.sessionID)
                  if (!current) return yield* new NotFoundError({ sessionID: input.sessionID })
                  if (!matches(LocationServiceMap.canonical(current.location))) return refused("stale_context")
                  const resident = yield* db
                    .select({ id: SessionTable.id })
                    .from(SessionTable)
                    .where(
                      and(
                        eq(SessionTable.directory, target.directory),
                        target.workspaceID === undefined
                          ? isNull(SessionTable.workspace_id)
                          : eq(SessionTable.workspace_id, target.workspaceID),
                      ),
                    )
                    .all()
                    .pipe(Effect.orDie)
                  for (const session of resident) {
                    const state = yield* inspect.inspect(session.id)
                    if (MkChadInspect.hasBlockers(state.control)) return refused("blocked")
                  }
                  const blocked = yield* Effect.scoped(
                    Effect.gen(function* () {
                      const context = yield* LocationServiceMap.contextEffectReadyOption(locations, target).pipe(
                        Effect.orDie,
                      )
                      if (Option.isNone(context)) return yield* RcMap.has(locations.rcMap, target)
                      const permission = Context.get(context.value, Permission.Service)
                      const forms = Context.get(context.value, Form.Service)
                      const shells = Context.get(context.value, Shell.Service)
                      return (
                        !permission.pendingCount ||
                        !shells.activeCountForControl ||
                        (yield* permission.pendingCount()) > 0 ||
                        (yield* forms.pendingCount()) > 0 ||
                        (yield* shells.activeCountForControl()) > 0
                      )
                    }),
                  )
                  if (blocked) return refused("blocked")
                  const latest = yield* sessions.get(input.sessionID)
                  if (!latest || !matches(LocationServiceMap.canonical(latest.location)))
                    return refused("stale_context")
                  return yield* LocationServiceMap.invalidateForControl(locations, target).pipe(
                    Effect.as({ type: "completed" as const }),
                    Effect.catchCause((cause) =>
                      Effect.logError("Selected Location reload recovery failed", cause).pipe(
                        Effect.as({ type: "recovery_failed" as const }),
                      ),
                    ),
                  )
                }),
              )
            }),
          )
          .pipe(Effect.catchTag("MkChadControls.InProgress", () => Effect.succeed(refused("control_in_progress"))))
        // The worker owns the fences, not its submitting request. A deadline or caller
        // disconnect cannot reopen admission while native finalizers/bootstrap run.
        const worker = yield* transition.pipe(Effect.forkIn(owner, { startImmediately: true }))
        const result = yield* Fiber.join(worker).pipe(Effect.timeoutOption("10 seconds"))
        return Option.isSome(result) ? result.value : { type: "uncertain" as const }
      }),
    })
  }),
)

/** Native global graph dependencies; acquiring this service performs no reload. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionStore.node, MkChadInspect.node, LocationServiceMap.node],
})
