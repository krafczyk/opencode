/** Browser-safe exact-target editor relay contracts. All identities are correlation,
 * not authorization; native transport authentication remains required. No action
 * implies submission except explicit submit or a deliberately selected native command.
 */
export * as MkchadEditor from "./mkchad-editor.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { SessionID } from "./session-id.js"
import { ProjectID } from "./project-id.js"
import { optional } from "./schema.js"

/** Opaque caller correlation, bounded to 128 characters. Never carries credentials. */
export const Correlation = Schema.String.annotate({
  identifier: "MkchadEditor.Correlation",
}).check(Schema.isMinLength(1), Schema.isMaxLength(128))
export type Correlation = Schema.Schema.Type<typeof Correlation>

/** Register one keyed active Session UI (composer, permission or form surface).
 * A fresh tabID/generation is required after unmount or actual surface replacement.
 * launchID is supplied only by the owning launcher; omission requires explicit selection.
 */
export const Registration = Schema.Struct({
  clientID: Correlation,
  tabID: Correlation,
  generation: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  launchID: optional(Correlation),
  sessionID: SessionID.check(Schema.isMaxLength(128)),
}).annotate({ identifier: "MkchadEditor.Registration" })
export interface Registration extends Schema.Schema.Type<typeof Registration> {}

/** Server-issued registration identity, captured as a whole for every action.
 * Session and Location/project are native facts; id fences closed/replaced UI lifetimes.
 */
export const Target = Schema.Struct({
  id: Correlation,
  clientID: Correlation,
  tabID: Correlation,
  generation: Registration.fields.generation,
  sessionID: Registration.fields.sessionID,
  location: Schema.Struct({ directory: Location.PublicRef.fields.directory.check(Schema.isMaxLength(4096)) }),
  projectID: ProjectID.check(Schema.isMaxLength(128)),
}).annotate({ identifier: "MkchadEditor.Target" })
export interface Target extends Schema.Schema.Type<typeof Target> {}

/** Closed UI action set. Append edits the current native draft, never submits;
 * append and explicit submit refuse when no editable native composer is mounted.
 * Command names a reachable native keymap command (including permission/form/review
 * UI commands); selection navigates to a canonical Session in the same Location.
 */
export const Action = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("append"),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(65_536)),
  }),
  Schema.Struct({ type: Schema.Literal("submit") }),
  Schema.Struct({ type: Schema.Literal("command"), command: Correlation }),
  Schema.Struct({ type: Schema.Literal("selection"), sessionID: Registration.fields.sessionID }),
]).annotate({ identifier: "MkchadEditor.Action" })
export type Action = Schema.Schema.Type<typeof Action>

/** Invocation IDs are never automatically retried. TTL is 1–5000 ms, measured
 * from server admission; expiration before claim cannot execute later.
 */
export const Invocation = Schema.Struct({
  id: Correlation,
  target: Target,
  action: Action,
  ttlMs: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
}).annotate({ identifier: "MkchadEditor.Invocation" })
export interface Invocation extends Schema.Schema.Type<typeof Invocation> {}

/** Single-claim delivery. expiresAt is server Unix milliseconds; TUI also enforces
 * its local remaining lease and rechecks the target at the actual UI action boundary.
 */
export const Delivery = Schema.Struct({
  id: Correlation,
  target: Target,
  action: Action,
  expiresAt: Schema.Number,
}).annotate({
  identifier: "MkchadEditor.Delivery",
})
export interface Delivery extends Schema.Schema.Type<typeof Delivery> {}

/** Completion is UI-operation completion, not provider completion. acknowledged
 * means native command dispatch only. uncertain forbids blind mutation resend.
 */
export const Completion = Schema.Literals([
  "completed",
  "acknowledged",
  "refused",
  "stale",
  "expired",
  "uncertain",
]).annotate({
  identifier: "MkchadEditor.Completion",
})
export type Completion = Schema.Schema.Type<typeof Completion>
/** Relay admission/execution and UI-result observation. state accepted means relay
 * admission; executing means claimed, neither confirms UI completion. completed
 * means UI-operation completion/native admission; acknowledged means native command
 * dispatch only, not asynchronous command completion. Neither is provider completion.
 * stale reports an invalid target, refused a rejected operation, and expired a
 * missed invocation deadline. uncertain means the result is unknown and never
 * authorizes blind mutation resend; already-admitted work remains native-owned.
 */
export const Outcome = Schema.Struct({
  state: Schema.Literals([
    "accepted",
    "executing",
    "completed",
    "acknowledged",
    "refused",
    "stale",
    "expired",
    "uncertain",
  ]),
}).annotate({ identifier: "MkchadEditor.Outcome" })
export interface Outcome extends Schema.Schema.Type<typeof Outcome> {}

/** Observational resolution. Missing selection never chooses first/latest by cwd.
 * Poll only within a caller-owned startup bound, then fail target-required.
 */
export const Resolve = Schema.Struct({ launchID: optional(Correlation), targetID: optional(Correlation) }).annotate({
  identifier: "MkchadEditor.Resolve",
})
export interface Resolve extends Schema.Schema.Type<typeof Resolve> {}
/** Registration/resolution result. Only ready carries the whole exact Target to
 * capture for later actions. target-required reports missing/unavailable selection,
 * stale an invalidated target, and refused a rejected request. No implicit first,
 * latest or fallback target is chosen, including by directory. Producing this
 * result dispatches no action and starts no provider work.
 */
export const Resolution = Schema.Union([
  Schema.Struct({ state: Schema.Literal("ready"), target: Target }),
  Schema.Struct({ state: Schema.Literals(["target-required", "stale", "refused"]) }),
]).annotate({ identifier: "MkchadEditor.Resolution" })
export type Resolution = Schema.Schema.Type<typeof Resolution>

/** Exact receipt correlation; unknown receipts return uncertain without mutation. */
export const Receipt = Schema.Struct({ id: Correlation, target: Target }).annotate({
  identifier: "MkchadEditor.Receipt",
})
export interface Receipt extends Schema.Schema.Type<typeof Receipt> {}
/** The claimant's result. Receipt IDs and complete Target must match. */
export const Acknowledgment = Schema.Struct({ ...Receipt.fields, state: Completion }).annotate({
  identifier: "MkchadEditor.Acknowledgment",
})
export interface Acknowledgment extends Schema.Schema.Type<typeof Acknowledgment> {}
/** Each invocation is returned at most once; empty does not mean completion. */
export const Claimed = Schema.Struct({
  state: Schema.Literals(["ready", "stale"]),
  actions: Schema.Array(Delivery),
}).annotate({ identifier: "MkchadEditor.Claimed" })
export interface Claimed extends Schema.Schema.Type<typeof Claimed> {}
