import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createData, settleMs, type CreateDataInput } from "../src/solid"
import {
  OpenCode,
  type OpenCodeEvent,
  type SessionInfo,
  type SessionMessageInfo,
  type SessionMessageAssistant,
} from "../src/promise"

test("config reads and update refreshes are opt-in", async () => {
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const requests: string[] = []
  const location = { directory: "/project" }
  let model = "provider/first"
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url)
      requests.push(url.pathname)
      if (url.pathname === "/api/location") return Response.json(location)
      if (url.pathname === "/api/config") return Response.json([{ type: "document", info: { model } }])
      if (url.pathname === "/api/mcp/resource")
        return Response.json({ location, data: { resources: [], templates: [] } })
      return Response.json({ location, data: [] })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: location.directory,
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    }),
    dispose,
  }))
  const event: OpenCodeEvent = { id: "evt_config", created: 1, type: "config.updated", location, data: {} }
  try {
    await setup.data.location.sync()
    listeners.forEach((listener) => listener({ name: event.type, details: event }))
    expect(requests).not.toContain("/api/config")

    await setup.data.location.config.sync()
    expect(requests.filter((path) => path === "/api/config")).toHaveLength(1)
    model = "provider/second"
    listeners.forEach((listener) => listener({ name: event.type, details: event }))
    await setup.data.location.config.sync()
    expect(requests.filter((path) => path === "/api/config")).toHaveLength(2)
    expect(setup.data.location.config.list()).toEqual([{ type: "document", info: { model } }])
  } finally {
    setup.dispose()
  }
})

test("event refreshes report failures, remain retryable, and preserve explicit read errors", async () => {
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const reported = Promise.withResolvers<unknown>()
  const errors: unknown[] = []
  const state = { offline: true, requests: 0 }
  const session: SessionInfo = {
    id: "ses_refresh_failure",
    projectID: "project",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0, idle: 2 },
    location: { directory: "/project" },
  }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async () => {
      state.requests++
      if (state.offline) throw new TypeError("Failed to fetch")
      return Response.json({ data: { ...session, title: "Recovered" } })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: "/project",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
      onError(error) {
        errors.push(error)
        reported.resolve(error)
      },
    }),
    dispose,
  }))
  const event: OpenCodeEvent = {
    id: "evt_refresh_failure",
    created: 2,
    type: "session.viewed",
    durable: { aggregateID: session.id, seq: 1, version: 1 },
    data: { sessionID: session.id, idle: 2 },
  }
  try {
    setup.data.session.remember(session)
    setup.data.session.invalidate(session.id)
    await expect(setup.data.session.sync(session.id)).rejects.toThrow("Transport")
    expect(errors).toEqual([])
    listeners.forEach((listener) => listener({ name: event.type, details: event }))
    expect(String(await reported.promise)).toContain("Transport")
    expect(errors).toHaveLength(1)
    expect(setup.data.session.get(session.id)?.title).toBeUndefined()
    state.offline = false
    listeners.forEach((listener) => listener({ name: event.type, details: event }))
    await setup.data.session.sync(session.id)
    expect(setup.data.session.get(session.id)?.title).toBe("Recovered")
    expect(state.requests).toBe(3)
  } finally {
    setup.dispose()
  }
})

test.each(["reconnecting", "disposed"] as const)("background reads respect %s owners", async (mode) => {
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const pending = Promise.withResolvers<Response>()
  const errors: unknown[] = []
  const state = { requests: 0 }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: () => {
      state.requests++
      return pending.promise
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: "/project",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
      connection: { status: () => (mode === "reconnecting" ? "reconnecting" : "connected") },
      onError: (error) => errors.push(error),
    }),
    dispose,
  }))
  const event: OpenCodeEvent = {
    id: "evt_refresh_owner",
    type: "command.updated",
    location: { directory: "/project" },
    data: {},
  }
  listeners.forEach((listener) => listener({ name: event.type, details: event }))
  if (mode === "reconnecting") {
    expect(state.requests).toBe(0)
    setup.dispose()
    return
  }
  const joined = setup.data.location.command.sync()
  setup.dispose()
  pending.reject(new TypeError("Failed to fetch"))
  await expect(joined).rejects.toThrow("Transport")
  expect(state.requests).toBe(1)
  expect(errors).toEqual([])
})

test("a burst of mcp.status.changed events refetches the server list once it settles", async () => {
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const requests: string[] = []
  const location = { directory: "/project" }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      requests.push(new URL(request.url).pathname)
      return Response.json({ location, data: [] })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: location.directory,
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    }),
    dispose,
  }))
  try {
    await setup.data.location.mcp.server.sync()
    expect(requests.filter((path) => path === "/api/mcp")).toHaveLength(1)
    for (const server of ["a", "b", "c", "d", "e"]) {
      const event: OpenCodeEvent = {
        id: `evt_${server}`,
        created: 1,
        type: "mcp.status.changed",
        location,
        data: { server },
      }
      listeners.forEach((listener) => listener({ name: event.type, details: event }))
    }
    expect(requests.filter((path) => path === "/api/mcp")).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, settleMs * 2))
    expect(requests.filter((path) => path === "/api/mcp")).toHaveLength(2)
  } finally {
    setup.dispose()
  }
})

test("invalidations that land before a queued reload starts are absorbed by it", async () => {
  const pending: Array<PromiseWithResolvers<Response>> = []
  const location = { directory: "/project" }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: () => {
      const deferred = Promise.withResolvers<Response>()
      pending.push(deferred)
      return deferred.promise
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: location.directory,
      event: { on: () => () => {}, listen: () => () => {} },
    }),
    dispose,
  }))
  try {
    const first = setup.data.location.agent.sync()
    expect(pending).toHaveLength(1)
    setup.data.location.agent.invalidate()
    const second = setup.data.location.agent.sync()
    setup.data.location.agent.invalidate()
    const third = setup.data.location.agent.sync()
    setup.data.location.agent.invalidate()
    expect(pending).toHaveLength(1)
    pending[0].resolve(Response.json({ location, data: [] }))
    await first
    await Promise.resolve()
    expect(pending).toHaveLength(2)
    pending[1].resolve(Response.json({ location, data: [{ name: "reviewer" }] }))
    await Promise.all([second, third])
    expect(pending).toHaveLength(2)
    await setup.data.location.agent.sync()
    expect(pending).toHaveLength(2)
  } finally {
    setup.dispose()
  }
})

// R16 / AE6: the shared owner, rather than an App/TUI cache, owns exact repair.
test("MkChad repair trails an ordinary fill once and preserves history, optimistic input and live updates", async () => {
  const ordinary = Promise.withResolvers<Response>()
  const repair = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const requests: string[] = []
  const row = (id: string, created: number, text = id): SessionMessageInfo => ({
    id,
    type: "user",
    text,
    time: { created },
  })
  const info: SessionInfo = {
    id: "ses_repair",
    projectID: "project",
    location: { directory: "/outside-filter" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  let pages = 0
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url)
      requests.push(`${request.method} ${url.pathname}`)
      if (url.pathname.endsWith("/message")) {
        pages++
        if (url.searchParams.has("cursor")) return Response.json({ data: [row("msg_old", 1)], cursor: {} })
        if (pages === 1) return ordinary.promise
        started.resolve()
        return repair.promise
      }
      if (url.pathname.endsWith("/inbox")) return Response.json({ data: [] })
      if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
      return Response.json({ data: info })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: "/project",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    }),
    dispose,
  }))
  const gate = Promise.withResolvers<void>()
  try {
    const filling = setup.data.session.message.sync(info.id)
    const forced = setup.data.session.reconcile(info.id)
    expect(setup.data.session.reconcile(info.id)).toBe(forced)
    expect(pages).toBe(1)
    ordinary.resolve(Response.json({ data: [row("msg_latest", 2)], cursor: { next: "older" } }))
    await filling
    await started.promise
    await setup.data.session.message.loadMore(info.id)
    const optimistic = setup.data.session.prompt({
      sessionID: info.id,
      id: "msg_local",
      text: "Draft",
      gate: gate.promise,
    })
    const event: OpenCodeEvent = {
      id: "evt_live",
      type: "session.synthetic",
      created: 4,
      durable: { aggregateID: info.id, seq: 1, version: 1 },
      data: { sessionID: info.id, text: "Live" },
    }
    listeners.forEach((listener) => listener({ name: event.type, details: event }))
    repair.resolve(
      Response.json({ data: [row("msg_new", 3), row("msg_latest", 2, "Repaired")], cursor: { next: "older" } }),
    )
    await forced
    expect(setup.data.session.get(info.id)?.location.directory).toBe("/outside-filter")
    expect(setup.data.session.message.list(info.id).map((item) => item.id)).toEqual([
      "msg_old",
      "msg_latest",
      "msg_new",
      "msg_local",
      "msg_live",
    ])
    expect(setup.data.session.message.get(info.id, "msg_latest")?.text).toBe("Repaired")
    expect(setup.data.session.message.more(info.id)).toBe(false)
    expect(requests.every((request) => request.startsWith("GET "))).toBe(true)
    gate.reject(new Error("cancel synthetic admission before HTTP"))
    await expect(optimistic).rejects.toThrow("cancel synthetic")
  } finally {
    setup.dispose()
  }
})

test("MkChad failed exact repair preserves the loaded timeline and remains retryable", async () => {
  let fail = false
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const url = new URL((input instanceof Request ? input : new Request(input, init)).url)
      if (url.pathname.endsWith("/message")) {
        if (fail) throw new Error("offline")
        return Response.json({
          data: [{ id: "msg_kept", type: "user", text: "History", time: { created: 1 } }],
          cursor: {},
        })
      }
      return Response.json({ data: [] })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({ api: () => api, directory: "/project", event: { on: () => () => {}, listen: () => () => {} } }),
    dispose,
  }))
  try {
    await setup.data.session.message.sync("ses_repair")
    const before = setup.data.session.message.list("ses_repair")
    fail = true
    await expect(setup.data.session.reconcile("ses_repair")).rejects.toThrow("Transport")
    expect(setup.data.session.message.list("ses_repair")).toBe(before)
    expect(before.map((item) => item.id)).toEqual(["msg_kept"])
  } finally {
    setup.dispose()
  }
})

test("MkChad trailing repair protects loaded pages and same-ID live text over stale ordinary responses", async () => {
  const ordinary = Promise.withResolvers<Response>()
  const forced = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const assistant: SessionMessageInfo = {
    id: "msg_a",
    type: "assistant",
    agent: "general",
    model: { providerID: "fixture", id: "fixture" },
    content: [{ type: "text", text: "Before" }],
    time: { created: 2 },
  }
  const info: SessionInfo = {
    id: "ses_live",
    projectID: "project",
    location: { directory: "/project" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  let requests = 0
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const url = new URL((input instanceof Request ? input : new Request(input, init)).url)
      if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
      if (!url.pathname.endsWith("/message")) return Response.json({ data: info })
      if (url.searchParams.has("cursor"))
        return Response.json({ data: [{ id: "msg_old", type: "user", text: "Old", time: { created: 1 } }], cursor: {} })
      requests++
      if (requests === 1) return Response.json({ data: [assistant], cursor: { next: "older" } })
      if (requests === 2) return ordinary.promise
      started.resolve()
      return forced.promise
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: "/project",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    }),
    dispose,
  }))
  try {
    setup.data.session.remember(info)
    setup.data.session.setStatus(info.id, "running")
    await setup.data.session.message.sync(info.id)
    await setup.data.session.message.loadMore(info.id)
    setup.data.session.message.invalidate(info.id)
    const filling = setup.data.session.message.sync(info.id)
    const repair = setup.data.session.reconcile(info.id)
    ordinary.resolve(Response.json({ data: [], cursor: {} }))
    await filling
    expect(setup.data.session.message.list(info.id).map((item) => item.id)).toEqual(["msg_old", "msg_a"])
    await started.promise
    const event: OpenCodeEvent = {
      id: "evt_delta",
      type: "session.text.delta",
      created: 3,
      data: { sessionID: info.id, assistantMessageID: assistant.id, delta: " live" },
    }
    listeners.forEach((listener) => listener({ name: event.type, details: event }))
    forced.resolve(
      Response.json({ data: [{ ...assistant, time: { created: 2, completed: 4 } }], cursor: { next: "older" } }),
    )
    await repair
    expect(setup.data.session.message.list(info.id).map((item) => item.id)).toEqual(["msg_old", "msg_a"])
    expect(setup.data.session.message.get(info.id, assistant.id)).toMatchObject({
      time: { completed: 4 },
      content: [{ type: "text", text: "Before live" }],
    })
    expect(requests).toBe(3)
    expect(setup.data.session.status(info.id)).toBe("idle")
  } finally {
    setup.dispose()
  }
})

test("MkChad confirmed control repair cannot join a forced read dispatched before its response", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  let metadataReads = 0
  const info: SessionInfo = {
    id: "ses_after",
    projectID: "project",
    location: { directory: "/before" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const path = new URL((input instanceof Request ? input : new Request(input, init)).url).pathname
      if (path === `/api/session/${info.id}`) {
        metadataReads++
        started.resolve()
        return metadataReads === 1
          ? held.promise
          : Response.json({ data: { ...info, location: { directory: "/after" } } })
      }
      return Response.json(path.endsWith("/message") ? { data: [], cursor: {} } : { data: {} })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({ api: () => api, directory: "/before", event: { on: () => () => {}, listen: () => () => {} } }),
    dispose,
  }))
  try {
    const before = setup.data.session.reconcile(info.id)
    // Allow the first exact read to dispatch before the server control confirms.
    await started.promise
    const outcome = { type: "completed" }
    const after = setup.data.session.reconcile(info.id, { after: outcome })
    expect(after).not.toBe(before)
    expect(setup.data.session.reconcile(info.id, { after: outcome })).toBe(after)
    held.resolve(Response.json({ data: info }))
    await Promise.all([before, after])
    expect(metadataReads).toBe(2)
    expect(setup.data.session.get(info.id)?.location.directory).toBe("/after")
  } finally {
    setup.dispose()
  }
})

const repairInfo: SessionInfo = {
  id: "ses_regression",
  projectID: "project",
  location: { directory: "/before" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
}

function repairFixture(fetch: (url: URL) => Response | Promise<Response>) {
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => fetch(new URL((input instanceof Request ? input : new Request(input, init)).url)),
  })
  return createRoot((dispose) => ({
    data: createData({
      api: () => api,
      directory: "/before",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    }),
    emit(event: OpenCodeEvent) {
      listeners.forEach((listener) => listener({ name: event.type, details: event }))
    },
    dispose,
  }))
}

const repairAssistant: SessionMessageAssistant = {
  id: "msg_tools",
  type: "assistant",
  agent: "general",
  model: { providerID: "fixture", id: "fixture" },
  content: ["call_a", "call_b"].map((id) => ({
    type: "tool",
    id,
    name: "fixture",
    time: { created: 2, ran: 3 },
    state: { status: "running", input: {}, metadata: {} },
  })),
  time: { created: 2 },
}

test.each([5, 50])("MkChad repair regression preserves native page order with older timestamp %s", async (created) => {
  const row = (id: string, time: number): SessionMessageInfo => ({
    id,
    type: "user",
    text: id,
    time: { created: time },
  })
  const cursors: Array<string | null> = []
  const setup = repairFixture((url) => {
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (!url.pathname.endsWith("/message")) return Response.json({ data: repairInfo })
    const cursor = url.searchParams.get("cursor")
    cursors.push(cursor)
    if (cursor === "older") return Response.json({ data: [row("msg_a", created)], cursor: { next: "oldest" } })
    if (cursor === "oldest") return Response.json({ data: [row("msg_0", 100)], cursor: {} })
    return Response.json({
      data:
        cursors.length === 1 ? [row("msg_c", 1), row("msg_b", 5)] : [row("msg_d", 0), row("msg_c", 1), row("msg_b", 5)],
      cursor: { next: "older" },
    })
  })
  try {
    await setup.data.session.message.sync(repairInfo.id)
    await setup.data.session.message.loadMore(repairInfo.id)
    await setup.data.session.reconcile(repairInfo.id)
    expect(setup.data.session.message.list(repairInfo.id).map((item) => item.id)).toEqual([
      "msg_a",
      "msg_b",
      "msg_c",
      "msg_d",
    ])
    await setup.data.session.message.loadMore(repairInfo.id)
    expect(cursors).toEqual([null, "older", null, "oldest"])
    expect(setup.data.session.message.list(repairInfo.id).map((item) => item.id)).toEqual([
      "msg_0",
      "msg_a",
      "msg_b",
      "msg_c",
      "msg_d",
    ])
  } finally {
    setup.dispose()
  }
})

test("MkChad repair regression returns live-merged placement", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const setup = repairFixture((url) => {
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (url.pathname.endsWith("/message")) return Response.json({ data: [], cursor: {} })
    started.resolve()
    return held.promise
  })
  try {
    setup.data.session.remember(structuredClone(repairInfo))
    const repair = setup.data.session.reconcile(repairInfo.id)
    await started.promise
    setup.emit({
      id: "evt_move",
      created: 5,
      type: "session.moved",
      durable: { aggregateID: repairInfo.id, seq: 1, version: 1 },
      data: { sessionID: repairInfo.id, location: { directory: "/live" }, projectID: "live-project" },
    })
    held.resolve(Response.json({ data: repairInfo }))
    const returned = await repair
    expect(setup.data.session.get(repairInfo.id)?.location.directory).toBe("/live")
    expect(returned).toMatchObject({ location: { directory: "/live" }, projectID: "live-project" })
  } finally {
    setup.dispose()
  }
})

test("MkChad repair regression retains a non-overlapping loaded prefix before fetched and live rows", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const row = (id: string) => ({ id, type: "user", text: id, time: { created: 1 } })
  const cursors: Array<string | null> = []
  const setup = repairFixture((url) => {
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (!url.pathname.endsWith("/message")) return Response.json({ data: repairInfo })
    const cursor = url.searchParams.get("cursor")
    cursors.push(cursor)
    if (cursor === "older") return Response.json({ data: [row("msg_a")], cursor: { next: "oldest" } })
    if (cursor === "oldest") return Response.json({ data: [row("msg_0")], cursor: {} })
    if (cursors.length === 1) return Response.json({ data: [row("msg_b")], cursor: { next: "older" } })
    started.resolve()
    return held.promise
  })
  try {
    await setup.data.session.message.sync(repairInfo.id)
    await setup.data.session.message.loadMore(repairInfo.id)
    const repair = setup.data.session.reconcile(repairInfo.id)
    await started.promise
    const prompt = setup.data.session.prompt({
      sessionID: repairInfo.id,
      id: "msg_local",
      text: "Draft",
      gate: gate.promise,
    })
    setup.emit({
      id: "evt_live",
      created: 1,
      type: "session.synthetic",
      durable: { aggregateID: repairInfo.id, seq: 1, version: 1 },
      data: { sessionID: repairInfo.id, text: "Live" },
    })
    held.resolve(Response.json({ data: [row("msg_d"), row("msg_c")], cursor: { next: "gap" } }))
    await repair
    expect(setup.data.session.message.list(repairInfo.id).map((item) => item.id)).toEqual([
      "msg_a",
      "msg_b",
      "msg_c",
      "msg_d",
      "msg_local",
      "msg_live",
    ])
    await setup.data.session.message.loadMore(repairInfo.id)
    expect(cursors).toEqual([null, "older", null, "oldest"])
    gate.reject(new Error("fixture gate"))
    await expect(prompt).rejects.toThrow("fixture gate")
  } finally {
    setup.dispose()
  }
})

test.each(["terminal", "viewed"] as const)(
  "MkChad repair regression trails %s invalidations after dispatch",
  async (mode) => {
    const metadata = Promise.withResolvers<Response>()
    const messages = Promise.withResolvers<Response>()
    const started = Promise.withResolvers<void>()
    let metadataReads = 0
    let messageReads = 0
    const fresh: SessionInfo = { ...repairInfo, outcome: "failed", time: { ...repairInfo.time, idle: 42, viewed: 43 } }
    const completed: SessionMessageAssistant = { ...repairAssistant, content: [] }
    const setup = repairFixture((url) => {
      if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
      if (url.pathname.endsWith("/message")) {
        messageReads++
        if (messageReads === 1) return Response.json({ data: [repairAssistant], cursor: {} })
        return messageReads === 2 ? messages.promise : Response.json({ data: [completed], cursor: {} })
      }
      metadataReads++
      started.resolve()
      return metadataReads === 1 ? metadata.promise : Response.json({ data: fresh })
    })
    try {
      setup.data.session.remember(structuredClone(repairInfo))
      // Load a native running tool so the terminal handler requests both observational refreshes.
      await setup.data.session.message.sync(repairInfo.id)
      // The repair's message snapshot is stale; metadata holds publication until after the event.
      const repair = setup.data.session.reconcile(repairInfo.id)
      await started.promise
      if (mode === "terminal")
        setup.emit({
          id: "evt_failed",
          created: 42,
          type: "session.execution.failed",
          durable: { aggregateID: repairInfo.id, seq: 1, version: 1 },
          data: { sessionID: repairInfo.id, error: { type: "provider.no-route", message: "Fixture" } },
        })
      for (let i = 0; i < 3; i++)
        setup.emit({
          id: `evt_viewed_${i}`,
          created: 43,
          type: "session.viewed",
          durable: { aggregateID: repairInfo.id, seq: 2 + i, version: 1 },
          data: { sessionID: repairInfo.id, idle: 42 },
        })
      const refreshed = setup.data.session.sync(repairInfo.id)
      const transcript = mode === "terminal" ? setup.data.session.message.sync(repairInfo.id) : Promise.resolve()
      metadata.resolve(Response.json({ data: repairInfo }))
      messages.resolve(Response.json({ data: [repairAssistant], cursor: {} }))
      await Promise.all([repair, refreshed, transcript])
      expect(metadataReads).toBe(2)
      expect(setup.data.session.get(repairInfo.id)).toMatchObject(fresh)
      expect(messageReads).toBe(3)
      if (mode === "terminal")
        expect(setup.data.session.message.get(repairInfo.id, completed.id)).toMatchObject(completed)
      await setup.data.session.sync(repairInfo.id)
      expect(metadataReads).toBe(2)
    } finally {
      setup.dispose()
    }
  },
)

test.each(["predecessor", "during"] as const)("MkChad repair regression preserves %s family fill", async (mode) => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const family = Promise.withResolvers<Response>()
  const child: SessionInfo = { ...repairInfo, id: "ses_child", parentID: repairInfo.id }
  let familyReads = 0
  const setup = repairFixture((url) => {
    if (url.pathname === "/api/session") {
      familyReads++
      return family.promise
    }
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (url.pathname.endsWith("/message")) {
      started.resolve()
      return held.promise
    }
    return Response.json({ data: repairInfo })
  })
  try {
    setup.data.session.remember(structuredClone(repairInfo))
    const predecessor = mode === "predecessor" ? setup.data.session.sync(repairInfo.id, { children: true }) : undefined
    const repair = setup.data.session.reconcile(repairInfo.id)
    if (mode === "during") await started.promise
    const fill = predecessor ?? setup.data.session.sync(repairInfo.id, { children: true })
    family.resolve(Response.json({ data: [child], cursor: {} }))
    held.resolve(Response.json({ data: [], cursor: {} }))
    await Promise.all([fill, repair])
    expect(setup.data.session.family(repairInfo.id)).toContain(child.id)
    expect(setup.data.session.get(child.id)).toEqual(child)
    await setup.data.session.sync(repairInfo.id, { children: true })
    expect(familyReads).toBe(1)
  } finally {
    setup.dispose()
  }
})

test("MkChad repair regression preserves admissions after a committed revert", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const rows = ["msg_b", "msg_a"].map((id) => ({ id, type: "user", text: id, time: { created: 1 } }))
  let reads = 0
  const setup = repairFixture((url) => {
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (!url.pathname.endsWith("/message")) return Response.json({ data: repairInfo })
    if (++reads === 1) return Response.json({ data: rows, cursor: {} })
    started.resolve()
    return held.promise
  })
  try {
    await setup.data.session.message.sync(repairInfo.id)
    const repair = setup.data.session.reconcile(repairInfo.id)
    await started.promise
    setup.emit({
      id: "evt_revert",
      created: 3,
      type: "session.revert.committed",
      durable: { aggregateID: repairInfo.id, seq: 1, version: 1 },
      data: { sessionID: repairInfo.id, to: "msg_b" },
    })
    const prompt = setup.data.session.prompt({
      sessionID: repairInfo.id,
      id: "msg_c",
      text: "Replacement",
      gate: gate.promise,
    })
    setup.emit({
      id: "evt_step",
      created: 4,
      type: "session.step.started",
      durable: { aggregateID: repairInfo.id, seq: 2, version: 1 },
      data: {
        sessionID: repairInfo.id,
        assistantMessageID: "msg_d",
        agent: "general",
        model: repairAssistant.model,
        started: 4,
      },
    })
    held.resolve(Response.json({ data: rows, cursor: {} }))
    await repair
    expect(setup.data.session.message.list(repairInfo.id).map((item) => item.id)).toEqual(["msg_a", "msg_c", "msg_d"])
    expect(setup.data.session.input.has(repairInfo.id, "msg_c")).toBe(true)
    gate.reject(new Error("fixture gate"))
    await expect(prompt).rejects.toThrow("fixture gate")
  } finally {
    setup.dispose()
  }
})

test("MkChad repair regression does not resurrect an observed inbox cancellation", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const setup = repairFixture((url) => {
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (!url.pathname.endsWith("/message")) return Response.json({ data: repairInfo })
    started.resolve()
    return held.promise
  })
  try {
    const repair = setup.data.session.reconcile(repairInfo.id)
    await started.promise
    setup.emit({
      id: "evt_enqueue",
      created: 2,
      type: "session.inbox.enqueued",
      durable: { aggregateID: repairInfo.id, seq: 1, version: 1 },
      data: {
        sessionID: repairInfo.id,
        inboxID: "msg_cancelled",
        item: { type: "user", delivery: "steer", payload: { text: "Cancelled" } },
      },
    })
    setup.emit({
      id: "evt_cancel",
      created: 3,
      type: "session.inbox.cancelled",
      durable: { aggregateID: repairInfo.id, seq: 2, version: 1 },
      data: { sessionID: repairInfo.id, inboxID: "msg_cancelled" },
    })
    held.resolve(
      Response.json({
        data: [{ id: "msg_cancelled", type: "user", text: "Cancelled", time: { created: 2 } }],
        cursor: {},
      }),
    )
    await repair
    expect(setup.data.session.message.list(repairInfo.id)).toEqual([])
    expect(setup.data.session.input.has(repairInfo.id, "msg_cancelled")).toBe(false)
  } finally {
    setup.dispose()
  }
})

test("MkChad repair regression repairs sibling tools while retaining live progress and appended parts", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  let reads = 0
  const setup = repairFixture((url) => {
    if (url.pathname.endsWith("/active")) return Response.json({ data: {} })
    if (!url.pathname.endsWith("/message")) return Response.json({ data: repairInfo })
    if (++reads === 1) return Response.json({ data: [repairAssistant], cursor: {} })
    started.resolve()
    return held.promise
  })
  try {
    await setup.data.session.message.sync(repairInfo.id)
    const repair = setup.data.session.reconcile(repairInfo.id)
    await started.promise
    setup.emit({
      id: "evt_progress",
      created: 4,
      type: "session.tool.progress",
      data: {
        sessionID: repairInfo.id,
        assistantMessageID: repairAssistant.id,
        id: "call_b",
        metadata: { live: true },
      },
    })
    setup.emit({
      id: "evt_text",
      created: 5,
      type: "session.text.started",
      data: { sessionID: repairInfo.id, assistantMessageID: repairAssistant.id },
    })
    setup.emit({
      id: "evt_delta",
      created: 5,
      type: "session.text.delta",
      data: { sessionID: repairInfo.id, assistantMessageID: repairAssistant.id, delta: "Live text" },
    })
    const completed = {
      ...repairAssistant.content[0],
      state: {
        status: "completed",
        input: {},
        metadata: { missed: true },
        content: [{ type: "text", text: "Result" }],
      },
      time: { created: 2, ran: 3, completed: 4 },
    }
    const sibling = {
      ...repairAssistant.content[1],
      state: { status: "running", input: {}, metadata: { fetched: true } },
    }
    held.resolve(Response.json({ data: [{ ...repairAssistant, content: [completed, sibling] }], cursor: {} }))
    await repair
    expect(setup.data.session.message.get(repairInfo.id, repairAssistant.id)).toMatchObject({
      content: [
        completed,
        { id: "call_b", state: { status: "running", metadata: { live: true, fetched: true } } },
        { type: "text", text: "Live text" },
      ],
    })
  } finally {
    setup.dispose()
  }
})
