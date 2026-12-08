/** Browser-safe exact-target editor relay contracts. Identities correlate UI
 * lifetimes, not authorization. Native transport authentication remains required.
 */
export * as MkchadEditor from "./mkchad-editor.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { SessionID } from "./session-id.js"
import { ProjectID } from "./project-id.js"
import { optional } from "./schema.js"

/** Opaque caller correlation, bounded to 128 characters. Never carries credentials. */
export const Correlation = Schema.String.annotate({ identifier: "MkchadEditor.Correlation" }).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(128),
)
export type Correlation = Schema.Schema.Type<typeof Correlation>

/** Register one active Session UI surface. A fresh tabID and increasing generation
 * are required after unmount/replacement. Only the owning launcher supplies launchID.
 */
export const Registration = Schema.Struct({
  clientID: Correlation,
  tabID: Correlation,
  generation: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  launchID: optional(Correlation),
  sessionID: SessionID.check(Schema.isMaxLength(128)),
}).annotate({ identifier: "MkchadEditor.Registration" })
export interface Registration extends Schema.Schema.Type<typeof Registration> {}

/** Server-issued lifetime identity, captured whole for each action. Native Session
 * placement supplies Location/project; id fences closed/replaced surface lifetimes.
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

/** Closed native UI action set. Append edits without submission. Append/submit
 * require an editable mounted composer. Command dispatches a selected native
 * keymap command; selection navigates to a native Session in the same Location.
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

/** Invocation IDs bind once and are never automatically retried. TTL is 1–5000
 * milliseconds from server admission; expired unclaimed work cannot execute later.
 */
export const Invocation = Schema.Struct({
  id: Correlation,
  target: Target,
  action: Action,
  ttlMs: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
}).annotate({ identifier: "MkchadEditor.Invocation" })
export interface Invocation extends Schema.Schema.Type<typeof Invocation> {}

/** Single-claim delivery with a server Unix-millisecond deadline. The UI must
 * enforce its remaining lease and recheck the target at the actual action boundary.
 */
export const Delivery = Schema.Struct({
  id: Correlation,
  target: Target,
  action: Action,
  expiresAt: Schema.Number,
}).annotate({ identifier: "MkchadEditor.Delivery" })
export interface Delivery extends Schema.Schema.Type<typeof Delivery> {}

/** UI completion, never provider completion. Acknowledged is native command
 * dispatch only; uncertain forbids blind mutation resend.
 */
export const Completion = Schema.Literals([
  "completed",
  "acknowledged",
  "refused",
  "stale",
  "expired",
  "uncertain",
]).annotate({ identifier: "MkchadEditor.Completion" })
export type Completion = Schema.Schema.Type<typeof Completion>

/** Accepted means relay admission; executing means claimed, neither confirms UI
 * completion. Completed is UI/native admission completion; acknowledged is command
 * dispatch only. Stale/refused/expired reject work; uncertain never permits resend.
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

/** Observational explicit registration or launch selection. Omission never chooses
 * first/latest by directory. Callers bound startup polling themselves.
 */
export const Resolve = Schema.Struct({ launchID: optional(Correlation), targetID: optional(Correlation) }).annotate({
  identifier: "MkchadEditor.Resolve",
})
export interface Resolve extends Schema.Schema.Type<typeof Resolve> {}

/** Only ready carries an exact Target. Missing/unavailable selection returns
 * target-required, invalidated selection stale, conflicting input refused.
 * Resolution dispatches no action and starts no provider work.
 */
export const Resolution = Schema.Union([
  Schema.Struct({ state: Schema.Literal("ready"), target: Target }),
  Schema.Struct({ state: Schema.Literals(["target-required", "stale", "refused"]) }),
]).annotate({ identifier: "MkchadEditor.Resolution" })
export type Resolution = Schema.Schema.Type<typeof Resolution>

/** Exact outcome correlation; unknown receipts return uncertain without mutation. */
export const Receipt = Schema.Struct({ id: Correlation, target: Target }).annotate({
  identifier: "MkchadEditor.Receipt",
})
export interface Receipt extends Schema.Schema.Type<typeof Receipt> {}

/** Claimant result. Invocation id and complete Target must match before settlement. */
export const Acknowledgment = Schema.Struct({ ...Receipt.fields, state: Completion }).annotate({
  identifier: "MkchadEditor.Acknowledgment",
})
export interface Acknowledgment extends Schema.Schema.Type<typeof Acknowledgment> {}

/** Each invocation is returned at most once. An empty claim does not mean completion. */
export const Claimed = Schema.Struct({
  state: Schema.Literals(["ready", "stale"]),
  actions: Schema.Array(Delivery),
}).annotate({ identifier: "MkchadEditor.Claimed" })
export interface Claimed extends Schema.Schema.Type<typeof Claimed> {}
