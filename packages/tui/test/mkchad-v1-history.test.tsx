import { expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { TextRenderable, type Renderable } from "@opentui/core"
import { Effect, FileSystem } from "effect"
import { Global } from "@opencode/util/global"
import { createEventStream, createFetch, directory, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"
import mkchadV1History from "../../session-ui/src/storybook/mkchad-v1-history.json"

// R19: real transcript rendering of captured managed migration output, including native controls.
test.each(mkchadV1History.flatMap((message) => [true, false].map((managed) => ({ message, managed }))))(
  "preserved System $message.id history is readable only with managed metadata ($managed)",
  async ({ message, managed }) => {
    await using state = await tmpdir()
    const setup = await createTestRenderer({ width: 100, height: 50, useThread: false, kittyKeyboard: true })
    setup.renderer.start()
    const session = {
      id: "ses_test",
      title: "Preserved history",
      projectID: "global",
      location: { directory },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 4 },
    }
    const messages = [
      { ...message, metadata: managed ? message.metadata : undefined },
      {
        id: "msg_native",
        type: "system",
        description: "Native system notice",
        text: "Native body stays hidden",
        time: { created: 3 },
      },
      {
        id: "msg_synthetic",
        type: "synthetic",
        description: "Native synthetic notice",
        text: "Synthetic body stays hidden",
        metadata: { mkchadV1: {} },
        time: { created: 4 },
      },
    ]
    const execution: string[] = []
    const calls = createFetch((url, request) => {
      if (request.method !== "GET" && /\/(prompt|inbox|resume|compact)$/.test(url.pathname))
        execution.push(url.pathname)
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`)
        return json({ data: messages.toReversed(), cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    }, createEventStream())
    const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: (request) => calls.fetch(request) })
    const { run } = await import("../src/app")
    const task = Effect.runPromise(
      run({
        app: { name: "test", version: "test", channel: "test" },
        server: { endpoint: { url: server.url.toString() } },
        config: { get: async () => ({ animations: false, tabs: { mode: "off" } }), update: async () => ({}) },
        packages: { prepare: async () => ({ directory: "" }) },
        args: { sessionID: session.id },
        terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: () => {} }),
        log: () => {},
      }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
    )
    try {
      await setup.waitForFrame((frame) => frame.includes("Native synthetic notice"))
      const frame = setup.captureCharFrame()
      expect(frame).toContain(message.description)
      expect(frame).toContain("Native system notice")
      expect(frame).not.toContain("Native body stays hidden")
      expect(frame).not.toContain("Synthetic body stays hidden")
      const visible = frame.replace(/\s/g, "")
      const body = message.text.replace(/\s/g, "")
      if (managed) expect(visible).toContain(body)
      if (!managed) expect(visible).not.toContain(body)
      if (managed) {
        const find = (root: Renderable): TextRenderable | undefined =>
          root instanceof TextRenderable && root.plainText === message.text
            ? root
            : root.getChildren().map(find).find(Boolean)
        const text = find(setup.renderer.root)
        if (!text) throw new Error("Preserved history text renderable not found")
        setup.renderer.startSelection(text, text.x, text.y)
        setup.renderer.updateSelection(text, text.x + 7, text.y, { finishDragging: true })
        expect(setup.renderer.getSelection()?.getSelectedText()).toBe("Recorded")
        expect(setup.captureCharFrame()).toContain("Native system notice")
      }
      expect(execution).toEqual([])
    } finally {
      setup.renderer.destroy()
      await task
      await server.stop()
    }
  },
)
