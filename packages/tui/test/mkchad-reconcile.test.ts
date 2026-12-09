import { expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createData, type CreateDataInput } from "@opencode/client/solid"
import { OpenCode, type OpenCodeEvent, type SessionInfo } from "@opencode/client"
import { createMkchadReconciliation } from "../src/mkchad-reconcile"

test.each([
  "completed",
  "response-loss",
  "read-failure",
  "location-failure",
  "selected",
  "selected-back",
  "selected-before-repair",
  "api",
  "disposed",
  "disposed-before-repair",
  "activation",
  "deleted-reused",
  "moved",
  "moved-metadata",
] as const)("selected control reconciliation: %s", async (mode) => {
  const metadata = Promise.withResolvers<Response>()
  const metadataStarted = Promise.withResolvers<void>()
  const location = Promise.withResolvers<Response>()
  const locationStarted = Promise.withResolvers<void>()
  const requests: string[] = []
  let locationReads = 0
  const routing: string[] = []
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const info: SessionInfo = {
    id: "ses_selected",
    projectID: "project",
    location: { directory: "/original" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
    metadata: { retained: true },
  }
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: (async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url)
      requests.push(`${request.method} ${url.pathname}${decodeURIComponent(url.search)}`)
      if (request.method === "POST") {
        if (mode === "response-loss") throw new Error("response lost after commit")
        return Response.json({ data: { type: "idle_complete" } })
      }
      if (url.pathname === `/api/session/${info.id}`) {
        metadataStarted.resolve()
        return metadata.promise
      }
      if (url.pathname.endsWith("/message"))
        return Response.json({
          data: [{ id: "msg_kept", type: "user", text: "Visible history", time: { created: 1 } }],
          cursor: {},
        })
      if (url.pathname === "/api/session/active") return Response.json({ data: {} })
      const ref = { directory: url.searchParams.get("location[directory]") ?? "/default" }
      if (url.pathname === "/api/location") {
        if (++locationReads === 1) return Response.json({ directory: "/original", project: { id: "project" } })
        locationStarted.resolve()
        return location.promise
      }
      if (url.pathname === "/api/mcp/resource")
        return Response.json({ location: ref, data: { resources: [], templates: [] } })
      return Response.json({ location: ref, data: [] })
    }) as typeof fetch,
  })
  const successor = OpenCode.make({
    baseUrl: "http://other.invalid",
    fetch: (async (_input, _init): Promise<Response> => {
      throw new Error("successor must not be read")
    }) as typeof fetch,
  })
  const setup = createRoot((dispose) => {
    const [selected, select] = createSignal<string | undefined>(info.id)
    const [client, setClient] = createSignal(api)
    const data = createData({
      api: client,
      directory: "/default",
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    })
    data.session.remember(structuredClone(info))
    data.session.remember({ ...info, id: "ses_other", title: "Untouched", location: { directory: "/other" } })
    const adapter = createRoot((disposeAdapter) => ({
      host: createMkchadReconciliation({ data, api: client, selected, route: (ref) => routing.push(ref.directory) }),
      disposeAdapter,
    }))
    return { dispose, data, ...adapter, select, setClient }
  })
  const emit = (details: OpenCodeEvent) => listeners.forEach((listener) => listener({ name: details.type, details }))
  try {
    await setup.data.session.message.sync(info.id)
    await setup.data.location.sync(info.location)
    const originalMessage = setup.data.session.message.get(info.id, "msg_kept")
    let active = true
    const target = setup.host.captureSession(() => active)
    expect(target).toBeDefined()
    if (!target) throw new Error("No selected Session")
    const mutation = target.client.session.reloadContext({ sessionID: target.sessionID })
    if (mode === "response-loss") await expect(mutation).rejects.toThrow("Transport")
    else expect((await mutation).type).toBe("idle_complete")
    if (mode === "selected-before-repair") setup.select("ses_other")
    if (mode === "selected-before-repair") metadata.resolve(Response.json({ data: { ...info, title: "Refreshed" } }))
    if (mode === "disposed-before-repair") setup.disposeAdapter()
    const repair = target.reconcile(mode === "moved-metadata" ? undefined : { location: { directory: "/original" } })
    if (mode !== "selected-before-repair") await metadataStarted.promise
    if (mode === "selected" || mode === "selected-back") setup.select("ses_other")
    if (mode === "selected-back") setup.select(info.id)
    if (mode === "api") setup.setClient(successor)
    if (mode === "disposed") setup.disposeAdapter()
    if (mode === "activation") active = false
    if (mode === "moved-metadata")
      emit({
        id: "evt_moved_before_read",
        type: "session.moved",
        created: 2,
        durable: { aggregateID: info.id, seq: 1, version: 1 },
        data: { sessionID: info.id, projectID: info.projectID, location: { directory: "/moved" } },
      })
    if (mode === "deleted-reused") {
      emit({
        id: "evt_deleted",
        type: "session.deleted",
        created: 2,
        durable: { aggregateID: info.id, seq: 1, version: 2 },
        data: { sessionID: info.id },
      })
      setup.data.session.remember({ ...info, title: "Replacement", time: { created: 3, updated: 3 } })
    }
    if (mode === "read-failure") metadata.reject(new Error("offline"))
    else metadata.resolve(Response.json({ data: { ...info, title: "Refreshed" } }))
    const routed = mode === "completed" || mode === "response-loss" || mode === "moved-metadata"
    if (routed || mode === "moved" || mode === "location-failure") {
      await locationStarted.promise
      if (mode === "moved")
        emit({
          id: "evt_moved",
          type: "session.moved",
          created: 2,
          durable: { aggregateID: info.id, seq: 1, version: 1 },
          data: { sessionID: info.id, projectID: info.projectID, location: { directory: "/moved" } },
        })
      if (mode === "location-failure") location.reject(new Error("offline"))
      else
        location.resolve(
          Response.json({ directory: mode === "moved-metadata" ? "/moved" : "/original", project: { id: "project" } }),
        )
    }
    location.resolve(Response.json({ directory: "/original", project: { id: "project" } }))
    expect(await repair).toMatchObject({
      sessionID: info.id,
      type: routed ? "completed" : mode.endsWith("failure") ? "failed" : "stale",
    })
    expect(routing).toEqual(routed ? [mode === "moved-metadata" ? "/moved" : "/original"] : [])
    expect(requests.filter((request) => request.startsWith("POST "))).toEqual([
      `POST /api/session/${info.id}/context/reload`,
    ])
    expect(requests.some((request) => request.includes("/api/session/ses_other"))).toBe(false)
    expect(requests.some((request) => request.includes("location[directory]=/default"))).toBe(false)
    expect(requests.some((request) => request.includes("location[directory]=/other"))).toBe(false)
    const repairedLocation = mode !== "api" && mode !== "deleted-reused" && mode !== "read-failure"
    expect(locationReads).toBe(repairedLocation ? 2 : 1)
    expect(requests.filter((request) => request.startsWith("GET /api/agent?"))).toEqual(
      repairedLocation && mode !== "location-failure"
        ? [
            "GET /api/agent?location[directory]=/original",
            `GET /api/agent?location[directory]=${mode === "moved-metadata" ? "/moved" : "/original"}`,
          ]
        : ["GET /api/agent?location[directory]=/original"],
    )
    expect(setup.data.session.get("ses_other")?.title).toBe("Untouched")
    if (mode === "selected-before-repair") expect(setup.data.session.get(info.id)?.title).toBe("Refreshed")
    if (mode === "api" || mode === "deleted-reused")
      expect(setup.data.session.get(info.id)?.title).toBe(mode === "api" ? undefined : "Replacement")
    if (mode !== "deleted-reused") expect(setup.data.session.message.get(info.id, "msg_kept")).toBe(originalMessage)
    if (routed) expect(setup.data.session.get(info.id)?.metadata).toEqual({ retained: true })
  } finally {
    metadata.resolve(Response.json({ data: info }))
    location.resolve(Response.json({ directory: "/original", project: { id: "project" } }))
    setup.dispose()
  }
})
