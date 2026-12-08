/** Optional host-local native tracking/projection and required delivery/environment interfaces. No HTTP client domain is duplicated. */
import type { Effect, Schema, Scope } from "effect"
import type { Permission } from "@opencode/schema/permission"
import type { Tool } from "@opencode/schema/tool"
import type { Model } from "@opencode/schema/model"
import type { PromptInput } from "@opencode/schema/prompt-input"
import type { SessionTextProjection } from "./session.js"
import type { Registration } from "./registration.js"
export { Permission } from "@opencode/schema/permission"

/** Host-selected native child options, never model arguments or metadata. Optional host methods/flags advertise support, not this type alone. Native leaf authorization and execution remain host-owned; unknown options refuse. */
export interface SubagentChild {
  /** Existing local directory, relative to the parent or absolute. Native external-directory approval applies; continuation must already match before any mutation. Omission preserves native placement. */
  readonly directory?: string
  /** Overlay merged into the effective parent snapshot for a new child, or the existing child's own snapshot for continuation (defined host values if absent). Never replaces parent/process.env; scratch temporary keys retain their separate native lifetime. */
  readonly environment?: Readonly<Record<string, string>>
  /** Explicit typed native attachments, authorized and materialized in selected placement before admission. Invalid/unsupported/missing sources fail natively. */
  readonly files?: PromptInput.Prompt["files"]
  /** Native agent references retained alongside expanded mentions; these do not select the execution agent. */
  readonly agents?: PromptInput.Prompt["agents"]
  /** Expand native typed @file/@directory/@agent references at the selected child's Location before child mutation/progress/admission, with canonical parent read/external approval. Text and offsets are retained; unknown mentions stay literal. Omission/false preserves ordinary native text. Non-local file attachments fail instead of reading host paths. */
  readonly resolveReferences?: boolean
  /** Ordered native Session rules, validated and detached at the trusted binding boundary. Replaces full parent Session-rule inheritance only for new children; [] supplies no Session rules. Omission preserves native inheritance/continuation. Explicit continuation rules must structurally equal the existing child's rules, including order, or fail Tool.Error before agent/model/environment mutation, progress or admission. This is not a derived/subset policy: the trusted consumer owns derivation; native parent permissions, agent/depth and resource checks still apply. Does not authorize parent work or allocate scratch. */
  readonly permissions?: Permission.Ruleset
  /** Consumer-owned absolute scratch directory. Core tracking acquires TMPDIR/TMP/TEMP inside the exclusive child Scope after native checks and before progress/admission. Ordinary descendants inherit only the temporary overlay; independent direct resumes remain allowed but their local Shells see the unscoped baseline. Exact successful child/descendant/background closure restores owned keys before tracked-child successors; failed closure retains facts/values. Native never allocates/deletes the directory. Only exact settled + released (or unapplied with independent allocation proof) can support consumer cleanup. Public forwarding/capability advertisement remains separate; this type alone is not support. */
  readonly scratch?: { readonly directory: string }
}

/** Native delivered-input fence. A direct fence survives internal-only batches, never new direct input. */
export interface SubagentGeneration {
  readonly epoch: string
  readonly generation: number
}

/** Trusted, validated, detached binding for one canonical native invocation. Unknown fields refuse before child effects. Request JSON is opaque correlation, never execution or serving authority. */
export interface SubagentBinding {
  readonly requestID: string
  readonly request: Readonly<Record<string, Schema.Json>>
  readonly delivery: SubagentGeneration
  readonly direct?: SubagentGeneration
  readonly child?: SubagentChild
}

/** Exact parent invocation/request lookup; read-only reconciliation cannot recreate dispatch authority. */
export interface SubagentCorrelation {
  readonly parentSessionID: string
  readonly messageID: string
  readonly toolCallID: string
  readonly requestID: string
}

/** Host-issued process-local child/input reservation. Presence proves neither admission nor settlement. */
export interface SubagentReference extends SubagentCorrelation {
  readonly id: string
  readonly childSessionID: string
  readonly inputMessageID: string
}

/** Exact non-error completed assistant serving fact, never a request selector or physical-provider attestation. */
export interface SubagentServing {
  readonly assistantMessageID: string
  readonly model: Model.Ref
  readonly variant: "host-observed" | "unverified"
  readonly physicalProvider: "unverified"
  readonly evidence: "native-assistant"
  readonly delivery: SubagentGeneration
}

/** Detached native resource facts. Only exact successful Job/drain/descendant closure settles; unknown retains consumer recovery identity. Scratch facts do not establish directory ownership or permit deletion alone. */
export type SubagentObservation =
  | { readonly state: "unknown" }
  | {
      readonly state: "unsettled" | "settled"
      readonly reference: SubagentReference
      readonly binding: SubagentBinding
      readonly jobGeneration?: string
      readonly drainGeneration?: string
      readonly info?: {
        readonly id: string
        readonly status: "running" | "completed" | "error" | "cancelled"
        readonly output?: string
      }
      readonly serving: readonly SubagentServing[]
      readonly scratch?: {
        readonly directory: string
        readonly environment: "unapplied" | "active" | "released" | "retained"
      }
    }

/** Exact native retention acknowledgment; never cancellation, cleanup or notification acknowledgment. */
export interface SubagentRetirement {
  readonly state: "unknown" | "unsettled" | "retired"
}

/** One projected batch entry; original input is host-captured, never transcript-inferred. */
export interface DeliveryFact {
  readonly messageID: string
  readonly type: "user" | "synthetic"
  readonly origin: "direct" | "internal"
  readonly requestID?: string
  readonly original?: Readonly<Record<string, unknown>>
}

/** Detached latest ordered native batch and retained latest direct-bearing batch. Both share the Session epoch; native generation advances on all nonempty batches, direct generation only on direct-bearing batches. Retention is process-local and never reconstructed from history. */
export interface DeliverySnapshot {
  readonly epoch: string
  readonly generation: number
  batch: DeliveryFact[]
  readonly direct: {
    readonly generation: number
    readonly deliveryGeneration: number
    readonly batch: readonly DeliveryFact[]
  }
}

/** Host-only additions; no existing Effect client method is redefined. */
export interface MkChadDomain {
  /** Present only with the native child-rule owner; not version negotiation or authorization. */
  readonly subagentPermissions?: true
  /** Present only with the exact native scratch/restoration owner; not directory cleanup authority. */
  readonly subagentScratch?: true
  /** Register a transient pre-lowering text projector in this activation. Only text edits apply; source identities and durable input are unchanged. Failure, interruption or disposal aborts derivation without raw fallback. Explicit disposal and activation teardown are idempotent; late callback completion cannot apply edits. Absent when the hook owner is unavailable. */
  readonly projectText?: (
    callback: (event: SessionTextProjection) => Effect.Effect<void, unknown>,
  ) => Effect.Effect<Registration, unknown, Scope.Scope>
  /** Wrap only a captured producer-marked native leaf, preserving canonical context, native authorization/depth and awaited progress. Binding is host-only; malformed/stale/unloaded/duplicate claims fail Tool.Error before child effects. Unsupported child preparation fields refuse. Unload invalidates unused dispatch, not consumed native lifetimes. Absent without the native owner. */
  readonly trackSubagent?: (
    execute: Tool.Info["execute"],
    binding: (context: Tool.Context) => Effect.Effect<SubagentBinding, Tool.Error>,
  ) => Tool.Info["execute"]
  /** Observe the exact host reference without waking, dispatching or scanning history. Missing/retired/other-host references return unknown; malformed inputs reject and unloaded accessors fail. */
  readonly observeSubagent?: (reference: SubagentReference) => Effect.Effect<SubagentObservation, unknown>
  /** Reconcile lost responses by exact invocation/request identity, read-only. Unknown never implies settlement or retry safety. Malformed inputs reject; unload fails. */
  readonly reconcileSubagent?: (correlation: SubagentCorrelation) => Effect.Effect<SubagentObservation, unknown>
  /** Release only the exact successfully closed native retention slot, after consumer-owned cleanup. Unknown/unsettled release nothing. Does not delete directories, cancel work or acknowledge notifications; malformed inputs/unload fail. */
  readonly retireSubagent?: (reference: SubagentReference) => Effect.Effect<SubagentRetirement, unknown>
  /** Read detached latest post-projection delivery and direct-bearing batches for an existing Session. Zero generations mean no local delivery. Malformed/unknown Sessions and unloaded accessors fail. Does not admit, resume, reconstruct authority or mutate facts. */
  readonly delivery: (input: { readonly sessionID: string }) => Effect.Effect<DeliverySnapshot, unknown>
  /** Read or replace an existing Session's full process-local shell environment snapshot. Returns a detached observational string map, including active/retained scratch; merge before ordinary overlays. Local Shell execution separately selects temporary keys by its exact inherited resource generation. Children have independent snapshots. Snapshot writes neither acquire native scratch leases nor prove closure; exact native leases restore only still-owned keys. Malformed/unknown Sessions or unloaded accessors fail. Does not execute, wake or persist work. */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Effect.Effect<Readonly<Record<string, string>>, unknown>
}
