import { expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createData, type CreateDataInput } from "@opencode/client/solid"
import { OpenCode, type OpenCodeEvent, type SessionInfo } from "@opencode/client"
import { createMkchadReconciliation } from "../src/mkchad-reconcile"
import { createPluginContext, type Dispose, type Registry, type usePluginHost } from "../src/plugin/api"

test.each(["moved", "failed", "stale"] as const)("MkChad host repair: %s", async (mode) => {
  const read = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const routing: string[] = []
  const requests: string[] = []
  const info: SessionInfo = {
    id: "ses_selected",
    projectID: "project",
    location: { directory: "/outside-filter" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: (async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const path = new URL(request.url).pathname
      if (path === "/api/session/active") return Response.json({ data: {} })
      requests.push(`${request.method} ${path}`)
      if (path === `/api/session/${info.id}`) {
        started.resolve()
        return read.promise
      }
      if (path.endsWith("/message")) return Response.json({ data: [], cursor: {} })
      if (path === "/api/location") return Response.json({ directory: "/outside-filter", project: { id: "project" } })
      if (path === "/api/mcp/resource")
        return Response.json({ location: info.location, data: { resources: [], templates: [] } })
      return Response.json({ location: info.location, data: [] })
    }) as typeof fetch,
  })
  const setup = createRoot((dispose) => {
    const [selected, select] = createSignal<string | undefined>(info.id)
    const data = createData({
      api: () => api,
      directory: "/old",
      event: { on: () => () => {}, listen: () => () => {} },
    })
    data.session.remember({ ...info, location: { directory: "/old" } })
    return {
      host: createMkchadReconciliation({ data, api: () => api, selected, route: (ref) => routing.push(ref.directory) }),
      data,
      select,
      dispose,
    }
  })
  try {
    const target = setup.host.captureSession()!
    const repair = target.reconcile()
    await started.promise
    if (mode === "stale") setup.select("ses_other")
    if (mode === "failed") read.reject(new Error("offline"))
    else read.resolve(Response.json({ data: info }))
    expect((await repair).type).toBe(mode === "moved" ? "completed" : mode === "failed" ? "failed" : "stale")
    expect(routing).toEqual(mode === "moved" ? ["/outside-filter"] : [])
    expect(requests.every((request) => request.startsWith("GET "))).toBe(true)
    if (mode === "moved") expect(setup.data.session.get(info.id)?.location.directory).toBe("/outside-filter")
  } finally {
    setup.dispose()
  }
})

function heldRepair() {
  const metadata = Promise.withResolvers<Response>()
  const metadataStarted = Promise.withResolvers<void>()
  const location = Promise.withResolvers<Response>()
  const locationStarted = Promise.withResolvers<void>()
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const routing: string[] = []
  const requests: string[] = []
  const info: SessionInfo = {
    id: "ses_held",
    projectID: "project",
    location: { directory: "/old" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: (async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url)
      requests.push(`${request.method} ${url.pathname}`)
      const ref = { directory: url.searchParams.get("location[directory]") ?? "/old" }
      if (url.pathname === `/api/session/${info.id}`) {
        metadataStarted.resolve()
        return metadata.promise
      }
      if (url.pathname === "/api/session/active") return Response.json({ data: {} })
      if (url.pathname.endsWith("/message")) return Response.json({ data: [], cursor: {} })
      if (url.pathname === "/api/location") {
        locationStarted.resolve()
        return location.promise
      }
      if (url.pathname === "/api/mcp/resource")
        return Response.json({ location: ref, data: { resources: [], templates: [] } })
      return Response.json({ location: ref, data: [] })
    }) as typeof fetch,
  })
  const setup = createRoot((dispose) => {
    const data = createData({
      api: () => api,
      directory: "/old",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    })
    data.session.remember(structuredClone(info))
    const host = createMkchadReconciliation({
      data,
      api: () => api,
      selected: () => info.id,
      route: (ref) => routing.push(ref.directory),
    })
    const owned: Dispose[] = []
    const registry: Registry = { has: () => false, set() {}, remove() {}, active: () => true }
    const context = createPluginContext({
      host: {
        app: {},
        client: { api },
        keymap: {},
        shortcuts: {},
        keymapState: {},
        sessionTabs: {},
        data,
        mkchad: host,
      } as unknown as ReturnType<typeof usePluginHost>,
      id: "held-activation",
      options: undefined,
      owned,
      registry,
    })
    return { data, host, context, owned, dispose }
  })
  return {
    ...setup,
    info,
    metadata,
    metadataStarted,
    location,
    locationStarted,
    routing,
    requests,
    move() {
      const event: OpenCodeEvent = {
        id: "evt_move_held",
        created: 2,
        type: "session.moved",
        durable: { aggregateID: info.id, seq: 1, version: 1 },
        data: { sessionID: info.id, projectID: "project", location: { directory: "/new" } },
      }
      listeners.forEach((listener) => listener({ name: event.type, details: event }))
    },
  }
}

test.each(["metadata", "location"] as const)(
  "MkChad routing follows placement observed during %s reads",
  async (phase) => {
    const setup = heldRepair()
    try {
      const repair = setup.host.captureSession()!.reconcile()
      await setup.metadataStarted.promise
      if (phase === "metadata") setup.move()
      setup.metadata.resolve(Response.json({ data: setup.info }))
      await setup.locationStarted.promise
      if (phase === "location") setup.move()
      expect(setup.data.session.get(setup.info.id)?.location.directory).toBe("/new")
      setup.location.resolve(
        Response.json({ directory: phase === "metadata" ? "/new" : "/old", project: { id: "project" } }),
      )
      expect((await repair).type).toBe(phase === "metadata" ? "completed" : "stale")
      expect(setup.routing).toEqual(phase === "metadata" ? ["/new"] : [])
      expect(setup.requests.every((request) => request.startsWith("GET "))).toBe(true)
    } finally {
      setup.dispose()
    }
  },
)

test.each(["metadata", "location", "failure"] as const)(
  "MkChad plugin cleanup revokes in-flight %s continuation",
  async (phase) => {
    const setup = heldRepair()
    try {
      const target = setup.context.mkchad!.captureSession()!
      const repair = target.reconcile()
      await setup.metadataStarted.promise
      if (phase === "location") {
        setup.metadata.resolve(Response.json({ data: setup.info }))
        await setup.locationStarted.promise
      }
      for (const dispose of setup.owned.toReversed()) await dispose()
      expect(target.current()).toBe(false)
      expect(setup.context.mkchad!.captureSession()).toBeUndefined()
      // The shared host remains alive when one activation expires.
      expect(setup.host.captureSession()!.current()).toBe(true)
      if (phase === "failure") setup.metadata.reject(new Error("offline"))
      else setup.metadata.resolve(Response.json({ data: setup.info }))
      setup.location.resolve(Response.json({ directory: "/old", project: { id: "project" } }))
      expect((await repair).type).toBe("stale")
      expect(setup.routing).toEqual([])
      if (phase === "metadata") expect(setup.requests).not.toContain("GET /api/location")
    } finally {
      setup.dispose()
    }
  },
)
