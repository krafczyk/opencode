/** Effect interfaces for host-local delivery facts and Session environments. */
import type { Effect } from "effect"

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
  /** Read or replace an existing Session's full process-local shell environment snapshot. Returns a detached string map; merge before adding scratch variables. Children have independent snapshots. Malformed/unknown Sessions or unloaded accessors fail. Does not execute, wake or persist work. */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Effect.Effect<Readonly<Record<string, string>>, unknown>
}
