/** Promise interfaces for host-local delivery and environment access; no HTTP calls. Trusted child-rule/scratch input types are shared with Effect. These types do not enable tracking forwarding or advertise a host capability. */
import type { DeliverySnapshot } from "../effect/mkchad.js"
export type { SubagentChild } from "../effect/mkchad.js"
export { Permission } from "@opencode/schema/permission"

/** Host-local operations available to native Promise plugins. */
export interface MkChadDomain {
  /** Read detached latest post-projection delivery and direct-bearing batches. Zero generations mean no local delivery. Rejects malformed/unknown Sessions and unload; never admits, resumes, reconstructs authority or mutates facts. */
  readonly delivery: (input: { readonly sessionID: string }) => Promise<DeliverySnapshot>
  /** Read or replace an existing Session's entire process-local shell environment snapshot. Returns a detached observational string map, including active/retained scratch; merge before ordinary overlays. Local Shell execution separately selects temporary keys by its exact inherited resource generation. Children have independent snapshots. Snapshot writes do not acquire native scratch leases or prove closure; native leases restore only still-owned keys. Rejects malformed/unknown Sessions and unload; no execution, persistence, wakeup or cleanup. */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Promise<Readonly<Record<string, string>>>
}
