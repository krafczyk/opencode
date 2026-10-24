/** Host-local MkChad seams, including trusted native child Session rules; registration/reads do not call the HTTP client, admit input or execute work. Native validation/authorization failures reject without inventing authority. */
import type {
  DeliverySnapshot,
  SubagentBinding,
  SubagentCorrelation,
  SubagentObservation,
  SubagentReference,
} from "../effect/mkchad.js"
import type { Info, ToolContext } from "./tool.js"
import type { Registration } from "./registration.js"
import type { SessionTextProjection } from "./session.js"
export type { SubagentChild } from "../effect/mkchad.js"
export { Permission } from "@opencode/schema/permission"

/** Additional host-local operations available to native Promise plugins. */
export interface MkChadDomain {
  /** Optional actual-host feature flag, forwarded only when native support exists: trackSubagent validates/detaches child.permissions as native Permission.Ruleset and refuses continuation rule mismatches before switching/admission. Check === true before registering a rules-requiring consumer; old trackSubagent presence or managed version cannot prove support. Absent on older/durable-only hosts. Reading this readonly fact has no side effects or dispatch authority; operations still reject after unload. */
  readonly subagentPermissions?: true
  /** Optional actual-host support for child.scratch's exact execution-scoped TMPDIR/TMP/TEMP lease. Check === true before preparing scratch-dependent work; old hosts discard unknown fields. Native restores owned keys before successor ownership and retains released/retained proof, but never deletes the consumer's directory. No dispatch/cleanup authority follows from the flag alone. */
  readonly subagentScratch?: true
  /**
   * Optional native pre-flattening capability: register a callback in the existing
   * Session hook chain. Edit only transient source-correlated user `text`; stored
   * originals and authority stay intact. Read delivery() independently. Receives
   * an invocation AbortSignal for cancellation of bounded work. Returns a scoped
   * disposable registration; rejection/interruption aborts derivation. Unload
   * rejects future registration and held completion. Registration performs no
   * provider work, admission or persistence. Absent on older hosts; detecting an
   * arbitrary session.hook key is not capability detection.
   */
  readonly projectText?: (
    callback: (event: SessionTextProjection, context: { readonly signal: AbortSignal }) => Promise<void> | void,
  ) => Promise<Registration>
  /** Wrap the captured producer-marked native Subagent executor, including registration as ce_task or a CodeMode tool. Rejects executors not captured from this activation's editor or lacking native provenance. Binding/native child options are validated/detached per canonical invocation before native child side effects. Optional child.permissions is the exact native ordered Permission.Ruleset selected by this trusted callback, never model input; parent approvals remain native, omission preserves inheritance, and continuation mismatches reject before switching/admission. Require subagentPermissions === true when supplying rules. Optional direct epoch/generation fences unused claims across internal-only batches; omission retains native-generation fencing. Native result, Cause, parent authorization and awaited progress remain intact. Missing/mismatched context and duplicate/stale/malformed/inflight/capacity claims reject; unused wrappers expire at unload while consumed native owners outlive it with frozen bindings. */
  readonly trackSubagent: (
    execute: Info["execute"],
    binding: (context: ToolContext) => Promise<SubagentBinding>,
  ) => Info["execute"]
  /** Detached exact retained facts; malformed/wrong/lost/acknowledged references yield unknown. Unload rejects. No execution, wake, wait, provider work or cleanup. */
  readonly observeSubagent: (reference: SubagentReference) => Promise<SubagentObservation>
  /** Read-only lost-response reconciliation by exact canonical correlation. Unknown is not dispatch authority. Unload rejects; never starts another child or provider request. */
  readonly reconcileSubagent: (correlation: SubagentCorrelation) => Promise<SubagentObservation>
  /** Release one exact settled retention slot, returning retired. Unknown/unsettled retains it and blocks cleanup; unload rejects. No filesystem cleanup, cancellation, waiting or provider work. */
  readonly retireSubagent: (
    reference: SubagentReference,
  ) => Promise<{ readonly state: "unknown" | "unsettled" | "retired" }>
  /**
   * Read a detached latest complete ordered post-projection batch and retained
   * latest direct-bearing batch/cursor. Native generation advances on every batch;
   * direct generation only on direct-bearing batches. Zero means no corresponding
   * delivery in this Session epoch. Rejects malformed/unknown Session or
   * unload. No authority reconstruction, admission, mutation or wakeup occurs.
   */
  readonly delivery: (input: { readonly sessionID: string }) => Promise<DeliverySnapshot>
  /**
   * Read the effective local shell environment for an existing session, or replace
   * its complete process-local snapshot when `variables` is provided. Merge the
   * returned string map before adding scratch variables to preserve inherited
   * values. An empty map deliberately removes inherited values. Child snapshots
   * are independent; this method does not copy a parent's snapshot automatically.
   * Returns a detached map. Rejects malformed input, unknown sessions and calls
   * after plugin unload. No provider work, wakeup, persistence or cleanup occurs.
   */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Promise<Readonly<Record<string, string>>>
}
