import { expect, story } from "../../storybook/playwright/story"
import mkchadV1History from "../src/storybook/mkchad-v1-history.json" with { type: "json" }

// R19: inspect rendered System.text, never serialized API/metadata substrings.
for (const managed of [true, false]) {
  for (const message of mkchadV1History) {
    story(
      `preserved V1 ${message.id} body is readable only with managed metadata (${managed})`,
      async ({ mount, page }, testInfo) => {
        await page.setViewportSize({ width: 480, height: 900 })
        const timeline = await mount("current-session-timeline-rows--mkchad-history", { args: { managed } })
        await expect(timeline.getByText(message.description, { exact: true })).toBeVisible()
        const body = timeline.getByText(message.text, { exact: true })

        if (!managed) await expect(body).toHaveCount(0)

        if (managed) {
          await expect(body).toBeVisible()
          await expect(body).toHaveText(message.text)
          await expect(body).toHaveCSS("white-space", "pre-wrap")
          await expect(body).toHaveCSS("user-select", "text")
          await expect(body).toHaveCSS("line-height", "20px")
          await expect
            .poll(async () => {
              const heading = await timeline.getByText(message.description, { exact: true }).boundingBox()
              const content = await body.boundingBox()

              return !!heading && !!content && content.y >= heading.y + heading.height
            })
            .toBe(true)
          await expect.poll(() => body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
          await body.evaluate((element) => {
            const range = document.createRange()
            range.selectNodeContents(element)
            const selection = window.getSelection()!
            selection.removeAllRanges()
            selection.addRange(range)
          })
          await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(message.text)
        }

        await expect(timeline.getByText("Instructions updated", { exact: true })).toBeVisible()
        await expect(timeline.getByText("AGENTS.md", { exact: true })).toBeVisible()
        await expect(timeline.getByText("Native synthetic notice", { exact: true })).toBeVisible()
        await expect(timeline.getByText("Native instruction body stays hidden", { exact: true })).toHaveCount(0)
        await expect(timeline.getByText("Synthetic body stays hidden", { exact: true })).toHaveCount(0)
        await expect(timeline.getByRole("button")).toHaveCount(0)
        await expect(timeline.getByRole("link")).toHaveCount(0)

        if (managed && message.id === "msg_subtask")
          await page.screenshot({ path: testInfo.outputPath("managed-history.png"), fullPage: true })
      },
    )
  }
}

// Moved from packages/app/e2e/regression/session-timeline-notices.spec.ts
story("renders the moved location notice as a timeline divider", async ({ mount, page }) => {
  const directory = `/Users/usrnk1/Developer/opencode/${"nested-directory/".repeat(24)}session`
  await page.setViewportSize({ width: 480, height: 720 })
  const timeline = await mount("current-session-timeline-rows--conversation", { args: { scenario: "location" } })
  const notice = timeline.locator('[data-slot="session-timeline-notice"][data-type="location-switched"]')
  const label = notice.locator('[data-slot="session-timeline-notice-label"]')
  const value = notice.locator('[data-slot="session-timeline-notice-value"]')
  const tooltipTrigger = notice.locator('[data-component="tooltip-v2-trigger"]')

  await expect(label).toHaveText("Moved to")
  await expect(value).toHaveText(directory)
  await expect(notice).not.toContainText("·")
  await expect(notice.locator("svg")).toHaveCount(0)
  await expect(notice).toHaveCSS("padding-top", "8px")
  await expect(notice).toHaveCSS("padding-bottom", "8px")
  await expect(label).toHaveCSS("font-size", "13px")
  await expect(label).toHaveCSS("font-weight", "440")
  await expect(label).toHaveCSS("line-height", "16px")
  await expect(value).toHaveCSS("font-size", "13px")
  await expect(value).toHaveCSS("font-weight", "440")
  await expect(value).toHaveCSS("line-height", "16px")
  await expect(value).toHaveCSS("text-overflow", "ellipsis")
  await expect(value).toHaveCSS("white-space", "nowrap")
  await expect(value).toHaveAttribute("dir", "ltr")
  await expect.poll(() => value.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)

  const tooltip = page.getByText("Session working directory changed", { exact: true })
  await label.hover()
  await expect(tooltip).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(tooltip).toBeHidden()
  await tooltipTrigger.focus()
  await expect(tooltipTrigger).toBeFocused()
  await expect(tooltip).toBeVisible()
})
