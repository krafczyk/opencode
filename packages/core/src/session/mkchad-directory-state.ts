/** Directory controls reuse native registrations; no second durable placement/binding store. */
export * as MkChadDirectoryState from "./mkchad-directory-state.js"

import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import type { AbsolutePath } from "@opencode/schema/schema"
import type { Database } from "../database/database.js"
import { ProjectTable } from "../project/sql.js"
import { WorktreeTable } from "../worktree/sql.js"

/** Read the most-specific registered containing root and its existing Project without discovery, registration or activation. Returns undefined when absent; storage defects propagate. Native marked repository identity must take precedence at the caller. */
export const registered = Effect.fn("MkChadDirectoryState.registered")(function* (
  db: Database.Interface["db"],
  directory: AbsolutePath,
) {
  const rows = yield* db
    .select({
      id: WorktreeTable.project_id,
      directory: WorktreeTable.directory,
      canonical: ProjectTable.worktree,
    })
    .from(WorktreeTable)
    .innerJoin(ProjectTable, eq(WorktreeTable.project_id, ProjectTable.id))
    .all()
    .pipe(Effect.orDie)
  return rows
    .filter((row) => FSUtil.contains(row.directory, directory))
    .toSorted((a, b) => b.directory.length - a.directory.length)[0]
})
