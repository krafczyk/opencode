import { expect } from "bun:test"
import { LLMClient } from "../../ai/src"
import { TestLLM } from "../../ai/src/testing"
import { llmClient } from "@opencode/core/effect/app-node-platform"
import { Database } from "@opencode/core/database/database"
import { Job } from "@opencode/core/job"
import { KVTable } from "@opencode/core/kv/sql"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { ProjectTable } from "@opencode/core/project/sql"
import { Session } from "@opencode/core/session"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { SessionInboxTable, SessionMessageTable, SessionTable } from "@opencode/core/session/sql"
import { Service } from "@opencode/core/shell"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { AbsolutePath } from "@opencode/schema/schema"
import { Shell } from "@opencode/schema/shell"
import { Global } from "@opencode/util/global"
import { Context, Deferred, Effect, Fiber, Layer, Schema, Stream } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

// U19/R11–R15: exercise native HTTP translation with the actual database-owned fence.
const setup = Effect.gen(function* () {
  const directory = yield* tmpdirScoped()
  const llm = yield* TestLLM.Test.pipe(Effect.provide(TestLLM.testLayer()))
  let providerCalls = 0
  let preparations = 0
  let commands = 0
  let shells = 0
  const context = yield* Layer.build(
    createRoutes(
      {
        password: "u19-fixture",
        database: { path: ":memory:" },
        models: { fetch: false },
        config: { project: false, content: "{}" },
        fs: { filewatcher: false },
      },
      () => [],
      [
        Global.node.replace(tempGlobalLayer),
        llmClient.replace(
          Layer.succeed(LLMClient.Service, {
            ...llm,
            stream: () => {
              providerCalls++
              return Stream.die("U19 refusal must not invoke a provider")
            },
          }),
        ),
      ],
    ).pipe(Layer.provide(HttpServer.layerServices)),
  )
  const sessions = Context.get(context, Session.Service)
  const locations = Context.get(context, LocationServiceMap.Service)
  const db = Context.get(context, Database.Service).db
  const parent = yield* sessions.create({
    title: "U19 native HTTP fixture",
    location: { directory: AbsolutePath.make(directory.path) },
  })
  const located = yield* locations.contextEffect(parent.location)
  const shell = Context.get(located, Service)
  const plugins = Context.get(located, Plugin.Service)
  yield* plugins.awaitActivation
  yield* plugins.activate([
    {
      ...fromPromise({
        id: "test.u19-http",
        async setup(ctx) {
          await ctx.session.hook("prompt", async () => {
            preparations++
          })
          await ctx.shell.hook("create.before", async () => {
            shells++
          })
          await ctx.command.transform((editor) =>
            editor.add({
              name: "u19-http",
              execute: async () => {
                commands++
              },
            }),
          )
        },
      }),
      revision: "1",
    },
  ])
  const handler = Context.get(context, HttpRouter.HttpRouter).asHttpEffect().pipe(HttpEffect.toWebHandlerWith(context))
  const request = (route: string, body?: unknown, method = "POST") =>
    Effect.promise(() => {
      const url = new URL(route, "http://opencode.local")
      url.searchParams.set("location[directory]", directory.path)
      return handler(
        new Request(url, {
          method,
          headers: { "content-type": "application/json", authorization: `Basic ${btoa("opencode:u19-fixture")}` },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      )
    })
  const snapshot = Effect.gen(function* () {
    return {
      sessions: yield* db.select().from(SessionTable).all().pipe(Effect.orDie),
      messages: yield* db.select().from(SessionMessageTable).all().pipe(Effect.orDie),
      inbox: yield* db.select().from(SessionInboxTable).all().pipe(Effect.orDie),
      projects: yield* db.select().from(ProjectTable).all().pipe(Effect.orDie),
      kv: yield* db.select().from(KVTable).all().pipe(Effect.orDie),
    }
  })
  return {
    parent,
    sessions,
    jobs: Context.get(context, Job.Service),
    shell,
    request,
    snapshot,
    admission: MkChadAdmission.make(db),
    counts: () => ({ providerCalls, preparations, commands, shells }),
  }
})

for (const scope of ["session", "location"] as const) {
  it.live(`U19 native Session routes translate a held ${scope} fence before admission`, () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const hold = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
      const control = yield* (
        scope === "session"
          ? fixture.admission.withSession(fixture.parent.id, hold)
          : fixture.admission.withLocation(fixture.parent.location, hold)
      ).pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      const before = yield* fixture.snapshot
      const base = `/api/session/${fixture.parent.id}`
      const routes = [
        { route: "/api/session", body: { parentID: fixture.parent.id } },
        ...(scope === "location" ? [{ route: "/api/session", body: { location: fixture.parent.location } }] : []),
        { route: `${base}/fork`, body: {} },
        { route: `${base}/move`, body: { directory: `${fixture.parent.location.directory}/missing` } },
        { route: `${base}/prompt`, body: { text: "refused", resume: false, request: { id: "u19-http-prompt" } } },
        { route: `${base}/command`, body: { name: "u19-http", text: "", request: { id: "u19-http-command" } } },
        { route: `/api/experimental/session/${fixture.parent.id}/skill`, body: { id: "u19-missing", resume: false } },
        { route: `${base}/synthetic`, body: { text: "refused", resume: false } },
        { route: `${base}/shell`, body: { command: "exit 0" } },
        { route: `${base}/compact`, body: {} },
        { route: base, body: undefined, method: "DELETE" },
      ]
      const responses = yield* Effect.forEach(routes, (input) =>
        Effect.gen(function* () {
          const response = yield* fixture.request(input.route, input.body, "method" in input ? input.method : "POST")
          const text = yield* Effect.promise(() => response.text())
          return { route: input.route, status: response.status, body: text ? JSON.parse(text) : undefined }
        }),
      )
      expect(yield* fixture.snapshot).toEqual(before)
      expect(yield* fixture.shell.list()).toEqual([])
      expect(yield* fixture.sessions.active).toEqual(new Set())
      expect(fixture.counts()).toEqual({ providerCalls: 0, preparations: 0, commands: 0, shells: 0 })
      expect(responses).toEqual(
        routes.map((input) => ({
          route: input.route,
          status: 400,
          body: {
            _tag: "InvalidRequestError",
            kind: "control_in_progress",
            message: `MkChad ${scope} control in progress`,
          },
        })),
      )

      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(control)
      expect((yield* fixture.request("/api/session", { parentID: fixture.parent.id })).status).toBe(200)
      expect((yield* fixture.request(`${base}/command`, { name: "u19-http", text: "" })).status).toBe(204)
      expect((yield* fixture.request(`${base}/prompt`, { text: "ordinary", resume: false })).status).toBe(200)
      expect((yield* fixture.sessions.inbox(fixture.parent.id)).map((item) => item.type)).toEqual(["user"])
      expect((yield* fixture.request(`${base}/background`, {})).status).toBe(204)
      expect(fixture.counts()).toEqual({ providerCalls: 0, preparations: 1, commands: 1, shells: 0 })
    }).pipe(Effect.scoped),
  )
}

for (const metadata of [undefined, { opaque: "native metadata" }]) {
  it.live(`U19 direct shell HTTP preserves ${metadata ? "opaque" : "omitted"} metadata across a Location fence`, () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const control = yield* fixture.admission
        .withLocation(
          fixture.parent.location,
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      const before = yield* fixture.snapshot
      const input = { command: "exit 0", metadata }
      const refused = yield* fixture.request("/api/shell", input)
      expect(refused.status).toBe(400)
      expect(yield* Effect.promise(() => refused.json())).toEqual({
        _tag: "InvalidRequestError",
        kind: "control_in_progress",
        message: "MkChad location control in progress",
      })
      expect(yield* fixture.snapshot).toEqual(before)
      expect(yield* fixture.shell.list()).toEqual([])
      expect(fixture.counts()).toEqual({ providerCalls: 0, preparations: 0, commands: 0, shells: 0 })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(control)
      const response = yield* fixture.request("/api/shell", input)
      expect(response.status).toBe(200)
      const body = yield* Schema.decodeUnknownEffect(Schema.Struct({ data: Shell.Info }))(
        yield* Effect.promise(() => response.json()),
      )
      const info = yield* fixture.shell.wait(body.data.id)
      expect(info.status).toBe("exited")
      expect(info.exit).toBe(0)
      expect(info.metadata).toEqual(metadata ?? {})
      expect(fixture.counts()).toEqual({ providerCalls: 0, preparations: 0, commands: 0, shells: 1 })
      expect(
        (yield* fixture.request("/api/shell", {
          command: "exit 0",
          cwd: `${fixture.parent.location.directory}/missing`,
        })).status,
      ).toBe(500)
    }).pipe(Effect.scoped),
  )
}

for (const scope of ["session", "location"] as const) {
  it.live(`U19 background translates fenced synthetic admission after its native ${scope} handoff`, () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const job = yield* fixture.jobs.start({ id: "u19-background", type: "fixture", run: Effect.never })
      const blocking = yield* fixture.jobs
        .block({ id: job.id, sessionID: fixture.parent.id })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const hold = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
      const control = yield* (
        scope === "session"
          ? fixture.admission.withSession(fixture.parent.id, hold)
          : fixture.admission.withLocation(fixture.parent.location, hold)
      ).pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      const before = yield* fixture.snapshot
      const response = yield* fixture.request(`/api/session/${fixture.parent.id}/background`, {})
      expect(response.status).toBe(400)
      expect(yield* Effect.promise(() => response.json())).toEqual({
        _tag: "InvalidRequestError",
        kind: "control_in_progress",
        message: `MkChad ${scope} control in progress`,
      })
      // Native backgrounding precedes synthetic admission; HTTP translation must preserve that handoff.
      expect((yield* Fiber.join(blocking))?.type).toBe("backgrounded")
      expect(yield* fixture.snapshot).toEqual(before)
      expect(fixture.counts()).toEqual({ providerCalls: 0, preparations: 0, commands: 0, shells: 0 })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(control)
      expect((yield* fixture.request(`/api/session/${fixture.parent.id}/background`, {})).status).toBe(204)
      yield* fixture.jobs.cancel(job.id)
    }).pipe(Effect.scoped),
  )
}
