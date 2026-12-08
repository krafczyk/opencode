import { expect, test } from "bun:test"
import { childTool, mkchadChild } from "../src/solid/mkchad-child"

test.each(["subagent", "task", "ce_task"])("observed native child target for %s", (tool) => {
  expect(childTool(tool)).toBe(true)
  expect(
    mkchadChild({
      tool,
      input: { role: "ce-work.impl", instance: "requested", agent: "review" },
      metadata: { sessionID: "ses_child", role: "ce-work.review", instance: "actual" },
      status: "completed",
      toolCallID: "call",
    }),
  ).toMatchObject({
    sessionID: "ses_child",
    role: tool === "ce_task" ? "ce-work.review" : "review",
    instance: tool === "ce_task" ? "actual" : undefined,
    status: "completed",
  })
})

test("malformed optional facts never fabricate a CE target from a request, title or result text", () => {
  expect(childTool("ce_task_prepare")).toBe(false)
  expect(
    mkchadChild({
      tool: "ce_task",
      input: { sessionID: "ses_parent", role: 1, instance: [] },
      metadata: { sessionID: {}, sessionId: 1, role: false, instance: " " },
      status: "error",
      toolCallID: "call",
    }),
  ).toMatchObject({ sessionID: undefined, role: undefined, instance: "call", status: "failed" })
  expect(mkchadChild({ tool: "ce_task", input: {}, metadata: {}, status: "running" }).sessionID).toBeUndefined()
  expect(
    mkchadChild({ tool: "ce_task", input: {}, metadata: { sessionID: "not-a-child" }, status: "completed" }).sessionID,
  ).toBeUndefined()
  expect(
    mkchadChild({ tool: "ce_task", input: {}, metadata: { sessionId: "ses_legacy" }, status: "completed" }),
  ).toMatchObject({ sessionID: "ses_legacy", migrated: true })
})

test.each([
  { status: "streaming", expected: "pending" },
  { status: "running", expected: "running" },
  { status: "completed", expected: "completed" },
  { status: "error", expected: "failed" },
  { status: "completed", outcome: "interrupted" as const, expected: "cancelled" },
  { status: "completed", outcome: "failed" as const, expected: "failed" },
  { status: "completed", outcome: "failed" as const, running: true, expected: "running" },
])("child presentation $expected ($status)", ({ expected, ...facts }) => {
  expect(
    mkchadChild({ tool: "ce_task", input: {}, metadata: { sessionID: "ses_child", status: "running" }, ...facts })
      .status,
  ).toBe(expected)
})
