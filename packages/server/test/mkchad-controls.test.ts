import { expect, test } from "bun:test"
import { Context, Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { NodeHttpServer } from "@effect/platform-node"
import { createServer } from "node:http"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http"
import { OpenCode } from "@opencode/client"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { AbsolutePath } from "@opencode/schema/schema"
import { Session } from "@opencode/core/session"
import { Database } from "@opencode/core/database/database"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { InstructionState } from "@opencode/core/session/instruction-state"
import { SessionEvent } from "@opencode/core/session/event"
import { Bus } from "@opencode/core/bus"
import { Job } from "@opencode/core/job"
import { createRoutes } from "../src/routes"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { it } from "../../core/test/lib/effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { startServer } from "./fixture/server"

it.live("authenticated inspection reads selected placement and aggregate counts, never prompt bodies", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const server = yield* startServer(dir.path)
    const request = (route: string, body?: unknown, authenticated = true) =>
      Effect.promise(() =>
        fetch(`${server.base}${route}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { "content-type": "application/json", ...(authenticated ? server.headers : {}) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
    const created = yield* request("/api/session", { location: { directory: dir.path } })
    expect(created.status).toBe(200)
    const session = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.toEncoded(Session.Info) }))(
      yield* Effect.promise(() => created.json()),
    )
    const id = session.data.id
    expect(
      (yield* request(`/api/session/${id}/prompt`, { text: "private fixture body", delivery: "queue", resume: false }))
        .status,
    ).toBe(200)
    expect((yield* request(`/api/session/${id}/prompt`, { text: "private steer", resume: false })).status).toBe(200)
    const route = `/api/session/${id}/inspect`
    expect((yield* request(route, undefined, false)).status).toBe(401)
    const response = yield* request(route)
    expect(response.status).toBe(200)
    const body = Schema.decodeUnknownSync(Schema.Struct({ data: MkChadControls.Inspection }))(
      yield* Effect.promise(() => response.json()),
    )
    expect(body.data.session).toEqual({ id: Session.ID.make(id), location: { directory: AbsolutePath.make(dir.path) } })
    expect(body.data.counts).toEqual({ userPrompts: 0, completedAssistantResponses: 0 })
    expect(body.data.control.pendingInputs).toEqual({ queue: 1, steer: 1 })
    expect(body.data.control.pendingInteractions).toEqual({ permission: 0, form: 0 })
    expect(Object.keys(body.data.control).sort()).toEqual([
      "activity",
      "claims",
      "control",
      "jobs",
      "pendingInputs",
      "pendingInteractions",
    ])
    expect(JSON.stringify(body)).not.toContain("private fixture")
    expect((yield* request("/api/session/ses_missing/inspect")).status).toBe(404)
  }),
)

test("control contracts expose canonical browser-safe schemas and omit absent root/workspace without ownership tokens", async () => {
  const schema = await import("@opencode/schema")
  const client = await import("@opencode/client/effect")
  expect(schema.MkChadControls).toBe(MkChadControls)
  expect(client.MkChadControls).toBe(MkChadControls)
  expect(
    [
      MkChadControls.Classification,
      MkChadControls.Control,
      MkChadControls.Inspection,
      MkChadControls.ReloadContextInput,
      MkChadControls.ReloadContextResult,
    ].map((item) => item.ast.annotations?.identifier),
  ).toEqual([
    "MkChadControls.Classification",
    "MkChadControls.Control",
    "MkChadControls.Inspection",
    "MkChadControls.ReloadContextInput",
    "MkChadControls.ReloadContextResult",
  ])
  const location = MkChadControls.Inspection.fields.location
  expect(Schema.encodeSync(location)({ classification: "unregistered", root: undefined })).toEqual({
    classification: "unregistered",
  })
})

it.live(
  "real authenticated HTTP and both generated clients observe a fence without receiving its ownership; conflict precedes admission and interruption restores it",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const headers = { authorization: `Basic ${btoa("opencode:fixture-only")}` }
      const context = yield* Layer.build(
        createRoutes(
          {
            password: "fixture-only",
            database: { path: ":memory:" },
            models: { fetch: false },
            fs: { filewatcher: false },
          },
          () => [],
          [Global.node.replace(tempGlobalLayer)],
        ).pipe(Layer.provideMerge(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 }))),
      )
      const server = Context.get(context, HttpServer.HttpServer)
      yield* server
        .serve(Context.get(context, HttpRouter.HttpRouter).asHttpEffect())
        .pipe(Effect.provideContext(context))
      const baseUrl = HttpServer.formatAddress(server.address)
      const api = OpenCode.make({ baseUrl, headers })
      const client = yield* Effect.gen(function* () {
        const { OpenCode } = yield* Effect.promise(() => import("@opencode/client/effect"))
        const http = yield* HttpClient.HttpClient
        return yield* OpenCode.make({ baseUrl }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.mapRequest(http, (request) => HttpClientRequest.setHeaders(request, headers)),
          ),
        )
      }).pipe(Effect.provide(FetchHttpClient.layer))
      const selected = yield* client.session.create({ location: { directory: AbsolutePath.make(dir.path) } })
      const database = Context.get(context, Database.Service)
      const controls = MkChadAdmission.make(database.db)
      const entered = yield* Deferred.make<void>()
      const control = yield* controls
        .withSession(selected.id, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      expect(yield* client.session.reloadContext({ sessionID: selected.id })).toEqual({
        type: "refused",
        reason: "control_in_progress",
      })
      const observed = yield* client.session.inspect({ sessionID: selected.id })
      expect(observed.control.control).toBe("session")
      const promiseObserved = yield* Effect.promise(() => api.session.inspect({ sessionID: selected.id }))
      expect(Schema.decodeUnknownSync(MkChadControls.Inspection)(promiseObserved)).toEqual(observed)
      expect(Object.keys(observed.control).sort()).toEqual([
        "activity",
        "claims",
        "control",
        "jobs",
        "pendingInputs",
        "pendingInteractions",
      ])
      const response = yield* Effect.promise(() =>
        fetch(`${baseUrl}/api/session/${selected.id}/prompt`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ text: "must not admit", resume: false }),
        }),
      )
      expect(response.status).toBe(409)
      const conflict = yield* Effect.promise(() => response.json())
      expect(conflict).toEqual({ _tag: "ConflictError", message: "session control in progress" })
      expect(yield* Context.get(context, Session.Service).inbox(selected.id)).toEqual([])
      yield* Fiber.interrupt(control)
      expect((yield* client.session.inspect({ sessionID: selected.id })).control.control).toBe("none")
      yield* client.session.prompt({ sessionID: selected.id, text: "after release", resume: false })
      expect((yield* client.session.inspect({ sessionID: selected.id })).control.pendingInputs).toEqual({
        queue: 0,
        steer: 1,
      })
      const route = `${baseUrl}/api/session/${selected.id}/context/reload`
      expect(
        (yield* Effect.promise(() =>
          fetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
        )).status,
      ).toBe(401)
      expect(
        (yield* Effect.promise(() =>
          fetch(`${baseUrl}/api/session/ses_missing/context/reload`, {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: "{}",
          }),
        )).status,
      ).toBe(404)
      const bus = Context.get(context, Bus.Service)
      yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: selected.id, delta: {} })
      expect(yield* InstructionState.current(database.db, selected.id)).toEqual({})
      expect(yield* client.session.reloadContext({ sessionID: selected.id })).toEqual({ type: "idle_complete" })
      expect(yield* InstructionState.current(database.db, selected.id)).toBeUndefined()
      yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: selected.id, delta: {} })
      const jobs = Context.get(context, Job.Service)
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const started = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* jobs.start({
        id: "http-reload-resource",
        type: "fixture",
        metadata: { sessionID: selected.id },
        run: Effect.addFinalizer(() =>
          Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
        ).pipe(Effect.andThen(Deferred.succeed(started, undefined)), Effect.andThen(Effect.never)),
      })
      yield* Deferred.await(started)
      const reloading = yield* Effect.promise(() => api.session.reloadContext({ sessionID: selected.id })).pipe(
        Effect.forkScoped({ startImmediately: true }),
      )
      yield* Deferred.await(closing)
      expect(yield* InstructionState.current(database.db, selected.id)).toEqual({})
      expect(reloading.pollUnsafe()).toBeUndefined()
      const other = yield* client.session.create({ location: selected.location })
      yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: other.id, delta: {} })
      yield* client.session.inspect({ sessionID: other.id })
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(reloading)).toEqual({ type: "interrupted_complete" })
      expect(yield* InstructionState.current(database.db, selected.id)).toBeUndefined()
      expect(yield* InstructionState.current(database.db, other.id)).toEqual({})
      expect((yield* client.session.inspect({ sessionID: selected.id })).control.control).toBe("none")
      yield* client.session.prompt({ sessionID: selected.id, text: "after confirmed reload", resume: false })
    }),
)
