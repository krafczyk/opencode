/** Read-only aggregate inspection for MkChad controls; no transcript/interaction bodies or execution are requested. */
export * as MkChadInspect from "./mkchad-inspect.js"

import { eq, sql } from "drizzle-orm"
import { Context, Effect, Layer, RcMap } from "effect"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { Location } from "@opencode/schema/location"
import { AbsolutePath } from "@opencode/schema/schema"
import { Session } from "@opencode/schema/session"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Database } from "../database/database.js"
import { Form } from "../form.js"
import { Git } from "../git.js"
import { Job } from "../job.js"
import { LocationServiceMap } from "../location-service-map.js"
import { Permission } from "../permission.js"
import { ProjectTable } from "../project/sql.js"
import { Shell } from "../shell.js"
import { WorktreeTable } from "../worktree/sql.js"
import { NotFoundError } from "./error.js"
import { SessionExecution } from "./execution.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import { SessionInboxTable, SessionMessageTable, SessionTable } from "./sql.js"

/** Return true for unknown activity, active work, or pending inputs/interactions. Control ownership itself is not a blocker for its owning operation. Pure and side-effect free. */
export function hasBlockers(state: MkChadControls.Control) {
  return (
    state.activity !== "idle" ||
    state.claims > 0 ||
    state.jobs > 0 ||
    state.pendingInputs.queue > 0 ||
    state.pendingInputs.steer > 0 ||
    state.pendingInteractions.permission > 0 ||
    state.pendingInteractions.form > 0
  )
}

/** Inspection by durable Session ID. Missing Session/Project fails NotFoundError; database defects propagate. Acquiring Location graphs are unavailable observations, never awaited. Never registers directories, boots a Location, wakes a drain, or invokes a provider. */
export interface Interface {
  readonly inspect: (sessionID: Session.ID) => Effect.Effect<MkChadControls.Inspection, NotFoundError>
}
/** Global aggregate reader, using only already-built Location graphs for local observations. */
export class Service extends Context.Service<Service, Interface>()("@opencode/MkChadInspect") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const execution = yield* SessionExecution.Service
    const jobs = yield* Job.Service
    const locations = yield* LocationServiceMap.Service
    const git = yield* Git.Service
    const fs = yield* FSUtil.Service
    const admission = MkChadAdmission.make(db)
    return Service.of({
      inspect: Effect.fn("MkChadInspect.inspect")(function* (sessionID) {
        const durable = yield* db
          .transaction((tx) =>
            Effect.gen(function* () {
              const session = yield* tx
                .select({
                  id: SessionTable.id,
                  projectID: SessionTable.project_id,
                  directory: SessionTable.directory,
                  workspaceID: SessionTable.workspace_id,
                  suspended: SessionTable.time_suspended,
                })
                .from(SessionTable)
                .where(eq(SessionTable.id, sessionID))
                .get()
              if (!session) return yield* new NotFoundError({ sessionID })
              const project = yield* tx
                .select({ id: ProjectTable.id, directory: ProjectTable.worktree })
                .from(ProjectTable)
                .where(eq(ProjectTable.id, session.projectID))
                .get()
              if (!project) return yield* new NotFoundError({ sessionID })
              const counts = yield* tx
                .select({
                  userPrompts: sql<number>`coalesce(sum(case when ${SessionMessageTable.type} = 'user' then 1 else 0 end), 0)`,
                  completedAssistantResponses: sql<number>`coalesce(sum(case when ${SessionMessageTable.type} = 'assistant' and json_extract(${SessionMessageTable.data}, '$.time.completed') is not null then 1 else 0 end), 0)`,
                })
                .from(SessionMessageTable)
                .where(eq(SessionMessageTable.session_id, sessionID))
                .get()
              const pending = yield* tx
                .select({
                  queue: sql<number>`coalesce(sum(case when ${SessionInboxTable.delivery} = 'queue' then 1 else 0 end), 0)`,
                  steer: sql<number>`coalesce(sum(case when ${SessionInboxTable.delivery} = 'steer' then 1 else 0 end), 0)`,
                })
                .from(SessionInboxTable)
                .where(eq(SessionInboxTable.session_id, sessionID))
                .get()
              const registered = yield* tx
                .select({ directory: WorktreeTable.directory })
                .from(WorktreeTable)
                .where(eq(WorktreeTable.project_id, project.id))
                .all()
              return { session, project, counts: counts!, pending: pending!, registered }
            }),
          )
          .pipe(Effect.catch((error) => (error instanceof NotFoundError ? Effect.fail(error) : Effect.die(error))))
        const repository = yield* git.repo.discover(durable.project.directory)
        const recognized = repository
          ? yield* git.worktree.list(repository).pipe(
              Effect.map((items) => items.map((item) => item.directory)),
              Effect.orElseSucceed(() => []),
            )
          : []
        const known = [
          durable.project.directory,
          ...recognized.toSorted(),
          ...durable.registered.map((item) => item.directory).toSorted(),
        ]
        const classify = (directory: AbsolutePath) => {
          const primary = durable.project.directory
          const root = known
            .filter((root) => FSUtil.contains(root, directory))
            .toSorted((a, b) => b.length - a.length)[0]
          const classification: MkChadControls.Classification =
            root === primary
              ? "primary_worktree"
              : root && recognized.includes(root)
                ? "recognized_worktree"
                : root
                  ? "registered_directory"
                  : "unregistered"
          return { classification, ...(root ? { root } : {}) }
        }
        const available = yield* Effect.filter([...new Set(known)], (directory) => fs.isDir(directory))
        const location = Location.Ref.make({
          directory: AbsolutePath.make(durable.session.directory),
          workspaceID: durable.session.workspaceID ?? undefined,
        })
        // Native moves may leave an independent shell or interaction in its original
        // graph. Observe existing owners, including those graphs, without booting any.
        const refs = [...(yield* RcMap.keys(locations.rcMap))]
        const observations = yield* Effect.forEach(refs, (ref) =>
          Effect.gen(function* () {
            const local = yield* LocationServiceMap.contextEffectReadyOption(locations, ref)
            if (local._tag === "None") return undefined
            const permission = Context.get(local.value, Permission.Service)
            const form = Context.get(local.value, Form.Service)
            const shell = Context.get(local.value, Shell.Service)
            if (!permission.pendingCount) return undefined
            return {
              permission: yield* permission.pendingCount(sessionID),
              form: yield* form.pendingCount(sessionID),
              shells: (yield* shell.list()).filter((item) => item.metadata?.sessionID === sessionID).length,
            }
          }).pipe(
            Effect.scoped,
            Effect.orElseSucceed(() => undefined),
          ),
        )
        const observed = observations.filter((item) => item !== undefined)
        const complete = observed.length === refs.length && location.workspaceID === undefined
        const owned = yield* admission.observe(sessionID, location)
        const activeJobs = yield* jobs.activeCount(sessionID)
        const active =
          (yield* execution.isActive(sessionID)) ||
          owned.claims > 0 ||
          activeJobs > 0 ||
          observed.some((item) => item.shells > 0)
        return {
          session: { id: sessionID, location },
          project: { id: durable.project.id, primaryDirectory: durable.project.directory },
          location: classify(location.directory),
          directories: available.map((directory) => ({
            directory,
            classification: classify(directory).classification,
          })),
          counts: durable.counts,
          control: {
            activity: active ? "active" : !complete || durable.session.suspended !== null ? "unknown" : "idle",
            ...owned,
            jobs: activeJobs,
            pendingInputs: durable.pending,
            pendingInteractions: {
              permission: observed.reduce((sum, item) => sum + item.permission, 0),
              form: observed.reduce((sum, item) => sum + item.form, 0),
            },
          },
        }
      }),
    })
  }),
)

/** Native graph dependencies; the reader never resolves or persists a destination Project. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionExecution.node, Job.node, LocationServiceMap.node, Git.node, FSUtil.node],
})
