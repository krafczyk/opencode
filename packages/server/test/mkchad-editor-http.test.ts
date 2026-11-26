import { expect } from "bun:test"
import { Session } from "@opencode/core/session"
import { AbsolutePath } from "@opencode/schema/schema"
import { OpenCode } from "@opencode/client"
import { Context, Deferred, Effect, Fiber, Layer } from "effect"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Plugin } from "@opencode/core/plugin"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

it.live("native authenticated HTTP binds launch, location and Session without prompt admission", () =>
  Effect.gen(function* () {
    const directory = yield* tmpdirScoped()
    const foreign = yield* tmpdirScoped()
    const context = yield* Layer.build(
      createRoutes({
        password: "synthetic-editor-only",
        database: { path: ":memory:" },
        models: { fetch: false },
        config: { directory: directory.path, project: false, content: "{}" },
        fs: { filewatcher: false },
      }).pipe(Layer.provide(HttpServer.layerServices)),
    )
    const sessions = Context.get(context, Session.Service)
    const session = yield* sessions.create({
      title: "Editor fixture",
      location: { directory: AbsolutePath.make(directory.path) },
    })
    const other = yield* sessions.create({
      title: "Other fixture",
      location: { directory: AbsolutePath.make(foreign.path) },
    })
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      headers: { authorization: `Basic ${btoa("opencode:synthetic-editor-only")}` },
      fetch: Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) =>
          handler(input instanceof Request ? input : new Request(input, init)),
        { preconnect: () => {} },
      ),
    })
    const location = { directory: directory.path }
    const registration = {
      clientID: "native-client",
      tabID: "native-tab",
      generation: 1,
      launchID: "native-launch",
      sessionID: session.id,
    }
    const anonymous = yield* Effect.promise(() =>
      handler(
        new Request(
          `http://opencode.local/api/mkchad/editor/register?location[directory]=${encodeURIComponent(directory.path)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ registration }),
          },
        ),
      ),
    )
    expect(anonymous.status).toBe(401)
    const ready = yield* Effect.promise(() => api.mkchadEditor.register({ registration, location }))
    expect(ready.state).toBe("ready")
    if (ready.state !== "ready") return yield* Effect.die("missing registration")
    expect(yield* Effect.promise(() => api.mkchadEditor.resolve({ launchID: "native-launch", location }))).toEqual(
      ready,
    )
    expect(
      yield* Effect.promise(() => api.mkchadEditor.resolve({ launchID: "native-launch", location: other.location })),
    ).toEqual({ state: "target-required" })
    expect(
      yield* Effect.promise(() =>
        api.mkchadEditor.register({
          registration: { ...registration, clientID: "foreign", tabID: "foreign", sessionID: other.id },
          location,
        }),
      ),
    ).toEqual({ state: "refused" })
    const invocation = {
      id: "native-append",
      target: ready.target,
      action: { type: "append" as const, text: "editor draft" },
      ttlMs: 5000,
      location,
    }
    expect(yield* Effect.promise(() => api.mkchadEditor.action(invocation))).toEqual({ state: "accepted" })
    const claimed = yield* Effect.promise(() => api.mkchadEditor.claim({ target: ready.target, location }))
    expect(claimed.actions.map((action) => action.action)).toEqual([invocation.action])
    expect((yield* Effect.promise(() => api.mkchadEditor.claim({ target: ready.target, location }))).actions).toEqual(
      [],
    )
    expect(
      yield* Effect.promise(() =>
        api.mkchadEditor.ack({ id: invocation.id, target: ready.target, state: "completed", location }),
      ),
    ).toEqual({ state: "completed" })
    expect(
      yield* Effect.promise(() => api.mkchadEditor.status({ id: invocation.id, target: ready.target, location })),
    ).toEqual({ state: "completed" })
    expect(yield* sessions.messages({ sessionID: session.id })).toEqual([])
    expect(
      yield* Effect.promise(() =>
        api.mkchadEditor.action({
          ...invocation,
          id: "cross-selection",
          action: { type: "selection", sessionID: other.id },
        }),
      ),
    ).toEqual({ state: "refused" })
    const malformed = yield* Effect.promise(() =>
      handler(
        new Request(
          `http://opencode.local/api/mkchad/editor/action?location[directory]=${encodeURIComponent(directory.path)}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Basic ${btoa("opencode:synthetic-editor-only")}`,
            },
            body: JSON.stringify({ ...invocation, action: { type: "broadcast" } }),
          },
        ),
      ),
    )
    expect(malformed.status).toBe(400)
    yield* Effect.promise(() => api.mkchadEditor.close({ target: ready.target, location }))
    expect(yield* Effect.promise(() => api.mkchadEditor.action({ ...invocation, id: "after-close" }))).toEqual({
      state: "stale",
    })
  }),
)

it.live("editor placement is fenced at native admission even with withheld move events", () =>
  Effect.gen(function* () {
    const source = yield* tmpdirScoped()
    const destination = yield* tmpdirScoped()
    const context = yield* Layer.build(
      createRoutes({
        password: "synthetic-editor-only",
        database: { path: ":memory:" },
        models: { fetch: false },
        config: { directory: source.path, project: false, content: "{}" },
        fs: { filewatcher: false },
      }).pipe(Layer.provide(HttpServer.layerServices)),
    )
    const sessions = Context.get(context, Session.Service)
    const session = yield* sessions.create({ location: { directory: AbsolutePath.make(source.path) } })
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const request = (operation: string, body: unknown) =>
      Effect.promise(() =>
        handler(
          new Request(`http://opencode.local/api/session/${session.id}/${operation}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Basic ${btoa("opencode:synthetic-editor-only")}`,
            },
            body: JSON.stringify(body),
          }),
        ),
      )
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      headers: { authorization: `Basic ${btoa("opencode:synthetic-editor-only")}` },
      fetch: Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) =>
          handler(input instanceof Request ? input : new Request(input, init)),
        { preconnect: () => {} },
      ),
    })
    const location = { directory: source.path }
    const ready = yield* Effect.promise(() =>
      api.mkchadEditor.register({
        location,
        registration: { clientID: "placement-client", tabID: "placement-tab", generation: 1, sessionID: session.id },
      }),
    )
    if (ready.state !== "ready") return yield* Effect.die("missing editor target")
    yield* Effect.promise(() =>
      api.mkchadEditor.action({
        location,
        target: ready.target,
        id: "before-move",
        action: { type: "submit" },
        ttlMs: 5000,
      }),
    )
    expect(
      (yield* Effect.promise(() => api.mkchadEditor.claim({ location, target: ready.target }))).actions,
    ).toHaveLength(1)
    // No event subscriber: the captured UI target deliberately remains at the source.
    yield* sessions.move({ sessionID: session.id, directory: AbsolutePath.make(destination.path) })
    yield* sessions.wait(session.id)
    const moved = yield* sessions.get(session.id)
    expect(moved.location.directory).toBe(AbsolutePath.make(destination.path))
    const expectedPlacement = { projectID: ready.target.projectID, directory: ready.target.location.directory }
    for (const [operation, body] of [
      ["prompt", { text: "private editor draft", resume: false }],
      ["command", { name: "not-invoked", text: "private command" }],
      ["shell", { command: "false" }],
      ["synthetic", { text: "private editor selection", resume: false }],
    ] as const) {
      expect((yield* request(operation, { ...body, expectedPlacement })).status).toBe(409)
    }
    expect(yield* sessions.inbox(session.id)).toEqual([])
    for (const mismatch of [
      { projectID: "wrong-project", directory: moved.location.directory },
      { projectID: moved.projectID, directory: source.path },
    ])
      expect(
        (yield* request("prompt", { text: "wrong target", resume: false, expectedPlacement: mismatch })).status,
      ).toBe(409)
    expect((yield* request("prompt", { text: "malformed", expectedPlacement: { directory: 17 } })).status).toBe(400)

    const locations = Context.get(context, LocationServiceMap.Service)
    const native = yield* locations.contextEffect(moved.location)
    yield* Context.get(native, Plugin.Service).awaitActivation
    const hooks = Context.get(native, PluginHooks.Service)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* hooks.register("session", "prompt", (event) =>
      event.prompt.text === "held preparation"
        ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
        : Effect.void,
    )
    const held = yield* request("prompt", {
      text: "held preparation",
      resume: false,
      expectedPlacement: { projectID: moved.projectID, directory: moved.location.directory },
    }).pipe(Effect.forkScoped)
    yield* Effect.gen(function* () {
      yield* Deferred.await(entered)
      yield* sessions.move({ sessionID: session.id, directory: AbsolutePath.make(source.path) })
      yield* sessions.wait(session.id)
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(held)).status).toBe(409)
      expect(yield* sessions.inbox(session.id)).toEqual([])
      expect((yield* request("prompt", { text: "ordinary native", resume: false })).status).toBe(200)
      expect((yield* sessions.inbox(session.id)).map((item) => item.type)).toEqual(["user"])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }),
)
