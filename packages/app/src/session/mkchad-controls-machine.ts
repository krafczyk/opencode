/** Pure lifecycle for one selected Session's observational reads and confirmed scoped controls. */
import type {
  OpenCodeClient,
  SessionInfo,
  SessionInspectOutput,
  SessionChangeDirectoryOutput,
  SessionReloadContextOutput,
  LocationReloadSelectedOutput,
  LocationRef,
} from "@opencode/client/promise"

/** Captured browser API owner and exact Session; neither is an operation receipt or authority token. */
export type ControlTarget = { readonly sessionID: string; readonly api: OpenCodeClient }

/** Direct controls never use the composer, model or tool-dispatch path. */
export type ControlAction = "inspect" | "resync" | "context" | "directory" | "location"

/** Native decoded mutation responses, without fabricated correlation fields. */
export type ControlResult = SessionChangeDirectoryOutput | SessionReloadContextOutput | LocationReloadSelectedOutput

/** Safe, localizable outcome; raw request errors and payloads are never displayed or logged. */
export type ControlFeedback =
  | ControlResult
  | { readonly type: "read_failed" | "resynced" | "placement_observed" }

type Operation = { readonly target: ControlTarget; readonly attempt: string; readonly dialog: string; readonly action: ControlAction }

type Confirmation = Operation & { readonly inspection: SessionInspectOutput; readonly destination: string }

type Repair = Operation & { readonly feedback: ControlFeedback; readonly destination?: string; readonly location?: LocationRef }

/** One source of truth for target, attempt, confirmation, pending work and terminal feedback. */
export type ControlState =
  | { readonly status: "idle"; readonly target?: ControlTarget }
  | (Operation & { readonly status: "inspecting" })
  | (Confirmation & { readonly status: "confirming" })
  | (Confirmation & { readonly status: "running" })
  | (Repair & { readonly status: "refreshing" })
  | (Repair & { readonly status: "outcome"; readonly refresh: "completed" | "failed"; readonly directory?: string })
  | { readonly status: "disposed" }

/** Closed input union; asynchronous results identify their original attempt. */
export type ControlEvent =
  | { readonly type: "selected"; readonly target?: ControlTarget }
  | { readonly type: "open"; readonly action: ControlAction; readonly attempt: string }
  | { readonly type: "inspected"; readonly attempt: string; readonly inspection: SessionInspectOutput }
  | { readonly type: "destination"; readonly value: string }
  | { readonly type: "confirm" }
  | { readonly type: "result"; readonly attempt: string; readonly result: ControlResult }
  | { readonly type: "settled"; readonly operation: Confirmation; readonly result?: ControlResult }
  | { readonly type: "lost"; readonly attempt: string }
  | { readonly type: "read_failed"; readonly attempt: string }
  | { readonly type: "refreshed"; readonly attempt: string; readonly info: SessionInfo }
  | { readonly type: "timeout"; readonly attempt: string; readonly phase: "inspecting" | "running" | "refreshing" }
  | { readonly type: "refresh"; readonly attempt: string }
  | { readonly type: "cancel" }
  | { readonly type: "disposed" }

/** I/O instructions interpreted by the lifetime-bound driver, never by render code. */
export type ControlEffect =
  | (Operation & { readonly type: "inspect" })
  | (Confirmation & { readonly type: "mutate" })
  | (Operation & { readonly type: "refresh"; readonly after?: object; readonly location?: LocationRef })
  | { readonly type: "stop"; readonly attempt: string }

/** Pure result retains object identity for an inapplicable event. */
export type ControlTransition = { readonly state: ControlState; readonly effects: readonly ControlEffect[] }

/** Advance without I/O, time reads, mutation retries or effects on a new target.
 * Observed results, response loss and observation timeouts order repair after this attempt, never an earlier read.
 */
export function transitionControl(state: ControlState, event: ControlEvent): ControlTransition {
  if (state.status === "disposed") return unchanged(state)

  if (event.type === "disposed") return { state: { status: "disposed" }, effects: stop(state) }

  if (event.type === "selected" || event.type === "cancel") {
    const target = event.type === "selected" ? event.target : state.target

    if (event.type === "selected" && state.target === target) return unchanged(state)

    return {
      state: { status: "idle", target },
      // A dispatched request keeps its bounded observation so its eventual settlement can repair the original cache.
      effects: state.status === "running" ? [] : stop(state),
    }
  }

  if (event.type === "settled") {
    if (state.status === "running" && state.attempt === event.operation.attempt) return transitionControl(state,
      event.result
        ? { type: "result", attempt: event.operation.attempt, result: event.result }
        : { type: "lost", attempt: event.operation.attempt },
    )

    return {
      state,
      effects: [{ ...event.operation, type: "refresh", attempt: `${event.operation.attempt}:settled`, after: event.result ?? event.operation, location: event.operation.action === "location" ? event.operation.inspection.session.location : undefined }],
    }
  }

  if (event.type === "open") {
    if ((state.status !== "idle" && state.status !== "outcome") || !state.target) return unchanged(state)
    const operation = { target: state.target, attempt: event.attempt, dialog: event.attempt, action: event.action }

    if (event.action === "resync") return {
      state: { ...operation, status: "refreshing", feedback: { type: "resynced" } },
      effects: [{ ...operation, type: "refresh" }],
    }

    return { state: { ...operation, status: "inspecting" }, effects: [{ ...operation, type: "inspect" }] }
  }

  if (event.type === "destination") return state.status === "confirming" && state.action === "directory"
    ? { state: { ...state, destination: event.value }, effects: [] }
    : unchanged(state)

  if (event.type === "confirm") {
    if (state.status !== "confirming" || state.action === "inspect" || (state.action === "directory" && !state.destination.trim())) return unchanged(state)

    return { state: { ...state, status: "running" }, effects: [{ ...state, type: "mutate" }] }
  }

  if (event.type === "refresh") {
    if (state.status !== "outcome") return unchanged(state)
    const repair = { ...state, status: "refreshing" as const, attempt: event.attempt }

    return { state: repair, effects: [{ ...repair, type: "refresh" }] }
  }

  if (!("attempt" in state) || event.attempt !== state.attempt) return unchanged(state)

  if (event.type === "timeout" && event.phase !== state.status) return unchanged(state)

  if (state.status === "inspecting") {
    if (event.type === "inspected" && event.inspection.session.id === state.target.sessionID) return {
      state: { ...state, status: "confirming", inspection: event.inspection, destination: event.inspection.session.location.directory },
      effects: stop(state),
    }

    if (event.type !== "read_failed" && event.type !== "timeout" && event.type !== "inspected") return unchanged(state)

    return { state: { ...state, status: "outcome", feedback: { type: "read_failed" }, refresh: "failed" }, effects: stop(state) }
  }

  if (state.status === "running") {
    if (event.type !== "result" && event.type !== "lost" && event.type !== "timeout") return unchanged(state)
    const feedback = event.type === "result" ? event.result : { type: "uncertain" as const }
    const location = state.action === "location" ? state.inspection.session.location : undefined

    return {
      state: { ...state, status: "refreshing", feedback, location },
      effects: [...stop(state), { ...state, type: "refresh", location, after: event.type === "result" ? event.result : state }],
    }
  }

  if (state.status !== "refreshing") return unchanged(state)

  if (event.type === "refreshed") {
    const feedback = state.feedback.type === "placement_observed" ? { type: "uncertain" as const } : state.feedback

    return {
      state: {
        ...state,
        status: "outcome",
        refresh: "completed",
        directory: event.info.location.directory,
        feedback: feedback.type === "uncertain" && state.action === "directory" && event.info.location.directory === state.destination?.trim()
          ? { type: "placement_observed" }
          : feedback,
      },
      effects: stop(state),
    }
  }

  if (event.type !== "read_failed" && event.type !== "timeout") return unchanged(state)

  return { state: { ...state, status: "outcome", refresh: "failed", feedback: state.feedback.type === "resynced" ? { type: "read_failed" } : state.feedback }, effects: stop(state) }
}

/** Derive rendering and enabled states from the machine, not independent phase flags. */
export function controlView(state: ControlState) {
  return {
    open: state.status !== "idle" && state.status !== "disposed",
    busy: state.status === "inspecting" || state.status === "running" || state.status === "refreshing",
    confirmation: state.status === "confirming" ? state : undefined,
    outcome: state.status === "outcome" ? state : undefined,
    inspection: "inspection" in state ? state.inspection : undefined,
    operation: "action" in state ? state : undefined,
  }
}

function stop(state: ControlState): ControlEffect[] {
  return "attempt" in state ? [{ type: "stop", attempt: state.attempt }] : []
}

function unchanged(state: ControlState): ControlTransition {
  return { state, effects: [] }
}
