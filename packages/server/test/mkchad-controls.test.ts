import { expect, test } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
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
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { LocationWatcher } from "@opencode/core/filesystem/location-watcher"
import { createRoutes } from "../src/routes"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { it } from "../../core/test/lib/effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { startServer } from "./fixture/server"
import { mkdir } from "node:fs/promises"
import { initRepo, git } from "../../core/test/fixture/git"

it.live("selected Location reload restores the released route without booting stale request context", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const server = yield* startServer(dir.path)
    const created = yield* Effect.promise(() =>
      fetch(`${server.base}/api/session`, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ location: { directory: dir.path } }),
      }),
    )
    const selected = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.toEncoded(Session.Info) }))(
      yield* Effect.promise(() => created.json()),
    ).data
    const route = `${server.base}/api/location/reload-selected?location%5Bdirectory%5D=${encodeURIComponent(dir.path)}`
    const response = yield* Effect.promise(() =>
      fetch(route, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ sessionID: selected.id }),
      }),
    )
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "completed" } })
    expect(
      (yield* Effect.promise(() =>
        fetch(route, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionID: selected.id }),
        }),
      )).status,
    ).toBe(401)
    expect(
      (yield* Effect.promise(() =>
        fetch(route, {
          method: "POST",
          headers: { ...server.headers, "content-type": "application/json" },
          body: "{}",
        }),
      )).status,
    ).toBe(400)
    expect(
      (yield* Effect.promise(() =>
        fetch(route, {
          method: "POST",
          headers: { ...server.headers, "content-type": "application/json" },
          body: JSON.stringify({ sessionID: "ses_missing" }),
        }),
      )).status,
    ).toBe(404)
    const stale = yield* Effect.promise(() =>
      fetch(
        `${server.base}/api/location/reload-selected?location%5Bdirectory%5D=${encodeURIComponent(`${dir.path}/missing-context`)}`,
        {
          method: "POST",
          headers: { ...server.headers, "content-type": "application/json" },
          body: JSON.stringify({ sessionID: selected.id }),
        },
      ),
    )
    expect(yield* Effect.promise(() => stale.json())).toEqual({ data: { type: "refused", reason: "stale_context" } })
  }),
)

it.live(
  "both generated clients observe actual exact-Location replacement; lost HTTP response never retries or reopens an unresolved owner",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const other = yield* tmpdirScoped()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let heldOwner: LocationWatcher.Interface | undefined
      let opened = 0
      let closed = 0
      const context = yield* Layer.build(
        createRoutes(
          {
            password: "u13-fixture",
            database: { path: ":memory:" },
            models: { fetch: false },
            fs: { filewatcher: false },
          },
          () => [],
          [
            Global.node.replace(tempGlobalLayer),
            LocationWatcher.node.replace(
              LocationWatcher.node.mapLayer((layer) =>
                layer.pipe(
                  Layer.tap((context) =>
                    Effect.gen(function* () {
                      const watcher = Context.get(context, LocationWatcher.Service)
                      opened++
                      yield* Effect.addFinalizer(() =>
                        Effect.gen(function* () {
                          if (watcher === heldOwner) {
                            yield* Deferred.succeed(closing, undefined)
                            yield* Deferred.await(release)
                          }
                          closed++
                        }),
                      )
                    }),
                  ),
                ),
              ),
            ),
          ],
        ).pipe(Layer.provideMerge(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 }))),
      )
      yield* Effect.gen(function* () {
        const server = Context.get(context, HttpServer.HttpServer)
        yield* server
          .serve(Context.get(context, HttpRouter.HttpRouter).asHttpEffect())
          .pipe(Effect.provideContext(context))
        const baseUrl = HttpServer.formatAddress(server.address)
        const headers = { authorization: `Basic ${btoa("opencode:u13-fixture")}` }
        const promise = OpenCode.make({ baseUrl, headers })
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
        const sibling = yield* client.session.create({ location: { directory: AbsolutePath.make(other.path) } })
        const locations = Context.get(context, LocationServiceMap.Service)
        const first = yield* locations.contextEffect(selected.location)
        const siblingOwner = yield* locations.contextEffect(sibling.location)
        expect(opened).toBe(2)
        const input = { sessionID: selected.id, location: { directory: dir.path } }
        expect(
          yield* client.location.reloadSelected({ ...input, location: { directory: `${dir.path}/missing` } }),
        ).toEqual({ type: "refused", reason: "stale_context" })
        expect(opened).toBe(2)
        expect(closed).toBe(0)
        expect(yield* client.location.reloadSelected(input)).toEqual({ type: "completed" })
        expect(closed).toBe(1)
        expect(opened).toBe(3)
        expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(true)
        expect(yield* Effect.promise(() => promise.location.reloadSelected(input))).toEqual({ type: "completed" })
        expect(closed).toBe(2)
        expect(opened).toBe(4)
        const current = yield* locations.contextEffect(selected.location)
        heldOwner = Context.get(current, LocationWatcher.Service)
        const abort = new AbortController()
        const lost = yield* Effect.tryPromise(() =>
          fetch(`${baseUrl}/api/location/reload-selected?location%5Bdirectory%5D=${encodeURIComponent(dir.path)}`, {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ sessionID: selected.id }),
            signal: abort.signal,
          }),
        ).pipe(Effect.exit, Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(closing)
        abort.abort()
        expect(Exit.isFailure(yield* Fiber.join(lost))).toBe(true)
        const admission = MkChadAdmission.make(Context.get(context, Database.Service).db)
        expect((yield* admission.observe(selected.id, selected.location)).control).toBe("session")
        expect(yield* client.location.reloadSelected(input)).toEqual({ type: "refused", reason: "control_in_progress" })
        expect(yield* locations.contextEffect(sibling.location)).toBe(siblingOwner)
        const reopened = yield* admission
          .whenOpen({ sessionID: selected.id })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(reopened)
        expect(opened).toBe(5)
        expect(closed).toBe(3)
        expect(Context.get(current, LocationLifecycle.Service).isClosed()).toBe(true)
        const replacement = yield* locations.contextEffect(selected.location)
        expect(replacement).not.toBe(current)
        expect(Context.get(replacement, LocationLifecycle.Service).isClosed()).toBe(false)
        expect(yield* client.session.get({ sessionID: selected.id })).toEqual(selected)
        expect((yield* client.session.inspect({ sessionID: selected.id })).control.control).toBe("none")
        yield* client.session.prompt({
          sessionID: selected.id,
          text: "after exact target reconciliation",
          resume: false,
        })
        expect(opened).toBe(5)
        expect(yield* locations.contextEffect(sibling.location)).toBe(siblingOwner)
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
)

it.live("directory control commits existing same-project placement and refuses a stale delayed source", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const destination = AbsolutePath.make(`${dir.path}/nested`)
    yield* Effect.promise(async () => {
      await initRepo(dir.path)
      await git(dir.path, "remote", "add", "origin", "https://example.test/u12/project.git")
      await mkdir(destination)
    })
    const server = yield* startServer(dir.path)
    const request = (route: string, body?: unknown) =>
      Effect.promise(() =>
        fetch(`${server.base}${route}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { ...server.headers, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
    const created = yield* request("/api/session", { location: { directory: dir.path } })
    const session = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.toEncoded(Session.Info) }))(
      yield* Effect.promise(() => created.json()),
    ).data
    const input = { expectedSource: dir.path, destination }
    for (const invalid of [{ destination }, { ...input, destination: 1 }])
      expect((yield* request(`/api/session/${session.id}/directory`, invalid)).status).toBe(400)
    const response = yield* request(`/api/session/${session.id}/directory`, input)
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      data: {
        type: "completed",
        session: { id: session.id, projectID: session.projectID, location: { directory: destination } },
      },
    })
    expect(
      yield* request(`/api/session/${session.id}/directory`, input).pipe(
        Effect.flatMap((response) => Effect.promise(() => response.json())),
      ),
    ).toEqual({ data: { type: "refused", reason: "stale_source" } })
    const observed = yield* request(`/api/session/${session.id}/inspect`)
    expect(yield* Effect.promise(() => observed.json())).toMatchObject({
      data: {
        session: { id: session.id, location: { directory: destination } },
        control: { control: "none", claims: 0 },
      },
    })
  }),
)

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
      MkChadControls.ChangeDirectoryInput,
      MkChadControls.DirectoryRefusal,
      MkChadControls.ChangeDirectoryResult,
      MkChadControls.ReloadLocationInput,
      MkChadControls.ReloadLocationResult,
    ].map((item) => item.ast.annotations?.identifier),
  ).toEqual([
    "MkChadControls.Classification",
    "MkChadControls.Control",
    "MkChadControls.Inspection",
    "MkChadControls.ReloadContextInput",
    "MkChadControls.ReloadContextResult",
    "MkChadControls.ChangeDirectoryInput",
    "MkChadControls.DirectoryRefusal",
    "MkChadControls.ChangeDirectoryResult",
    "MkChadControls.ReloadLocationInput",
    "MkChadControls.ReloadLocationResult",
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
      expect(response.status).toBe(400)
      const conflict = yield* Effect.promise(() => response.json())
      expect(conflict).toEqual({
        _tag: "InvalidRequestError",
        kind: "control_in_progress",
        message: "MkChad session control in progress",
      })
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

      const destination = AbsolutePath.make(`${dir.path}/directory-target`)
      yield* Effect.promise(async () => {
        await initRepo(dir.path)
        await git(dir.path, "remote", "add", "origin", "https://example.test/u12/http.git")
        await mkdir(destination)
      })
      const target = yield* client.session.create({ location: { directory: AbsolutePath.make(dir.path) } })
      const input = { sessionID: target.id, expectedSource: target.location.directory, destination }
      const destinationEntered = yield* Deferred.make<void>()
      const held = yield* controls
        .withLocation(
          { directory: destination },
          Deferred.succeed(destinationEntered, undefined).pipe(Effect.andThen(Effect.never)),
        )
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(destinationEntered)
      expect(yield* client.session.changeDirectory(input)).toEqual({ type: "refused", reason: "blocked" })
      yield* Fiber.interrupt(held)
      yield* database.db
        .run(
          "CREATE TRIGGER u12_http_fail BEFORE INSERT ON worktree BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END",
        )
        .pipe(Effect.orDie)
      expect(yield* client.session.changeDirectory(input)).toEqual({ type: "precommit_failed" })
      expect(yield* client.session.get({ sessionID: target.id })).toMatchObject({ location: target.location })
      expect((yield* client.session.inspect({ sessionID: target.id })).control.control).toBe("none")
      yield* database.db.run("DROP TRIGGER u12_http_fail").pipe(Effect.orDie)
      const completed = yield* Effect.promise(() => api.session.changeDirectory(input))
      expect(completed).toMatchObject({
        type: "completed",
        session: { id: target.id, projectID: target.projectID, location: { directory: destination } },
      })
      expect(yield* client.session.changeDirectory({ ...input, expectedSource: destination })).toMatchObject({
        type: "noop",
      })
      expect((yield* client.session.inspect({ sessionID: target.id })).control.control).toBe("none")
      expect(
        (yield* Effect.promise(() =>
          fetch(`${baseUrl}/api/session/${target.id}/directory`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
          }),
        )).status,
      ).toBe(401)
      expect(
        (yield* Effect.promise(() =>
          fetch(`${baseUrl}/api/session/ses_missing/directory`, {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify(input),
          }),
        )).status,
      ).toBe(404)

      // Hold native postcommit notification while the actual HTTP caller disconnects.
      // Exact reads reconcile the original target, without sending another mutation.
      const lost = yield* client.session.create({ location: { directory: AbsolutePath.make(dir.path) } })
      const notifying = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(finish, undefined))
      let moves = 0
      const unsubscribe = yield* bus.listen((event) =>
        !Schema.is(SessionEvent.Moved)(event) || event.data.sessionID !== lost.id
          ? Effect.void
          : Effect.sync(() => {
              moves++
            }).pipe(Effect.andThen(Deferred.succeed(notifying, undefined)), Effect.andThen(Deferred.await(finish))),
      )
      const abort = new AbortController()
      const lostResponse = yield* Effect.tryPromise(() =>
        fetch(`${baseUrl}/api/session/${lost.id}/directory`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({ expectedSource: lost.location.directory, destination }),
        }),
      ).pipe(Effect.exit, Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(notifying)
      abort.abort()
      expect(Exit.isFailure(yield* Fiber.join(lostResponse))).toBe(true)
      const reconciled = yield* client.session.get({ sessionID: lost.id })
      expect(reconciled).toMatchObject({ id: lost.id, projectID: lost.projectID, location: { directory: destination } })
      expect((yield* client.session.inspect({ sessionID: lost.id })).control.control).toBe("none")
      expect(moves).toBe(1)
      yield* Deferred.succeed(finish, undefined)
      yield* unsubscribe
    }),
)
