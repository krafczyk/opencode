/** Effect interfaces for scoped host-local operations, including transient text projection; failures propagate without inventing delivery authority. */
import type { Effect, Scope } from "effect"
import type { Tool } from "@opencode/schema/tool"
import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Registration } from "./registration.js"
import type { SessionTextProjection } from "./session.js"

/** Consumer-owned frozen attempt payload; the host authenticates delivery and invocation independently of this JSON. */
export interface SubagentBinding {
  readonly requestID: string
  readonly request: Readonly<Record<string, unknown>>
  readonly delivery: { readonly epoch: string; readonly generation: number }
  /** Optional direct-authority fence, distinct from native delivery freshness. Internal-only promotion cannot invalidate it; a new direct batch or Session epoch does. */
  readonly direct?: { readonly epoch: string; readonly generation: number }
  /** Host-selected local child inputs, never decoded from model tool arguments. Omission preserves ordinary native behavior. */
  readonly child?: SubagentChild
}

/** Opt-in native-leaf preparation. Relative references resolve at the selected child directory; files/agents use canonical PromptInput and SessionPrompt materialization. Environment is an overlay merged with the effective parent's local snapshot for a new child or the existing child's own snapshot for continuation, falling back to defined host values when the selected snapshot is absent, before child replacement; no global environment mutation. Directory must be an existing local directory; a continuing child must already be there. Native read/external-directory and agent/depth permissions still apply. Scratch paths are consumer-owned environment values, never cleanup instructions. */
export interface SubagentChild {
  readonly directory?: string
  readonly environment?: Readonly<Record<string, string>>
  readonly resolveReferences?: boolean
  readonly files?: PromptInput.Prompt["files"]
  readonly agents?: PromptInput.Prompt["agents"]
}

/** Exact host-issued reference. Every field must match; UUID id is independent of reused Session/Job IDs and timestamps. */
export interface SubagentReference {
  readonly id: string
  readonly parentSessionID: string
  readonly messageID: string
  readonly toolCallID: string
  readonly requestID: string
  readonly childSessionID: string
  readonly inputMessageID: string
}

/** Read-only lookup identity for a lost response. Lookup never creates dispatch authority. */
export type SubagentCorrelation = Pick<SubagentReference, "parentSessionID" | "messageID" | "toolCallID" | "requestID">

/** Completed native assistant evidence in the exact drain after the owned input was promoted. This is host-observed identity, not physical-provider attestation. */
export interface SubagentServing {
  readonly assistantMessageID: string
  readonly model: { readonly providerID: string; readonly id: string; readonly variant?: string }
  readonly variant: "host-observed" | "unverified"
  readonly physicalProvider: "unverified"
  readonly evidence: "native-assistant"
  readonly delivery: { readonly epoch: string; readonly generation: number }
}

/** Detached process-local owner facts. Unknown/pending is never a resource cleanup receipt. Settlement requires both exact child and Job resource closure. */
export type SubagentObservation =
  | { readonly state: "unknown" }
  | {
      readonly state: "unsettled" | "settled"
      readonly reference: SubagentReference
      readonly binding: SubagentBinding
      readonly jobGeneration?: string
      readonly drainGeneration?: string
      readonly info?: {
        readonly status: "running" | "completed" | "error" | "cancelled"
        readonly output?: string
        readonly error?: string
      }
      readonly serving: readonly SubagentServing[]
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
  /**
   * Optional native pre-flattening capability: register a callback in the existing
   * Session hook chain. Edits only transient source-correlated user text, never
   * accepted input or authority; use delivery() independently. Returns a scoped
   * disposable registration. Callback failure/interruption aborts derivation;
   * unload refuses registration and held callback completion. No provider work,
   * admission or persistence occurs on registration. Absent on older hosts.
   */
  readonly projectText?: (
    callback: (event: SessionTextProjection) => Effect.Effect<void, unknown>,
  ) => Effect.Effect<Registration, unknown, Scope.Scope>
  /** Wrap the producer-marked native Subagent executor in the existing registry, including registration as ce_task or a CodeMode tool. Binding runs per canonical invocation; detached JSON/native child options are validated before admission. `delivery` must be current at preparation. Optional `direct` fences unused claims on direct generation rather than subsequent internal-only batches; omission retains native-generation fencing. Returns unchanged native result/Cause/progress/permissions. Non-native executor/invocation, missing/mismatched context, duplicate ownership, malformed/stale binding, inflight child or capacity fails with Tool.Error before admission. Unload invalidates unused wrappers; consumed attempts stay frozen and outlive activation. */
  readonly trackSubagent: (
    execute: Tool.Info["execute"],
    binding: (context: Tool.Context) => Effect.Effect<SubagentBinding, unknown>,
  ) => Tool.Info["execute"]
  /** Observe one exact retained reference. Wrong/malformed/lost/acknowledged references return unknown; unload fails. No provider work, wait, wake, resume or cleanup. */
  readonly observeSubagent: (reference: SubagentReference) => Effect.Effect<SubagentObservation, unknown>
  /** Recover read-only facts for a lost response by exact canonical correlation. Unknown returns unknown, not execution authority. Unload fails; no admission, provider work or wake. */
  readonly reconcileSubagent: (correlation: SubagentCorrelation) => Effect.Effect<SubagentObservation, unknown>
  /** Acknowledge exactly settled retention and release its one slot. Returns unknown/unsettled without releasing anything, or retired. Unload fails. Never cleans filesystem scratch, cancels, resumes or waits. */
  readonly retireSubagent: (
    reference: SubagentReference,
  ) => Effect.Effect<{ readonly state: "unknown" | "unsettled" | "retired" }, unknown>
  /**
   * Read the latest complete post-projection delivery batch for an existing
   * session, plus the complete retained direct-bearing batch/cursor. Generation
   * zero means no local delivery; direct generation zero means no direct batch.
   * Fails on malformed/unknown Session or unload. Never admits, resumes, reconstructs
   * authority or mutates facts. Native promotion publishes before model/tool work.
   */
  readonly delivery: (input: { readonly sessionID: string }) => Effect.Effect<DeliverySnapshot, unknown>
  /**
   * Read an existing session's effective local shell environment, or replace its
   * full process-local snapshot with the supplied string map. Returns a detached
   * map; merge it before adding scratch values to preserve inherited variables.
   * Children have independent snapshots. Fails for malformed input, an unknown
   * session or an unloaded plugin. Performs no execution, wakeup or durable I/O.
   */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Effect.Effect<Readonly<Record<string, string>>, unknown>
}
