import { expect, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

// R16: render the production TUI CE card, then use its native child navigation.
test.each([112, 60])(
  "CE child labels and native navigation at %i columns",
  async (width) => {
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
      width,
      height: 32,
      config: { animations: false, tabs: { enabled: false } },
      args: { sessionID: parent.id },
      fetch: (url, request) => {
        requests.push(`${request.method} ${url.pathname}`)
        if (url.pathname === "/api/session")
          return json({ data: url.searchParams.has("parentID") ? [child] : [parent], cursor: {} })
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
                    metadata: { role: "ce-work.impl", instance: "one", sessionID: child.id, kind: "routed" },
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
    await setup.waitForFrame((frame) => frame.includes("ce-work.impl") && frame.includes("one"))
    await setup.waitForVisualIdle({ quietFrames: 3 })
    const lines = setup.captureCharFrame().split("\n")
    console.info(JSON.stringify({ u22: "ce-card", width, frame: lines.join("\n") }))
    const row = lines.findIndex((line) => line.includes("ce-work.impl"))
    expect(lines[row]).toContain("one")
    await setup.mockMouse.click(lines[row]!.indexOf("ce-work.impl") + 2, row)
    await setup.waitForFrame((frame) => frame.includes("Subagents") && !frame.includes("ce-work.impl"))
    expect(requests.some((request) => request === `GET /api/session/${child.id}`)).toBe(true)
    expect(requests.filter((request) => request.startsWith("POST") && /prompt|command|generate/.test(request))).toEqual(
      [],
    )
  },
  20_000,
)
