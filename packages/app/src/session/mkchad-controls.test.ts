import { expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { OpenCode, type SessionInfo } from "@opencode/client/promise"
import { createData } from "@opencode/client/solid"
import { createMkchadControls, type ControlAction, type ControlFeedback } from "./mkchad-controls"

const info: SessionInfo = {
  id: "ses_controls",
  projectID: "project",
  location: { directory: "/durable" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
}

// R11/R16: actual generated HTTP dispatch, no composer/provider seam or mutation retry.
test.each(["response-loss", "repair-failure", "stale-route", "stale-server"] as const)(
  "direct context control reports %s without retry or stale feedback",
  async (mode) => {
    const response = Promise.withResolvers<Response>()
    const sent = Promise.withResolvers<void>()
    const requests: string[] = []
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: (async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const path = new URL(request.url).pathname
        requests.push(`${request.method} ${path}`)
        if (request.method === "POST") {
          sent.resolve()
          return response.promise
        }
        if (mode === "repair-failure") throw new Error("repair offline")
        if (path.endsWith("/message")) return Response.json({ data: [], cursor: {} })
        return Response.json({ data: info })
      }) as typeof fetch,
    })
    const setup = createRoot((dispose) => {
      const [selected, select] = createSignal<string | undefined>(info.id)
      const [client, replace] = createSignal(api)
      const data = createData({
        api: client,
        directory: "/route",
        event: { on: () => () => {}, listen: () => () => {} },
      })
      data.session.remember(info)
      return { controls: createMkchadControls({ api: client, data, selected }), select, replace, dispose }
    })
    try {
      const target = setup.controls.capture()!
      const pending = setup.controls.run(target, { type: "context" })
      await sent.promise
      if (mode === "stale-route") setup.select("ses_other")
      if (mode === "stale-server") setup.replace(OpenCode.make({ baseUrl: "http://other.local" }))
      if (mode === "response-loss") response.reject(new Error("response lost"))
      else response.resolve(Response.json({ data: { type: "idle_complete" } }))
      expect((await pending).type).toBe(
        mode === "response-loss" ? "response_lost" : mode === "repair-failure" ? "reconciliation_failed" : "stale",
      )
      expect(requests.filter((request) => request.startsWith("POST"))).toEqual([
        `POST /api/session/${info.id}/context/reload`,
      ])
      expect(requests.some((request) => /prompt|command|provider/.test(request))).toBe(false)
      if (mode.startsWith("stale")) expect(requests).toHaveLength(1)
    } finally {
      setup.dispose()
    }
  },
)

test.each([
  {
    action: { type: "directory", expectedSource: "/durable", destination: "/destination" },
    outcome: { type: "noop", session: info },
  },
  {
    action: { type: "directory", expectedSource: "/durable", destination: "/destination" },
    outcome: { type: "refused", reason: "stale_source" },
  },
  {
    action: { type: "directory", expectedSource: "/durable", destination: "/destination" },
    outcome: { type: "precommit_failed" },
  },
  {
    action: { type: "context" },
    outcome: { type: "failed_before_reset", interrupted: true, reason: "quiescence_timeout" },
  },
  { action: { type: "location", directory: "/durable" }, outcome: { type: "recovery_failed" } },
  { action: { type: "location", directory: "/durable" }, outcome: { type: "uncertain" } },
] satisfies { action: ControlAction; outcome: ControlFeedback }[])(
  "direct control keeps typed outcome $outcome.type",
  async ({ action, outcome }) => {
    const requests: Request[] = []
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: (async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init)
        requests.push(request)
        if (request.method === "POST") return Response.json({ data: outcome })
        throw new Error("repair offline")
      }) as typeof fetch,
    })
    const setup = createRoot((dispose) => {
      const data = createData({
        api: () => api,
        directory: "/editor-cwd",
        event: { on: () => () => {}, listen: () => () => {} },
      })
      return { controls: createMkchadControls({ api: () => api, data, selected: () => info.id }), dispose }
    })
    try {
      const feedback = await setup.controls.run(setup.controls.capture()!, action)
      if (outcome.type === "noop") expect(feedback).toMatchObject({ type: "reconciliation_failed", outcome })
      else expect(feedback).toEqual(outcome)
      const mutations = requests.filter((request) => request.method === "POST")
      expect(mutations).toHaveLength(1)
      if (action.type === "directory")
        expect(await mutations[0]!.json()).toEqual({ expectedSource: "/durable", destination: "/destination" })
      if (action.type === "location")
        expect(new URL(mutations[0]!.url).searchParams.get("location[directory]")).toBe("/durable")
    } finally {
      setup.dispose()
    }
  },
)
