/** Selected-session reconciliation for direct TUI adapters; the native Client owns all cached data. */
import type { Data } from "@opencode/client/solid"
import type { LocationRef, OpenCodeClient } from "@opencode/client"
import { createRenderEffect, on, onCleanup } from "solid-js"
import type { MkchadReconciliation } from "@opencode/plugin/tui/context"

/**
 * Capture the selected Session/API lifetime before a control dispatch. Exact repair bypasses
 * the ordinary one-shot fill and follows durable placement, including outside list scope.
 * A stale completion never updates the successor's routing. Failures retain the transcript;
 * this API performs reads only, does not retry a mutation, and supplies no mutation receipt.
 * The private capture predicate lets a plugin activation revoke pending continuations.
 * A move during Location hydration returns stale rather than routing obsolete placement.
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
  onCleanup(() => {
    disposed = true
  })
  return {
    captureSession(active: () => boolean = () => true): ReturnType<MkchadReconciliation["captureSession"]> {
      const sessionID = input.selected()
      if (!sessionID || disposed || !active()) return
      const api = input.api()
      const epoch = generation
      const after = {}
      const current = () =>
        active() && !disposed && generation === epoch && input.selected() === sessionID && input.api() === api
      return {
        sessionID,
        client: api,
        current,
        async reconcile() {
          if (!current()) return { type: "stale" }
          return input.data.session
            .reconcile(sessionID, { after })
            .then(async (session) => {
              if (!current()) return { type: "stale" as const }
              const location = { ...session.location }
              input.data.location.invalidate(location)
              await input.data.location.sync(location)
              if (!current()) return { type: "stale" as const }
              const latest = input.data.session.get(sessionID)?.location
              if (latest?.directory !== location.directory) return { type: "stale" as const }
              input.route(location)
              return { type: "completed" as const, session }
            })
            .catch((cause: unknown) => (current() ? { type: "failed" as const, cause } : { type: "stale" as const }))
        },
      }
    },
  }
}
