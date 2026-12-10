import { expect, test } from "bun:test"
import { OpenCode } from "@opencode/client"
import { createData } from "@opencode/client/solid"
import { createRoot, createSignal } from "solid-js"
import { createMkchadReconciliation } from "../src/mkchad-reconcile"
import { createPluginContext, type Dispose, type Registry, type usePluginHost } from "../src/plugin/api"
import { createAppFixture } from "./fixture/app"
import { copyPlugin } from "./fixture/fixture"

test.each(["selection", "api", "deactivation", "cleanup", "reactivation"] as const)(
  "plugin control captures are revoked by %s without resuming or mutating work",
  async (mode) => {
    const api = OpenCode.make({ baseUrl: "http://unused.invalid" })
    const setup = createRoot((dispose) => {
      const [selected, select] = createSignal<string | undefined>("ses_selected")
      const [client, replace] = createSignal(api)
      const data = createData({
        api: client,
        directory: "/selected",
        event: { on: () => () => {}, listen: () => () => {} },
      })
      const host = {
        app: {},
        client: { api },
        keymap: {},
        shortcuts: {},
        keymapState: {},
        sessionTabs: {},
        mkchad: createMkchadReconciliation({ data, api: client, selected, route() {} }),
      } as unknown as ReturnType<typeof usePluginHost>
      let active = true
      const registry: Registry = { has: () => false, set() {}, remove() {}, active: () => active }
      const owned: Dispose[] = []
      const context = createPluginContext({ host, id: "controls", options: undefined, owned, registry })
      return {
        dispose,
        select,
        replace,
        context,
        owned,
        activate: (value: boolean) => {
          active = value
        },
      }
    })
    try {
      const target = setup.context.mkchad?.captureSession()
      expect(target).toBeDefined()
      if (!target) throw new Error("missing native plugin control capture")
      expect(target.sessionID).toBe("ses_selected")
      expect(target.client).toBe(api)
      expect(target.current()).toBe(true)
      if (mode === "selection") setup.select("ses_other")
      if (mode === "api") setup.replace(OpenCode.make({ baseUrl: "http://successor.invalid" }))
      if (mode === "deactivation" || mode === "reactivation") setup.activate(false)
      if (mode === "cleanup" || mode === "reactivation") for (const cleanup of setup.owned.toReversed()) await cleanup()
      if (mode === "reactivation") setup.activate(true)
      expect(target.current()).toBe(false)
      if (mode === "cleanup" || mode === "reactivation") expect(setup.context.mkchad?.captureSession()).toBeUndefined()
      setup.select(undefined)
      expect(setup.context.mkchad?.captureSession()).toBeUndefined()
    } finally {
      setup.dispose()
    }
  },
)

test("native plugin host exposes selected-session capture and shared read-only reconciliation", async () => {
  const requests: string[] = []
  await using plugin = await copyPlugin("mkchad-controls")
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, plugins: [plugin.directory] },
    args: { sessionID: "ses_selected" },
    fetch(url, request) {
      requests.push(`${request.method} ${url.pathname}`)
      if (url.pathname === "/api/session/ses_selected")
        return Response.json({
          data: {
            id: "ses_selected",
            projectID: "proj_test",
            title: "Plugin controls",
            location: { directory: "/tmp/opencode/packages/tui" },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 1, updated: 1 },
          },
        })
      if (url.pathname.endsWith("/message")) return Response.json({ data: [], cursor: {} })
      if (url.pathname.endsWith("/inbox")) return Response.json({ data: [] })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("Plugin controls ready"))
  setup.mockInput.pressKey("F9")
  await setup.waitForFrame((frame) => frame.includes("ses_selected: completed"))
  expect(requests.some((request) => request.endsWith("/api/session/ses_selected"))).toBe(true)
  expect(requests.filter((request) => /^POST \/api\/(?:session|location)(?:\/|$)/.test(request))).toEqual([])
})
