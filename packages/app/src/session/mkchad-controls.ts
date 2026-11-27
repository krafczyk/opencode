/** Direct generated controls with captured selection ownership and at-most-once mutation dispatch. */
import type { OpenCodeClient, SessionInspectOutput } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { createRenderEffect, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"

/** A selection lifetime, not a receipt or an authorization token. */
export type ControlTarget = {
  readonly sessionID: string
  readonly api: OpenCodeClient
  readonly current: () => boolean
}

/** Direct actions never enter the composer or model-tool path. Directory uses an inspected expected source. */
export type ControlAction =
  | { type: "resync" }
  | { type: "context" }
  | { type: "directory"; expectedSource: string; destination: string }
  | { type: "location"; directory: string }

type Mutation =
  | Awaited<ReturnType<OpenCodeClient["session"]["changeDirectory"]>>
  | Awaited<ReturnType<OpenCodeClient["session"]["reloadContext"]>>
  | Awaited<ReturnType<OpenCodeClient["location"]["reloadSelected"]>>

/** Confirmed mutation and failed local repair are distinct from an unknown mutation response. */
export type ControlFeedback =
  | Mutation
  | { type: "stale" }
  | { type: "resynced" }
  | { type: "read_failed"; cause: unknown }
  | { type: "response_lost"; cause: unknown }
  | { type: "reconciliation_failed"; outcome: Mutation; cause: unknown }

/**
 * Bind generated reads/mutations to the selected Session and API lifetime. Returned operations
 * make one mutation request only; loss never retries. Exact repair observes current state,
 * and cannot turn a lost response into a causal receipt. Disposal revokes captured targets.
 */
export function createMkchadControls(input: {
  api: () => OpenCodeClient
  data: Data
  selected: () => string | undefined
}) {
  let generation = 0
  let disposed = false
  const [state, setState] = createStore<{ retaining?: string }>({})
  const retentions = new Map<symbol, string>()
  const retain = (target: ControlTarget) => {
    const token = Symbol()
    if (target.current()) {
      retentions.set(token, target.sessionID)
      setState("retaining", target.sessionID)
    }
    return () => {
      retentions.delete(token)
      setState("retaining", [...retentions.values()].at(-1))
    }
  }
  createRenderEffect(on([input.selected, input.api], () => generation++))
  onCleanup(() => {
    disposed = true
  })

  return {
    /** Session whose direct directory action may replace its native timeline view. No transcript is cached here. */
    retaining: () => state.retaining,
    /** Keep the native timeline's position through a control menu/dialog and its direct directory repair. */
    retain,
    capture(): ControlTarget | undefined {
      const sessionID = input.selected()
      if (!sessionID) return
      const api = input.api()
      const epoch = generation
      return {
        sessionID,
        api,
        current: () => !disposed && epoch === generation && input.selected() === sessionID && input.api() === api,
      }
    },
    async inspect(target: ControlTarget): Promise<SessionInspectOutput | undefined> {
      if (!target.current()) return
      const inspection = await target.api.session.inspect({ sessionID: target.sessionID })
      return target.current() ? inspection : undefined
    },
    async run(target: ControlTarget, action: ControlAction): Promise<ControlFeedback> {
      if (!target.current()) return { type: "stale" }
      if (action.type === "resync") {
        return input.data.session.reconcile(target.sessionID).then(
          () => (target.current() ? { type: "resynced" } : { type: "stale" }),
          (cause: unknown) => (target.current() ? { type: "read_failed", cause } : { type: "stale" }),
        )
      }
      const release = action.type === "directory" ? retain(target) : undefined
      try {
        const outcome = await (
          action.type === "directory"
            ? target.api.session.changeDirectory({
                sessionID: target.sessionID,
                expectedSource: action.expectedSource,
                destination: action.destination,
              })
            : action.type === "context"
              ? target.api.session.reloadContext({ sessionID: target.sessionID })
              : target.api.location.reloadSelected({
                  sessionID: target.sessionID,
                  location: { directory: action.directory },
                })
        ).catch((cause: unknown) => ({ type: "response_lost" as const, cause }))
        if (!target.current()) return { type: "stale" }
        if (outcome.type === "response_lost") return outcome
        if (!["completed", "noop", "idle_complete", "interrupted_complete"].includes(outcome.type)) return outcome
        return await input.data.session
          .reconcile(target.sessionID, { after: outcome })
          .then(async (info): Promise<ControlFeedback> => {
            if (!target.current()) return { type: "stale" }
            input.data.location.invalidate(info.location)
            await input.data.location.sync(info.location)
            return target.current() ? outcome : { type: "stale" }
          })
          .catch(
            (cause: unknown): ControlFeedback =>
              target.current() ? { type: "reconciliation_failed", outcome, cause } : { type: "stale" },
          )
      } finally {
        release?.()
      }
    },
  }
}
