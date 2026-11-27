/** Browser-safe observations and refusals for MkChad's scoped controls; no local ownership tokens are serialized. */
export * as MkChadControls from "./mkchad-controls.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { ProjectID } from "./project-id.js"
import { SessionID } from "./session-id.js"
import { Session } from "./session.js"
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

/** Direct directory-control arguments. Expected durable source rejects delayed delivery; destination is exact placement, not a worktree operation. */
export const ChangeDirectoryInput = Schema.Struct({
  sessionID: SessionID,
  expectedSource: AbsolutePath,
  destination: AbsolutePath,
}).annotate({ identifier: "MkChadControls.ChangeDirectoryInput" })
export interface ChangeDirectoryInput extends Schema.Schema.Type<typeof ChangeDirectoryInput> {}

/** Cooperative correctness refusals; these do not implement object ACLs or filesystem confinement. Missing Sessions use the native typed not-found error. */
export const DirectoryRefusal = Schema.Literals([
  "stale_source",
  "blocked",
  "missing_directory",
  "not_directory",
  "not_git",
  "origin_missing",
  "origin_mismatch",
]).annotate({ identifier: "MkChadControls.DirectoryRefusal" })
export type DirectoryRefusal = typeof DirectoryRefusal.Type

/** Confirmed completion/noop includes the authoritative Session after admission restoration. Precommit failure changes nothing. Transport/event loss requires exact read, never automatic mutation retry; no durable deduplication is supplied. */
export const ChangeDirectoryResult = Schema.Union([
  Schema.Struct({ type: Schema.Literal("completed"), session: Session.Info }),
  Schema.Struct({ type: Schema.Literal("noop"), session: Session.Info }),
  Schema.Struct({ type: Schema.Literal("refused"), reason: DirectoryRefusal }),
  Schema.Struct({ type: Schema.Literal("precommit_failed") }),
]).annotate({ identifier: "MkChadControls.ChangeDirectoryResult" })
export type ChangeDirectoryResult = typeof ChangeDirectoryResult.Type

/** Selected Session only; the control discovers no instructions until the next explicit execution. */
export const ReloadContextInput = Schema.Struct({ sessionID: SessionID }).annotate({
  identifier: "MkChadControls.ReloadContextInput",
})
export interface ReloadContextInput extends Schema.Schema.Type<typeof ReloadContextInput> {}

/** Confirmed outcomes follow admission restoration. Failure leaves the baseline unchanged but may have interrupted work. Transport/notification loss is uncertain and must not trigger automatic retry. No durable operation receipt is supplied. */
export const ReloadContextResult = Schema.Union([
  Schema.Struct({ type: Schema.Literal("idle_complete") }),
  Schema.Struct({ type: Schema.Literal("interrupted_complete") }),
  Schema.Struct({ type: Schema.Literal("refused"), reason: Schema.Literal("control_in_progress") }),
  Schema.Struct({
    type: Schema.Literal("failed_before_reset"),
    interrupted: Schema.Boolean,
    reason: Schema.Literals(["quiescence_failed", "quiescence_timeout", "reset_failed"]),
  }),
]).annotate({ identifier: "MkChadControls.ReloadContextResult" })
export type ReloadContextResult = typeof ReloadContextResult.Type

/** Exact durable target expected by the selected request context. Identity is targeting, not authorization. */
export const ReloadLocationInput = Schema.Struct({
  sessionID: SessionID,
  expectedLocation: Location.Ref,
}).annotate({ identifier: "MkChadControls.ReloadLocationInput" })
export interface ReloadLocationInput extends Schema.Schema.Type<typeof ReloadLocationInput> {}

/** Refusal precedes disposal. Completion proves old Scope closure and native replacement activation after admission restoration. Failed recovery has a terminal native failure and restored admission; uncertainty cannot confirm lifecycle/restoration within the bound. Response loss must never automatically retry; no durable operation receipt is supplied. */
export const ReloadLocationResult = Schema.Union([
  Schema.Struct({ type: Schema.Literal("completed") }),
  Schema.Struct({
    type: Schema.Literal("refused"),
    reason: Schema.Literals(["stale_context", "blocked", "control_in_progress"]),
  }),
  Schema.Struct({ type: Schema.Literal("recovery_failed") }),
  Schema.Struct({ type: Schema.Literal("uncertain") }),
]).annotate({ identifier: "MkChadControls.ReloadLocationResult" })
export type ReloadLocationResult = typeof ReloadLocationResult.Type
