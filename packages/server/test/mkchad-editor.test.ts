import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { createEditorBridge } from "../src/handlers/mkchad-editor"
import { AbsolutePath } from "@opencode/schema/schema"
import { SessionID } from "@opencode/schema/session-id"
import { ProjectID } from "@opencode/schema/project-id"

const registration = (clientID: string, launchID: string, directory = "/project-a", sessionID = "ses_a") => ({
  clientID,
  tabID: `${clientID}-tab`,
  generation: 1,
  launchID,
  sessionID: SessionID.make(sessionID),
  location: { directory: AbsolutePath.make(directory) },
  projectID: ProjectID.make(directory === "/project-a" ? "project-a" : "project-b"),
})

describe("exact editor target relay", () => {
  test("reversed launches, projects and same-directory clients never redirect an action", () => {
    const bridge = createEditorBridge({ now: () => 100 })
    const other = bridge.register(registration("other", "launch-other"))
    const foreign = bridge.register(registration("foreign", "launch-foreign", "/project-b", "ses_b"))
    const owned = bridge.register(registration("owned", "launch-owned"))
    expect(owned.state).toBe("ready")
    if (owned.state !== "ready" || other.state !== "ready" || foreign.state !== "ready") throw new Error("registration")
    expect(bridge.resolve({ launchID: "launch-owned" }, owned.target.location)).toEqual(owned)
    expect(bridge.resolve({}, owned.target.location)).toEqual({ state: "target-required" })
    expect(bridge.resolve({ launchID: "launch-owned" }, foreign.target.location)).toEqual({ state: "target-required" })
    const input = {
      id: "append-one",
      target: owned.target,
      action: { type: "append" as const, text: "editable" },
      ttlMs: 500,
    }
    expect(bridge.admit(input).state).toBe("accepted")
    expect(bridge.claim(other.target).actions).toEqual([])
    expect(bridge.claim(foreign.target).actions).toEqual([])
    expect(bridge.claim(owned.target).actions.map((item) => item.action)).toEqual([input.action])
    expect(bridge.claim(owned.target).actions).toEqual([])
    expect(bridge.admit(input).state).toBe("executing")
    expect(bridge.admit({ ...input, action: { type: "submit" } }).state).toBe("refused")
    expect(bridge.ack({ id: input.id, target: owned.target, state: "completed" }).state).toBe("completed")
    expect(bridge.status({ id: input.id, target: owned.target }).state).toBe("completed")
    expect(bridge.claim(owned.target).actions).toEqual([])
  })

  test("close, expiry and lost acknowledgments retain outcomes without redelivery", () => {
    let now = 0
    const bridge = createEditorBridge({ now: () => now })
    const ready = bridge.register(registration("owned", "launch-owned"))
    if (ready.state !== "ready") throw new Error("registration")
    const input = { id: "pending", target: ready.target, action: { type: "submit" as const }, ttlMs: 100 }
    bridge.admit(input)
    now = 100
    expect(bridge.claim(ready.target).actions).toEqual([])
    expect(bridge.status(input).state).toBe("expired")
    bridge.admit({ ...input, id: "lost" })
    expect(bridge.claim(ready.target).actions).toHaveLength(1)
    now = 200
    expect(bridge.status({ ...input, id: "lost" }).state).toBe("uncertain")
    expect(bridge.admit({ ...input, id: "lost" }).state).toBe("uncertain")
    bridge.admit({ ...input, id: "closed" })
    bridge.close(ready.target)
    expect(bridge.status({ ...input, id: "closed" }).state).toBe("stale")
    expect(bridge.register(registration("replacement", "launch-owned")).state).toBe("refused")
    expect(bridge.resolve({ launchID: "launch-owned" }, ready.target.location).state).toBe("stale")
    expect(bridge.status({ ...input, id: "unknown" }).state).toBe("uncertain")
  })

  test("captured targets cannot authorize a new tab or moved location; queues are bounded", () => {
    const bridge = createEditorBridge({ now: () => 0 })
    const ready = bridge.register(registration("owned", "launch-owned"))
    if (ready.state !== "ready") throw new Error("registration")
    const input = { id: "one", target: ready.target, action: { type: "append" as const, text: "x" }, ttlMs: 500 }
    expect(bridge.admit({ ...input, target: { ...ready.target, tabID: "reused" } }).state).toBe("stale")
    expect(
      bridge.admit({ ...input, target: { ...ready.target, location: { directory: AbsolutePath.make("/project-b") } } })
        .state,
    ).toBe("stale")
    for (let index = 0; index < 16; index++)
      expect(bridge.admit({ ...input, id: `queue-${index}` }).state).toBe("accepted")
    expect(bridge.admit(input).state).toBe("refused")
    bridge.close(ready.target)
    expect(bridge.claim(ready.target)).toEqual({ state: "stale", actions: [] })
  })

  test("wire contract rejects malformed and unbounded actions", () => {
    const decode = Schema.decodeUnknownSync(MkchadEditor.Action)
    expect(() => decode({ type: "broadcast", text: "no" })).toThrow()
    expect(() => decode({ type: "append", text: "x".repeat(65_537) })).toThrow()
    expect(() => decode({ type: "command", command: "" })).toThrow()
    expect(decode({ type: "submit" })).toEqual({ type: "submit" })
  })

  test("a delayed old registration cannot replace a newer composer generation", () => {
    const bridge = createEditorBridge({ now: () => 0 })
    const newer = bridge.register({ ...registration("owned", "launch-owned"), tabID: "new", generation: 2 })
    if (newer.state !== "ready") throw new Error("registration")
    const delayed = bridge.register({ ...registration("owned", "launch-owned"), tabID: "old", generation: 1 })
    expect(delayed.state).toBe("refused")
    expect(bridge.resolve({ launchID: "launch-owned" }, newer.target.location)).toEqual(newer)
  })
})
