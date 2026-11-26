/** Browser-safe observations and refusals for MkChad's scoped controls; no local ownership tokens are serialized. */
export * as MkChadControls from "./mkchad-controls.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { ProjectID } from "./project-id.js"
import { SessionID } from "./session-id.js"
import { AbsolutePath, NonNegativeInt, optional } from "./schema.js"

/** An overlapping session/exact-location control refused work before admission. */
export class InProgress extends Schema.TaggedError<InProgress>()("MkChadControls.InProgress", {
  scope: Schema.Literals(["session", "location"]),
}) {}

/** Classification uses the most-specific containing known root; primary/recognized classification wins only when that root has that identity. */
export const Classification = Schema.Literals([
  "primary_worktree",
  "recognized_worktree",
  "registered_directory",
  "unregistered",
]).annotate({ identifier: "MkChadControls.Classification" })
export type Classification = typeof Classification.Type

/** Category counts and observed local ownership only; unknown activity is never eligible as idle. */
export const Control = Schema.Struct({
  activity: Schema.Literals(["idle", "active", "unknown"]),
  control: Schema.Literals(["none", "session", "location"]),
  claims: NonNegativeInt,
  jobs: NonNegativeInt,
  pendingInputs: Schema.Struct({ queue: NonNegativeInt, steer: NonNegativeInt }),
  pendingInteractions: Schema.Struct({ permission: NonNegativeInt, form: NonNegativeInt }),
}).annotate({ identifier: "MkChadControls.Control" })
export interface Control extends Schema.Schema.Type<typeof Control> {}

/** Privacy-safe aggregate: durable fields share one read transaction; local activity/filesystem discovery are observations. */
export const Inspection = Schema.Struct({
  session: Schema.Struct({ id: SessionID, location: Location.Ref }),
  project: Schema.Struct({ id: ProjectID, primaryDirectory: AbsolutePath }),
  location: Schema.Struct({ classification: Classification, root: optional(AbsolutePath) }),
  directories: Schema.Array(Schema.Struct({ directory: AbsolutePath, classification: Classification })),
  counts: Schema.Struct({ userPrompts: NonNegativeInt, completedAssistantResponses: NonNegativeInt }),
  control: Control,
}).annotate({ identifier: "MkChadControls.Inspection" })
export interface Inspection extends Schema.Schema.Type<typeof Inspection> {}
