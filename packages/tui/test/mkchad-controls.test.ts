import { expect, test } from "bun:test"
import { OpenCode, type SessionInfo, type SessionInspectOutput } from "@opencode/client"
import {
  transitionControl,
  type ControlState,
  type ControlTarget,
  type ControlAction,
  type ControlResult,
} from "../src/mkchad-controls-machine"
import { InputRenderable, TextareaRenderable } from "@opentui/core"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

const target: ControlTarget = {
  sessionID: "ses_original",
  client: OpenCode.make({ baseUrl: "http://fixture.invalid" }),
  current: () => true,
  reconcile: async () => ({ type: "stale", sessionID: "ses_original" }),
}
const inspection: SessionInspectOutput = {
  session: { id: target.sessionID, location: { directory: "/original" } },
  project: { id: "project", primaryDirectory: "/original" },
  location: { classification: "primary_worktree", root: "/original" },
  directories: [],
  counts: { userPrompts: 2, completedAssistantResponses: 1 },
  control: {
    activity: "idle",
    control: "none",
    claims: 0,
    jobs: 0,
    pendingInputs: { queue: 0, steer: 0 },
    pendingInteractions: { permission: 0, form: 0 },
  },
}
const info: SessionInfo = {
  id: target.sessionID,
  projectID: "project",
  location: inspection.session.location,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
}
function confirming(action: ControlAction = "context") {
  const opened = transitionControl({ status: "idle" }, { type: "open", action, target, attempt: "one" }).state
  const state = transitionControl(opened, { type: "inspected", attempt: "one", inspection, current: true }).state
  if (state.status !== "confirming") throw new Error("Expected confirmation")
  return state
}
function running(action: ControlAction = "context") {
  const state = transitionControl(confirming(action), {
    type: "confirm",
    destination: "/destination",
    current: true,
  }).state
  if (state.status !== "running") throw new Error("Expected dispatched control")
  return state
}

test("inspection does not mutate, and double confirmation dispatches once with captured scope", () => {
  const state = confirming("inspect")
  expect(transitionControl(state, { type: "confirm", destination: "", current: true }).effects).toEqual([])
  const first = transitionControl(confirming("directory"), {
    type: "confirm",
    destination: " /destination ",
    current: true,
  })
  expect(first.effects).toMatchObject([{ type: "mutate", target, destination: "/destination", inspection }])
  expect(transitionControl(first.state, { type: "confirm", destination: "/different", current: true }).state).toBe(
    first.state,
  )
  expect(transitionControl(first.state, { type: "open", action: "context", target, attempt: "two" }).state).toBe(
    first.state,
  )
  expect(transitionControl(confirming(), { type: "confirm", destination: "", current: false }).state.status).toBe(
    "idle",
  )
  expect(
    transitionControl(confirming("directory"), { type: "confirm", destination: "  ", current: true }).effects,
  ).toEqual([])
})
test("wrong inspection identity and read failure settle without confirmation", () => {
  const state = transitionControl({ status: "idle" }, { type: "open", action: "context", target, attempt: "one" }).state
  for (const observed of [undefined, { ...inspection, session: { ...inspection.session, id: "ses_other" } }])
    expect(
      transitionControl(state, { type: "inspected", attempt: "one", inspection: observed, current: true }).state,
    ).toMatchObject({ status: "outcome", readFailed: true })
  expect(transitionControl(state, { type: "inspected", attempt: "old", inspection, current: true }).state).toBe(state)
  expect(transitionControl(state, { type: "inspected", attempt: "one", inspection, current: false }).state.status).toBe(
    "idle",
  )
})
test("native context/directory/Location results retain every outcome through observational repair", () => {
  const results: ControlResult[] = [
    { type: "idle_complete" },
    { type: "interrupted_complete" },
    { type: "failed_before_reset", interrupted: true, reason: "quiescence_timeout" },
    { type: "failed_before_reset", interrupted: false, reason: "reset_failed" },
    { type: "refused", reason: "origin_mismatch" },
    { type: "precommit_failed" },
    { type: "completed", session: info },
    { type: "noop", session: info },
    { type: "completed" },
    { type: "recovery_failed" },
    { type: "uncertain" },
  ]
  for (const result of results) {
    const state = running()
    const settled = transitionControl(state, { type: "settled", operation: state, result, current: true })
    expect(settled.state).toMatchObject({ status: "refreshing", result })
    const repaired = transitionControl(settled.state, {
      type: "refreshed",
      attempt: "one:repair",
      current: true,
      repair: { type: "stale", sessionID: target.sessionID },
    })
    expect(repaired.state).toMatchObject({ status: "outcome", result })
    expect(repaired.effects).toEqual([])
  }
})
test("lost response stays uncertain after successful read; Location repairs the original exact scope", () => {
  const state = running("location")
  const settled = transitionControl(state, { type: "settled", operation: state, current: true })
  expect(settled.effects).toMatchObject([{ type: "repair", target, location: inspection.session.location }])
  expect(settled.state).toMatchObject({ result: { type: "uncertain" } })
  expect(
    transitionControl(settled.state, {
      type: "refreshed",
      attempt: "one:repair",
      current: true,
      repair: { type: "completed", sessionID: target.sessionID, session: info },
    }).state,
  ).toMatchObject({ status: "outcome", result: { type: "uncertain" } })
})
test.each(["cancel", "disposed", "stale"] as const)(
  "late dispatched result repairs original cache without feedback after %s",
  (mode) => {
    const operation = running()
    const state = mode === "stale" ? operation : transitionControl(operation, { type: mode }).state
    const settled = transitionControl(state, {
      type: "settled",
      operation,
      result: { type: "idle_complete" },
      current: false,
    })
    expect(settled.state.status).toBe(mode === "disposed" ? "disposed" : "idle")
    expect(settled.effects).toMatchObject([{ type: "repair", target }])
    expect(
      transitionControl(settled.state, {
        type: "refreshed",
        attempt: "one:repair",
        repair: { type: "stale", sessionID: target.sessionID },
        current: false,
      }).state,
    ).toBe(settled.state)
  },
)
test("resync, phase timeouts and disposal always terminate; stale events cannot reopen controls", () => {
  const reads: ControlState[] = [
    transitionControl({ status: "idle" }, { type: "open", action: "inspect", target, attempt: "one" }).state,
    transitionControl({ status: "idle" }, { type: "open", action: "resync", target, attempt: "one" }).state,
    running(),
  ]
  for (const state of reads) {
    if (state.status !== "reading" && state.status !== "refreshing" && state.status !== "running")
      throw new Error("Expected pending")
    expect(transitionControl(state, { type: "timeout", attempt: "old", phase: state.status }).state).toBe(state)
    expect(transitionControl(state, { type: "timeout", attempt: "one", phase: state.status }).state.status).toBe(
      "outcome",
    )
  }
  const operation = running()
  const refreshing = transitionControl(operation, {
    type: "settled",
    operation,
    result: { type: "idle_complete" },
    current: true,
  }).state
  const outcome = transitionControl(refreshing, { type: "timeout", attempt: "one:repair", phase: "refreshing" }).state
  expect(outcome).toMatchObject({ status: "outcome", result: { type: "idle_complete" }, readFailed: true })
  for (const state of [...reads, confirming(), refreshing, outcome]) {
    expect(transitionControl(state, { type: "cancel" }).state.status).toBe("idle")
    const disposed = transitionControl(state, { type: "disposed" }).state
    expect(transitionControl(disposed, { type: "open", action: "inspect", target, attempt: "new" }).state).toBe(
      disposed,
    )
  }
})

test("mounted TUI confirms native controls and repairs a closed original target without reopening feedback", async () => {
  const session = {
    id: "ses_controls",
    title: "Controls fixture",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const mutations: { path: string; body: unknown; location?: string | null }[] = []
  const context = Promise.withResolvers<Response>()
  const repair = Promise.withResolvers<void>()
  let contextSettled = false
  await using setup = await createAppFixture({
    width: 100,
    height: 36,
    args: { sessionID: session.id },
    config: { animations: false, tabs: { mode: "off" }, keybinds: { "session.mkchad.controls": "f9" } },
    fetch: async (url, request) => {
      if (url.pathname === "/api/session") return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) {
        if (contextSettled) repair.resolve()
        return json({ data: session })
      }
      if (url.pathname.endsWith("/message"))
        return json({
          data: [{ id: "msg_retained", type: "user", text: "Retained loaded history", time: { created: 1 } }],
          cursor: {},
        })
      if (url.pathname.endsWith("/inbox")) return json({ data: [] })
      if (url.pathname.endsWith("/inspect"))
        return json({ data: { ...inspection, session: { id: session.id, location: session.location } } })
      if (request.method !== "POST") return
      if (url.pathname.endsWith("/context/reload")) {
        mutations.push({ path: url.pathname, body: await request.json() })
        return context.promise
      }
      if (url.pathname.endsWith("/directory") || url.pathname === "/api/location/reload-selected") {
        mutations.push({
          path: url.pathname,
          body: await request.json(),
          ...(url.pathname === "/api/location/reload-selected"
            ? { location: url.searchParams.get("location[directory]") }
            : {}),
        })
        return json({
          data: url.pathname.endsWith("/directory")
            ? { type: "refused", reason: "origin_mismatch" }
            : { type: "recovery_failed" },
        })
      }
    },
  })
  const choose = async (label: string) => {
    setup.mockInput.pressKey("F9")
    await setup.waitForFrame(
      (frame) =>
        frame.includes("Inspect selected Session") &&
        setup.renderer.currentFocusedRenderable instanceof InputRenderable,
    )
    await setup.mockInput.typeText(label)
    await setup.renderOnce()
    setup.mockInput.pressEnter()
  }
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Retained loaded history"))
    await choose("Inspect selected Session")
    await setup.waitForFrame((frame) => frame.includes("Prompts: 2"))
    expect(mutations).toEqual([])
    setup.mockInput.pressEscape()
    await setup.waitForFrame(() => setup.renderer.currentFocusedRenderable instanceof TextareaRenderable)
    await choose("Reload selected Session context")
    await setup.waitForFrame((frame) => frame.includes("Confirm context reload?"))
    setup.mockInput.pressTab()
    setup.mockInput.pressEnter()
    await setup.waitFor(() => mutations.length === 1)
    expect(mutations[0]).toEqual({ path: `/api/session/${session.id}/context/reload`, body: {} })
    setup.mockInput.pressEscape()
    contextSettled = true
    context.resolve(json({ data: { type: "idle_complete" } }))
    await repair.promise
    await setup.waitForFrame(
      (frame) => frame.includes("Retained loaded history") && !frame.includes("Context reset completed"),
    )
    await choose("Resync selected Session")
    await setup.waitForFrame((frame) => frame.includes("Observational resync finished"))
    expect(mutations).toHaveLength(1)
    setup.mockInput.pressEscape()
    await choose("Change selected Session directory")
    await setup.waitForFrame(
      (frame) =>
        frame.includes("Expected source:") && setup.renderer.currentFocusedRenderable instanceof TextareaRenderable,
    )
    await setup.mockInput.typeText("/next")
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Control refused: origin_mismatch"))
    expect(mutations[1]).toEqual({
      path: `/api/session/${session.id}/directory`,
      body: { expectedSource: directory, destination: `${directory}/next` },
    })
    setup.mockInput.pressEscape()
    await choose("Reload exact Location")
    await setup.waitForFrame((frame) => frame.includes("Confirm exact Location reload?"))
    setup.mockInput.pressTab()
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Location replacement failed"))
    expect(mutations[2]).toEqual({
      path: "/api/location/reload-selected",
      body: { sessionID: session.id },
      location: directory,
    })
    expect(mutations).toHaveLength(3)
  } finally {
    context.resolve(json({ data: { type: "idle_complete" } }))
  }
})
