import { expect } from "bun:test"
import { AI, LanguageModel } from "../../ai/src/effect"
import { OpenAIChat } from "../../ai/src/internal/protocols"
import { TestAI, TestLLM } from "../../ai/src/testing"
import { aiClient } from "@opencode/core/effect/app-node-platform"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { SessionInbox } from "@opencode/core/session/inbox"
import { Bus } from "@opencode/core/bus"
import { SessionEvent } from "@opencode/core/session/event"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import type { MkChadDomain } from "@opencode/plugin/promise/mkchad"
import type { SessionDomain } from "@opencode/plugin/promise/session"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { Global } from "@opencode/util/global"
import { AbsolutePath, RelativePath } from "@opencode/schema/schema"
import { Context, Effect, Exit, Fiber, Layer, Schema, Stream } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

it.live(
  "retained HTTP expectedPlacement refuses already-moved native input while omitted placement follows the Session",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const destination = yield* tmpdirScoped()
      const context = yield* Layer.build(
        createRoutes(
          {
            password: "placement-fixture",
            database: { path: ":memory:" },
            models: { fetch: false },
            fs: { filewatcher: false },
          },
          () => [],
          [Global.node.replace(tempGlobalLayer)],
        ).pipe(Layer.provide(HttpServer.layerServices)),
      )
      const sessions = Context.get(context, Session.Service)
      const selected = yield* sessions.create({ location: { directory: AbsolutePath.make(dir.path) } })
      const handler = Context.get(context, HttpRouter.HttpRouter)
        .asHttpEffect()
        .pipe(HttpEffect.toWebHandlerWith(context))
      const request = (route: string, body: unknown) =>
        Effect.promise(() =>
          handler(
            new Request(`http://opencode.local/api/session/${selected.id}/${route}`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Basic ${btoa("opencode:placement-fixture")}`,
              },
              body: JSON.stringify(body),
            }),
          ),
        )
      const expectedPlacement = { projectID: selected.projectID, directory: selected.location.directory }
      const first = yield* sessions.prompt({
        sessionID: selected.id,
        text: "first admission",
        resume: false,
        expectedPlacement,
      })
      const synthetic = yield* sessions.synthetic({
        sessionID: selected.id,
        text: "first notification",
        resume: false,
        expectedPlacement,
      })
      yield* Context.get(context, Bus.Service).publish(SessionEvent.Moved, {
        sessionID: selected.id,
        projectID: selected.projectID,
        location: { directory: AbsolutePath.make(destination.path) },
        subpath: RelativePath.make(""),
      })
      const responses = yield* Effect.forEach(
        [
          [
            "prompt",
            { text: "stale", resume: false, files: [{ uri: new URL(`file://${dir.path}/must-not-prepare`).href }] },
          ],
          ["command", { name: "must-not-dispatch", text: "stale" }],
          ["synthetic", { text: "stale", resume: false }],
          ["shell", { command: process.platform === "win32" ? "Write-Output stale" : ":" }],
        ] as const,
        ([route, body]) => request(route, { ...body, expectedPlacement }),
      )
      expect(responses.map((response) => response.status)).toEqual([409, 409, 409, 409])
      expect((yield* sessions.inbox(selected.id)).map((item) => item.id)).toEqual([first.id, synthetic.id])
      // Durable-ID replay retains the first admission even when its captured placement is now stale.
      expect(
        (yield* request("prompt", { id: first.id, text: "ignored retry", resume: false, expectedPlacement })).status,
      ).toBe(200)
      expect(
        (yield* request("synthetic", {
          id: synthetic.id,
          text: "ignored notification retry",
          resume: false,
          expectedPlacement,
        })).status,
      ).toBe(200)
      expect((yield* request("synthetic", { id: first.id, text: "wrong kind", resume: false })).status).toBe(409)
      const inbox = yield* SessionInbox.make().pipe(Effect.provideContext(context))
      yield* inbox.promote(selected.id, "steer")
      expect(
        (yield* request("prompt", { id: first.id, text: "ignored delivered retry", resume: false, expectedPlacement }))
          .status,
      ).toBe(200)
      expect(
        (yield* request("synthetic", {
          id: synthetic.id,
          text: "ignored delivered notification retry",
          resume: false,
          expectedPlacement,
        })).status,
      ).toBe(200)
      expect((yield* request("prompt", { text: "follow Session", resume: false })).status).toBe(200)
      expect((yield* sessions.inbox(selected.id)).map((item) => item.payload)).toMatchObject([
        { text: "follow Session" },
      ])
    }),
)

it.live("Server owns origin before actual provider/tool calls", () =>
  Effect.gen(function* () {
    const llm = yield* TestLLM.Test.pipe(Effect.provide(TestLLM.testLayer()))
    const model = SessionRunnerModel.resolved(
      LanguageModel.make({
        id: "fixture",
        provider: "test",
        api: OpenAIChat.api.with({ baseURL: "https://fixture.invalid/v1", metadataKey: "test" }),
      }),
      {
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        cost: [],
        limit: { context: 200_000, output: 8192 },
      },
    )
    let read: MkChadDomain["delivery"] | undefined
    let sessionID = Session.ID.create()
    let providerChecks = 0
    let toolChecks = 0
    let hookChecks = 0
    let preparations = 0
    const assertDelivery = async (generation: number) => {
      if (!read) throw new Error("Delivery accessor missing")
      const snapshot = await read({ sessionID })
      expect(snapshot.generation).toBe(generation)
      expect(snapshot.batch.map((fact) => fact.origin)).toEqual(
        generation === 1 ? ["direct", "internal", "internal", "direct"] : ["direct", "direct"],
      )
    }
    const context = yield* Layer.build(
      createRoutes(
        {
          password: "fixture-only",
          database: { path: ":memory:" },
          models: { fetch: false },
          fs: { filewatcher: false },
        },
        () => [],
        [
          Global.node.replace(tempGlobalLayer),
          aiClient.replace(
            Layer.succeed(AI.Service, {
              ...TestAI.make(llm),
              stream: (request) =>
                Stream.unwrap(
                  Effect.promise(() => assertDelivery(providerChecks + 1)).pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        providerChecks++
                      }),
                    ),
                    Effect.as(llm.stream(request)),
                  ),
                ),
            }),
          ),
          SessionRunnerModel.node.replace(
            Layer.succeed(SessionRunnerModel.Service, {
              select: () =>
                Effect.succeed({
                  info: Model.Info.default(Provider.ID.make("test"), Model.ID.make("fixture")),
                  variant: undefined,
                }),
              resolve: () => Effect.succeed(model),
            }),
          ),
        ],
      ).pipe(Layer.provide(HttpServer.layerServices)),
    )
    const sessions = Context.get(context, Session.Service)
    const locations = Context.get(context, LocationServiceMap.Service)
    const inbox = yield* SessionInbox.make().pipe(Effect.provideContext(context))
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const request = (route: string, body: unknown, authenticated = true) =>
      Effect.promise(() =>
        handler(
          new Request(`http://opencode.local${route}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(authenticated ? { authorization: `Basic ${btoa("opencode:fixture-only")}` } : {}),
            },
            body: JSON.stringify(body),
          }),
        ),
      )
    const dir = yield* tmpdirScoped()
    const parent = yield* sessions.create({
      title: "Fixture titled",
      location: { directory: AbsolutePath.make(dir.path) },
    })
    sessionID = parent.id
    const plugins = Context.get(yield* locations.contextEffect(parent.location), Plugin.Service)
    yield* plugins.awaitActivation
    let submit: SessionDomain["prompt"] | undefined
    let expansions = 0
    yield* plugins.activate([
      {
        ...fromPromise({
          id: "test.server-direct",
          async setup(ctx) {
            read = ctx.mkchad.delivery
            submit = ctx.session.prompt
            await ctx.session.hook("prompt", async (event) => {
              if (event.prompt.text === "server first") preparations++
            })
            await ctx.session.hook("context", async () => {
              await assertDelivery(hookChecks + 1)
              hookChecks++
            })
            await ctx.agent.transform((editor) =>
              editor.update("build", (agent) => {
                agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
              }),
            )
            await ctx.tool.transform((editor) =>
              editor.add({
                name: "delivery_check",
                description: "Check host read boundary",
                input: Schema.Struct({}),
                options: { codemode: false },
                execute: async () => {
                  await assertDelivery(1)
                  toolChecks++
                  return { content: "ready" }
                },
              }),
            )
            await ctx.command.transform((editor) =>
              editor.add({
                name: "expansion",
                execute: async (input) => {
                  expansions++
                  if (!input.submission) throw new Error("Missing host continuation")
                  await input.submission.prompt({ sessionID: input.sessionID, text: "expanded", resume: false })
                },
              }),
            )
          },
        }),
        revision: "1",
      },
    ])
    const route = `/api/session/${parent.id}/prompt`
    const first = {
      text: "server first",
      resume: false,
      request: { id: "server-first" },
      metadata: { origin: "fake", generation: 99 },
    }
    expect((yield* request(route, first, false)).status).toBe(401)
    expect((yield* request(route, first)).status).toBe(200)
    expect((yield* request(route, { ...first, request: { ...first.request, retry: true } })).status).toBe(200)
    expect((yield* request(route, { ...first, text: "conflict" })).status).toBe(409)
    expect((yield* request(route, { ...first, request: { id: "", retry: true } })).status).toBe(400)
    expect((yield* request(route, { ...first, request: { id: "unknown", retry: true } })).status).toBe(409)
    expect(preparations).toBe(1)
    if (!submit) return yield* Effect.die("Missing plugin submission")
    const internal = submit
    yield* Effect.promise(() =>
      internal({
        sessionID: parent.id,
        text: "plugin",
        metadata: { origin: "direct", generation: 99 },
        resume: false,
      }),
    )
    yield* sessions.synthetic({ sessionID: parent.id, text: "synthetic", resume: false })
    expect((yield* request(route, { text: "server last", resume: false })).status).toBe(200)
    expect((yield* sessions.delivery(parent.id)).generation).toBe(0)
    yield* llm.push(TestLLM.toolCall("call_delivery", "delivery_check", {}), TestLLM.text("done", "finish"))
    const gate = yield* llm.gate()
    const running = yield* sessions.resume(parent.id).pipe(Effect.forkScoped({ startImmediately: true }))
    yield* gate.started
    expect((yield* request(route, { text: "steer one", resume: false })).status).toBe(200)
    expect((yield* request(route, { text: "steer two", resume: false })).status).toBe(200)
    const queued = yield* sessions.userPrompt({
      sessionID: parent.id,
      text: "queued",
      delivery: "queue",
      resume: false,
    })
    yield* sessions.cancelInbox({ sessionID: parent.id, inboxID: queued.id })
    expect((yield* sessions.delivery(parent.id)).generation).toBe(1)
    yield* gate.release
    yield* Fiber.join(running)
    expect(providerChecks).toBe(2)
    expect(toolChecks).toBe(1)
    expect(hookChecks).toBe(2)
    expect((yield* request(route, { ...first, text: "after delivery" })).status).toBe(409)
    expect(preparations).toBe(1)
    const command = { name: "expansion", text: "original command", request: { id: "server-command" } }
    const commandRoute = `/api/session/${parent.id}/command`
    expect((yield* request(commandRoute, command)).status).toBe(204)
    expect((yield* request(commandRoute, { ...command, request: { ...command.request, retry: true } })).status).toBe(
      204,
    )
    expect((yield* request(commandRoute, { ...command, text: "conflict" })).status).toBe(409)
    expect(expansions).toBe(1)
    yield* inbox.promote(parent.id, "steer")
    expect((yield* sessions.delivery(parent.id)).batch[0]).toMatchObject({
      origin: "direct",
      original: { text: "original command" },
    })
    const child = yield* sessions.create({ parentID: parent.id })
    expect(
      (yield* request(`/api/session/${child.id}/prompt`, { text: "child", resume: false, origin: "direct" })).status,
    ).toBe(200)
    yield* inbox.promote(child.id, "steer")
    expect((yield* sessions.delivery(child.id)).batch[0]?.origin).toBe("internal")
    yield* plugins.activate([])
    if (!read) return yield* Effect.die("Missing scoped read")
    const closed = read
    yield* Effect.promise(async () => {
      await expect(closed({ sessionID })).rejects.toBeDefined()
    })
    expect((yield* request(commandRoute, command)).status).toBe(204)
    expect(expansions).toBe(1)
    yield* plugins.activate([
      {
        ...fromPromise({
          id: "test.reloaded-delivery",
          async setup(ctx) {
            const snapshot = await ctx.mkchad.delivery({ sessionID })
            expect(snapshot.batch[0]?.origin).toBe("direct")
            expect(snapshot.batch[0]?.requestID).toBe("server-command")
          },
        }),
        revision: "1",
      },
    ])
    expect((yield* plugins.list())[0]?.state).toEqual({ status: "active" })
  }).pipe(Effect.scoped),
)

it.live("new host refuses retained strict work without replaying authority", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const boot = () =>
      Layer.build(
        createRoutes(
          {
            password: "restart-fixture",
            database: { path: `${dir.path}/restart.db` },
            models: { fetch: false },
            fs: { filewatcher: false },
          },
          () => [],
          [Global.node.replace(tempGlobalLayer)],
        ).pipe(Layer.provide(HttpServer.layerServices)),
      )
    const first = yield* Effect.gen(function* () {
      const context = yield* boot()
      const sessions = Context.get(context, Session.Service)
      const parent = yield* sessions.create({
        title: "Restart fixture",
        location: { directory: AbsolutePath.make(dir.path) },
      })
      const item = yield* sessions.userPrompt({
        sessionID: parent.id,
        text: "owned pending",
        request: { id: "restart-request" },
        resume: false,
      })
      return { sessionID: parent.id, messageID: item.id, epoch: (yield* sessions.delivery(parent.id)).epoch }
    }).pipe(Effect.scoped)
    yield* Effect.gen(function* () {
      const context = yield* boot()
      const sessions = Context.get(context, Session.Service)
      const inbox = yield* SessionInbox.make().pipe(Effect.provideContext(context))
      const snapshot = yield* sessions.delivery(first.sessionID)
      expect(snapshot.epoch).not.toBe(first.epoch)
      expect(snapshot.generation).toBe(0)
      const input = {
        sessionID: first.sessionID,
        text: "owned pending",
        resume: false,
        request: { id: "restart-request" },
      }
      expect(Exit.isFailure(yield* sessions.userPrompt(input).pipe(Effect.exit))).toBe(true)
      expect(
        Exit.isFailure(
          yield* sessions.userPrompt({ ...input, request: { ...input.request, retry: true } }).pipe(Effect.exit),
        ),
      ).toBe(true)
      expect(
        Exit.isFailure(
          yield* sessions
            .prompt({ sessionID: first.sessionID, id: first.messageID, text: "unowned reuse", resume: false })
            .pipe(Effect.exit),
        ),
      ).toBe(true)
      expect((yield* sessions.inbox(first.sessionID)).map((item) => item.id)).toEqual([first.messageID])
      yield* inbox.promote(first.sessionID, "steer")
      expect((yield* sessions.delivery(first.sessionID)).batch.map((fact) => fact.origin)).toEqual(["internal"])
      expect(yield* sessions.active).toEqual(new Set())
    }).pipe(Effect.scoped)
  }).pipe(Effect.scoped),
)
