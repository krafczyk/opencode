/** Quiescent selected-Session baseline reset; native policy and Location lifetime remain unchanged. */
export * as MkChadContextReload from "./mkchad-context-reload.js"

import { Context, Effect, Exit, Layer, Option } from "effect"
import { eq } from "drizzle-orm"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Job } from "../job.js"
import { Form } from "../form.js"
import { Permission } from "../permission.js"
import { Shell } from "../shell.js"
import { LocationServiceMap } from "../location-service-map.js"
import { NotFoundError } from "./error.js"
import { SessionEvent } from "./event.js"
import { SessionExecution } from "./execution.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import { SessionProjector } from "./projector.js"
import { SessionStore } from "./store.js"
import { SessionTable } from "./sql.js"

/** Reset only the explicit target after owned resources settle within five seconds. Missing identity fails natively; failures preserve the baseline and report interruption. Confirmation follows admission restoration. Publication is replayable; postcommit observer/transport loss propagates uncertainty without retry. No instruction discovery, provider calls, transcript rewrite or Location disposal occurs. */
export interface Interface {
  readonly reload: (
    input: MkChadControls.ReloadContextInput,
  ) => Effect.Effect<MkChadControls.ReloadContextResult, NotFoundError>
}

/** Process-global cooperative control, not an authorization or permission policy. */
export class Service extends Context.Service<Service, Interface>()("@opencode/MkChadContextReload") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const store = yield* SessionStore.Service
    const execution = yield* SessionExecution.Service
    const jobs = yield* Job.Service
    const locations = yield* LocationServiceMap.Service
    const bus = yield* Bus.Service
    const admission = MkChadAdmission.make(db)
    return Service.of({
      reload: Effect.fn("MkChadContextReload.reload")(function* (input) {
        let notification = Effect.void
        const result = yield* admission
          .withSession(
            input.sessionID,
            Effect.gen(function* () {
              const session = yield* store.get(input.sessionID)
              if (!session) return yield* new NotFoundError({ sessionID: input.sessionID })
              let interrupted =
                (yield* execution.isActive(session.id)) ||
                (jobs.activeCount ? (yield* jobs.activeCount(session.id)) > 0 : false)
              const quiescence = yield* Effect.gen(function* () {
                const settleExecution = execution.quiesceForControl
                const settleJobs = jobs.quiesceForControl
                if (
                  session.location.workspaceID !== undefined ||
                  !settleExecution ||
                  !settleJobs ||
                  !locations.observations
                )
                  return yield* Effect.die("Native selected-Session settlement unavailable")
                const graphs = yield* locations.observations
                if (!graphs.complete) return yield* Effect.die("Native Location owner unavailable")
                const markInterrupted = () => {
                  interrupted = true
                }
                yield* settleJobs(
                  session.id,
                  (id) =>
                    Effect.gen(function* () {
                      if (yield* execution.isActive(id)) markInterrupted()
                      yield* Effect.all(
                        [
                          settleExecution(id),
                          Effect.forEach(
                            graphs.contexts,
                            (context) => {
                              const shells = Context.get(context, Shell.Service)
                              return shells.quiesceForControl
                                ? shells.quiesceForControl(id, markInterrupted)
                                : Effect.die("Native Shell settlement unavailable")
                            },
                            { discard: true },
                          ),
                        ],
                        { concurrency: "unbounded", discard: true },
                      )
                    }),
                  (selected) =>
                    Effect.gen(function* () {
                      const latest = yield* locations.observations ??
                        Effect.die("Native Location observation unavailable")
                      if (!latest.complete) return yield* Effect.die("Native Location owner unavailable")
                      for (const id of selected) {
                        for (const context of latest.contexts) {
                          const permission = Context.get(context, Permission.Service)
                          const form = Context.get(context, Form.Service)
                          const shell = Context.get(context, Shell.Service)
                          const activity = shell.observeActivity
                            ? yield* shell.observeActivity(id)
                            : { active: true, known: false }
                          if (
                            !permission.pendingCount ||
                            !form.pendingCount ||
                            (yield* permission.pendingCount(id)) > 0 ||
                            (yield* form.pendingCount(id)) > 0 ||
                            activity.active ||
                            !activity.known
                          )
                            return yield* Effect.die("Native Session resources/interactions have not settled")
                        }
                        const current = yield* db
                          .select({ suspended: SessionTable.time_suspended })
                          .from(SessionTable)
                          .where(eq(SessionTable.id, id))
                          .get()
                          .pipe(Effect.orDie)
                        if (!current || current.suspended !== null || (yield* execution.isActive(id)))
                          return yield* Effect.die("Native execution has not settled")
                      }
                    }),
                  markInterrupted,
                )
              }).pipe(Effect.exit, Effect.timeoutOption("5 seconds"))
              if (Option.isNone(quiescence))
                return { type: "failed_before_reset" as const, interrupted, reason: "quiescence_timeout" as const }
              if (Exit.isFailure(quiescence.value)) {
                yield* Effect.logError("Selected Session context reload quiescence failed", quiescence.value.cause)
                return { type: "failed_before_reset" as const, interrupted, reason: "quiescence_failed" as const }
              }
              const reset = yield* bus
                .publish(
                  SessionEvent.InstructionsReset,
                  { sessionID: session.id },
                  {
                    deferNotification: (effect) => {
                      notification = effect
                    },
                  },
                )
                .pipe(Effect.exit, Effect.uninterruptible)
              if (Exit.isFailure(reset)) {
                yield* Effect.logError("Selected Session context reset failed", reset.cause)
                return { type: "failed_before_reset" as const, interrupted, reason: "reset_failed" as const }
              }
              return interrupted ? { type: "interrupted_complete" as const } : { type: "idle_complete" as const }
            }),
          )
          .pipe(
            Effect.catchTag("MkChadControls.InProgress", () =>
              Effect.succeed({ type: "refused" as const, reason: "control_in_progress" as const }),
            ),
          )
        yield* notification
        return result
      }),
    })
  }),
)

/** Native global graph; acquisition starts no Session execution. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [
    Database.node,
    SessionStore.node,
    SessionExecution.node,
    Job.node,
    LocationServiceMap.node,
    Bus.node,
    SessionProjector.node,
  ],
})
