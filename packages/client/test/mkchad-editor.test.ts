import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createData } from "../src/solid"
import { OpenCode } from "../src/promise"

test("queued native admission revalidates the captured editor target after preparation", async () => {
  let release!: () => void
  let entered!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  let valid = true
  const requests: string[] = []
  const api = OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      requests.push(request.url)
      return Response.json({ id: "msg_one" })
    },
  })
  const setup = createRoot((dispose) => ({
    data: createData({ api: () => api, directory: "/project", event: { on: () => () => {}, listen: () => () => {} } }),
    dispose,
  }))
  try {
    const submitted = setup.data.session.prompt({
      sessionID: "ses_one",
      text: "only the old target",
      id: "msg_one",
      prepare: async () => {
        entered()
        await held
      },
      validate: () => {
        if (!valid) throw new Error("editor target stale")
      },
    })
    await started
    valid = false
    release()
    await expect(submitted).rejects.toThrow("editor target stale")
    expect(requests).toEqual([])
    expect(setup.data.session.pending.list("ses_one")).toEqual([])
  } finally {
    setup.dispose()
  }
})

test.each(["gate", "prepare", "http"])(
  "editor deadline releases native admission queue at %s without late resend",
  async (stage) => {
    const held = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const controller = new AbortController()
    const requests: string[] = []
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const body = await request.json()
        requests.push(body.text)
        if (stage === "http" && body.text === "editor") {
          entered.resolve()
          await held.promise
        }
        return Response.json({ id: body.id })
      },
    })
    const setup = createRoot((dispose) => ({
      data: createData({
        api: () => api,
        directory: "/project",
        event: { on: () => () => {}, listen: () => () => {} },
      }),
      dispose,
    }))
    try {
      const first = setup.data.session.prompt({
        sessionID: "ses_one",
        id: "msg_editor",
        text: "editor",
        signal: controller.signal,
        gate: stage === "gate" ? held.promise : undefined,
        prepare: async () => {
          if (stage === "prepare") {
            entered.resolve()
            await held.promise
          }
        },
        validate: () => controller.signal.throwIfAborted(),
      })
      if (stage !== "gate") await entered.promise
      controller.abort(new Error("editor expired"))
      await expect(first).rejects.toThrow("editor expired")
      expect(setup.data.session.pending.list("ses_one")).toEqual([])
      await setup.data.session.prompt({ sessionID: "ses_one", id: "msg_local", text: "ordinary" })
      held.resolve()
      await Promise.resolve()
      expect(requests).toEqual(stage === "http" ? ["editor", "ordinary"] : ["ordinary"])
    } finally {
      held.resolve()
      setup.dispose()
    }
  },
)
