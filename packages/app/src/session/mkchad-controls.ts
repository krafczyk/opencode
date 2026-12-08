/** Browser-safe driver for exact selected controls; shared Client data owns every cache repair. */
import type { OpenCodeClient } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { uuid } from "@opencode/util/uuid"
import { createMemo, createRenderEffect, createSignal, onCleanup, untrack } from "solid-js"
import { transitionControl, controlView, type ControlAction, type ControlEffect, type ControlEvent, type ControlState, type ControlTarget } from "./mkchad-controls-machine"

/**
 * Bind controls to the current Session/API lifetime. Claims are synchronous; mutation calls are never retried.
 * Reads and UI waits are bounded locally (15 s mutation observation leaves the native 10 s Location deadline intact).
 * Cleanup aborts local requests and timers, not native service-owned work. Raw failures become safe machine events.
 */
export function createMkchadControls(input: { api: () => OpenCodeClient; data: Data; selected: () => string | undefined }) {
  const selected = createMemo<ControlTarget | undefined>(() => {
    const sessionID = input.selected()
    const api = input.api()

    return sessionID ? { sessionID, api } : undefined
  })

  // Replace the discriminated union atomically; Solid stores merge phase-only fields across variants.
  const [state, setState] = createSignal<ControlState>({ status: "idle" })
  const runs = new Map<string, { controller: AbortController; timer: ReturnType<typeof setTimeout> }>()

  function dispatch(event: ControlEvent) {
    const previous = untrack(state)
    const next = transitionControl(previous, event)

    if (next.state !== previous) setState(next.state)
    next.effects.forEach(execute)
  }

  function execute(effect: ControlEffect) {
    if (effect.type === "stop") {
      const run = runs.get(effect.attempt)
      runs.delete(effect.attempt)
      clearTimeout(run?.timer)
      run?.controller.abort()

      return
    }

    // Never start an old target's observational repair through replacement credentials or a replacement API owner.
    if (effect.target.api !== input.api()) return

    const controller = new AbortController()
    const phase = ({ inspect: "inspecting", mutate: "running", refresh: "refreshing" } as const)[effect.type]
    runs.set(effect.attempt, {
      controller,
      timer: setTimeout(() => {
        dispatch({ type: "timeout", phase, attempt: effect.attempt })

        // Detached observation has no UI phase to emit a stop effect, but still has the same bounded lifetime.
        if (runs.get(effect.attempt)?.controller !== controller) return

        runs.delete(effect.attempt)
        controller.abort()
      }, effect.type === "mutate" ? 15_000 : 10_000),
    })

    const settled = () => {
      const run = runs.get(effect.attempt)

      if (run?.controller !== controller) return
      clearTimeout(run.timer)
      runs.delete(effect.attempt)
    }

    const api = effect.target.api
    const sessionID = effect.target.sessionID

    if (effect.type === "inspect") {
      void api.session.inspect({ sessionID }, { signal: controller.signal }).then(
        (inspection) => dispatch({ type: "inspected", attempt: effect.attempt, inspection }),
        () => dispatch({ type: "read_failed", attempt: effect.attempt }),
      ).finally(settled)

      return
    }

    if (effect.type === "refresh") {
      void input.data.session.reconcile(sessionID, { after: effect.after }).then(async (info) => {
        if (effect.target.api !== input.api()) throw new Error("Control API owner changed")
        const location = effect.location ?? info.location
        input.data.location.invalidate(location)
        await input.data.location.sync(location)

        return info
      }).then(
        (info) => dispatch({ type: "refreshed", attempt: effect.attempt, info }),
        () => dispatch({ type: "read_failed", attempt: effect.attempt }),
      ).finally(settled)

      return
    }

    const request = mutate(effect, controller.signal)
    void request.then(
      (result) => dispatch({ type: "settled", operation: effect, result }),
      () => dispatch({ type: "settled", operation: effect }),
    ).finally(settled)
  }

  function mutate(effect: Extract<ControlEffect, { type: "mutate" }>, signal: AbortSignal) {
    const api = effect.target.api
    const sessionID = effect.target.sessionID

    if (effect.action === "directory") return api.session.changeDirectory({ sessionID, expectedSource: effect.inspection.session.location.directory, destination: effect.destination.trim() }, { signal })

    if (effect.action === "location") return api.location.reloadSelected({ sessionID, location: effect.inspection.session.location }, { signal })

    return api.session.reloadContext({ sessionID }, { signal })
  }

  createRenderEffect(() => dispatch({ type: "selected", target: selected() }))
  onCleanup(() => {
    dispatch({ type: "disposed" })
    runs.forEach((run) => { clearTimeout(run.timer); run.controller.abort() })
    runs.clear()
  })

  return {
    state,
    view: createMemo(() => controlView(state())),
    open: (action: ControlAction) => dispatch({ type: "open", action, attempt: uuid() }),
    destination: (value: string) => dispatch({ type: "destination", value }),
    confirm: () => dispatch({ type: "confirm" }),
    refresh: () => dispatch({ type: "refresh", attempt: uuid() }),
    cancel: () => dispatch({ type: "cancel" }),
  }
}

/** Mounted control driver, shared by the header menu and its native dialog. */
export type MkchadControls = ReturnType<typeof createMkchadControls>
