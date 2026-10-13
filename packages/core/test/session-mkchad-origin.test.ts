import { describe, expect } from "bun:test"
import { Context, Effect } from "effect"
import type { SessionDomain } from "@opencode/plugin/promise/session"
import type { SessionPrompt } from "@opencode/plugin/effect/session"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Plugin } from "@opencode/core/plugin"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { AbsolutePath } from "@opencode/core/schema"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Session.node, LocationServiceMap.node, Database.node, Bus.node]), [
    Global.node.replace(tempGlobalLayer),
    offlineModels,
  ]),
)

describe("MkChad native input provenance gaps", () => {
  it.live("characterizes matching Core/plugin prompt facts", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const sessions = yield* Session.Service
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      const parent = yield* sessions.create({
        location: Location.Ref.make({ directory: AbsolutePath.make(dir.path) }),
      })
      const locations = yield* LocationServiceMap.Service
      const context = yield* locations.contextEffect(parent.location)
      const plugins = Context.get(context, Plugin.Service)
      yield* plugins.awaitActivation
      const captured: SessionPrompt[] = []
      let submit: SessionDomain["prompt"] | undefined
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.mkchad-origin-gap",
            async setup(ctx) {
              submit = ctx.session.prompt
              await ctx.session.hook("prompt", async (event) => {
                captured.push(structuredClone(event))
              })
            },
          }),
          revision: "1",
        },
      ])
      const input = {
        sessionID: parent.id,
        text: "same request",
        metadata: { origin: "direct-user", generation: 42, correlation: "caller-supplied" },
        resume: false,
      }
      const core = yield* sessions.prompt(input)
      if (!submit) return yield* Effect.die("Plugin prompt accessor not captured")
      const prompt = submit
      const plugin = yield* Effect.promise(() => prompt(input))
      expect(captured).toHaveLength(2)
      const facts = (event: SessionPrompt | undefined) => {
        if (!event) throw new Error("Prompt hook did not run")
        const { messageID: _, ...rest } = event
        return rest
      }
      expect(facts(captured[0])).toEqual(facts(captured[1]))
      expect<unknown>(plugin.payload).toEqual(core.payload)
      expect(yield* SessionInbox.promote(database.db, bus, parent.id, "steer")).toBe(2)
      const visible = yield* sessions.context(parent.id)
      expect(visible.map((message) => message.type)).toEqual(["user", "user"])
      expect<string[]>(visible.map((message) => message.id)).toEqual([core.id, plugin.id])
      yield* plugins.activate([])
      expect<string[]>((yield* sessions.context(parent.id)).map((message) => message.id)).toEqual([core.id, plugin.id])
    }),
  )

  it.live("characterizes repeated command submissions expanding into distinct native inbox identities", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const sessions = yield* Session.Service
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      const parent = yield* sessions.create({
        location: Location.Ref.make({ directory: AbsolutePath.make(dir.path) }),
      })
      const locations = yield* LocationServiceMap.Service
      const context = yield* locations.contextEffect(parent.location)
      const plugins = Context.get(context, Plugin.Service)
      yield* plugins.awaitActivation
      let expansions = 0
      yield* plugins.activate([
        {
          id: "test.mkchad-command-gap",
          revision: "1",
          effect: (ctx) =>
            ctx.command
              .transform((editor) => {
                editor.add({
                  name: "u8-origin-probe",
                  execute: (input) =>
                    Effect.gen(function* () {
                      expansions++
                      yield* ctx.session.prompt({
                        sessionID: input.sessionID,
                        text: input.prompt.text,
                        delivery: input.delivery,
                        resume: false,
                      })
                    }),
                })
              })
              .pipe(Effect.asVoid),
        },
      ])
      const request = { sessionID: parent.id, command: "u8-origin-probe", text: "same invocation" }
      yield* sessions.command(request)
      yield* sessions.command(request)
      expect(expansions).toBe(2)
      const pending = yield* sessions.inbox(parent.id)
      expect(pending).toHaveLength(2)
      expect(pending[0]?.id).not.toBe(pending[1]?.id)
      expect(pending[0]?.payload).toEqual(pending[1]?.payload)
      expect(yield* SessionInbox.promote(database.db, bus, parent.id, "steer")).toBe(2)
      expect((yield* sessions.context(parent.id)).map((message) => message.id)).toEqual(pending.map((item) => item.id))
    }),
  )
})
