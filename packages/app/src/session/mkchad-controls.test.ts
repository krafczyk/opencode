import { expect, test } from "bun:test"
import { OpenCode, type SessionInfo } from "@opencode/client/promise"
import { createData } from "@opencode/client/solid"
import { createRenderEffect, createRoot } from "solid-js"
import { createMkchadControls } from "./mkchad-controls"
import { controlView, transitionControl, type ControlState, type ControlAction, type ControlResult } from "./mkchad-controls-machine"

const api = OpenCode.make({ baseUrl: "http://fixture.invalid" })

const target = { sessionID: "ses_original", api }

function confirmation(action: ControlAction = "context"): Extract<ControlState, { status: "confirming" }> {
  return {
    status: "confirming",
    target,
    attempt: "one",
    dialog: "one",
    action,
    destination: "/destination",
    inspection: {
      session: { id: target.sessionID, location: { directory: "/fixture" } },
      project: { id: "project", primaryDirectory: "/fixture" },
      location: { classification: "primary_worktree", root: "/fixture" },
      directories: [],
      counts: { userPrompts: 0, completedAssistantResponses: 0 },
      control: { activity: "idle", control: "none", claims: 0, jobs: 0, pendingInputs: { queue: 0, steer: 0 }, pendingInteractions: { permission: 0, form: 0 } },
    },
  }
}

const info = { id: target.sessionID, projectID: "project", cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 }, location: { directory: "/destination" } } satisfies SessionInfo

test("confirmation synchronously claims one dispatch and refuses double activation", () => {
  const state = confirmation()
  const first = transitionControl(state, { type: "confirm" })
  expect(first.state.status).toBe("running")
  expect(first.effects.filter((effect) => effect.type === "mutate")).toHaveLength(1)
  const second = transitionControl(first.state, { type: "confirm" })
  expect(second.state).toBe(first.state)
  expect(second.effects).toEqual([])
})

test("opening inspection claims synchronously and binds confirmation to the captured source", () => {
  const idle: ControlState = { status: "idle", target }
  const started = transitionControl(idle, { type: "open", action: "directory", attempt: "inspect" })
  expect(started.state.status).toBe("inspecting")
  expect(transitionControl(started.state, { type: "open", action: "context", attempt: "duplicate" }).state).toBe(started.state)
  const ready = confirmation()

  if (ready.status !== "confirming") throw new Error("Expected confirmation fixture")
  const read = transitionControl(started.state, { type: "inspected", attempt: "inspect", inspection: ready.inspection })
  expect(controlView(read.state).confirmation?.destination).toBe("/fixture")
  expect(transitionControl(read.state, { type: "inspected", attempt: "inspect", inspection: ready.inspection }).state).toBe(read.state)
  const edited = transitionControl(read.state, { type: "destination", value: "/new" })
  const dispatched = transitionControl(edited.state, { type: "confirm" })
  expect(dispatched.effects).toContainEqual(expect.objectContaining({ type: "mutate", target, destination: "/new", inspection: ready.inspection }))
})

const replies: { action: ControlAction; result: ControlResult }[] = [
  { action: "context", result: { type: "idle_complete" } },
  { action: "context", result: { type: "interrupted_complete" } },
  { action: "context", result: { type: "failed_before_reset", interrupted: true, reason: "quiescence_timeout" } },
  { action: "context", result: { type: "refused", reason: "control_in_progress" } },
  { action: "directory", result: { type: "completed", session: info } },
  { action: "directory", result: { type: "noop", session: info } },
  { action: "directory", result: { type: "refused", reason: "stale_source" } },
  { action: "directory", result: { type: "precommit_failed" } },
  { action: "location", result: { type: "completed" } },
  { action: "location", result: { type: "refused", reason: "blocked" } },
  { action: "location", result: { type: "recovery_failed" } },
  { action: "location", result: { type: "uncertain" } },
]

test.each(replies)("$action $result.type retains the native outcome and repairs without dispatching twice", ({ action, result }) => {
  const operation = confirmation(action)
  const running = transitionControl(operation, { type: "confirm" }).state
  const received = transitionControl(running, { type: "settled", operation, result })
  expect(received.state.status).toBe("refreshing")
  expect(received.effects.filter((effect) => effect.type === "refresh")).toHaveLength(1)
  expect(received.effects.some((effect) => effect.type === "mutate")).toBe(false)
  const final = transitionControl(received.state, { type: "refreshed", attempt: "one", info })
  expect(controlView(final.state).outcome?.feedback).toEqual(result)
  expect(controlView(final.state).busy).toBe(false)
})

for (const action of ["context", "location", "directory"] as const) {
  test(`${action}: lost receipt remains uncertain except for directly observed directory placement; refresh never retries`, () => {
    const running = transitionControl(confirmation(action), { type: "confirm" }).state
    const lost = transitionControl(running, { type: "lost", attempt: "one" })
    expect(lost.state.status).toBe("refreshing")
    const final = transitionControl(lost.state, { type: "refreshed", attempt: "one", info }).state
    expect(controlView(final).outcome?.feedback.type).toBe(action === "directory" ? "placement_observed" : "uncertain")
    const refresh = transitionControl(final, { type: "refresh", attempt: "repair" })
    expect(refresh.effects.map((effect) => effect.type)).toEqual(["refresh"])
    expect(refresh.effects).toContainEqual(expect.objectContaining({ target, attempt: "repair" }))
    const failed = transitionControl(refresh.state, { type: "read_failed", attempt: "repair" }).state
    expect(controlView(failed).outcome?.refresh).toBe("failed")
    expect(controlView(failed).busy).toBe(false)
    const movedAgain = transitionControl(refresh.state, { type: "refreshed", attempt: "repair", info: { ...info, location: { directory: "/elsewhere" } } }).state
    expect(controlView(movedAgain).outcome?.feedback.type).toBe("uncertain")
    const elsewhere = transitionControl(lost.state, { type: "refreshed", attempt: "one", info: { ...info, location: { directory: "/elsewhere" } } }).state
    expect(controlView(elsewhere).outcome?.feedback.type).toBe("uncertain")
  })
}

test("all pending phases have bounded failure, timeout, cancellation and disposal exits", () => {
  const inspecting = transitionControl({ status: "idle", target }, { type: "open", action: "context", attempt: "one" }).state
  const running = transitionControl(confirmation(), { type: "confirm" }).state
  const refreshing = transitionControl(running, { type: "lost", attempt: "one" }).state

  for (const state of [inspecting, running, refreshing]) {
    if (state.status !== "inspecting" && state.status !== "running" && state.status !== "refreshing") throw new Error("Expected pending fixture")
    const timed = transitionControl(state, { type: "timeout", phase: state.status, attempt: "one" })
    expect(timed.state.status).not.toBe(state.status)
    expect(timed.effects).toContainEqual({ type: "stop", attempt: "one" })

    if (state.status === "running") expect(timed.effects).toContainEqual(expect.objectContaining({ type: "refresh", after: state }))

    const cancelled = transitionControl(state, { type: "cancel" })
    expect(cancelled.state).toEqual({ status: "idle", target })
    expect(controlView(cancelled.state).busy).toBe(false)
    const disposed = transitionControl(state, { type: "disposed" })
    expect(disposed.state).toEqual({ status: "disposed" })
    expect(transitionControl(disposed.state, { type: "open", action: "context", attempt: "later" }).state).toBe(disposed.state)
  }

  expect(controlView(transitionControl(inspecting, { type: "read_failed", attempt: "one" }).state).outcome?.feedback.type).toBe("read_failed")
  const failedRepair = transitionControl(refreshing, { type: "timeout", phase: "refreshing", attempt: "one" })
  expect(controlView(failedRepair.state).outcome?.feedback.type).toBe("uncertain")
  expect(controlView(failedRepair.state).outcome?.refresh).toBe("failed")
  expect(transitionControl(running, { type: "timeout", phase: "inspecting", attempt: "one" }).state).toBe(running)
})

test("selection/API replacement and stale results cannot affect a new Session or a later attempt", () => {
  const running = transitionControl(confirmation(), { type: "confirm" }).state

  for (const nextTarget of [{ sessionID: "ses_other", api }, { sessionID: target.sessionID, api: OpenCode.make({ baseUrl: "http://new.invalid" }) }]) {
    const switched = transitionControl(running, { type: "selected", target: nextTarget })
    expect(switched.state).toEqual({ status: "idle", target: nextTarget })
    expect(switched.effects).toEqual([])
    const reopened = transitionControl(switched.state, { type: "open", action: "context", attempt: "new" }).state
    expect(transitionControl(reopened, { type: "result", attempt: "one", result: { type: "idle_complete" } }).state).toBe(reopened)
    expect(transitionControl(reopened, { type: "refreshed", attempt: "one", info }).state).toBe(reopened)
    expect(transitionControl(reopened, { type: "timeout", phase: "inspecting", attempt: "one" }).state).toBe(reopened)
    const original = confirmation()

    if (original.status !== "confirming") throw new Error("Expected confirmation fixture")
    const late = transitionControl(reopened, { type: "settled", operation: original, result: { type: "idle_complete" } })
    expect(late.state).toBe(reopened)
    expect(late.effects).toContainEqual(expect.objectContaining({ type: "refresh", target, after: { type: "idle_complete" } }))
    expect(transitionControl({ status: "disposed" }, { type: "settled", operation: original }).effects).toEqual([])
  }
})

test("a closed resync cannot satisfy a later directory response-loss repair", async () => {
  const activityStarted = Promise.withResolvers<void>()
  const activity = Promise.withResolvers<Response>()
  const freshStarted = Promise.withResolvers<"fresh-read">()
  const freshMetadata = Promise.withResolvers<Response>()
  const confirming = Promise.withResolvers<void>()
  const refreshing = Promise.withResolvers<void>()
  const outcome = Promise.withResolvers<"outcome">()
  const requests: string[] = []
  let metadataReads = 0
  let activityReads = 0
  let directory = "/fixture"

  const client = OpenCode.make({
    baseUrl: "http://fixture.invalid",
    // SAFETY: the API client only calls fetch with a request and init; this fixture does not need Bun's preconnect.
    fetch: (async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url)

      requests.push(`${request.method} ${url.pathname}`)

      if (request.method === "POST") {
        directory = "/destination"

        throw new Error("response lost after commit")
      }

      if (url.pathname.endsWith("/inspect")) return Response.json({ data: confirmation("directory").inspection })

      if (url.pathname === `/api/session/${target.sessionID}`) {
        if (++metadataReads === 2) {
          freshStarted.resolve("fresh-read")

          return freshMetadata.promise
        }

        return Response.json({ data: { ...info, location: { directory } } })
      }

      if (url.pathname === "/api/session/active") {
        if (++activityReads === 1) {
          activityStarted.resolve()

          return activity.promise
        }

        return Response.json({ data: {} })
      }

      const location = { directory: url.searchParams.get("location[directory]") ?? directory }

      if (url.pathname === "/api/location") return Response.json({ ...location, project: { id: "project" } })

      if (url.pathname === "/api/mcp/resource") return Response.json({ location, data: { resources: [], templates: [] } })

      return Response.json({ location, data: [], cursor: {} })
    }) as typeof fetch,
  })

  const setup = createRoot((dispose) => {
    const data = createData({ api: () => client, directory: "/fixture", event: { on: () => () => {}, listen: () => () => {} } })
    const controls = createMkchadControls({ api: () => client, data, selected: () => target.sessionID })

    createRenderEffect(() => {
      const state = controls.state()

      if (!("action" in state) || state.action !== "directory") return

      if (state.status === "confirming") confirming.resolve()

      if (state.status === "refreshing") refreshing.resolve()

      if (state.status === "outcome") outcome.resolve("outcome")
    })

    return { data, controls, dispose }
  })

  try {
    setup.controls.open("resync")
    await activityStarted.promise
    expect(metadataReads).toBe(1)
    setup.controls.cancel()
    setup.controls.open("directory")
    await confirming.promise
    setup.controls.destination("/destination")
    setup.controls.confirm()
    await refreshing.promise
    const pending = setup.controls.state()
    expect(pending.status === "refreshing" && pending.feedback.type).toBe("uncertain")
    expect(metadataReads).toBe(1)
    activity.resolve(Response.json({ data: {} }))
    expect(await Promise.race([freshStarted.promise, outcome.promise])).toBe("fresh-read")
    expect(setup.controls.state().status).toBe("refreshing")
    freshMetadata.resolve(Response.json({ data: { ...info, location: { directory } } }))
    await outcome.promise
    expect(setup.data.session.get(target.sessionID)?.location.directory).toBe("/destination")
    expect(setup.controls.view().outcome?.feedback.type).toBe("placement_observed")
    expect(requests.filter((request) => request.startsWith("POST "))).toEqual([`POST /api/session/${target.sessionID}/directory`])
    expect(metadataReads).toBe(2)
  } finally {
    activity.resolve(Response.json({ data: {} }))
    freshMetadata.resolve(Response.json({ data: info }))
    setup.dispose()
  }
})
