/** Confirmed idle-only same-project placement, separate from native queued movement. */
export * as MkChadDirectory from "./mkchad-directory.js"

import path from "node:path"
import { and, eq, isNull } from "drizzle-orm"
import { Context, Effect, Exit, Layer, Option } from "effect"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { AbsolutePath, RelativePath } from "@opencode/schema/schema"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Git } from "../git.js"
import { Form } from "../form.js"
import { Permission } from "../permission.js"
import { Shell } from "../shell.js"
import { Location } from "../location.js"
import { LocationServiceMap } from "../location-service-map.js"
import { Project } from "../project.js"
import { EnvironmentHost } from "../environment/host.js"
import { NotFoundError } from "./error.js"
import { SessionEvent } from "./event.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import { MkChadInspect } from "./mkchad-inspect.js"
import { MkChadDirectoryState } from "./mkchad-directory-state.js"
import { SessionProjector } from "./projector.js"
import { SessionStore } from "./store.js"
import { SessionModelTransport } from "./model-transport.js"
import { SessionTable } from "./sql.js"

/** Change one explicit Session's existing directory under source/destination admission fences. Absolute expectedSource prevents stale targeting. Native idle/resource/interaction observations must be complete; no work is cancelled. Known roots or matching normalized Git origins retain the Project. One native event atomically registers the root, moves placement and resets the selected baseline. No worktrees, Projects, prompts or providers are created. Returns authoritative Session after admission restoration; missing identity fails NotFoundError. Precommit failure rolls back everything; notification/response loss propagates uncertainty and never retries. */
export interface Interface {
  readonly change: (
    input: MkChadControls.ChangeDirectoryInput,
  ) => Effect.Effect<MkChadControls.ChangeDirectoryResult, NotFoundError>
}
/** Process-global cooperative correctness owner; not a new security policy. */
export class Service extends Context.Service<Service, Interface>()("@opencode/MkChadDirectory") {}

const layer = Layer.effect(Service, Effect.gen(function* () {
  const db = (yield* Database.Service).db
  const store = yield* SessionStore.Service
  const inspect = yield* MkChadInspect.Service
  const fs = yield* FSUtil.Service
  const git = yield* Git.Service
  const projects = yield* Project.Service
  const host = yield* EnvironmentHost.Service
  const bus = yield* Bus.Service
  const locations = yield* LocationServiceMap.Service
  const admission = MkChadAdmission.make(db)
  const transport = yield* SessionModelTransport.Service
  const refused = (reason: MkChadControls.DirectoryRefusal) => ({ type: "refused" as const, reason })
  return Service.of({
    change: Effect.fn("MkChadDirectory.change")(function* (input) {
      let notification = Effect.void
      const result = yield* admission.withSession(input.sessionID, Effect.gen(function* () {
        const current = yield* store.get(input.sessionID)
        if (!current) return yield* new NotFoundError({ sessionID: input.sessionID })
        const source = LocationServiceMap.canonical(current.location)
        const destination = AbsolutePath.make(path.resolve(input.destination))
        if (source.directory !== path.resolve(input.expectedSource)) return refused("stale_source")
        if (source.directory === destination) return { type: "noop" as const }
        if (source.workspaceID !== undefined || !host.available) return refused("blocked")
        const location = Location.Ref.make({ directory: destination })
        return yield* admission.withLocation(source, admission.withLocation(location, Effect.gen(function* () {
          const state = yield* inspect.inspect(current.id)
          if (MkChadInspect.hasBlockers(state.control)) return refused("blocked")
          const info = yield* fs.stat(destination).pipe(Effect.orElseSucceed(() => undefined))
          if (!info) return refused("missing_directory")
          if (info.type !== "Directory") return refused("not_directory")
          const known = state.directories
            .map((item) => item.directory)
            .filter((root) => FSUtil.contains(root, destination))
            .toSorted((a, b) => b.length - a.length)[0]
          const repo = known ? undefined : yield* git.repo.discover(destination)
          if (!known && !repo) return refused("not_git")
          if (repo) {
            const origin = yield* git.remote.get(repo).pipe(Effect.orDie)
            const selected = yield* git.repo.discover(state.project.primaryDirectory)
            const selectedOrigin = selected ? yield* git.remote.get(selected).pipe(Effect.orDie) : undefined
            const identity = origin ? Project.normalizeOrigin(origin) : undefined
            const selectedIdentity = selectedOrigin ? Project.normalizeOrigin(selectedOrigin) : undefined
            if (!identity || !selectedIdentity) return refused("origin_missing")
            if (identity !== selectedIdentity) return refused("origin_mismatch")
          }
          const root = known ?? repo?.worktree
          if (!root) return yield* Effect.die("Validated destination has no root")
          const markerless = known !== undefined && !(yield* Project.root(fs, destination))
          if (markerless) {
            const registered = yield* MkChadDirectoryState.registered(db, destination)
            if (
              registered
                ? registered.id !== current.projectID || registered.directory !== root
                : root !== state.project.primaryDirectory
            )
              return refused("blocked")
          }
          if (!markerless) {
            const native = yield* projects.resolve(destination, { persist: false })
            if (native.id !== current.projectID) return refused("origin_mismatch")
            if (known && native.directory !== root) return refused("blocked")
          }
          const graphs = locations.observations ? yield* locations.observations : undefined
          if (!graphs?.complete) return refused("blocked")
          const cached = graphs.contexts.filter((context) => {
            const owner = Context.get(context, Location.Service)
            return owner.directory === destination && owner.workspaceID === undefined
          })
          const incompatible = cached.filter((context) => {
            const owner = Context.get(context, Location.Service).project
            return owner.id !== current.projectID || owner.directory !== root
          })
          if (incompatible.length > 0 && !markerless) return refused("blocked")
          if (markerless) {
            const resident = yield* db
              .select({ id: SessionTable.id, projectID: SessionTable.project_id })
              .from(SessionTable)
              .where(and(eq(SessionTable.directory, destination), isNull(SessionTable.workspace_id)))
              .all()
              .pipe(Effect.orDie)
            if (resident.some((row) => incompatible.length > 0 || row.projectID !== current.projectID))
              return refused("blocked")
            for (const context of incompatible) {
              const shell = Context.getOption(context, Shell.Service)
              // Visible exit/list emptiness cannot prove that detaching this owner is safe.
              const activity = Option.isSome(shell) && shell.value.observeActivity
                ? yield* shell.value.observeActivity().pipe(Effect.catchCause(() => Effect.succeed({ active: false, known: false })))
                : undefined
              if (
                !activity?.known || activity.active ||
                (yield* Context.get(context, Permission.Service).list()).length > 0 ||
                (yield* Context.get(context, Form.Service).list()).length > 0
              )
                return refused("blocked")
            }
          }
          return yield* Effect.gen(function* () {
            const committed = yield* bus
              .publish(
                SessionEvent.Moved,
                {
                  sessionID: current.id,
                  projectID: current.projectID,
                  location,
                  subpath: RelativePath.make(path.relative(root, destination).replaceAll("\\", "/")),
                  directoryControl: { root },
                },
                {
                  beforeProject: Effect.gen(function* () {
                    const selected = yield* store.get(current.id)
                    if (
                      !selected ||
                      selected.projectID !== current.projectID ||
                      selected.location.directory !== current.location.directory ||
                      selected.location.workspaceID !== current.location.workspaceID
                    )
                      return yield* Effect.die("Directory control predecessor changed before commit")
                  }),
                  deferNotification: (effect) => {
                    notification = effect
                  },
                },
              )
              .pipe(Effect.exit)
            if (Exit.isFailure(committed)) return { type: "precommit_failed" as const }
            // Only an empty incompatible markerless cache may be detached. The existing
            // native registration now resolves future admissions; do not boot a replacement.
            if (incompatible.length > 0) yield* locations.invalidate(location)
            // Preserve native move's destination reconnect without disturbing a
            // warm source connection when validation or publication refuses.
            yield* transport.close(current.id)
            return { type: "completed" as const }
          }).pipe(Effect.uninterruptible)
        })))
      })).pipe(Effect.catchTag("MkChadControls.InProgress", () => Effect.succeed(refused("blocked"))))
      yield* notification
      if (result.type !== "completed" && result.type !== "noop") return result
      const session = yield* store.get(input.sessionID)
      if (!session) return yield* new NotFoundError({ sessionID: input.sessionID })
      return { ...result, session }
    }),
  })
}))

/** Native global dependencies. Acquiring the service starts no execution or Location discovery. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [
    Database.node,
    SessionStore.node,
    SessionModelTransport.node,
    MkChadInspect.node,
    FSUtil.node,
    Git.node,
    Project.node,
    EnvironmentHost.node,
    Bus.node,
    SessionProjector.node,
    LocationServiceMap.node,
  ],
})
