/** Promise host-local delivery/environment and optional native tracking/projection interfaces. Shared types import no Core or Server runtime. */
import type {
  DeliverySnapshot,
  SubagentBinding,
  SubagentReference,
  SubagentCorrelation,
  SubagentObservation,
  SubagentRetirement,
} from "../effect/mkchad.js"
import type { SessionTextProjection } from "../effect/session.js"
import type { Registration } from "./registration.js"
import type { Info, ToolContext } from "./tool.js"
export type {
  SubagentChild,
  SubagentBinding,
  SubagentReference,
  SubagentCorrelation,
  SubagentObservation,
  SubagentRetirement,
  SubagentServing,
  SubagentGeneration,
} from "../effect/mkchad.js"
export { Permission } from "@opencode/schema/permission"

/** Host-local operations available to native Promise plugins. */
export interface MkChadDomain {
  /** True only when the host supplies native ordered child-rule support. Not authorization. */
  readonly subagentPermissions?: true
  /** True only when the host supplies exact scoped scratch/restoration facts. Not cleanup authority. */
  readonly subagentScratch?: true
  /** Register an activation-owned pre-lowering text projector. Callback receives native cancellation; only text edits apply. Rejection, interruption or disposal aborts derivation without raw fallback. Explicit/activation disposal is idempotent. Absent without the native hook owner. */
  readonly projectText?: (
    callback: (event: SessionTextProjection, context: { readonly signal: AbortSignal }) => Promise<void> | void,
  ) => Promise<Registration>
  /** Wrap a captured native executor only. The original canonical invocation and fiber ownership cross Promise callbacks by object identity; copying context cannot confer authority. Native validation/auth/depth/progress remain native. Unsupported child preparation fields refuse. Rejects invalid/stale/unloaded claims; native Causes survive rethrow. Consumed lifetimes survive unload. Absent without the native owner. */
  readonly trackSubagent?: (
    execute: Info["execute"],
    binding: (context: ToolContext) => Promise<SubagentBinding>,
  ) => Info["execute"]
  /** Read exact detached native facts; no wake, execution or history scan. Missing/retired references return unknown; malformed inputs/unload reject. */
  readonly observeSubagent?: (reference: SubagentReference) => Promise<SubagentObservation>
  /** Read-only lost-response reconciliation; unknown retains recovery identity, never grants retry safety. Malformed inputs/unload reject. */
  readonly reconcileSubagent?: (correlation: SubagentCorrelation) => Promise<SubagentObservation>
  /** Acknowledge only exact successfully closed native retention, after consumer cleanup. Unknown/unsettled release nothing; no cancellation, directory deletion or notification acknowledgment. Malformed inputs/unload reject. */
  readonly retireSubagent?: (reference: SubagentReference) => Promise<SubagentRetirement>
  /** Read detached latest post-projection delivery and direct-bearing batches. Zero generations mean no local delivery. Rejects malformed/unknown Sessions and unload; never admits, resumes, reconstructs authority or mutates facts. */
  readonly delivery: (input: { readonly sessionID: string }) => Promise<DeliverySnapshot>
  /** Read or replace an existing Session's entire process-local shell environment snapshot. Returns a detached observational string map, including active/retained scratch; merge before ordinary overlays. Local Shell execution separately selects temporary keys by its exact inherited resource generation. Children have independent snapshots. Snapshot writes do not acquire native scratch leases or prove closure; native leases restore only still-owned keys. Rejects malformed/unknown Sessions and unload; no execution, persistence, wakeup or cleanup. */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Promise<Readonly<Record<string, string>>>
}
