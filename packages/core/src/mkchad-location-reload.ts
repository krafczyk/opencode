/** Guarded exact-Location Scope replacement; native global reload remains separate. */
export * as MkChadLocationReload from "./mkchad-location-reload.js"

import { and, eq, isNull, or } from "drizzle-orm"
import { Context, Effect, Fiber, Layer, Option } from "effect"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Database } from "./database/database.js"
import { Form } from "./form.js"
import { Job } from "./job.js"
import { JobTable } from "./job/sql.js"
import { LocationServiceMap } from "./location-service-map.js"
import { Permission } from "./permission.js"
import { Shell } from "./shell.js"
import { NotFoundError } from "./session/error.js"
import { SessionExecution } from "./session/execution.js"
import { MkChadAdmission } from "./session/mkchad-admission.js"
import { SessionStore } from "./session/store.js"
import { SessionInboxTable, SessionTable } from "./session/sql.js"

/** Reload only the selected Session's expected canonical directory/workspace. Missing identity fails NotFoundError. Earlier admissions drain under Session/Location fences; resident execution, pending input, native Job/Shell resources, interactions or unknown owners refuse before disposal, without cancelling work. Pins default/private native graphs, joins actual Scope closure and constructs replacements without provider requests or waiting for plugin activation. History, baseline, placement and other Locations remain intact. The service-owned worker retains routing/admission through caller loss or the released ten-second total observation deadline including admission (uncertain); terminal completed/recovery_failed follows restoration. No automatic retry or durable deduplication. */
export interface Interface {
  readonly reload: (
    input: MkChadControls.ReloadLocationInput,
  ) => Effect.Effect<MkChadControls.ReloadLocationResult, NotFoundError>
}

/** Native process-global correctness control, not an authentication or authorization policy. */
export class Service extends Context.Service<Service, Interface>()("@opencode/MkChadLocationReload") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const sessions = yield* SessionStore.Service
    const execution = yield* SessionExecution.Service
    const jobs = yield* Job.Service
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
              const matches = (ref: typeof target) => {
                const canonical = LocationServiceMap.canonical(ref)
                return canonical.directory === target.directory && canonical.workspaceID === target.workspaceID
              }
              if (!matches(input.expectedLocation)) return refused("stale_context")
              if (
                target.workspaceID !== undefined ||
                !locations.replaceForControl ||
                !jobs.activeCount ||
                !execution.awaitResourcesForControl
              )
                return refused("blocked")
              const replace = locations.replaceForControl
              const activeCount = jobs.activeCount
              const resources = execution.awaitResourcesForControl
              return yield* admission.withLocationReload(
                target,
                Effect.gen(function* () {
                  const current = yield* sessions.get(input.sessionID)
                  if (!current || !matches(current.location)) return refused("stale_context")
                  return yield* replace(target, (contexts) =>
                    Effect.gen(function* () {
                      const resident = yield* db
                        .select({ id: SessionTable.id, suspended: SessionTable.time_suspended })
                        .from(SessionTable)
                        .where(and(eq(SessionTable.directory, target.directory), isNull(SessionTable.workspace_id)))
                        .all()
                        .pipe(Effect.orDie)
                      for (const session of resident) {
                        if (
                          session.suspended !== null ||
                          (yield* execution.isActive(session.id)) ||
                          (yield* activeCount(session.id)) > 0 ||
                          (yield* admission.observe(session.id, target)).claims > 0
                        )
                          return false
                        if (
                          !(yield* resources(session.id).pipe(
                            Effect.matchCause({ onSuccess: () => true, onFailure: () => false }),
                          ))
                        )
                          return false
                        const pending = yield* db
                          .select({ id: SessionInboxTable.id })
                          .from(SessionInboxTable)
                          .where(eq(SessionInboxTable.session_id, session.id))
                          .limit(1)
                          .all()
                          .pipe(Effect.orDie)
                        const running = yield* db
                          .select({ id: JobTable.notification_id })
                          .from(JobTable)
                          .where(
                            and(
                              eq(JobTable.status, "running"),
                              or(eq(JobTable.session_id, session.id), eq(JobTable.child_session_id, session.id)),
                            ),
                          )
                          .limit(1)
                          .all()
                          .pipe(Effect.orDie)
                        if (pending.length > 0 || running.length > 0) return false
                      }
                      for (const context of contexts) {
                        const permission = Context.get(context, Permission.Service)
                        const forms = Context.get(context, Form.Service)
                        const shells = Context.get(context, Shell.Service)
                        if (!permission.pendingCount || !forms.pendingCount || !shells.observeActivity) return false
                        const activity = yield* shells
                          .observeActivity()
                          .pipe(Effect.catchCause(() => Effect.succeed({ active: false, known: false })))
                        if (
                          !activity.known ||
                          activity.active ||
                          (yield* permission.list()).length > 0 ||
                          (yield* forms.pendingCount()) > 0
                        )
                          return false
                      }
                      const latest = yield* sessions.get(input.sessionID)
                      return latest !== undefined && matches(latest.location)
                    }),
                  ).pipe(
                    Effect.map((replaced) => (replaced ? { type: "completed" as const } : refused("blocked"))),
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
        // The worker, not its HTTP caller, owns destructive finalizers and admission.
        const worker = yield* transition.pipe(Effect.forkIn(owner, { startImmediately: true }))
        const result = yield* Fiber.join(worker).pipe(Effect.timeoutOption("10 seconds"))
        return Option.isSome(result) ? result.value : { type: "uncertain" as const }
      }),
    })
  }),
)

/** Global graph dependencies; acquiring this service starts no Location or execution. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionStore.node, SessionExecution.node, Job.node, LocationServiceMap.node],
})
