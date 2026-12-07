/** Effect interfaces for host-local delivery facts, Session environments and trusted child rules/scratch. Tracking forwarding/capability advertisement is separate from these input types. */
import type { Effect } from "effect"
import type { Permission } from "@opencode/schema/permission"
export { Permission } from "@opencode/schema/permission"

/** Host-selected native child options, never model arguments or metadata. Currently consumed by Core tracking only; this type alone does not advertise a plugin tracking capability. Native leaf authorization and child execution remain host-owned. */
export interface SubagentChild {
  /** Ordered native Session rules, validated and detached at the trusted binding boundary. Replaces full parent Session-rule inheritance only for new children; [] supplies no Session rules. Omission preserves native inheritance/continuation. Explicit continuation rules must structurally equal the existing child's rules, including order, or fail Tool.Error before agent/model/environment mutation, progress or admission. This is not a derived/subset policy: the trusted consumer owns derivation; native parent permissions, agent/depth and resource checks still apply. Does not authorize parent work or allocate scratch. */
  readonly permissions?: Permission.Ruleset
  /** Consumer-owned absolute scratch directory. Core tracking acquires TMPDIR/TMP/TEMP inside the exclusive child Scope after native checks and before progress/admission. Ordinary descendants inherit only the temporary overlay; independent direct resumes remain allowed but their local Shells see the unscoped baseline. Exact successful child/descendant/background closure restores owned keys before tracked-child successors; failed closure retains facts/values. Native never allocates/deletes the directory. Only exact settled + released (or unapplied with independent allocation proof) can support consumer cleanup. Public forwarding/capability advertisement remains separate; this type alone is not support. */
  readonly scratch?: { readonly directory: string }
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
  /** Read detached latest post-projection delivery and direct-bearing batches for an existing Session. Zero generations mean no local delivery. Malformed/unknown Sessions and unloaded accessors fail. Does not admit, resume, reconstruct authority or mutate facts. */
  readonly delivery: (input: { readonly sessionID: string }) => Effect.Effect<DeliverySnapshot, unknown>
  /** Read or replace an existing Session's full process-local shell environment snapshot. Returns a detached observational string map, including active/retained scratch; merge before ordinary overlays. Local Shell execution separately selects temporary keys by its exact inherited resource generation. Children have independent snapshots. Snapshot writes neither acquire native scratch leases nor prove closure; exact native leases restore only still-owned keys. Malformed/unknown Sessions or unloaded accessors fail. Does not execute, wake or persist work. */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Effect.Effect<Readonly<Record<string, string>>, unknown>
}
