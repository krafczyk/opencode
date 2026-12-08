import { expect, test } from "bun:test"
import { TextareaRenderable } from "@opentui/core"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"
import { createEditorExecutor } from "../src/mkchad-editor"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Schema } from "effect"

test("mounted native composer consumes exact edit, submit and command actions without cross-target replay", async () => {
  const session = {
    id: `ses_editor_${crypto.randomUUID()}`,
    projectID: "project",
    title: "Editor fixture",
    agent: "build",
    model: { providerID: "demo", id: "model" },
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const secondID = `ses_editor_${crypto.randomUUID()}`
  let secondDirectory = directory
  const location = { directory, project: { id: "project", directory, canonical: directory } }
  const registered = Promise.withResolvers<Record<string, unknown>>()
  const targets: Record<string, unknown>[] = []
  let registrationSeen = false
  const channels = new Map<
    string,
    {
      response: ReturnType<typeof Promise.withResolvers<Response>>
      ready: ReturnType<typeof Promise.withResolvers<void>>
    }
  >()
  let acknowledged = Promise.withResolvers<unknown>()
  const mutations: { type: string; body: unknown }[] = []
  const closed: unknown[] = []
  let loseAcknowledgment = false
  let holdModel = false
  const modelStarted = Promise.withResolvers<void>()
  const modelRelease = Promise.withResolvers<Response>()
  const args = { sessionID: session.id, editorLaunchID: "owned-editor-launch" }
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    args,
    fetch: async (url, request) => {
      const selectedLocation = { ...location, directory: url.searchParams.get("location[directory]") ?? directory }
      if (url.pathname === "/api/location") return json(selectedLocation)
      if (url.pathname === "/api/agent")
        return json({
          location: selectedLocation,
          data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }],
        })
      if (url.pathname === "/api/provider")
        return json({ location: selectedLocation, data: [{ id: "demo", name: "Demo" }] })
      if (url.pathname === "/api/model")
        return json({
          location: selectedLocation,
          data: [
            { id: "model", providerID: "demo", name: "Fixture model", variants: [], cost: [], time: { released: 0 } },
          ],
        })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${secondID}`)
        return json({
          data: { ...session, id: secondID, title: "Second editor fixture", location: { directory: secondDirectory } },
        })
      if (/^\/api\/session\/[^/]+\/(message|inbox|permission)$/.test(url.pathname))
        return json({ data: [], cursor: {} })
      if (url.pathname === "/api/mkchad/editor/register") {
        const body = await request.json()
        const target = {
          clientID: body.registration.clientID,
          tabID: body.registration.tabID,
          generation: body.registration.generation,
          sessionID: body.registration.sessionID,
          id: `target-${body.registration.generation}`,
          location: { directory: selectedLocation.directory },
          projectID: "project",
        }
        targets.push(target)
        channels.set(target.id, { response: Promise.withResolvers<Response>(), ready: Promise.withResolvers<void>() })
        registered.resolve(target)
        registrationSeen = true
        return json({ state: "ready", target })
      }
      if (url.pathname === "/api/mkchad/editor/claim") {
        const body = await request.json()
        const channel = channels.get(body.target.id)!
        channel.ready.resolve()
        return channel.response.promise
      }
      if (url.pathname === "/api/mkchad/editor/ack") {
        acknowledged.resolve(await request.json())
        return loseAcknowledgment ? new Response(null, { status: 500 }) : json({ state: "completed" })
      }
      if (url.pathname === "/api/mkchad/editor/close") {
        closed.push(await request.json())
        return json({ state: "stale" })
      }
      const type = url.pathname.match(/^\/api\/session\/[^/]+\/(prompt|command|agent|model)$/)?.[1]
      if (!type) return
      mutations.push({ type, body: await request.json() })
      if (type === "model" && holdModel) {
        modelStarted.resolve()
        return modelRelease.promise
      }
      return type === "prompt" ? json({}) : new Response(null, { status: 204 })
    },
  })
  try {
    await setup.ready
    await setup.waitForFrame(() => setup.renderer.currentFocusedRenderable instanceof TextareaRenderable)
    // A production registration must exist; absence fails by a rendered-state gate,
    // not a polling sleep or a transport callback that edits the draft itself.
    await setup.waitFor(() => registrationSeen)
    let target = await registered.promise
    const deliver = async (id: string, action: object, captured = target) => {
      const channel = channels.get(String(target.id))!
      await channel.ready.promise
      const response = channel.response
      channel.ready = Promise.withResolvers<void>()
      channel.response = Promise.withResolvers<Response>()
      const ack = acknowledged
      response.resolve(
        json({ state: "ready", actions: [{ id, target: captured, action, expiresAt: Date.now() + 5000 }] }),
      )
      const result = await ack.promise
      acknowledged = Promise.withResolvers<unknown>()
      return result
    }
    expect(await deliver("edit", { type: "append", text: "editor draft" })).toMatchObject({ state: "completed" })
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("editor draft")
    expect(mutations).toEqual([])
    expect(await deliver("submit", { type: "submit" })).toMatchObject({ state: "completed" })
    expect(mutations.filter((item) => item.type === "prompt")).toHaveLength(1)
    expect(mutations.find((item) => item.type === "prompt")?.body).toMatchObject({
      expectedPlacement: { projectID: "project", directory },
    })
    expect(await deliver("edit-queue", { type: "append", text: "queued draft" })).toMatchObject({ state: "completed" })
    expect(await deliver("queue", { type: "command", command: "prompt.queue" })).toMatchObject({
      state: "acknowledged",
    })
    await setup.waitFor(() => mutations.filter((item) => item.type === "prompt").length === 2)
    expect(mutations.filter((item) => item.type === "prompt")[1]?.body).toMatchObject({
      text: "queued draft",
      delivery: "queue",
      expectedPlacement: { projectID: "project", directory },
    })
    expect(await deliver("unknown-command", { type: "command", command: "not.registered" })).toMatchObject({
      state: "refused",
    })
    const old = target
    expect(await deliver("select", { type: "selection", sessionID: secondID })).toMatchObject({
      state: "completed",
    })
    await setup.waitFor(() => targets.length === 2)
    target = targets[1]!
    expect(target).toMatchObject({ sessionID: secondID, generation: 2 })
    expect(target.tabID).not.toBe(old.tabID)
    expect(closed).toContainEqual({ target: old })
    expect(await deliver("old-target", { type: "append", text: "MUST NOT CROSS TARGET" }, old)).toMatchObject({
      state: "stale",
    })
    await setup.renderOnce()
    expect(setup.captureCharFrame()).not.toContain("MUST NOT CROSS TARGET")
    expect(
      await deliver("prepare-delayed", { type: "append", text: "never admit after surface replacement" }),
    ).toMatchObject({ state: "completed" })
    holdModel = true
    const delayedSubmit = deliver("delayed-submit", { type: "submit" })
    await modelStarted.promise
    setup.events.emit({
      id: "permission-editor",
      created: 1,
      type: "permission.asked",
      data: {
        id: "per_editor",
        sessionID: secondID,
        action: "shell",
        resources: ["echo EDITOR_PERMISSION"],
      },
    })
    await setup.waitForFrame((frame) => frame.includes("echo EDITOR_PERMISSION"))
    modelRelease.resolve(new Response(null, { status: 204 }))
    expect(await delayedSubmit).toMatchObject({ state: "uncertain" })
    expect(mutations.filter((item) => item.type === "prompt")).toHaveLength(2)
    holdModel = false
    // A surface replacement must revoke even a response already in flight.
    await setup.waitFor(() => targets.length === 3)
    target = targets[2]!
    expect(await deliver("permission-append", { type: "append", text: "not a permission answer" })).toMatchObject({
      state: "refused",
    })
    expect(await deliver("permission-submit", { type: "submit" })).toMatchObject({ state: "refused" })
    expect(
      await deliver("native-permission", { type: "command", command: "permission.prompt.fullscreen" }),
    ).toMatchObject({ state: "acknowledged" })
    setup.events.emit({
      id: "editor-permission-replied",
      created: 2,
      type: "permission.replied",
      data: {
        sessionID: secondID,
        requestID: "per_editor",
        reply: "once",
      },
    })
    await setup.waitFor(() => targets.length === 4)
    target = targets[3]!
    setup.events.emit({
      id: "editor-form",
      created: 3,
      location: { directory },
      type: "form.created",
      data: {
        form: {
          id: "frm_editor",
          sessionID: secondID,
          title: "EDITOR FORM",
          fields: [{ key: "answer", type: "string", title: "Native answer" }],
        },
      },
    })
    await setup.waitForFrame((frame) => frame.includes("EDITOR FORM"))
    await setup.waitFor(() => targets.length === 5)
    target = targets[4]!
    expect(await deliver("form-append", { type: "append", text: "not a form answer" })).toMatchObject({
      state: "refused",
    })
    expect(await deliver("form-submit", { type: "submit" })).toMatchObject({ state: "refused" })
    setup.events.emit({
      id: "editor-form-cancelled",
      created: 4,
      location: { directory },
      type: "form.cancelled",
      data: {
        id: "frm_editor",
        sessionID: secondID,
      },
    })
    await setup.waitFor(() => targets.length === 6)
    target = targets[5]!
    const beforeMove = target
    secondDirectory = `${directory}/selected`
    setup.events.emit({
      id: "evt_editor_session_moved",
      created: 5,
      type: "session.moved",
      durable: { aggregateID: secondID, seq: 1, version: 1 },
      data: { sessionID: secondID, location: { directory: secondDirectory }, projectID: "project" },
    })
    await setup.waitFor(() => targets.length === 7)
    target = targets[6]!
    expect(target).toMatchObject({ location: { directory: secondDirectory }, generation: 7 })
    expect(
      await deliver("before-move", { type: "append", text: "MUST NOT FOLLOW MOVED SESSION" }, beforeMove),
    ).toMatchObject({ state: "stale" })
    await setup.renderOnce()
    expect(setup.captureCharFrame()).not.toContain("MUST NOT FOLLOW MOVED SESSION")
    loseAcknowledgment = true
    expect(await deliver("lost-ack", { type: "append", text: "ONCE AFTER LOST ACK" })).toMatchObject({
      state: "completed",
    })
    await setup.waitFor(() => closed.length === 7)
    await setup.renderOnce()
    expect(setup.captureCharFrame().match(/ONCE AFTER LOST ACK/g)).toHaveLength(1)
    expect(targets).toHaveLength(7)
  } finally {
    modelRelease.resolve(new Response(null, { status: 204 }))
    channels.forEach((channel) => channel.response.resolve(json({ state: "stale", actions: [] })))
  }
})

test("exact executor joins duplicates and refuses expired, replaced and delayed stale effects", async () => {
  const target = Schema.decodeUnknownSync(MkchadEditor.Target)({
    id: "executor-target",
    clientID: "client",
    tabID: "tab",
    generation: 1,
    sessionID: "ses_executor",
    location: { directory },
    projectID: "project",
  })
  let current: MkchadEditor.Target | undefined = target
  let edits = 0
  let submissions = 0
  const gate = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const executor = createEditorExecutor({
    current: () => current,
    append: () => {
      edits++
      return true
    },
    command: () => false,
    select: async () => false,
    submit: async (invocation) => {
      entered.resolve()
      await gate.promise
      if (!invocation.valid()) return false
      submissions++
      return true
    },
  })
  const edit: MkchadEditor.Delivery = {
    id: "once",
    target,
    action: { type: "append", text: "once" },
    expiresAt: Date.now() + 5000,
  }
  const first = executor.execute(edit)
  expect(executor.execute(edit)).toBe(first)
  expect(await first).toBe("completed")
  expect(edits).toBe(1)
  expect(await executor.execute({ ...edit, id: "expired", expiresAt: Date.now() - 1 })).toBe("expired")
  current = { ...target, tabID: "replacement", generation: 2 }
  expect(await executor.execute({ ...edit, id: "replaced" })).toBe("stale")
  current = {
    ...target,
    location: { directory: MkchadEditor.Target.fields.location.fields.directory.make(`${directory}/moved`) },
  }
  expect(await executor.execute({ ...edit, id: "moved" })).toBe("stale")
  current = target
  const pending = executor.execute({ ...edit, id: "delayed", action: { type: "submit" } })
  await entered.promise
  current = undefined
  gate.resolve()
  expect(await pending).toBe("stale")
  expect(submissions).toBe(0)
  expect(edits).toBe(1)
})
