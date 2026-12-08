/** Pure lifecycle for human-confirmed selected TUI controls; no mutation retry or inferred receipt. */
import type {
  SessionInspectOutput,
  SessionReloadContextOutput,
  SessionChangeDirectoryOutput,
  LocationReloadSelectedOutput,
} from "@opencode/client"
import type { createMkchadReconciliation, MkchadReconcileOutcome } from "./mkchad-reconcile"

/** Direct human controls, separate from model/tool execution. */
export type ControlAction = "inspect" | "resync" | "context" | "directory" | "location"
/** Original Session/API lifetime captured by the shared reconciliation adapter. */
export type ControlTarget = NonNullable<ReturnType<ReturnType<typeof createMkchadReconciliation>["captureSession"]>>
/** Native responses keep context, directory and Location outcome meanings distinct. */
export type ControlResult = SessionReloadContextOutput | SessionChangeDirectoryOutput | LocationReloadSelectedOutput
type Operation = { readonly target: ControlTarget; readonly action: ControlAction; readonly attempt: string }
type Confirmation = Operation & { readonly inspection: SessionInspectOutput; readonly destination: string }
/** The single source of truth for visible progress, confirmation and terminal feedback. */
export type ControlState =
  | { readonly status: "idle" | "disposed" }
  | (Operation & { readonly status: "reading" })
  | (Confirmation & { readonly status: "confirming" | "running" })
  | (Operation & { readonly status: "refreshing"; readonly result?: ControlResult })
  | (Operation & {
      readonly status: "outcome"
      readonly result?: ControlResult
      readonly repair?: MkchadReconcileOutcome
      readonly readFailed?: true
    })
/** Closed events identify the original attempt; the driver supplies current-target validity. */
export type ControlEvent =
  | ({ readonly type: "open" } & Operation)
  | {
      readonly type: "inspected"
      readonly attempt: string
      readonly inspection?: SessionInspectOutput
      readonly current: boolean
    }
  | { readonly type: "confirm"; readonly destination: string; readonly current: boolean }
  | {
      readonly type: "settled"
      readonly operation: Confirmation
      readonly result?: ControlResult
      readonly current: boolean
    }
  | {
      readonly type: "refreshed"
      readonly attempt: string
      readonly repair: MkchadReconcileOutcome
      readonly current: boolean
    }
  | { readonly type: "timeout"; readonly attempt: string; readonly phase: "reading" | "running" | "refreshing" }
  | { readonly type: "cancel" }
  | { readonly type: "disposed" }
/** Driver instructions, with captured identity rather than a later selected Session. */
export type ControlEffect =
  | (Operation & { readonly type: "inspect" })
  | (Confirmation & { readonly type: "mutate" })
  | (Operation & { readonly type: "repair"; readonly location?: SessionInspectOutput["session"]["location"] })

/** Advance without I/O. Stale/late mutation results repair only their original cache, never reopen feedback. */
export function transitionControl(
  state: ControlState,
  event: ControlEvent,
): { state: ControlState; effects: ControlEffect[] } {
  const unchanged = { state, effects: [] }
  if (event.type === "settled") {
    const effects: ControlEffect[] = [
      {
        ...event.operation,
        type: "repair",
        attempt: `${event.operation.attempt}:repair`,
        location: event.operation.action === "location" ? event.operation.inspection.session.location : undefined,
      },
    ]
    if (state.status !== "running" || state.attempt !== event.operation.attempt || !event.current)
      return {
        state: state.status === "running" && state.attempt === event.operation.attempt ? { status: "idle" } : state,
        effects,
      }
    return {
      state: {
        ...event.operation,
        status: "refreshing",
        attempt: effects[0]!.attempt,
        result: event.result ?? { type: "uncertain" },
      },
      effects,
    }
  }
  if (state.status === "disposed") return unchanged
  if (event.type === "disposed" || event.type === "cancel")
    return { state: { status: event.type === "disposed" ? "disposed" : "idle" }, effects: [] }
  if (event.type === "open") {
    if (state.status !== "idle" && state.status !== "outcome") return unchanged
    return {
      state: { ...event, status: event.action === "resync" ? "refreshing" : "reading" },
      effects: [{ ...event, type: event.action === "resync" ? "repair" : "inspect" }],
    }
  }
  if (event.type === "confirm") {
    if (state.status !== "confirming" || state.action === "inspect") return unchanged
    if (!event.current) return { state: { status: "idle" }, effects: [] }
    if (state.action === "directory" && !event.destination.trim()) return unchanged
    const operation = { ...state, destination: event.destination.trim() }
    return { state: { ...operation, status: "running" }, effects: [{ ...operation, type: "mutate" }] }
  }
  if (!("attempt" in state) || state.attempt !== event.attempt) return unchanged
  if (event.type === "timeout") {
    if (state.status !== event.phase) return unchanged
    return {
      state: {
        ...state,
        status: "outcome",
        result: state.status === "running" ? { type: "uncertain" } : "result" in state ? state.result : undefined,
        readFailed: true,
      },
      effects: [],
    }
  }
  if (!event.current) return { state: { status: "idle" }, effects: [] }
  if (event.type === "inspected" && state.status === "reading") {
    if (!event.inspection || event.inspection.session.id !== state.target.sessionID)
      return { state: { ...state, status: "outcome", readFailed: true }, effects: [] }
    return {
      state: {
        ...state,
        status: "confirming",
        inspection: event.inspection,
        destination: event.inspection.session.location.directory,
      },
      effects: [],
    }
  }
  if (event.type === "refreshed" && state.status === "refreshing")
    return { state: { ...state, status: "outcome", repair: event.repair }, effects: [] }
  return unchanged
}

/** Rendering selectors do not keep a second lifecycle beside the state union. */
export function controlView(state: ControlState) {
  return {
    busy: state.status === "reading" || state.status === "running" || state.status === "refreshing",
    progress:
      state.status === "running"
        ? "Control pending…"
        : state.status === "refreshing"
          ? "Refreshing original scope…"
          : "Reading selected scope…",
    confirmation: state.status === "confirming" ? state : undefined,
    outcome: state.status === "outcome" ? state : undefined,
  }
}
