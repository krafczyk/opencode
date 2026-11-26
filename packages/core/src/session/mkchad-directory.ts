/** Confirmed same-project directory control, separate from native queued movement. */
export * as MkChadDirectory from "./mkchad-directory.js"

import path from "node:path"
import { Context, Effect, Exit, Layer, Option, RcMap } from "effect"
import { and, eq, isNull, ne } from "drizzle-orm"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { AbsolutePath, RelativePath } from "@opencode/schema/schema"
import { FSUtil } from "@opencode/util/fs-util"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Git } from "../git.js"
import { Form } from "../form.js"
import { LocationServiceMap } from "../location-service-map.js"
import { Location } from "../location.js"
import { Project } from "../project.js"
import { Permission } from "../permission.js"
import { Shell } from "../shell.js"
import { WorktreeTable } from "../worktree/sql.js"
import { NotFoundError } from "./error.js"
import { SessionEvent } from "./event.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import { MkChadInspect } from "./mkchad-inspect.js"
import { SessionProjector } from "./projector.js"
import { SessionStore } from "./store.js"
import { SessionTable } from "./sql.js"

/** Change exact placement for one idle Session. Inputs are native Session ID and absolute expected source/destination. Returns confirmed noop/completion, refusal, or atomic precommit failure; missing Session fails NotFoundError. Asserts the live source/Project before projection in the immediate publication transaction; replay applies committed facts independently of cross-aggregate adoption. Resets the selected instruction baseline and retires prior instruction notices from future model history while retaining the transcript. Commits an exact-Location Project/root binding; an incompatible markerless owner with resident Sessions or pending resources refuses blocked before commit. Only an empty incompatible graph is detached, without booting a replacement. No tree/index/branch, prompt, execution or provider side effects. Notification/response loss never retries mutation. */
export interface Interface {
  readonly change: (
    input: MkChadControls.ChangeDirectoryInput,
  ) => Effect.Effect<MkChadControls.ChangeDirectoryResult, NotFoundError>
}
/** Process-global direct-control owner; same-project checks are trusted-operator correctness, not authorization. */
export class Service extends Context.Service<Service, Interface>()("@opencode/MkChadDirectory") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const store = yield* SessionStore.Service
    const inspect = yield* MkChadInspect.Service
    const fs = yield* FSUtil.Service
    const git = yield* Git.Service
    const bus = yield* Bus.Service
    const locations = yield* LocationServiceMap.Service
    const admission = MkChadAdmission.make(db)
    const refused = (reason: MkChadControls.DirectoryRefusal): MkChadControls.ChangeDirectoryResult => ({
      type: "refused",
      reason,
    })

    return Service.of({
      change: Effect.fn("MkChadDirectory.change")(function* (input) {
        let notification = Effect.void
        const result = yield* admission
          .withSession(
            input.sessionID,
            Effect.gen(function* () {
              const current = yield* store.get(input.sessionID)
              if (!current) return yield* new NotFoundError({ sessionID: input.sessionID })
              const source = LocationServiceMap.canonical(current.location)
              if (path.resolve(source.directory) !== path.resolve(input.expectedSource)) return refused("stale_source")
              const destination = AbsolutePath.make(path.resolve(input.destination))
              if (path.resolve(source.directory) === destination) return { type: "noop" as const, session: current }
              const state = yield* inspect.inspect(current.id)
              if (MkChadInspect.hasBlockers(state.control)) return refused("blocked")
              const info = yield* fs.stat(destination).pipe(Effect.orElseSucceed(() => undefined))
              if (!info) return refused("missing_directory")
              if (info.type !== "Directory") return refused("not_directory")
              const registered = yield* db
                .select({ directory: WorktreeTable.directory })
                .from(WorktreeTable)
                .where(eq(WorktreeTable.project_id, current.projectID))
                .all()
                .pipe(Effect.orDie)
              const known = [state.project.primaryDirectory, ...registered.map((item) => item.directory)]
                .filter((root) => FSUtil.contains(root, destination))
                .toSorted((a, b) => b.length - a.length)[0]
              const repo = known ? undefined : yield* git.repo.discover(destination)
              if (!known && !repo) return refused("not_git")
              if (repo) {
                const origin = yield* git.remote.get(repo)
                const project = yield* git.repo.discover(state.project.primaryDirectory)
                const selectedOrigin = project ? yield* git.remote.get(project) : undefined
                const identity = origin ? Project.normalizeOrigin(origin) : undefined
                const selectedIdentity = selectedOrigin ? Project.normalizeOrigin(selectedOrigin) : undefined
                if (!identity || !selectedIdentity) return refused("origin_missing")
                if (identity !== selectedIdentity) return refused("origin_mismatch")
              }
              const root = known ?? repo!.worktree
              const markerless = known !== undefined && !(yield* Project.root(fs, destination))
              const location = { directory: destination, workspaceID: current.location.workspaceID }
              return yield* admission.withLocation(
                source,
                admission.withLocation(
                  location,
                  Effect.scoped(
                    Effect.gen(function* () {
                      const cached = markerless
                        ? yield* LocationServiceMap.contextEffectReadyOption(locations, location).pipe(Effect.orDie)
                        : Option.none()
                      const owner = Option.isSome(cached)
                        ? Context.get(cached.value, Location.Service).project
                        : undefined
                      const detach = markerless && !(owner?.id === current.projectID && owner.directory === root)
                      if (detach) {
                        // Fences stop new admissions, not existing owners. Rebinding an occupied
                        // exact Location would reroute its Sessions and cancel cached interactions.
                        const resident = yield* db
                          .select({ id: SessionTable.id })
                          .from(SessionTable)
                          .where(
                            and(
                              eq(SessionTable.directory, destination),
                              location.workspaceID === undefined
                                ? isNull(SessionTable.workspace_id)
                                : eq(SessionTable.workspace_id, location.workspaceID),
                              owner ? undefined : ne(SessionTable.project_id, current.projectID),
                            ),
                          )
                          .get()
                          .pipe(Effect.orDie)
                        if (resident) return refused("blocked")
                        if (Option.isNone(cached)) {
                          if (yield* RcMap.has(locations.rcMap, LocationServiceMap.canonical(location)))
                            return refused("blocked")
                        }
                        if (Option.isSome(cached)) {
                          const permissions = Context.get(cached.value, Permission.Service)
                          const forms = Context.get(cached.value, Form.Service)
                          const shells = Context.get(cached.value, Shell.Service)
                          if (
                            (yield* permissions.list()).length > 0 ||
                            (yield* forms.list()).length > 0 ||
                            (yield* shells.list()).length > 0
                          )
                            return refused("blocked")
                        }
                      }
                      // Deferring observers keeps committed mutation separate from acknowledgement loss,
                      // and never waits for callback work while control admission is closed.
                      const committed = yield* bus
                        .publish(
                          SessionEvent.Moved,
                          {
                            sessionID: current.id,
                            projectID: current.projectID,
                            location,
                            subpath: RelativePath.make(path.relative(root, destination).replaceAll("\\", "/")),
                            directoryControl: { expectedSource: current.location, projectID: current.projectID, root },
                          },
                          {
                            beforeProject: Effect.gen(function* () {
                              // Project adoption is cross-aggregate. Assert the live predecessor
                              // here; replay must fold the committed move without that adoption.
                              const selected = yield* db
                                .select()
                                .from(SessionTable)
                                .where(eq(SessionTable.id, current.id))
                                .get()
                                .pipe(Effect.orDie)
                              if (
                                !selected ||
                                selected.project_id !== current.projectID ||
                                selected.directory !== current.location.directory ||
                                (selected.workspace_id ?? undefined) !== current.location.workspaceID
                              )
                                return yield* Effect.die(new Error("Directory control source changed before commit"))
                            }),
                            deferNotification: (effect) => {
                              notification = effect
                            },
                          },
                        )
                        .pipe(
                          Effect.exit,
                          // Detach a pre-existing directory-hash graph after commit, without
                          // booting its replacement or leaving stale routing on interruption.
                          Effect.tap((exit) =>
                            Exit.isFailure(exit) || !detach ? Effect.void : locations.invalidate(location),
                          ),
                          Effect.uninterruptible,
                        )
                      if (Exit.isFailure(committed)) return { type: "precommit_failed" as const }
                      const session = yield* store.get(current.id)
                      if (!session)
                        return yield* Effect.die(new Error("Committed directory control Session unavailable"))
                      return { type: "completed" as const, session }
                    }),
                  ),
                ),
              )
            }),
          )
          .pipe(Effect.catchTag("MkChadControls.InProgress", () => Effect.succeed(refused("blocked"))))
        yield* notification
        return result
      }),
    })
  }),
)

/** Builds the native database/projector/inspection graph; acquisition itself changes no placement. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [
    Database.node,
    SessionStore.node,
    MkChadInspect.node,
    FSUtil.node,
    Git.node,
    Bus.node,
    SessionProjector.node,
    LocationServiceMap.node,
  ],
})
