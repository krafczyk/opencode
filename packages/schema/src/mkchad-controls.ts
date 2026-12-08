/** Browser-safe scoped observations, mutation inputs and confirmed/refusal outcomes. Process-local ownership never crosses this boundary. */
export * as MkChadControls from "./mkchad-controls.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { ProjectID } from "./project-id.js"
import { SessionID } from "./session-id.js"
import { Session } from "./session.js"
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

/** Exact idle-only directory mutation. Absolute expectedSource rejects delayed dispatch; destination must already exist. Neither path requests worktree creation. */
export const ChangeDirectoryInput = Schema.Struct({
  sessionID: SessionID,
  expectedSource: AbsolutePath,
  destination: AbsolutePath,
}).annotate({ identifier: "MkChadControls.ChangeDirectoryInput" })
export interface ChangeDirectoryInput extends Schema.Schema.Type<typeof ChangeDirectoryInput> {}

/** Cooperative placement refusals, not filesystem confinement or authorization. Missing Session uses native not-found. */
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

/** Confirmation follows restored admission and includes authoritative placement. Precommit failure changes nothing. Event/response loss requires exact Session read, never automatic retry; there is no durable operation receipt or deduplication. */
export const ChangeDirectoryResult = Schema.Union([
  Schema.Struct({ type: Schema.Literal("completed"), session: Session.Info }),
  Schema.Struct({ type: Schema.Literal("noop"), session: Session.Info }),
  Schema.Struct({ type: Schema.Literal("refused"), reason: DirectoryRefusal }),
  Schema.Struct({ type: Schema.Literal("precommit_failed") }),
]).annotate({ identifier: "MkChadControls.ChangeDirectoryResult" })
export type ChangeDirectoryResult = typeof ChangeDirectoryResult.Type

/** Exact selected Session. Instructions are discovered only by the next explicit execution, not by reload. */
export const ReloadContextInput = Schema.Struct({ sessionID: SessionID }).annotate({
  identifier: "MkChadControls.ReloadContextInput",
})
export interface ReloadContextInput extends Schema.Schema.Type<typeof ReloadContextInput> {}

/** Confirmed completion follows admission restoration. Pre-reset failure preserves the baseline but may interrupt work. Transport/notification loss is uncertain: reconcile the original Session, never automatically retry. No durable operation receipt is supplied. */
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

/** Refusal precedes disposal. Completion proves old Scope closure and native replacement graph construction after admission restoration, not asynchronous plugin activation. Terminal native failure restores admission; a deadline cannot confirm closure/restoration and reports uncertainty. Response loss never automatically retries; no durable operation receipt is supplied. */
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
