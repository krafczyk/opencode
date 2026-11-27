/** Quiescent selected-Session baseline reset; native policy and Location lifetime remain unchanged. */
export * as MkChadContextReload from "./mkchad-context-reload.js"

import { Context, Effect, Exit, Layer, Option, RcMap } from "effect"
import { eq } from "drizzle-orm"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Form } from "../form.js"
import { Job } from "../job.js"
import { LocationServiceMap } from "../location-service-map.js"
import { Permission } from "../permission.js"
import { Shell } from "../shell.js"
import { NotFoundError } from "./error.js"
import { SessionEvent } from "./event.js"
import { SessionExecution } from "./execution.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import { SessionProjector } from "./projector.js"
import { SessionStore } from "./store.js"
import { SessionTable } from "./sql.js"

/** Reload only the selected baseline under U19 ownership, after native Job-selected descendant execution/resource/lifecycle, Shell and interaction settlement. Missing Session fails natively. Quiescence has a five-second bound; selected Shell interruption is recorded before stop/closure waits, including on failure or timeout. Original closure Causes are logged and failures preserve the old baseline. Confirmed results follow synchronous uninterruptible admission restoration. Commit is one replayable event; observer/response loss propagates uncertainty without retry. No prompt, provider work, history rewrite or Location disposal occurs. */
export interface Interface {
  readonly reload: (
    input: MkChadControls.ReloadContextInput,
  ) => Effect.Effect<MkChadControls.ReloadContextResult, NotFoundError>
}

/** Process-global cooperative operator control; this service adds no authorization or permission policy. */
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
              let interrupted = (yield* execution.isActive(session.id)) || (yield* jobs.activeCount(session.id)) > 0
              const quiescence = yield* Effect.scoped(
                Effect.gen(function* () {
                  if (
                    session.location.workspaceID !== undefined ||
                    !execution.quiesceForControl ||
                    !jobs.quiesceForControl
                  )
                    return yield* Effect.die("Native selected-Session settlement unavailable")
                  // Borrow existing native owners only, including pre-move Locations. Acquiring
                  // or replacing a Location here would turn this into a Location reload.
                  const refs = yield* RcMap.keys(locations.rcMap)
                  const contexts = yield* Effect.forEach(refs, (ref) =>
                    LocationServiceMap.contextEffectReadyOption(locations, ref).pipe(Effect.orDie),
                  )
                  if (contexts.some(Option.isNone)) return yield* Effect.die("Native Location owner unavailable")
                  const local = contexts.flatMap(Option.toArray)
                  yield* jobs
                    .quiesceForControl(
                      session.id,
                      (id) =>
                        Effect.gen(function* () {
                          interrupted ||= yield* execution.isActive(id)
                          yield* Effect.all(
                            [
                              execution.quiesceForControl!(id),
                              Effect.forEach(
                                local,
                                (context) => {
                                  const shells = Context.get(context, Shell.Service)
                                  return shells.quiesceForControl
                                    ? shells.quiesceForControl(id, () => {
                                        interrupted = true
                                      })
                                    : Effect.die("Native shell settlement unavailable")
                                },
                                { discard: true },
                              ),
                            ],
                            { concurrency: "unbounded", discard: true },
                          )
                        }),
                      (selected) =>
                        Effect.gen(function* () {
                          for (const id of selected) {
                            for (const context of local) {
                              const permissions = Context.get(context, Permission.Service)
                              const forms = Context.get(context, Form.Service)
                              // Native assert/await interruption owns cleanup. Standalone pending
                              // interactions remain replyable and cannot be declared quiescent.
                              if (
                                !permissions.pendingCount ||
                                (yield* permissions.pendingCount(id)) > 0 ||
                                (yield* forms.pendingCount(id)) > 0
                              )
                                return yield* Effect.die("Session interactions have not settled")
                            }
                            const current = yield* db
                              .select({ suspended: SessionTable.time_suspended })
                              .from(SessionTable)
                              .where(eq(SessionTable.id, id))
                              .get()
                              .pipe(Effect.orDie)
                            if (
                              !current ||
                              current.suspended !== null ||
                              (yield* execution.isActive(id)) ||
                              (yield* jobs.activeCount(id)) > 0
                            )
                              return yield* Effect.die("Session execution has not settled")
                          }
                        }),
                    )
                    .pipe(
                      Effect.tap((active) =>
                        Effect.sync(() => {
                          interrupted ||= active
                        }),
                      ),
                    )
                }),
              ).pipe(Effect.exit, Effect.timeoutOption("5 seconds"))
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

/** Native application graph; acquisition does not execute or reset a Session. */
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
