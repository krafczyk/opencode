/** Promise interfaces for host-local delivery and environment access; no HTTP calls. Trusted ordered child-rule input types are shared with Effect. These types do not enable tracking forwarding or advertise a host capability. */
import type { DeliverySnapshot } from "../effect/mkchad.js"
export type { SubagentChild } from "../effect/mkchad.js"
export { Permission } from "@opencode/schema/permission"

/** Host-local operations available to native Promise plugins. */
export interface MkChadDomain {
  /** Read detached latest post-projection delivery and direct-bearing batches. Zero generations mean no local delivery. Rejects malformed/unknown Sessions and unload; never admits, resumes, reconstructs authority or mutates facts. */
  readonly delivery: (input: { readonly sessionID: string }) => Promise<DeliverySnapshot>
  /** Read or replace an existing Session's entire process-local shell environment snapshot. Returns a detached string map; merge before adding scratch variables. Children have independent snapshots. Rejects malformed/unknown Sessions and unload; no execution, persistence, wakeup or cleanup. */
  readonly environment: (input: {
    readonly sessionID: string
    readonly variables?: Readonly<Record<string, string>>
  }) => Promise<Readonly<Record<string, string>>>
}
