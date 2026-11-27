import { expect, test } from "@playwright/test"
import { openSession } from "../utils/workspace"
import { sessionHref } from "../utils/app"
import type { SessionMessageInfo } from "@opencode/client/promise"

test.use({ serviceWorkers: "block" })

// R11-R16: native controls use generated reads/actions and retain the editable draft.
test("direct selected-session controls and re-sync preserve the draft without provider work", async ({
  page,
}, testInfo) => {
  const mutations: string[] = []
  const requests: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith("/api/")) requests.push(`${request.method()} ${path}`)
  })
  const workspace = await openSession(page, {
    name: "MkChad controls",
    directory: "/project",
    mkchad: (input) => {
      if (input.action === "inspect")
        return {
          session: { id: input.sessionID, location: { directory: "/project" } },
          project: { id: "proj_mkchad_controls", primaryDirectory: "/primary" },
          location: { classification: "registered_directory" },
          directories: [{ directory: "/project", classification: "registered_directory" }],
          counts: { userPrompts: 7, completedAssistantResponses: 3 },
          control: {
            activity: "idle",
            control: "none",
            claims: 0,
            jobs: 0,
            pendingInputs: { queue: 2, steer: 1 },
            pendingInteractions: { permission: 0, form: 0 },
          },
        }
      mutations.push(input.action)
      if (input.action === "context") return { type: "idle_complete" }
      return { type: "refused", reason: "blocked" }
    },
  })
  await workspace.editor.fill("Keep this unsent draft")
  const status = page.getByRole("button", { name: "Server status and session controls", exact: true })
  await status.click()
  await page.getByRole("menuitem", { name: "Re-sync session", exact: true }).click()
  await expect(page.getByText("Session re-synced", { exact: true })).toBeVisible()
  await expect(workspace.editor).toHaveText("Keep this unsent draft")
  await status.click()
  await page.getByRole("menuitem", { name: "Inspect session", exact: true }).click()
  const inspection = page.getByRole("dialog")
  await expect(inspection.getByText("/primary", { exact: true })).toBeVisible()
  await expect(inspection.getByText("Visible user prompts", { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("inspection-desktop.png") })
  await inspection.getByRole("button", { name: "Cancel", exact: true }).click()
  await status.focus()
  await status.press("Enter")
  await page.getByRole("menuitem", { name: "Reload session context", exact: true }).click()
  const context = page.getByRole("dialog")
  await expect(context.getByRole("button", { name: "Reload session context", exact: true })).toBeEnabled()
  await context.getByRole("button", { name: "Reload session context", exact: true }).click()
  await expect(page.getByText("Server control completed", { exact: true })).toBeVisible()
  await expect(workspace.editor).toHaveText("Keep this unsent draft")
  expect(mutations).toEqual(["context"])
  expect(requests.filter((request) => request.startsWith("POST") && /prompt|command|generate/.test(request))).toEqual(
    [],
  )
  await page.screenshot({ path: testInfo.outputPath("controls-desktop.png") })
  await page.setViewportSize({ width: 390, height: 844 })
  await status.click()
  await page.getByRole("menuitem", { name: "Reload selected Location", exact: true }).click()
  const location = page.getByRole("dialog")
  await expect(location.getByRole("button", { name: "Reload selected Location", exact: true })).toBeEnabled()
  await expect(location.getByRole("button", { name: "Reload selected Location", exact: true })).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath("controls-narrow.png") })
  await location.getByRole("button", { name: "Reload selected Location", exact: true }).click()
  await expect(page.getByText("Server refused the control before mutation", { exact: true })).toBeVisible()
  expect(mutations).toEqual(["context", "location"])
  expect(requests.filter((request) => request.startsWith("POST") && /prompt|command|generate/.test(request))).toEqual(
    [],
  )
})

test("directory control hydrates the exact selected ID outside list scope and CE cards navigate", async ({ page }) => {
  const response = Promise.withResolvers<void>()
  const user: SessionMessageInfo = {
    id: "msg_ce_user",
    type: "user",
    text:
      "Preserved history\n\n" +
      Array.from({ length: 60 }, (_, index) => `History paragraph ${index}. Keep this reading position.`).join("\n\n"),
    time: { created: 1 },
  }
  const childID = "ses_ce_child"
  const assistant: SessionMessageInfo = {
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
          input: { role: "ce-work.implementation", instance: "worker", description: "Inspect child" },
          metadata: { kind: "routed", role: "ce-work.implementation", instance: "worker", sessionID: childID },
          content: [{ type: "text", text: "Child answer" }],
        },
      },
    ],
  }
  const mutations: unknown[] = []
  let workspace: Awaited<ReturnType<typeof openSession>>
  workspace = await openSession(page, {
    name: "Directory control",
    directory: "/project",
    sessions: [
      { id: "ses_directory_control", title: "Directory control" },
      { id: childID, title: "CE child", parentID: "ses_directory_control" },
    ],
    pageMessages: (id) => ({ items: id === "ses_directory_control" ? [user, assistant] : [] }),
    beforeDirectoryResponse: () => response.promise,
    mkchad: (input) => {
      if (input.action === "inspect")
        return {
          session: { id: input.sessionID, location: { directory: "/project" } },
          project: { id: "proj_directory_control", primaryDirectory: "/primary" },
          location: { classification: "registered_directory" },
          directories: [{ directory: "/outside-filter", classification: "registered_directory" }],
          counts: { userPrompts: 1, completedAssistantResponses: 1 },
          control: {
            activity: "idle",
            control: "none",
            claims: 0,
            jobs: 0,
            pendingInputs: { queue: 0, steer: 0 },
            pendingInteractions: { permission: 0, form: 0 },
          },
        }
      mutations.push(input)
      return {
        type: "completed",
        session: {
          ...workspace.session,
          location: { directory: "/outside-filter" },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        },
      }
    },
  })
  const group = page.getByRole("button", { name: "Used 1 ce-work.implementation · worker", exact: true })
  await expect(group).toBeVisible()
  await workspace.editor.fill("Directory draft")
  const scroller = page.locator(".scroll-view__viewport", { has: page.locator("[data-timeline-row]") })
  const bottom = await scroller.evaluate((element) => element.scrollTop)
  await scroller.hover()
  await page.mouse.wheel(0, -600)
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeLessThan(bottom)
  const history = page.locator('[data-timeline-row="UserMessage"][data-message-id="msg_ce_user"]')
  await expect(history).toBeInViewport()
  const readingPosition = await history.evaluate((element) => Math.round(element.getBoundingClientRect().top))
  await page.getByRole("button", { name: "Server status and session controls", exact: true }).click()
  await page.getByRole("menuitem", { name: "Change session directory", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("button", { name: "/outside-filter", exact: true })).toBeEnabled()
  await dialog.getByRole("button", { name: "/outside-filter", exact: true }).click()
  await expect(dialog.getByLabel("Destination directory", { exact: true })).toHaveValue("/outside-filter")
  const moved = page.waitForRequest((request) => {
    const url = new URL(request.url())
    return url.pathname === "/api/location" && url.searchParams.get("location[directory]") === "/outside-filter"
  })
  await dialog.getByRole("button", { name: "Change session directory", exact: true }).click()
  await moved
  await expect(dialog.getByRole("button", { name: "Change session directory", exact: true })).toBeDisabled()
  await expect(workspace.editor).toHaveText("Directory draft")
  await expect(page.getByText("Server control completed", { exact: true })).toHaveCount(0)
  response.resolve()
  await expect(page.getByText("Server control completed", { exact: true })).toBeVisible()
  await expect(page).toHaveURL(sessionHref(workspace.session.id))
  await expect(history).toContainText("Preserved history")
  await expect
    .poll(() => history.evaluate((element) => Math.round(element.getBoundingClientRect().top)))
    .toBe(readingPosition)
  await expect(workspace.editor).toHaveText("Directory draft")
  expect(mutations).toMatchObject([
    {
      action: "directory",
      sessionID: workspace.session.id,
      body: { expectedSource: "/project", destination: "/outside-filter" },
    },
  ])
  await group.click()
  await page.getByRole("link", { name: /ce-work\.implementation · worker/ }).click()
  await expect(page).toHaveURL(sessionHref(childID))
  await expect(page.getByRole("heading", { name: "Inspect child", exact: true })).toBeVisible()
})

test("dismissed busy control settles without closing or changing its successor dialog", async ({ page }) => {
  const response = Promise.withResolvers<{ type: "idle_complete" }>()
  const started = Promise.withResolvers<void>()
  const mutations: string[] = []
  const requests: string[] = []
  page.on("request", (request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`))
  const workspace = await openSession(page, {
    name: "Dialog lifetime",
    directory: "/project",
    mkchad: (input) => {
      if (input.action === "inspect")
        return {
          session: { id: input.sessionID, location: { directory: "/project" } },
          project: { id: "proj_dialog_lifetime", primaryDirectory: "/primary" },
          location: { classification: "registered_directory" },
          directories: [],
          counts: { userPrompts: 0, completedAssistantResponses: 0 },
          control: {
            activity: "idle",
            control: "none",
            claims: 0,
            jobs: 0,
            pendingInputs: { queue: 0, steer: 0 },
            pendingInteractions: { permission: 0, form: 0 },
          },
        }
      mutations.push(input.action)
      started.resolve()
      return response.promise
    },
  })
  await workspace.editor.fill("Dialog draft")
  const status = page.getByRole("button", { name: "Server status and session controls", exact: true })
  await status.click()
  await page.getByRole("menuitem", { name: "Reload session context", exact: true }).click()
  const original = page.getByRole("dialog", { name: "Reload session context", exact: true })
  await expect(original.getByRole("button", { name: "Reload session context", exact: true })).toBeEnabled()
  await original.getByRole("button", { name: "Reload session context", exact: true }).click()
  await started.promise
  await expect(original.getByRole("button", { name: "Reload session context", exact: true })).toBeDisabled()
  await original.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(original).toHaveCount(0)
  await status.click()
  await page.getByRole("menuitem", { name: "Change session directory", exact: true }).click()
  const successor = page.getByRole("dialog", { name: "Change session directory", exact: true })
  await expect(successor.getByRole("button", { name: "Change session directory", exact: true })).toBeEnabled()
  await successor.getByLabel("Destination directory", { exact: true }).fill("/successor-draft")
  response.resolve({ type: "idle_complete" })
  await expect(page.getByText("Server control completed", { exact: true })).toBeVisible()
  await expect(successor.getByLabel("Destination directory", { exact: true })).toHaveValue("/successor-draft")
  await expect(successor.getByRole("button", { name: "Change session directory", exact: true })).toBeEnabled()
  await expect(workspace.editor).toHaveText("Dialog draft")
  expect(mutations).toEqual(["context"])
  expect(requests.filter((request) => request.startsWith("POST") && /prompt|command|generate/.test(request))).toEqual(
    [],
  )
})
