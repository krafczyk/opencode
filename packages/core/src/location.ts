import { Context, Effect, Layer } from "effect"
import { Info, Ref, response } from "@opencode/schema/location"
import { Project } from "./project.js"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { makeLocationNode, tags } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { and, eq, sql } from "drizzle-orm"
import { Database } from "./database/database.js"
import { KVTable } from "./kv/sql.js"
import { ProjectTable } from "./project/sql.js"
import { WorktreeTable } from "./worktree/sql.js"
import { directoryBindingKey } from "./session/mkchad-directory-state.js"

export * as Location from "./location.js"

export { Info, Ref, response }

/** Exact runtime placement and owning Project/root, including committed MkChad markerless-directory associations. */
export interface Interface extends Info {
  readonly vcs?: Project.Vcs
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Location") {}

export const node = LayerNode.unbound(Service, tags.values.location)

/** Capture Project, filesystem and Database services and return an exact Location.Ref resolver yielding Project ID, root, canonical directory and optional VCS. Each call reads the current committed MkChad binding for markerless directories or delegates to native persistent resolution. Does not acquire a Location graph. Database/filesystem defects retain native propagation. */
export const resolver = Effect.gen(function* () {
  const project = yield* Project.Service
  const fs = yield* FSUtil.Service
  const db = (yield* Database.Service).db
  return Effect.fn("Location.resolve")(function* (ref: Ref) {
    const association = yield* db
      .select({ id: ProjectTable.id, directory: WorktreeTable.directory, canonical: ProjectTable.worktree })
      .from(KVTable)
      .innerJoin(
        WorktreeTable,
        and(
          eq(WorktreeTable.project_id, sql`json_extract(${KVTable.value}, '$.projectID')`),
          eq(WorktreeTable.directory, sql`json_extract(${KVTable.value}, '$.root')`),
        ),
      )
      .innerJoin(ProjectTable, eq(ProjectTable.id, WorktreeTable.project_id))
      .where(eq(KVTable.key, directoryBindingKey(ref)))
      .get()
      .pipe(Effect.orDie)
    // Only an explicit committed control supplies markerless ownership. Native VCS
    // resolution still owns marked directories and all other native placements.
    return association && !(yield* Project.root(fs, ref.directory))
      ? { ...association, vcs: undefined }
      : yield* project.resolve(ref.directory)
  })
})

const layer = (ref: Ref) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const resolve = yield* resolver
      const resolved = yield* resolve(ref)
      return Service.of({
        directory: ref.directory,
        workspaceID: ref.workspaceID,
        project: { id: resolved.id, directory: resolved.directory, canonical: resolved.canonical },
        vcs: resolved.vcs,
      })
    }),
  )

/** Build an exact Location from its Ref. Committed MkChad controls bind markerless roots without minting a Project; other refs use native persistent resolution. Database/filesystem defects retain native propagation. */
export const boundNode = (ref: Ref) =>
  makeLocationNode({
    service: Service,
    layer: layer(ref),
    deps: [Project.node, Database.node, FSUtil.node],
  })
