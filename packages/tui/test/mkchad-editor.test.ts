import { expect, test } from "bun:test"
import { createEditorExecutor, createEditorLifecycle, startEditorBridge } from "../src/mkchad-editor"
import { OpenCode } from "@opencode/client"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Schema } from "effect"
import { AbsolutePath } from "@opencode/schema/schema"

const target = Schema.decodeUnknownSync(MkchadEditor.Target)({
  id: "registration",
  clientID: "client",
  tabID: "tab",
  sessionID: "ses_a",
  generation: 1,
  projectID: "project-a",
  location: { directory: "/project-a" },
})

test("disposed bridge cannot revive held native work after placement returns", async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const acknowledged = Promise.withResolvers<string>()
  let current = target
  let mutations = 0
  let claims = 0
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const operation = new URL(request.url).pathname.split("/").pop()
        if (operation === "register") return Response.json({ state: "ready", target })
        if (operation === "claim") {
          claims++
          return Response.json({
            state: "ready",
            actions: [{ id: "held-disposal", target, action: { type: "submit" }, expiresAt: Date.now() + 5000 }],
          })
        }
        if (operation === "ack") {
          const body = await request.json()
          acknowledged.resolve(body.state)
          return Response.json({ state: body.state })
        }
        if (operation === "close") return Response.json({ state: "stale" })
        throw new Error("Unexpected operation")
      },
      { preconnect: () => {} },
    ),
  })
  const stop = startEditorBridge({
    api,
    registration: Schema.decodeUnknownSync(MkchadEditor.Registration)(target),
    location: target.location,
    current: () => current,
    registered: () => {},
    append: () => true,
    command: () => true,
    select: () => true,
    submit: async (valid) => {
      entered.resolve()
      await release.promise
      if (!valid()) return false
      mutations++
      return true
    },
    onFailure: () => {
      throw new Error("Unexpected failure")
    },
  })
  try {
    await entered.promise
    current = { ...target, location: { directory: AbsolutePath.make("/project-b") } }
    stop()
    current = target
    release.resolve()
    expect(await acknowledged.promise).toBe("stale")
    expect(mutations).toBe(0)
    expect(claims).toBe(1)
  } finally {
    release.resolve()
    stop()
  }
})

test("lost dispatch acknowledgment permanently revokes a retained native invocation", async () => {
  const failed = Promise.withResolvers<void>()
  let valid: (() => boolean) | undefined
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const operation = new URL(request.url).pathname.split("/").pop()
        if (operation === "register") return Response.json({ state: "ready", target })
        if (operation === "claim")
          return Response.json({
            state: "ready",
            actions: [
              {
                id: "retained-command",
                target,
                action: { type: "command", command: "prompt.submit" },
                expiresAt: Date.now() + 5000,
              },
            ],
          })
        if (operation === "ack") throw new Error("Lost dispatch acknowledgment")
        if (operation === "close") return Response.json({ state: "stale" })
        throw new Error("Unexpected operation")
      },
      { preconnect: () => {} },
    ),
  })
  const stop = startEditorBridge({
    api,
    registration: Schema.decodeUnknownSync(MkchadEditor.Registration)(target),
    location: target.location,
    current: () => target,
    registered: () => {},
    append: () => true,
    submit: async () => true,
    select: () => true,
    command: (_id, invocation) => {
      valid = invocation.valid
      return true
    },
    onFailure: failed.resolve,
  })
  try {
    await failed.promise
    expect(valid).toBeDefined()
    expect(valid!()).toBe(false)
  } finally {
    stop()
  }
})

test("handoff bounds ignored transport aborts and skips a disposed waiting generation", async () => {
  const lifecycle = createEditorLifecycle()
  const entered = Promise.withResolvers<void>()
  const releaseWork = Promise.withResolvers<void>()
  const releaseAck = Promise.withResolvers<Response>()
  const releaseClose = Promise.withResolvers<Response>()
  const registered = Promise.withResolvers<void>()
  const generations: number[] = []
  const calls: string[] = []
  let mutations = 0
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const operation = new URL(request.url).pathname.split("/").pop()!
        const body = await request.json()
        calls.push(`${operation}:${body.target?.generation ?? body.registration?.generation}`)
        if (operation === "register") {
          const generation = body.registration.generation
          generations.push(generation)
          return Response.json({
            state: "ready",
            target: { ...target, id: `target-${generation}`, tabID: `tab-${generation}`, generation },
          })
        }
        if (operation === "claim")
          return Response.json({
            state: "ready",
            actions:
              body.target.generation === 1
                ? [
                    {
                      id: "deadline-disposal",
                      target: body.target,
                      action: { type: "submit" },
                      expiresAt: Date.now() + 100,
                    },
                  ]
                : [],
          })
        // Deliberately ignore request.signal; subscriber deadlines must still settle.
        if (operation === "ack") return releaseAck.promise
        if (operation === "close" && body.target.generation === 1) return releaseClose.promise
        if (operation === "close") return Response.json({ state: "stale" })
        throw new Error("Unexpected operation")
      },
      { preconnect: () => {} },
    ),
  })
  const start = (generation: number) => {
    let current: MkchadEditor.Target | undefined
    return startEditorBridge({
      api,
      lifecycle,
      registration: Schema.decodeUnknownSync(MkchadEditor.Registration)({
        ...target,
        tabID: `tab-${generation}`,
        generation,
      }),
      location: target.location,
      current: () => current,
      registered: (value) => {
        current = value
        if (generation === 3) registered.resolve()
      },
      append: () => true,
      command: () => true,
      select: () => true,
      submit: async (valid) => {
        entered.resolve()
        await releaseWork.promise
        if (!valid()) return false
        mutations++
        return true
      },
      onFailure: () => {},
    })
  }
  const first = start(1)
  let second: (() => void) | undefined
  let third: (() => void) | undefined
  try {
    await entered.promise
    first()
    second = start(2)
    third = start(3)
    await Promise.race([
      registered.promise,
      Bun.sleep(3000).then(() => {
        throw new Error("Unbounded lifecycle handoff")
      }),
    ])
    expect(generations).toEqual([1, 3])
    expect(calls.filter((call) => call === "ack:1")).toHaveLength(1)
    expect(calls.filter((call) => call === "close:1")).toHaveLength(1)
    releaseWork.resolve()
    releaseAck.resolve(Response.json({ state: "uncertain" }))
    releaseClose.resolve(Response.json({ state: "stale" }))
    await Bun.sleep(0)
    expect(mutations).toBe(0)
  } finally {
    first()
    second?.()
    third?.()
    releaseWork.resolve()
    releaseAck.resolve(Response.json({ state: "uncertain" }))
    releaseClose.resolve(Response.json({ state: "stale" }))
  }
})

test("append preserves editing; only explicit submit invokes the native submitter, once", async () => {
  let text = "original"
  let submits = 0
  const executor = createEditorExecutor({
    current: () => target,
    now: () => 0,
    append: (value) => {
      text += value
      return true
    },
    submit: async (valid) => {
      if (!valid()) return false
      submits++
      return true
    },
    command: () => true,
    select: () => true,
  })
  const append = { id: "append", target, action: { type: "append" as const, text: " editable" }, expiresAt: 100 }
  expect(await executor.execute(append)).toBe("completed")
  expect(text).toBe("original editable")
  expect(submits).toBe(0)
  expect(await executor.execute(append)).toBe("completed")
  expect(text).toBe("original editable")
  expect(await executor.execute({ ...append, id: "submit", action: { type: "submit" } })).toBe("completed")
  expect(submits).toBe(1)
})

test("a queued UI callback rechecks the exact generation, location and deadline", async () => {
  let current = target
  let now = 0
  let release!: () => void
  let started!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  let mutations = 0
  const executor = createEditorExecutor({
    current: () => current,
    now: () => now,
    append: () => {
      mutations++
      return true
    },
    submit: async (valid) => {
      started()
      await held
      if (!valid()) return false
      mutations++
      return true
    },
    command: () => true,
    select: () => true,
  })
  const pending = executor.execute({ id: "held", target, action: { type: "submit" }, expiresAt: 100 })
  await entered
  current = { ...target, tabID: "replacement" }
  release()
  expect(await pending).toBe("stale")
  expect(mutations).toBe(0)
  current = { ...target, location: { directory: AbsolutePath.make("/project-b") } }
  expect(await executor.execute({ id: "moved", target, action: { type: "append", text: "no" }, expiresAt: 100 })).toBe(
    "stale",
  )
  current = target
  now = 100
  expect(await executor.execute({ id: "late", target, action: { type: "append", text: "no" }, expiresAt: 100 })).toBe(
    "expired",
  )
  expect(mutations).toBe(0)
})

test("concurrent duplicate deliveries join one native execution and report lost outcome honestly", async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const executor = createEditorExecutor({
    current: () => target,
    now: () => 0,
    append: () => true,
    submit: async () => {
      calls++
      await held
      throw new Error("transport lost")
    },
    command: () => true,
    select: () => true,
  })
  const input = { id: "duplicate", target, action: { type: "submit" as const }, expiresAt: 100 }
  const first = executor.execute(input)
  const second = executor.execute(input)
  release()
  expect(await first).toBe("uncertain")
  expect(await second).toBe("uncertain")
  expect(calls).toBe(1)
})

test("native asynchronous Session selection rechecks its captured target after loading", async () => {
  let current = target
  const entered = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  let navigations = 0
  const executor = createEditorExecutor({
    current: () => current,
    now: () => 0,
    append: () => true,
    submit: async () => true,
    command: () => true,
    select: async (_sessionID, valid?: () => boolean) => {
      entered.resolve()
      await held.promise
      if (!valid?.()) return false
      navigations++
      return true
    },
  })
  const result = executor.execute({
    id: "load-selection",
    target,
    action: { type: "selection", sessionID: target.sessionID },
    expiresAt: 100,
  })
  await entered.promise
  current = { ...target, tabID: "other-tab" }
  held.resolve()
  expect(await result).toBe("stale")
  expect(navigations).toBe(0)
})

test("native selection disposes its composer but still acknowledges before scoped close", async () => {
  let acknowledged!: (state: string) => void
  let closed!: () => void
  const ack = new Promise<string>((resolve) => {
    acknowledged = resolve
  })
  const close = new Promise<void>((resolve) => {
    closed = resolve
  })
  let current: MkchadEditor.Target | undefined
  let stop!: () => void
  let claims = 0
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const operation = new URL(request.url).pathname.split("/").pop()
        if (operation === "register") return Response.json({ state: "ready", target })
        if (operation === "claim") {
          claims++
          return Response.json({
            state: "ready",
            actions: [
              {
                id: "selection",
                target,
                action: { type: "selection", sessionID: "ses_b" },
                expiresAt: Date.now() + 1000,
              },
            ],
          })
        }
        if (operation === "ack") {
          const body = await request.json()
          acknowledged(body.state)
          return Response.json({ state: body.state })
        }
        if (operation === "close") {
          closed()
          return Response.json({ state: "stale" })
        }
        throw new Error("Unexpected operation")
      },
      { preconnect: () => {} },
    ),
  })
  stop = startEditorBridge({
    api,
    registration: Schema.decodeUnknownSync(MkchadEditor.Registration)({ ...target, launchID: "launch" }),
    location: target.location,
    registered: (value) => {
      current = value
    },
    current: () => current,
    append: () => true,
    submit: async () => true,
    command: () => true,
    select: () => {
      current = undefined
      stop()
      return true
    },
    onFailure: () => {
      throw new Error("Unexpected bridge failure")
    },
  })
  try {
    // Race with the positive close latch, not a wall-clock guess: closing before
    // acknowledging is an observable lifetime bug even if the UI navigation ran.
    expect(await Promise.race([ack, close.then(() => "closed-without-ack")])).toBe("completed")
    await close
    expect(claims).toBe(1)
  } finally {
    stop()
  }
})

test("closing before registration acknowledgment never enables actions", async () => {
  let entered!: () => void
  let release!: () => void
  let closed!: () => void
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const cleanup = new Promise<void>((resolve) => {
    closed = resolve
  })
  const calls: string[] = []
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const operation = new URL(request.url).pathname.split("/").pop()!
        calls.push(operation)
        if (operation === "register") {
          entered()
          await held
          return Response.json({ state: "ready", target })
        }
        if (operation === "close") {
          closed()
          return Response.json({ state: "stale" })
        }
        throw new Error("Closed generation claimed work")
      },
      { preconnect: () => {} },
    ),
  })
  const stop = startEditorBridge({
    api,
    registration: Schema.decodeUnknownSync(MkchadEditor.Registration)(target),
    location: target.location,
    current: () => undefined,
    registered: () => {
      throw new Error("Closed generation registered")
    },
    append: () => true,
    submit: async () => true,
    command: () => true,
    select: () => true,
    onFailure: () => {
      throw new Error("Disposal is not failure")
    },
  })
  await started
  stop()
  release()
  await cleanup
  expect(calls).toEqual(["register", "close"])
})

test.each(["claim", "ack"] as const)("lost %s stops the generation without mutation replay", async (lost) => {
  let failed!: () => void
  const failure = new Promise<void>((resolve) => {
    failed = resolve
  })
  let current: MkchadEditor.Target | undefined
  let submits = 0
  const calls: string[] = []
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const operation = new URL(request.url).pathname.split("/").pop()!
        calls.push(operation)
        if (operation === "register") return Response.json({ state: "ready", target })
        if (operation === lost) throw new Error("Lost response after server acceptance")
        if (operation === "claim")
          return Response.json({
            state: "ready",
            actions: [{ id: "lost", target, action: { type: "submit" }, expiresAt: Date.now() + 1000 }],
          })
        if (operation === "close") return Response.json({ state: "stale" })
        throw new Error("Unexpected operation")
      },
      { preconnect: () => {} },
    ),
  })
  const stop = startEditorBridge({
    api,
    registration: Schema.decodeUnknownSync(MkchadEditor.Registration)(target),
    location: target.location,
    current: () => current,
    registered: (value) => {
      current = value
    },
    append: () => true,
    submit: async () => {
      submits++
      return true
    },
    command: () => true,
    select: () => true,
    onFailure: failed,
  })
  try {
    await failure
    expect(calls.filter((operation) => operation === lost)).toHaveLength(1)
    expect(submits).toBe(lost === "ack" ? 1 : 0)
  } finally {
    stop()
  }
})
