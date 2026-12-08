/** Browser-safe scoped-control observations; process-local ownership never crosses this boundary. */
export * as MkChadControls from "./mkchad-controls.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { ProjectID } from "./project-id.js"
import { SessionID } from "./session-id.js"
import { AbsolutePath, NonNegativeInt, optional } from "./schema.js"

/** A process-local Session/exact-Location control refused admission before side effects. Not an authorization decision. */
export class InProgress extends Schema.TaggedError<InProgress>()("MkChadControls.InProgress", {
  scope: Schema.Literals(["session", "location"]),
}) {}

/** Most-specific containing known root wins; primary/recognized identity applies only to that root. */
export const Classification = Schema.Literals([
  "primary_worktree",
  "recognized_worktree",
  "registered_directory",
  "unregistered",
]).annotate({ identifier: "MkChadControls.Classification" })
export type Classification = typeof Classification.Type

/** Category counts and local ownership observations, not a lease. Unknown activity never qualifies as idle. */
export const Control = Schema.Struct({
  activity: Schema.Literals(["idle", "active", "unknown"]),
  control: Schema.Literals(["none", "session", "location"]),
  claims: NonNegativeInt,
  jobs: NonNegativeInt,
  pendingInputs: Schema.Struct({ queue: NonNegativeInt, steer: NonNegativeInt }),
  pendingInteractions: Schema.Struct({ permission: NonNegativeInt, form: NonNegativeInt }),
}).annotate({ identifier: "MkChadControls.Control" })
export interface Control extends Schema.Schema.Type<typeof Control> {}

/** Durable placement/counts share one transaction. Filesystem discovery and local activity are observations; no transcript, interaction body or credential is included. */
export const Inspection = Schema.Struct({
  session: Schema.Struct({ id: SessionID, location: Location.Ref }),
  project: Schema.Struct({ id: ProjectID, primaryDirectory: AbsolutePath }),
  location: Schema.Struct({ classification: Classification, root: optional(AbsolutePath) }),
  directories: Schema.Array(Schema.Struct({ directory: AbsolutePath, classification: Classification })),
  counts: Schema.Struct({ userPrompts: NonNegativeInt, completedAssistantResponses: NonNegativeInt }),
  control: Control,
}).annotate({ identifier: "MkChadControls.Inspection" })
export interface Inspection extends Schema.Schema.Type<typeof Inspection> {}
