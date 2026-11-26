import { expect, spyOn, test } from "bun:test"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Schema } from "effect"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"
import { TextareaRenderable } from "@opentui/core"
import type { FetchHandler } from "./fixture/tui-client"
import { Session } from "@opencode/schema/session"
import { editorIntegration } from "../src/editor"
import { saveDraft, takeDraft } from "../src/component/prompt/draft-stash"
import type { PromptInfo } from "../src/prompt/history"
import { createEditorBridge } from "../../server/src/handlers/mkchad-editor"
import { ProjectID } from "@opencode/schema/project-id"
import { AbsolutePath } from "@opencode/schema/schema"

test.each(["completed", "lost", "hung", "close-hung", "disposed", "queued-disposal"] as const)(
  "production Session successor waits for real relay selection acknowledgment (%s)",
  async (mode) => {
    const relay = createEditorBridge()
    const registrations: MkchadEditor.Target[] = []
    const ackEntered = Promise.withResolvers<void>()
    const releaseAck = Promise.withResolvers<void>()
    const closeEntered = Promise.withResolvers<void>()
    const releaseClose = Promise.withResolvers<void>()
    const refreshEntered = Promise.withResolvers<void>()
    const releaseRefresh = Promise.withResolvers<Response>()
    const successorRegistered = Promise.withResolvers<void>()
    const operations: string[] = []
    let prompts = 0
    await using setup = await editorFixture(async (url, request) => {
      if (mode === "disposed" && url.pathname === "/api/session/ses_destination") {
        refreshEntered.resolve()
        return releaseRefresh.promise
      }
      if (/\/prompt$/.test(url.pathname)) prompts++
      if (!url.pathname.startsWith("/api/mkchad/editor/")) return
      const operation = url.pathname.split("/").pop()!
      const body = await request.json()
      operations.push(operation)
      if (operation === "register") {
        const result = relay.register({
          ...Schema.decodeUnknownSync(MkchadEditor.Registration)(body.registration),
          projectID: ProjectID.make("project"),
          location: { directory: AbsolutePath.make(directory) },
        })
        if (result.state === "ready") {
          registrations.push(result.target)
          if (registrations.length === 2) successorRegistered.resolve()
        }
        return json(result)
      }
      const target = Schema.decodeUnknownSync(MkchadEditor.Target)(body.target)
      if (operation === "claim") return json(relay.claim(target))
      if (operation === "ack") {
        ackEntered.resolve()
        await releaseAck.promise
        if (mode === "lost" || mode === "hung") return json({ message: "lost acknowledgment" }, { status: 503 })
        return json(relay.ack(Schema.decodeUnknownSync(MkchadEditor.Acknowledgment)(body)))
      }
      if (operation === "close") {
        closeEntered.resolve()
        if (mode === "close-hung") await releaseClose.promise
        return json(relay.close(target))
      }
      throw new Error(`Unexpected relay operation ${operation}`)
    })
    try {
      await setup.waitFor(() => registrations.length === 1)
      const target = registrations[0]!
      const receipt = { id: `real-selection-${mode}`, target }
      const invocation = {
        ...receipt,
        action: { type: "selection" as const, sessionID: Session.ID.make("ses_destination") },
        ttlMs: mode === "disposed" ? 500 : 5000,
      }
      expect(relay.admit(invocation)).toEqual({ state: "accepted" })
      if (mode === "disposed") {
        await refreshEntered.promise
        setup.events.emit({
          id: "evt_dispose_lifecycle",
          created: 1,
          type: "form.created",
          location: { directory },
          data: {
            form: {
              id: "frm_lifecycle",
              sessionID: "ses_editor",
              title: "Lifetime replacement",
              fields: [{ key: "choice", type: "string", options: [{ value: "same", label: "Same" }] }],
            },
          },
        })
        await setup.waitForFrame((frame) => frame.includes("Lifetime replacement"))
      }
      await ackEntered.promise
      if (mode !== "disposed") await setup.waitForFrame((frame) => frame.includes("Destination"))
      await setup.renderOnce()
      if (mode === "queued-disposal") {
        setup.events.emit({
          id: "evt_queued_lifecycle",
          created: 1,
          type: "form.created",
          location: { directory },
          data: {
            form: {
              id: "frm_queued_lifecycle",
              sessionID: "ses_destination",
              title: "Queued lifetime replacement",
              fields: [{ key: "choice", type: "string", options: [{ value: "same", label: "Same" }] }],
            },
          },
        })
        await setup.waitForFrame((frame) => frame.includes("Queued lifetime replacement"))
      }
      // The keyed destination UI has mounted and attempted to acquire its owner.
      // Its registration must not implicitly close the executing predecessor.
      expect(relay.status(receipt)).toEqual({ state: mode === "disposed" ? "uncertain" : "executing" })
      expect(registrations).toHaveLength(1)
      if (mode !== "hung") releaseAck.resolve()
      await closeEntered.promise
      if (mode === "close-hung") {
        expect(registrations).toHaveLength(1)
        expect(relay.status(receipt)).toEqual({ state: "completed" })
      }
      await Promise.race([
        successorRegistered.promise,
        Bun.sleep(2500).then(() => {
          throw new Error("Successor did not register within bounded teardown")
        }),
      ])
      const successor = registrations[1]!
      expect(successor.id).not.toBe(target.id)
      expect(successor.generation).toBeGreaterThan(target.generation)
      if (mode === "queued-disposal") expect(successor.generation).toBeGreaterThan(target.generation + 1)
      expect(successor.clientID).toBe(target.clientID)
      const state = mode === "lost" || mode === "hung" || mode === "disposed" ? "uncertain" : "completed"
      expect(relay.status(receipt)).toEqual({ state })
      releaseAck.resolve()
      releaseClose.resolve()
      // Real terminal facts cannot be changed by a late old-generation result.
      expect(relay.ack({ ...receipt, state: "completed" })).toEqual({ state })
      expect(relay.admit(invocation)).toEqual({ state })
      releaseRefresh.resolve(json({ data: { ...setup.session, id: "ses_destination", title: "Destination" } }))
      await setup.renderOnce()
      if (mode === "disposed") expect(setup.captureCharFrame()).toContain("Lifetime replacement")
      expect(operations.filter((op) => op === "ack")).toHaveLength(1)
      expect(prompts).toBe(0)
    } finally {
      releaseAck.resolve()
      releaseClose.resolve()
      releaseRefresh.resolve(json({ data: { ...setup.session, id: "ses_destination", title: "Destination" } }))
    }
  },
)

async function editorFixture(override?: FetchHandler, sessionFields: Record<string, unknown> = {}, draft?: PromptInfo) {
  const location = { directory, project: { id: "project", directory, canonical: directory } }
  const session = {
    id: "ses_editor",
    title: "Editor target",
    projectID: "project",
    location: { directory },
    agent: "build",
    model: { providerID: "provider", id: "model" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
    ...sessionFields,
  }
  const registrations: MkchadEditor.Target[] = []
  const acks = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>()
  const pending: Array<{
    id: string
    action: MkchadEditor.Action
    ttl: number
    done: ReturnType<typeof Promise.withResolvers<string>>
  }> = []
  let claim = Promise.withResolvers<Response>()
  let claimTarget: string | undefined
  const deliver = () => {
    const target = registrations.at(-1)
    if (!accepting || claimTarget !== target?.id) return
    const next = pending.shift()
    if (!next || !target) return
    accepting = false
    acks.set(next.id, next.done)
    claim.resolve(
      json({
        state: "ready",
        actions: [{ id: next.id, target, action: next.action, expiresAt: Date.now() + next.ttl }],
      }),
    )
  }
  let accepting = false
  if (draft) saveDraft(session.id, { prompt: structuredClone(draft), cursor: draft.text.length })
  const setup = await createAppFixture({
    args: { sessionID: session.id, editorLaunchID: "owned-editor-launch" },
    config: { animations: false, tabs: { mode: "on" } },
    fetch: async (url, request) => {
      const result = await override?.(url, request)
      if (result) return result
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/fs/list") return json({ location, data: [] })
      if (url.pathname === "/api/session")
        return json({ data: [session, { ...session, id: "ses_destination", title: "Destination" }], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === "/api/session/ses_destination")
        return json({ data: { ...session, id: "ses_destination", title: "Destination" } })
      if (/^\/api\/session\/[^/]+\/(message|inbox|permission)$/.test(url.pathname))
        return json({ data: [], cursor: {} })
      if (url.pathname === "/api/agent")
        return json({
          location,
          data: ["build", "plan"].map((id) => ({ id, mode: "primary", hidden: false, permissions: [] })),
        })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/model")
        return json({ location, data: [{ id: "model", providerID: "provider", name: "Model", variants: [] }] })
      if (url.pathname === "/api/mkchad/editor/register") {
        const body = await request.json()
        const target = Schema.decodeUnknownSync(MkchadEditor.Target)({
          ...body.registration,
          id: `registration-${body.registration.generation}`,
          projectID: "project",
          location: { directory: url.searchParams.get("location[directory]") ?? directory },
        })
        accepting = false
        claim.resolve(json({ state: "ready", actions: [] }))
        registrations.push(target)
        return json({ state: "ready", target })
      }
      if (url.pathname === "/api/mkchad/editor/claim") {
        const body = await request.json()
        claimTarget = body.target.id
        claim = Promise.withResolvers<Response>()
        accepting = true
        deliver()
        return claim.promise
      }
      if (url.pathname === "/api/mkchad/editor/ack") {
        const body = await request.json()
        acks.get(body.id)?.resolve(body.state)
        return json({ state: body.state })
      }
      if (url.pathname === "/api/mkchad/editor/close") return json({ state: "stale" })
    },
  })
  await setup.waitForFrame((frame) => frame.includes("Build · Model"))
  await setup.ready
  const input = setup.renderer.currentFocusedEditor
  if (!draft && input instanceof TextareaRenderable) input.setText("")
  await setup.renderOnce()
  return {
    ...setup,
    session,
    registrations,
    action(action: MkchadEditor.Action, ttl = 5000) {
      const done = Promise.withResolvers<string>()
      pending.push({ id: crypto.randomUUID(), action, ttl, done })
      if (accepting && pending.length === 1) deliver()
      return Promise.race([
        done.promise,
        Bun.sleep(2000).then(() => {
          throw new Error(
            `No acknowledgment for ${action.type} on ${registrations.at(-1)?.id}; claim=${claimTarget}, accepting=${accepting}`,
          )
        }),
      ])
    },
    async [Symbol.asyncDispose]() {
      claim.resolve(json({ state: "ready", actions: [] }))
      await setup[Symbol.asyncDispose]()
    },
  }
}

test.each([false, true])("append reads native edits before deferred notification (bound=%s)", async (bound) => {
  await using setup = await editorFixture()
  await setup.mockInput.typeText("typed")
  const input = setup.renderer.currentFocusedEditor
  expect(input).toBeInstanceOf(TextareaRenderable)
  if (!(input instanceof TextareaRenderable)) throw new Error("missing native composer")
  const changed = input.onContentChange
  input.onContentChange = () => {}
  try {
    input.insertText(bound ? "x".repeat(65_530) : " native")
    const text = input.plainText
    expect(await setup.action({ type: "append", text: " appended" })).toBe(bound ? "refused" : "completed")
    expect(input.plainText).toBe(bound ? text : text + " appended")
  } finally {
    input.onContentChange = changed
    changed?.({})
  }
})

test("append preserves restored native attachments, mentions and tracked paste through deferred edits", async () => {
  const draft: PromptInfo = {
    text: "@a.ts @build [Pasted]",
    files: [{ uri: "file:///a.ts", mention: { start: 0, end: 5, text: "@a.ts" } }],
    agents: [{ name: "build", mention: { start: 6, end: 12, text: "@build" } }],
    pasted: [{ text: "original pasted text", source: { start: 13, end: 21, text: "[Pasted]" } }],
  }
  const setup = await editorFixture(undefined, {}, draft)
  try {
    const input = setup.renderer.currentFocusedEditor
    if (!(input instanceof TextareaRenderable)) throw new Error("missing native composer")
    const changed = input.onContentChange
    input.onContentChange = () => {}
    try {
      input.insertText(" native")
      expect(await setup.action({ type: "append", text: " append" })).toBe("completed")
      expect(input.plainText).toBe(draft.text + " native append")
    } finally {
      input.onContentChange = changed
      changed?.({})
    }
  } finally {
    await setup[Symbol.asyncDispose]()
  }
  const saved = takeDraft("ses_editor")
  expect(saved?.prompt.files).toEqual(draft.files)
  expect(saved?.prompt.agents).toEqual(draft.agents)
  expect(saved?.prompt.pasted).toEqual(draft.pasted)
})

test("editor append preserves native shell mode and does not submit", async () => {
  await using setup = await editorFixture()
  await setup.mockInput.typeText("!shell draft")
  expect(await setup.action({ type: "append", text: " editable" })).toBe("completed")
  await setup.waitForFrame((frame) => frame.includes("Shell") && frame.includes("shell draft editable"))
})

test.each(["moved", "failed", "same"])("selection refreshes an already cached destination (%s)", async (state) => {
  let refreshes = 0
  let stale = false
  await using setup = await editorFixture((url) => {
    if (url.pathname !== "/api/session/ses_destination") return
    refreshes++
    if (state === "failed" && stale) return json({ message: "refresh failed" }, { status: 503 })
    return json({
      data: {
        id: "ses_destination",
        title: "Destination",
        projectID: stale && state === "moved" ? "other" : "project",
        location: { directory: stale && state === "moved" ? "/other" : directory },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 0, updated: 0 },
      },
    })
  })
  stale = true
  expect(await setup.action({ type: "selection", sessionID: Session.ID.make("ses_destination") })).toBe(
    state === "same" ? "completed" : state === "failed" ? "uncertain" : "refused",
  )
  expect(refreshes).toBeGreaterThan(0)
  if (state !== "same") {
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Editor target")
  }
})

test.each(["agent", "revert"])(
  "expiry after successful delayed %s preparation restores untouched draft",
  async (preparation) => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<Response>()
    let prompts = 0
    await using setup = await editorFixture(
      async (url) => {
        if (
          url.pathname ===
          `/api/session/ses_editor/${preparation === "agent" ? "agent" : preparation === "revert" ? "revert/commit" : "synthetic"}`
        ) {
          entered.resolve()
          return release.promise
        }
        if (url.pathname === "/api/session/ses_editor/prompt") {
          prompts++
          return json({ id: "msg_sent" })
        }
      },
      preparation === "revert" ? { revert: { messageID: "msg_boundary", files: [] } } : {},
    )
    try {
      if (preparation === "agent") {
        expect(await setup.action({ type: "command", command: "agent.cycle" })).toBe("acknowledged")
        await setup.waitForFrame((frame) => frame.includes("Plan · Model"))
      }
      await setup.mockInput.typeText("untouched draft")
      const result = setup.action({ type: "submit" }, 500)
      await Promise.race([
        entered.promise,
        result.then((state) => {
          throw new Error(`Submit settled before preparation: ${state}`)
        }),
      ])
      expect(await result).toBe("uncertain")
      release.resolve(new Response(null, { status: 204 }))
      await setup.waitForFrame((frame) => frame.includes("untouched draft"))
      expect(prompts).toBe(0)
    } finally {
      release.resolve(new Response(null, { status: 204 }))
    }
  },
)

test.each(["prepare", "prompt", "shell"])(
  "editor deadline releases native submission bookkeeping while %s is held",
  async (stage) => {
    const entered = Promise.withResolvers<void>()
    const held = Promise.withResolvers<Response>()
    const ordinary = Promise.withResolvers<string>()
    let sends = 0
    let preparations = 0
    await using setup = await editorFixture(async (url, request) => {
      if (url.pathname === "/api/session/ses_editor/model") {
        preparations++
        if (stage === "prepare" && preparations === 1) {
          entered.resolve()
          return held.promise
        }
      }
      if (url.pathname === `/api/session/ses_editor/${stage === "shell" ? "shell" : "prompt"}`) {
        sends++
        const body = await request.json()
        if (sends === 1 && stage !== "prepare") {
          entered.resolve()
          return held.promise
        }
        ordinary.resolve(body.text ?? body.command)
        return stage === "shell" ? new Response(null, { status: 204 }) : json({ id: body.id })
      }
      if (stage === "shell" && url.pathname === "/api/session/ses_editor/prompt") {
        const body = await request.json()
        ordinary.resolve(body.text)
        return json({ id: body.id })
      }
    })
    try {
      if (stage === "shell") await setup.mockInput.typeText("!")
      await setup.mockInput.typeText("held draft")
      const result = setup.action({ type: "submit" }, 100)
      await entered.promise
      expect(await result).toBe("uncertain")
      await setup.waitForFrame((frame) => frame.includes("held draft"))
      // The next local Enter must work before the first native response is released.
      const input = setup.renderer.currentFocusedEditor
      if (!(input instanceof TextareaRenderable)) throw new Error("missing native composer")
      input.setText("")
      await setup.mockInput.typeText("ordinary later")
      await setup.mockInput.pressEnter()
      expect(await Promise.race([ordinary.promise, Bun.sleep(600).then(() => "blocked")])).toBe("ordinary later")
      held.resolve(stage === "prompt" ? json({ id: "msg_late" }) : new Response(null, { status: 204 }))
      await setup.renderOnce()
      expect(sends).toBe(stage === "prepare" ? 1 : 2)
    } finally {
      held.resolve(new Response(null, { status: 204 }))
    }
  },
)

test.each(["prompt.submit", "prompt.queue"])(
  "native submitting command %s keeps its captured fence",
  async (command) => {
    const prepared = Promise.withResolvers<void>()
    const release = Promise.withResolvers<Response>()
    let prompts = 0
    await using setup = await editorFixture(async (url) => {
      if (url.pathname === "/api/session/ses_editor/model") {
        prepared.resolve()
        return release.promise
      }
      if (url.pathname === "/api/session/ses_editor/prompt") {
        prompts++
        return json({ id: "msg_wrong" })
      }
    })
    try {
      await setup.mockInput.typeText("command draft")
      expect(await setup.action({ type: "command", command }, 100)).toBe("acknowledged")
      await prepared.promise
      await Bun.sleep(120)
      release.resolve(new Response(null, { status: 204 }))
      await setup.waitForFrame((frame) => frame.includes("command draft"))
      await Bun.sleep(100)
      expect(prompts).toBe(0)
    } finally {
      release.resolve(new Response(null, { status: 204 }))
    }
  },
)

test("keyed native Session keeps command access as composer becomes a form", async () => {
  const cancelled = Promise.withResolvers<void>()
  await using setup = await editorFixture((url, request) => {
    if (url.pathname === "/api/session/ses_editor/form/frm_editor" && request.method === "DELETE") {
      cancelled.resolve()
      return new Response(null, { status: 204 })
    }
  })
  const previous = setup.registrations.at(-1)
  setup.events.emit({
    id: "evt_editor_form",
    created: 1,
    type: "form.created",
    location: { directory },
    data: {
      form: {
        id: "frm_editor",
        sessionID: "ses_editor",
        title: "Native editor form",
        fields: [{ key: "choice", type: "string", options: [{ label: "Staging", value: "staging" }] }],
      },
    },
  })
  await setup.waitForFrame((frame) => frame.includes("Native editor form"))
  await setup.waitFor(() => setup.registrations.length === 2)
  expect(setup.registrations.length).toBe(2)
  expect(setup.registrations.at(-1)?.generation).toBeGreaterThan(previous!.generation)
  expect(await setup.action({ type: "append", text: "not an answer" })).toBe("refused")
  expect(await setup.action({ type: "submit" })).toBe("refused")
  expect(await setup.action({ type: "command", command: "app.exit" })).toBe("acknowledged")
  await cancelled.promise
  await setup.waitForFrame((frame) => !frame.includes("Native editor form"))
})

test("keyed native Session keeps exact commands and selection during permission UI", async () => {
  await using setup = await editorFixture()
  const previous = setup.registrations.at(-1)
  setup.events.emit({
    id: "evt_editor_permission",
    created: 1,
    type: "permission.asked",
    location: { directory },
    data: {
      id: "per_editor",
      sessionID: "ses_editor",
      action: "shell",
      resources: ["echo native-permission"],
    },
  })
  await setup.waitForFrame((frame) => frame.includes("Permission required"))
  await setup.waitFor(() => setup.registrations.length === 2)
  expect(setup.registrations.length).toBe(2)
  expect(setup.registrations.at(-1)?.generation).toBeGreaterThan(previous!.generation)
  expect(await setup.action({ type: "append", text: "not a permission answer" })).toBe("refused")
  expect(await setup.action({ type: "submit" })).toBe("refused")
  expect(await setup.action({ type: "command", command: "permission.prompt.fullscreen" })).toBe("acknowledged")
  expect(await setup.action({ type: "selection", sessionID: Session.ID.make("ses_destination") })).toBe("completed")
  await setup.waitForFrame((frame) => frame.includes("Destination"))
})

test("expiry during successful editor-context preparation restores the native draft without late prompt", async () => {
  const previous = process.env.ZED_TERM
  process.env.ZED_TERM = "true"
  const connection = spyOn(editorIntegration, "connection").mockReturnValue(undefined)
  const selection = spyOn(editorIntegration, "selection").mockResolvedValue({
    type: "selection",
    selection: {
      filePath: "/private/editor-context.ts",
      ranges: [
        { text: "private context", selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 7 } } },
      ],
    },
  })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  let prompts = 0
  let expected: unknown
  try {
    await using setup = await editorFixture(async (url, request) => {
      if (url.pathname === "/api/session/ses_editor/synthetic") {
        const body = await request.json()
        expect(body.text).toContain("private context")
        expected = body.expectedPlacement
        entered.resolve()
        return release.promise
      }
      if (url.pathname === "/api/session/ses_editor/prompt") {
        prompts++
        return json({ id: "msg_late" })
      }
    })
    await setup.waitForFrame((frame) => frame.includes("editor-context.ts"))
    await setup.mockInput.typeText("context draft")
    const result = setup.action({ type: "submit" }, 500)
    await Promise.race([
      entered.promise,
      result.then((state) => {
        throw new Error(`Submit settled before context: ${state}`)
      }),
    ])
    expect(await result).toBe("uncertain")
    release.resolve(json({ id: "msg_context" }))
    await setup.waitForFrame((frame) => frame.includes("context draft"))
    expect(expected).toEqual({ projectID: "project", directory })
    expect(prompts).toBe(0)
  } finally {
    release.resolve(json({ id: "msg_context" }))
    selection.mockRestore()
    connection.mockRestore()
    if (previous === undefined) delete process.env.ZED_TERM
    else process.env.ZED_TERM = previous
  }
})

test.each([false, true])(
  "fenced shell rejection recovers only an untouched native draft (edited=%s)",
  async (edited) => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<Response>()
    let sends = 0
    await using setup = await editorFixture((url) => {
      if (url.pathname !== "/api/session/ses_editor/shell") return
      sends++
      entered.resolve()
      return release.promise
    })
    try {
      await setup.mockInput.typeText("!shell draft")
      const result = setup.action({ type: "submit" })
      await entered.promise
      if (edited) await setup.mockInput.typeText("new native edit")
      release.resolve(json({ message: "synthetic shell rejection" }, { status: 503 }))
      expect(await result).toBe("uncertain")
      const input = setup.renderer.currentFocusedEditor
      if (!(input instanceof TextareaRenderable)) throw new Error("missing native composer")
      expect(input.plainText).toBe(edited ? "new native edit" : "shell draft")
      expect(sends).toBe(1)
    } finally {
      release.resolve(new Response(null, { status: 204 }))
    }
  },
)

test.each(["expired", "replacement"])("held destination refresh rechecks source lifetime (%s)", async (reason) => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  let reads = 0
  await using setup = await editorFixture((url) => {
    if (url.pathname !== "/api/session/ses_destination") return
    reads++
    entered.resolve()
    return release.promise
  })
  try {
    const result = setup.action(
      { type: "selection", sessionID: Session.ID.make("ses_destination") },
      reason === "expired" ? 100 : 1500,
    )
    await entered.promise
    if (reason === "expired") expect(await result).toBe("uncertain")
    else {
      setup.events.emit({
        id: "evt_refresh_form",
        created: 1,
        type: "form.created",
        location: { directory },
        data: {
          form: {
            id: "frm_replacement",
            sessionID: "ses_editor",
            title: "Replacement surface",
            fields: [{ key: "choice", type: "string", options: [{ value: "same", label: "Same" }] }],
          },
        },
      })
      await setup.waitForFrame((frame) => frame.includes("Replacement surface"))
    }
    release.resolve(json({ data: { ...setup.session, id: "ses_destination", title: "Destination" } }))
    if (reason === "replacement") expect(await result).toBe("stale")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Editor target")
    expect(reads).toBe(1)
  } finally {
    release.resolve(json({ data: { ...setup.session, id: "ses_destination" } }))
  }
})

test("native placement round trip permanently revokes the old Session UI invocation", async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  let sends = 0
  await using setup = await editorFixture(async (url) => {
    if (url.pathname === "/api/session/ses_editor/model") {
      entered.resolve()
      return release.promise
    }
    if (url.pathname === "/api/session/ses_editor/prompt") {
      sends++
      return json({ id: "msg_wrong_generation" })
    }
  })
  try {
    await setup.mockInput.typeText("old generation draft")
    const result = setup.action({ type: "submit" }, 1500)
    await entered.promise
    setup.events.emit({
      id: "evt_move_out",
      created: 1,
      type: "session.moved",
      durable: { aggregateID: "ses_editor", seq: 1, version: 1 },
      data: { sessionID: "ses_editor", projectID: "project", location: { directory: "/other-placement" } },
    })
    await setup.waitForFrame((frame) => frame.includes("/other-placement"))
    setup.events.emit({
      id: "evt_move_back",
      created: 2,
      type: "session.moved",
      durable: { aggregateID: "ses_editor", seq: 2, version: 1 },
      data: { sessionID: "ses_editor", projectID: "project", location: { directory } },
    })
    await setup.waitForFrame((frame) => frame.includes(directory))
    release.resolve(new Response(null, { status: 204 }))
    expect(await result).toBe("uncertain")
    expect(sends).toBe(0)
  } finally {
    release.resolve(new Response(null, { status: 204 }))
  }
})

test.each(["command", "shell"])(
  "editor %s submission carries captured placement to its native sink",
  async (branch) => {
    const bodies: unknown[] = []
    await using setup = await editorFixture(async (url, request) => {
      if (url.pathname === "/api/command")
        return json({
          location: { directory, project: { id: "project", directory, canonical: directory } },
          data: [{ name: "fixture", description: "Native fixture command" }],
        })
      if (url.pathname === `/api/session/ses_editor/${branch}`) {
        bodies.push(await request.json())
        return new Response(null, { status: 204 })
      }
    })
    await setup.mockInput.typeText(branch === "shell" ? "!native shell" : "/fixture native command")
    if (branch === "command") await setup.mockInput.pressEscape()
    expect(await setup.action({ type: "submit" })).toBe("completed")
    expect(bodies).toEqual([
      branch === "shell"
        ? { command: "native shell", expectedPlacement: { projectID: "project", directory } }
        : {
            name: "fixture",
            text: "native command",
            files: [],
            agents: [],
            delivery: "steer",
            expectedPlacement: { projectID: "project", directory },
          },
    ])
  },
)

test.each([false, true])(
  "production composer preserves pairing, editing and explicit submit (lost=%s)",
  async (lost) => {
    const location = { directory, project: { id: "project", directory, canonical: directory } }
    const session = {
      id: "ses_editor",
      title: "Editor target",
      projectID: "project",
      location: { directory },
      agent: "build",
      model: { providerID: "provider", id: "model" },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 0, updated: 0 },
    }
    const registered = Promise.withResolvers<MkchadEditor.Target>()
    const append = Promise.withResolvers<Response>()
    const submit = Promise.withResolvers<Response>()
    const appended = Promise.withResolvers<string>()
    const submitted = Promise.withResolvers<string>()
    const prompts: string[] = []
    let claims = 0
    let registrations = 0
    let refreshed = false
    await using setup = await createAppFixture({
      args: { sessionID: session.id, editorLaunchID: "owned-editor-launch" },
      config: { animations: false, tabs: { mode: "on" } },
      fetch: async (url, request) => {
        if (url.pathname === "/api/fs/list") return json({ location, data: [] })
        if (url.pathname === "/api/location") return json(location)
        if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
        if (url.pathname === `/api/session/${session.id}`)
          return json({ data: { ...session, title: refreshed ? "Editor target refreshed" : session.title } })
        if (/^\/api\/session\/[^/]+\/(message|inbox|permission)$/.test(url.pathname))
          return json({ data: [], cursor: {} })
        if (url.pathname === "/api/agent")
          return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
        if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
        if (url.pathname === "/api/model")
          return json({ location, data: [{ id: "model", providerID: "provider", name: "Model", variants: [] }] })
        if (url.pathname === `/api/session/${session.id}/prompt`) {
          const body = await request.json()
          expect(body.expectedPlacement).toEqual({ projectID: session.projectID, directory })
          prompts.push(body.text)
          if (lost) return new Response("Synthetic unavailable response", { status: 503 })
          return json({ id: body.id })
        }
        if (url.pathname === "/api/mkchad/editor/register") {
          registrations++
          const body = await request.json()
          const registration = Schema.decodeUnknownSync(MkchadEditor.Registration)(body.registration)
          expect(registration.launchID).toBe("owned-editor-launch")
          const target = Schema.decodeUnknownSync(MkchadEditor.Target)({
            ...registration,
            id: "editor-registration",
            location: { directory },
            projectID: "project",
          })
          registered.resolve(target)
          return json({ state: "ready", target })
        }
        if (url.pathname === "/api/mkchad/editor/claim") {
          claims++
          return claims === 1 ? append.promise : claims === 2 ? submit.promise : json({ state: "ready", actions: [] })
        }
        if (url.pathname === "/api/mkchad/editor/ack") {
          const body = await request.json()
          if (body.id === "append") appended.resolve(body.state)
          if (body.id === "submit") submitted.resolve(body.state)
          return json({ state: body.state })
        }
        if (url.pathname === "/api/mkchad/editor/close") return json({ state: "stale" })
      },
    })
    try {
      const target = await registered.promise
      await setup.waitForFrame((frame) => frame.includes("Editor target"))
      refreshed = true
      setup.events.emit({
        id: "evt_editor_refresh",
        created: 1,
        type: "session.created",
        durable: { aggregateID: session.id, seq: 1, version: 1 },
        data: {
          sessionID: session.id,
          projectID: session.projectID,
          location: session.location,
          slug: "editor-fixture",
          version: "test",
        },
      })
      await setup.waitForFrame((frame) => frame.includes("Editor target refreshed"))
      expect(registrations).toBe(1)
      const input = setup.renderer.currentFocusedEditor
      if (input instanceof TextareaRenderable) input.setText("")
      await setup.mockInput.typeText("typed")
      append.resolve(
        json({
          state: "ready",
          actions: [
            { id: "append", target, action: { type: "append", text: " editable" }, expiresAt: Date.now() + 5000 },
          ],
        }),
      )
      expect(await appended.promise).toBe("completed")
      await setup.waitForFrame((frame) => frame.includes("typed editable"))
      expect(prompts).toEqual([])
      submit.resolve(
        json({
          state: "ready",
          actions: [{ id: "submit", target, action: { type: "submit" }, expiresAt: Date.now() + 5000 }],
        }),
      )
      expect(await submitted.promise).toBe(lost ? "uncertain" : "completed")
      expect(prompts).toEqual(["typed editable"])
      if (lost) {
        await setup.renderOnce()
        expect(setup.captureCharFrame()).toContain("typed editable")
      }
    } finally {
      append.resolve(json({ state: "ready", actions: [] }))
      submit.resolve(json({ state: "ready", actions: [] }))
    }
  },
)
