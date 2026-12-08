import { expect, test } from "bun:test"
import { toolDisplay } from "../src/routes/session/message-parts"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

test("CE delegation uses the native subagent display, not a generic tool", () => {
  expect(toolDisplay("ce_task")).toBe("subagent")
  expect(toolDisplay("task")).toBe("subagent")
  expect(toolDisplay("ce_task_prepare")).toBe("generic")
})

test("native TUI child card shows CE identity and navigates only to its observed child", async () => {
  const parent = {
    id: "ses_ce_parent",
    title: "CE parent",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const child = { ...parent, id: "ses_ce_child", parentID: parent.id, title: "CE child" }
  const requests: string[] = []
  await using setup = await createAppFixture({
    width: 100,
    height: 32,
    config: { animations: false, session: { verbosity: "high" }, tabs: { mode: "off" } },
    args: { sessionID: parent.id },
    fetch: (url, request) => {
      requests.push(`${request.method} ${url.pathname}`)
      if (url.pathname === "/api/session")
        return json({
          data:
            url.searchParams.get("parentID") === parent.id
              ? [child]
              : url.searchParams.get("parentID") === child.id
                ? []
                : [parent],
          cursor: {},
        })
      if (url.pathname === `/api/session/${parent.id}`) return json({ data: parent })
      if (url.pathname === `/api/session/${child.id}`) return json({ data: child })
      if (url.pathname.endsWith("/inbox")) return json({ data: [] })
      if (url.pathname === `/api/session/${child.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname !== `/api/session/${parent.id}/message`) return
      return json({
        data: [
          {
            id: "msg_ce_assistant",
            type: "assistant",
            agent: "general",
            model: { providerID: "fixture", id: "fixture" },
            time: { created: 2, completed: 3 },
            content: [
              {
                type: "tool",
                id: "call_ce",
                name: "ce_task",
                time: { created: 2, completed: 3 },
                state: {
                  status: "completed",
                  input: { role: "ce-work.impl", instance: "one", description: "Inspect child" },
                  metadata: { role: "ce-work.impl", instance: "one", sessionID: child.id, kind: "native" },
                  content: [{ type: "text", text: "Child answer" }],
                },
              },
            ],
          },
          { id: "msg_ce_user", type: "user", text: "CE work", time: { created: 1 } },
        ],
        cursor: {},
      })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("ce-work.impl") && frame.includes("completed"))
  const lines = setup.captureCharFrame().split("\n")
  const row = lines.findIndex((line) => line.includes("ce-work.impl"))
  expect(lines[row]).toContain("one")
  await setup.mockMouse.click(lines[row]!.indexOf("ce-work.impl") + 2, row)
  await setup.waitForFrame((frame) => frame.includes("Subagents") && !frame.includes("ce-work.impl"))
  expect(requests).toContain(`GET /api/session/${child.id}`)
  expect(
    requests.filter((request) => request.startsWith("POST") && /\/(prompt|command|generate)(\/|$)/.test(request)),
  ).toEqual([])
})
