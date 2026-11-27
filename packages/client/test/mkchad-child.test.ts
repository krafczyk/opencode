import { expect, test } from "bun:test"
import { mkchadChild } from "../src/solid/mkchad-child"

// R16 / U11 actual progress/result metadata. Visible status is never a serving/cleanup receipt.
test.each(["running", "failed", "cancelled", "completed", "migrated"] as const)("CE child projection: %s", (state) => {
  const metadata =
    state === "migrated"
      ? { sessionId: "ses_child" }
      : {
          role: "ce-work.implementation",
          instance: "U22",
          sessionID: "ses_child",
          ...(state === "completed" ? { kind: "routed", execution: { physicalProvider: "unverified" } } : {}),
        }
  const result = mkchadChild({
    metadata,
    input: { role: "legacy.role", instance: "legacy" },
    status: state === "running" ? "running" : state === "failed" || state === "cancelled" ? "error" : "completed",
    outcome: state === "cancelled" ? "interrupted" : state === "failed" ? "failed" : undefined,
  })
  expect(result.sessionID).toBe("ses_child")
  expect(result.role).toBe(state === "migrated" ? "legacy.role" : "ce-work.implementation")
  expect(result.instance).toBe(state === "migrated" ? "legacy" : "U22")
  expect(result.status).toBe(state === "migrated" ? "completed" : state)
  expect(result.migrated).toBe(state === "migrated")
  expect(result).not.toHaveProperty("serving")
  expect(result).not.toHaveProperty("settled")
})

test("CE missing metadata never guesses a child or treats preparing/settling as completion", () => {
  expect(
    mkchadChild({
      metadata: { sessionID: "ses_child" },
      input: { role: "ce-work.impl" },
      status: "running",
      toolCallID: "call_default",
    }).instance,
  ).toBe("call_default")
  expect(mkchadChild({ metadata: {}, input: {}, status: "error" })).toEqual({ status: "failed", migrated: false })
  for (const status of ["preparing", "settling"]) {
    expect(
      mkchadChild({
        metadata: { status, role: "ce-work.implementation", instance: "one" },
        input: {},
        status: "running",
      }),
    ).toMatchObject({ role: "ce-work.implementation", instance: "one", status: "running" })
  }
})
