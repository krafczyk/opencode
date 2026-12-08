/** Lifetime-bound TUI control driver. All cache/history repair stays in the shared Client adapter. */
import { createSignal, onCleanup, untrack } from "solid-js"
import { uuid } from "@opencode/util/uuid"
import { createMkchadReconciliation } from "./mkchad-reconcile"
import {
  controlView,
  transitionControl,
  type ControlAction,
  type ControlEffect,
  type ControlEvent,
  type ControlState,
} from "./mkchad-controls-machine"

/**
 * Capture before inspection, confirm before mutation and never retry a mutation. Requests use the captured API.
 * Local reads are bounded at 10 s; mutation observation at 15 s preserves native 5 s quiescence/10 s Location bounds.
 * Closing/disposal clears feedback but retains bounded dispatched observation for late original-cache repair.
 * Input supplies the shared data owner, current API/selection accessors and current-target Location routing callback.
 * Returns state/view accessors and explicit open/confirm/cancel actions; transport failures settle as safe outcomes.
 */
export function createMkchadControls(input: Parameters<typeof createMkchadReconciliation>[0]) {
  const host = createMkchadReconciliation(input)
  const [state, setState] = createSignal<ControlState>({ status: "idle" })
  const runs = new Map<
    string,
    { controller: AbortController; timer: ReturnType<typeof setTimeout>; mutation: boolean }
  >()
  function dispatch(event: ControlEvent) {
    const next = transitionControl(untrack(state), event)
    setState(next.state)
    next.effects.forEach(execute)
  }
  function execute(effect: ControlEffect) {
    if (effect.target.client !== input.api()) return
    const controller = new AbortController()
    const phase = effect.type === "inspect" ? "reading" : effect.type === "mutate" ? "running" : "refreshing"
    const timer = setTimeout(
      () => {
        dispatch({ type: "timeout", attempt: effect.attempt, phase })
        controller.abort()
        runs.delete(effect.attempt)
      },
      effect.type === "mutate" ? 15_000 : 10_000,
    )
    runs.set(effect.attempt, { controller, timer, mutation: effect.type === "mutate" })
    const finish = () => {
      clearTimeout(timer)
      runs.delete(effect.attempt)
    }
    if (effect.type === "repair") {
      void effect.target
        .reconcile({ location: effect.location })
        .then((repair) =>
          dispatch({ type: "refreshed", attempt: effect.attempt, repair, current: effect.target.current() }),
        )
        .finally(finish)
      return
    }
    const api = effect.target.client
    const sessionID = effect.target.sessionID
    if (effect.type === "inspect") {
      void api.session
        .inspect({ sessionID }, { signal: controller.signal })
        .then(
          (inspection) =>
            dispatch({ type: "inspected", attempt: effect.attempt, inspection, current: effect.target.current() }),
          () => dispatch({ type: "inspected", attempt: effect.attempt, current: effect.target.current() }),
        )
        .finally(finish)
      return
    }
    const request =
      effect.action === "directory"
        ? api.session.changeDirectory(
            {
              sessionID,
              expectedSource: effect.inspection.session.location.directory,
              destination: effect.destination,
            },
            { signal: controller.signal },
          )
        : effect.action === "location"
          ? api.location.reloadSelected(
              { sessionID, location: effect.inspection.session.location },
              { signal: controller.signal },
            )
          : api.session.reloadContext({ sessionID }, { signal: controller.signal })
    void request
      .then(
        (result) => dispatch({ type: "settled", operation: effect, result, current: effect.target.current() }),
        () => dispatch({ type: "settled", operation: effect, current: effect.target.current() }),
      )
      .finally(finish)
  }
  onCleanup(() => {
    dispatch({ type: "disposed" })
    runs.forEach((run, attempt) => {
      if (run.mutation) return
      clearTimeout(run.timer)
      run.controller.abort()
      runs.delete(attempt)
    })
  })
  return {
    state,
    view: () => controlView(state()),
    open(action: ControlAction) {
      const target = host.captureSession()
      if (target) dispatch({ type: "open", action, target, attempt: uuid() })
    },
    confirm(destination: string) {
      const current = untrack(state)
      dispatch({ type: "confirm", destination, current: "target" in current && current.target.current() })
    },
    cancel: () => dispatch({ type: "cancel" }),
  }
}

/** Mounted driver consumed by the selected-Session dialog. */
export type MkchadControls = ReturnType<typeof createMkchadControls>
