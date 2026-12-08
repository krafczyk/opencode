/** Read-only selected-Session aggregate; no transcript hydration, graph boot or execution. */
export * as MkChadInspect from "./mkchad-inspect.js"

import { and, eq, or, sql } from "drizzle-orm"
import { JobTable } from "../job/sql.js"
import { Context, Effect, Layer, Option } from "effect"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { Location } from "@opencode/schema/location"
import { AbsolutePath } from "@opencode/schema/schema"
import type { Session } from "@opencode/schema/session"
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

/** Pure idle-only control predicate. Unknown activity, claims, Jobs, pending inputs or interactions block; ownership itself does not block its owning control. */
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

/** Global reader. Missing Session/Project fails NotFoundError; database defects propagate. Local native owner availability is observed, never used to boot a Location or wake execution. */
export interface Interface {
  /** Read this exact durable Session's placement/counts plus already-ready native observations. Returns no bodies/tokens, fails NotFoundError for missing identity, and propagates storage defects; never starts or waits for execution/graph activation. */
  readonly inspect: (sessionID: Session.ID) => Effect.Effect<MkChadControls.Inspection, NotFoundError>
}
/** Global read service; native node dependencies supply the transactional store and observational owners. */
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
              const running = yield* tx
                .select({ id: JobTable.notification_id })
                .from(JobTable)
                .where(
                  and(
                    eq(JobTable.status, "running"),
                    or(eq(JobTable.session_id, sessionID), eq(JobTable.child_session_id, sessionID)),
                  ),
                )
                .all()
              if (!counts || !pending) return yield* Effect.die(new Error("Aggregate query returned no row"))
              return { session, project, counts, pending, registered, running }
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
          ...new Set([
            durable.project.directory,
            ...recognized.toSorted(),
            ...durable.registered.map((item) => item.directory).toSorted(),
          ]),
        ]
        const classify = (directory: AbsolutePath) => {
          const root = known
            .filter((root) => FSUtil.contains(root, directory))
            .toSorted((a, b) => b.length - a.length)[0]
          const classification: MkChadControls.Classification =
            root === durable.project.directory
              ? "primary_worktree"
              : root && recognized.includes(root)
                ? "recognized_worktree"
                : root
                  ? "registered_directory"
                  : "unregistered"
          return { classification, ...(root ? { root } : {}) }
        }
        const available = yield* Effect.filter(known, (directory) => fs.isDir(directory))
        const location = Location.Ref.make({
          directory: AbsolutePath.make(durable.session.directory),
          workspaceID: durable.session.workspaceID ?? undefined,
        })
        // A moved Session can retain independent Shells/interactions in old or private
        // instances. Read every already-cached native owner without constructing any.
        const graphs = locations.observations ? yield* locations.observations : { contexts: [], complete: false }
        const observations = yield* Effect.forEach(graphs.contexts, (context) =>
          Effect.gen(function* () {
            const permission = Context.getOption(context, Permission.Service)
            const form = Context.getOption(context, Form.Service)
            const shell = Context.getOption(context, Shell.Service)
            const shellActivity =
              Option.isSome(shell) && shell.value.observeActivity
                ? yield* shell.value.observeActivity(sessionID)
                : { active: false, known: false }
            return {
              known:
                Option.isSome(permission) &&
                !!permission.value.pendingCount &&
                Option.isSome(form) &&
                !!form.value.pendingCount &&
                shellActivity.known,
              permission:
                Option.isSome(permission) && permission.value.pendingCount
                  ? yield* permission.value.pendingCount(sessionID)
                  : 0,
              form: Option.isSome(form) && form.value.pendingCount ? yield* form.value.pendingCount(sessionID) : 0,
              shells: shellActivity.active,
            }
          }),
        )
        const owned = yield* admission.observe(sessionID, location)
        const localJobs = jobs.activeCount ? yield* jobs.activeCount(sessionID) : 0
        const activeJobs = jobs.activeCount
          ? yield* jobs.activeCount(
              sessionID,
              durable.running.map((item) => item.id),
            )
          : durable.running.length
        const active =
          (yield* execution.isActive(sessionID)) ||
          owned.claims > 0 ||
          localJobs > 0 ||
          observations.some((item) => item.shells)
        const complete =
          graphs.complete &&
          observations.every((item) => item.known) &&
          jobs.activeCount !== undefined &&
          location.workspaceID === undefined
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
            activity: active
              ? "active"
              : !complete || durable.session.suspended !== null || durable.running.length > 0
                ? "unknown"
                : "idle",
            ...owned,
            jobs: activeJobs,
            pendingInputs: durable.pending,
            pendingInteractions: {
              permission: observations.reduce((sum, item) => sum + item.permission, 0),
              form: observations.reduce((sum, item) => sum + item.form, 0),
            },
          },
        }
      }),
    })
  }),
)

/** Native global dependencies. Inspection never resolves or registers a destination Project. */
export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionExecution.node, Job.node, LocationServiceMap.node, Git.node, FSUtil.node],
})
