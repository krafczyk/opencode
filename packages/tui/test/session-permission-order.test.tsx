import { expect, test } from "bun:test"
import type { PermissionRequest, SessionInfo, SessionActiveOutput } from "@opencode/client"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

test("parent-only TUI hydrates a running grandchild's pending permission and question and replies exactly", async () => {
  const root = {
    id: "ses_pending_root",
    title: "Pending root",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  const middle = { ...root, id: "ses_pending_middle", parentID: root.id }
  const child = { ...root, id: "ses_pending_grandchild", parentID: middle.id }
  const replies: { path: string; body: unknown }[] = []
  const question = {
    id: "frm_nested",
    sessionID: child.id,
    title: "Nested question",
    metadata: { kind: "question" },
    fields: [
      {
        key: "direction",
        type: "string",
        title: "Direction",
        description: "Which direction for the nested child?",
        options: [{ value: "forward", label: "Forward" }],
      },
    ],
  }
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: root.id },
    fetch: async (url, request) => {
      if (url.pathname === "/api/session")
        return json({ data: url.searchParams.get("parentID") === root.id ? [middle] : [], cursor: {} })
      if (url.pathname === "/api/session/active")
        return json({ data: { [child.id]: { type: "running" } } satisfies SessionActiveOutput })
      const info = [root, middle, child].find((session) => url.pathname === `/api/session/${session.id}`)
      if (info) return json({ data: info })
      if (url.pathname.endsWith("/message")) return json({ data: [], cursor: {} })
      if (url.pathname.endsWith("/inbox")) return json({ data: [] })
      if (url.pathname === `/api/session/${child.id}/permission`)
        return json({
          data: replies.length
            ? []
            : [{ id: "per_nested", sessionID: child.id, action: "shell", resources: ["echo NESTED_PERMISSION"] }],
        })
      if (url.pathname === `/api/session/${child.id}/form`) return json({ data: [question] })
      if (request.method === "POST" && url.pathname.endsWith("/reply")) {
        replies.push({ path: url.pathname, body: await request.json() })
        return new Response(null, { status: 204 })
      }
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("echo NESTED_PERMISSION"))
  setup.mockInput.pressEnter()
  await setup.waitFor(() => replies.length === 1)
  expect(replies[0]).toEqual({
    path: `/api/session/${child.id}/permission/per_nested/reply`,
    body: { decision: "once" },
  })
  await setup.waitForFrame(
    (frame) => frame.includes("Which direction for the nested child?") && frame.includes("Forward"),
  )
  setup.mockInput.pressEnter()
  await setup.waitFor(() => replies.length === 2)
  expect(replies[1]).toEqual({
    path: `/api/session/${child.id}/form/frm_nested/reply`,
    body: { answer: { direction: "forward" } },
  })
})

test("a newer root permission does not replace the shown subagent permission", async () => {
  const session = (id: string, parentID?: string) =>
    ({
      id,
      parentID,
      title: id,
      agent: "build",
      projectID: "proj_test",
      location: { directory },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 1 },
    }) satisfies SessionInfo
  const root = session("ses_permission_root")
  const child = session("ses_permission_child", root.id)
  const childRequest = {
    id: "per_child",
    sessionID: child.id,
    action: "shell",
    resources: ["echo CHILD_FIRST"],
  } satisfies PermissionRequest
  const rootRequest = {
    id: "per_root",
    sessionID: root.id,
    action: "shell",
    resources: ["echo ROOT_SECOND"],
  } satisfies PermissionRequest
  const replies: string[] = []
  const childSynced = Promise.withResolvers<void>()
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: root.id },
    fetch: (url) => {
      if (url.pathname === "/api/session")
        return json({ data: url.searchParams.get("parentID") === root.id ? [child] : [], cursor: {} })
      if (url.pathname === `/api/session/${root.id}`) return json({ data: root })
      if (url.pathname === `/api/session/${child.id}`) return json({ data: child })
      if (url.pathname.endsWith("/message")) return json({ data: [], cursor: {} })
      if (url.pathname.endsWith("/inbox")) return json({ data: [] })
      if (url.pathname === `/api/session/${child.id}/permission`) {
        childSynced.resolve()
        return json({ data: [] })
      }
      const reply = url.pathname.match(/^\/api\/session\/[^/]+\/permission\/([^/]+)\/reply$/)
      if (reply) {
        replies.push(reply[1]!)
        return new Response(null, { status: 204 })
      }
    },
  })
  await setup.ready
  await childSynced.promise

  setup.events.emit({ id: "evt_child", created: 1, type: "permission.asked", data: childRequest })
  await setup.waitForFrame((frame) => frame.includes("echo CHILD_FIRST"))
  setup.events.emit({ id: "evt_root", created: 2, type: "permission.asked", data: rootRequest })
  await setup.flush()
  expect(setup.captureCharFrame()).toContain("echo CHILD_FIRST")
  expect(setup.captureCharFrame()).not.toContain("echo ROOT_SECOND")

  setup.mockInput.pressEnter()
  await setup.waitFor(() => replies.length === 1)
  expect(replies).toEqual([childRequest.id])
  setup.events.emit({
    id: "evt_child_replied",
    created: 3,
    type: "permission.replied",
    data: { sessionID: child.id, requestID: childRequest.id, reply: "once" },
  })
  await setup.waitForFrame((frame) => frame.includes("echo ROOT_SECOND"))
})
