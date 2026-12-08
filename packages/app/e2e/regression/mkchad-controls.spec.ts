import { expect, test } from "@playwright/test"
import { openSession } from "../utils/workspace"
import { sessionHref } from "../utils/app"
import { historyMessages } from "../utils/timeline"
import type { MockAnswer, MockControlInput } from "../utils/mock-server"
import { MockInternal } from "../utils/mock-api"
import type { SessionReloadContextOutput, SessionChangeDirectoryOutput, LocationReloadSelectedOutput } from "@opencode/client/promise"

test("selected controls confirm the original target and return keyboard focus without moving history", async ({ page }) => {
  type Reply = SessionReloadContextOutput | SessionChangeDirectoryOutput | LocationReloadSelectedOutput | MockAnswer

  const calls: MockControlInput[] = []
  const responses: (Reply | Promise<Reply>)[] = []
  const reads: string[] = []

  const workspace = await openSession(page, {
    name: "SelectedControls",
    sessions: [{ id: "ses_controls_a", title: "Original control target" }, { id: "ses_controls_b", title: "Other control target" }],
    pageMessages: () => ({ items: historyMessages(12) }),
    onSession: (id) => reads.push(id),
    onControl: (input) => {
      calls.push(input)

      return responses.shift() ?? { type: "refused", reason: "blocked" }
    },
  })

  const trigger = page.locator('[data-session-title] [data-slot="session-location-trigger"]')
  await expect(page.getByRole("button", { name: "More options", exact: true })).toBeVisible()
  const scroller = page.locator(".scroll-view__viewport", { has: page.locator("[data-timeline-row]") })
  await expect(scroller.getByText(/^Historical response 11\./)).toBeInViewport()
  const end = await scroller.evaluate((element) => element.scrollTop)
  await scroller.hover()
  await page.mouse.wheel(0, -500)
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeLessThan(end)
  const offset = await scroller.evaluate((element) => element.scrollTop)
  await page.screenshot({ path: test.info().outputPath("controls-before.png") })

  const choose = async (name: string) => {
    await trigger.press("Enter")
    const item = page.getByRole("menuitem", { name, exact: true })
    await expect(item).toBeVisible()
    await item.press("Enter")
  }

  await choose("Inspect session")
  const dialog = page.getByRole("dialog", { name: "Inspect session", exact: true })
  await expect(dialog.getByText("ses_controls_a", { exact: true })).toBeVisible()
  await expect(dialog.getByText("Primary worktree", { exact: true })).toHaveCount(2)
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true })
  await expect(cancel).toBeFocused()
  await cancel.press("Shift+Tab")
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(cancel).toBeFocused()
  await page.screenshot({ path: test.info().outputPath("controls-inspection.png") })
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(await trigger.evaluate((element) => element.matches(":focus-visible"))).toBe(true)
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(offset)
  expect(calls).toEqual([])

  await choose("Resync session")
  const resync = page.getByRole("dialog", { name: "Resync session", exact: true })
  await expect(resync.getByText("The original session was read again. No control was dispatched.", { exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(resync).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(offset)
  expect(calls).toEqual([])

  await choose("Reload session context")
  const context = page.getByRole("dialog", { name: "Reload session context", exact: true })
  const confirm = context.getByRole("button", { name: "Confirm control", exact: true })
  await expect(confirm).toBeEnabled()
  await page.keyboard.press("Escape")
  await expect(context).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(calls).toEqual([])

  responses.push({ type: "refused", reason: "control_in_progress" })
  await choose("Reload session context")
  await expect(confirm).toBeEnabled()
  await context.getByRole("button", { name: "Cancel", exact: true }).press("Tab")
  await expect(confirm).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(context.getByText("Another control is in progress.", { exact: true })).toBeVisible()
  expect(calls).toEqual([{ action: "context", sessionID: "ses_controls_a", body: {}, directory: workspace.directory }])
  await page.keyboard.press("Escape")
  await expect(context).toBeHidden()

  const lost = Promise.withResolvers<Reply>()
  responses.push(lost.promise)
  await choose("Change session directory")
  const change = page.getByRole("dialog", { name: "Change session directory", exact: true })
  const destination = `${workspace.directory}/other`
  await change.getByRole("textbox", { name: "Destination directory", exact: true }).fill(destination)
  await change.getByRole("button", { name: "Confirm control", exact: true }).click()
  await expect.poll(() => calls.length).toBe(2)
  expect(calls[1]).toEqual({ action: "directory", sessionID: "ses_controls_a", body: { expectedSource: workspace.directory, destination }, directory: workspace.directory })
  workspace.sessions[0]!.directory = destination
  lost.resolve({ status: 500, body: new MockInternal({ message: "Synthetic response loss" }) })
  await expect(change.getByText("The original session is now in the requested directory.", { exact: false })).toBeVisible()
  const mutations = calls.length
  await change.getByRole("button", { name: "Refresh original target", exact: true }).click()
  await expect(change.getByRole("button", { name: "Refresh original target", exact: true })).toBeEnabled()
  expect(calls.length).toBe(mutations)
  await page.keyboard.press("Escape")
  await expect(change).toBeHidden()

  // A held native response outlives closing observation and switching tabs; no feedback may leak to the new target.
  const pending = Promise.withResolvers<Reply>()
  responses.push(pending.promise)
  await choose("Reload session context")
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect.poll(() => calls.length).toBe(3)
  await page.keyboard.press("Escape")
  await expect(context).toBeHidden()
  await page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref("ses_controls_b")}"])`).click()
  await expect(page.getByRole("heading", { name: "Other control target", exact: true })).toBeVisible()
  const beforeSettlement = reads.filter((id) => id === "ses_controls_a").length
  pending.resolve({ type: "idle_complete" })
  await expect.poll(() => reads.filter((id) => id === "ses_controls_a").length).toBeGreaterThan(beforeSettlement)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page.getByRole("textbox", { name: "Prompt", exact: true })).toBeEditable()
  expect(calls.map((call) => call.sessionID)).toEqual(["ses_controls_a", "ses_controls_a", "ses_controls_a"])
  expect(reads.filter((id) => id === "ses_controls_a").length).toBeGreaterThan(1)

  // A lost Location receipt stays uncertain even though all observational reads succeed.
  responses.push({ type: "uncertain" })
  await choose("Reload selected Location")
  const location = page.getByRole("dialog", { name: "Reload selected Location", exact: true })
  await location.getByRole("button", { name: "Confirm control", exact: true }).click()
  await expect(location.getByText("The control outcome is uncertain.", { exact: false })).toBeVisible()
  expect(calls[3]).toEqual({ action: "location", sessionID: "ses_controls_b", body: { sessionID: "ses_controls_b" }, directory: workspace.directory })
  await page.screenshot({ path: test.info().outputPath("controls-after.png") })
  await page.keyboard.press("Escape")
  await expect(location).toBeHidden()
  await expect(trigger).toBeFocused()

  // Inspect the same fixture at a narrow width and forced RTL without replaying the mutation matrix.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.dir = "rtl" })
  const narrowTrigger = page.locator('[data-slot="session-location-trigger"]:visible')
  await narrowTrigger.click()
  await page.getByRole("menuitem", { name: "Inspect session", exact: true }).click()
  const narrow = page.getByRole("dialog", { name: "Inspect session", exact: true })
  await expect(narrow.getByText("ses_controls_b", { exact: true })).toBeVisible()
  await expect(narrow.getByRole("button", { name: "Cancel", exact: true })).toBeFocused()
  await expect(narrow).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: test.info().outputPath("controls-mobile-rtl.png") })
  await page.keyboard.press("Escape")
  await expect(narrow).toBeHidden()
  await expect(narrowTrigger).toBeFocused()
})
