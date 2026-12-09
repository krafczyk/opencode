/** Read-only selected-target adapter. The shared Client remains the sole cache/history owner. */
import type { Data } from "@opencode/client/solid"
import type { LocationRef, OpenCodeClient, SessionInfo } from "@opencode/client"
import { createRenderEffect, on, onCleanup } from "solid-js"

/** Observational repair outcome, never a receipt for a possibly lost control response. */
export type MkchadReconcileOutcome = { readonly sessionID: string } & (
  | { readonly type: "completed"; readonly session: SessionInfo }
  | { readonly type: "stale" }
  | { readonly type: "failed"; readonly cause: unknown }
)

/** Capture before control dispatch. Session/API replacement, selection away and back, or activation cleanup revoke
 * routing/feedback, not the original target's read. Reconciliation never dispatches or retries a mutation.
 * The optional explicit Location refreshes a Location control's original scope instead of the current default.
 * Original Location invalidation/reads survive selection, activation or adapter cleanup while the API owner is unchanged.
 * Read errors retain cached history and return failed; target/placement changes return stale without routing.
 * Call inside a Solid owner; route is called only after native Session and exact Location reads succeed.
 */
export function createMkchadReconciliation(input: {
  data: Data
  api: () => OpenCodeClient
  selected: () => string | undefined
  route: (location: LocationRef) => void
}) {
  let generation = 0
  let disposed = false
  createRenderEffect(on([input.selected, input.api], () => generation++))
  onCleanup(
    input.data.listen(({ details }) => {
      if (
        (details.type === "session.deleted" || details.type === "session.created") &&
        details.data.sessionID === input.selected()
      )
        generation++
    }),
  )
  onCleanup(() => {
    disposed = true
  })
  return {
    /** Bind a read-only repair to this selected Session/API lifetime. active may revoke one plugin activation.
     * Returns undefined without an active selected Session. The captured client is for one explicit control dispatch;
     * current must be checked before dispatch and feedback. A fresh capture owns a fresh observational after token.
     */
    captureSession(active: () => boolean = () => true) {
      const sessionID = input.selected()
      if (!sessionID || disposed || !active()) return
      const client = input.api()
      const epoch = generation
      const after = {}
      const current = () =>
        active() && !disposed && generation === epoch && input.selected() === sessionID && input.api() === client
      return {
        sessionID,
        client,
        current,
        /** Refresh original Session state, then its authoritative (or explicitly captured) Location catalogs.
         * completed confirms only those reads; a lost mutation receipt remains unknown. No automatic retry occurs.
         */
        async reconcile(options?: { location?: LocationRef }): Promise<MkchadReconcileOutcome> {
          // A late dispatched control may have committed after its UI closed. Repair only its original API/cache;
          // current() below still prevents routing or feedback after selection/activation/disposal changes.
          if (input.api() !== client) return { type: "stale", sessionID }
          const expectedLocation = options?.location && { ...options.location }
          return input.data.session
            .reconcile(sessionID, { after })
            .then(async (session) => {
              if (input.api() !== client) return { type: "stale" as const, sessionID }
              const location = { ...(expectedLocation ?? session.location) }
              input.data.location.invalidate(location)
              await input.data.location.sync(location)
              if (!current()) return { type: "stale" as const, sessionID }
              const latest = input.data.session.get(sessionID)?.location
              if (latest?.directory !== location.directory || latest.workspaceID !== location.workspaceID)
                return { type: "stale" as const, sessionID }
              input.route(location)
              return { type: "completed" as const, sessionID, session: input.data.session.get(sessionID) ?? session }
            })
            .catch((cause: unknown) =>
              current() ? { type: "failed" as const, sessionID, cause } : { type: "stale" as const, sessionID },
            )
        },
      }
    },
  }
}
