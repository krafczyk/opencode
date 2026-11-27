import { expect } from "bun:test"
import { Context, Deferred, Effect, Fiber, Layer, RcMap } from "effect"
import { HttpEffect, HttpRouter, HttpServer, HttpServerRequest } from "effect/http"
import { TestLLM } from "../../ai/src/testing"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Session } from "@opencode/core/session"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { LocationWatcher } from "@opencode/core/filesystem/location-watcher"
import { Plugin } from "@opencode/core/plugin"
import { Form } from "@opencode/core/form"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { Database } from "@opencode/core/database/database"
import { AbsolutePath } from "@opencode/schema/schema"
import { OpenCode } from "@opencode/client/promise"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

const setup = (password?: string, failBoot = false, close = Effect.void) =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const directory = AbsolutePath.make(tmp.path)
    const sentinel = TestLLM.testLayer({})
    let builds = 0
    let disposals = 0
    const context = yield* Layer.build(
      Layer.merge(
        sentinel,
        createRoutes(
          {
            password,
            database: { path: ":memory:" },
            models: { fetch: false },
            config: { project: false, content: "{}" },
            fs: { filewatcher: false },
          },
          () => [],
          [
            Global.node.replace(tempGlobalLayer),
            LayerNodePlatform.llmClient.replace(sentinel),
            LocationWatcher.node.replace(
              LocationWatcher.node.mapLayer((layer) =>
                layer.pipe(
                  Layer.tap(() =>
                    Effect.gen(function* () {
                      const build = ++builds
                      yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                          disposals++
                        }).pipe(Effect.andThen(build === 1 ? close : Effect.void)),
                      )
                      if (failBoot) return yield* Effect.die("U35 actual HTTP bootstrap failure")
                    }),
                  ),
                ),
              ),
            ),
          ],
        ).pipe(Layer.provide(HttpServer.layerServices)),
      ),
    )
    const sessions = Context.get(context, Session.Service)
    const selected = yield* sessions.create({ location: { directory }, title: "U35 HTTP" })
    const locations = Context.get(context, LocationServiceMap.Service)
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const headers = {
      "content-type": "application/json",
      ...(password ? { authorization: `Basic ${btoa(`opencode:${password}`)}` } : {}),
    }
    const request = (body: unknown = { sessionID: selected.id }, target = directory, auth = true) =>
      Effect.promise(() =>
        handler(
          new Request(
            `http://opencode.local/api/location/reload-selected?${new URLSearchParams({ "location[directory]": target })}`,
            {
              method: "POST",
              headers: auth ? headers : { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
          ),
        ),
      )
    return {
      selected,
      sessions,
      locations,
      handler,
      headers,
      directory,
      request,
      read: Context.get(context, HttpRouter.HttpRouter)
        .asHttpEffect()
        .pipe(
          Effect.provide(context),
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(
              new Request(
                `http://opencode.local/api/location?${new URLSearchParams({ "location[directory]": directory })}`,
                {
                  headers,
                },
              ),
            ),
          ),
          Effect.scoped,
        ),
      llm: Context.get(context, TestLLM.Test),
      db: Context.get(context, Database.Service).db,
      counts: () => ({ builds, disposals }),
    }
  })

it.effect("U35 ordinary HTTP and context reads cannot construct before old closure or readiness", () =>
  Effect.gen(function* () {
    const entering = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      const f = yield* setup(
        "u35-synthetic",
        false,
        Deferred.succeed(entering, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      const first = yield* f.locations.contextEffect(f.selected.location)
      yield* Context.get(first, Plugin.Service).awaitActivation
      const changing = yield* f.request().pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entering)
      expect(yield* RcMap.has(f.locations.rcMap, LocationServiceMap.canonical(f.selected.location))).toBe(false)
      const reading = yield* f.read.pipe(Effect.forkScoped({ startImmediately: true }))
      expect(yield* RcMap.has(f.locations.rcMap, LocationServiceMap.canonical(f.selected.location))).toBe(false)
      const context = yield* f.locations
        .contextEffect(f.selected.location)
        .pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }))
      // RcMap inserts synchronously, before the asynchronous native graph build.
      expect(yield* RcMap.has(f.locations.rcMap, LocationServiceMap.canonical(f.selected.location))).toBe(false)
      expect(reading.pollUnsafe()).toBeUndefined()
      expect(context.pollUnsafe()).toBeUndefined()
      const cancelled = yield* f.read.pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Fiber.interrupt(cancelled)
      expect(cancelled.pollUnsafe()?._tag).toBe("Failure")
      expect(f.counts()).toEqual({ builds: 1, disposals: 1 })
      yield* Deferred.succeed(release, undefined)
      const response = yield* Fiber.join(changing)
      expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "completed" } })
      expect((yield* Fiber.join(reading)).status).toBe(200)
      expect(yield* Fiber.join(context)).not.toBe(first)
      expect(f.counts()).toEqual({ builds: 2, disposals: 1 })
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }),
)

for (const password of ["u35-synthetic", undefined])
  it.live(
    `U35 HTTP ${password ? "authenticated" : "optional-auth"} exact reload preserves history and shared routes`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup(password)
        if (password) {
          expect((yield* f.request(undefined, f.directory, false)).status).toBe(401)
          expect(f.counts()).toEqual({ builds: 0, disposals: 0 })
        }
        const first = yield* f.locations.contextEffect(f.selected.location)
        const before = yield* f.sessions.get(f.selected.id)
        const history = yield* f.sessions.messages({ sessionID: f.selected.id })
        const response = yield* f.request()
        expect(response.status).toBe(200)
        expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "completed" } })
        expect(f.counts()).toEqual({ builds: 2, disposals: 1 })
        expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(true)
        const replacement = yield* f.locations.contextEffect(f.selected.location)
        yield* Context.get(replacement, Plugin.Service).awaitActivation
        expect(replacement).not.toBe(first)
        expect(yield* f.sessions.get(f.selected.id)).toEqual(before)
        expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
        const get = yield* Effect.promise(() =>
          f.handler(new Request(`http://opencode.local/api/session/${f.selected.id}`, { headers: f.headers })),
        )
        expect(get.status).toBe(200)
        yield* MkChadAdmission.make(f.db).work({ sessionID: f.selected.id }, Effect.void)
        expect(yield* f.llm.requests()).toEqual([])
      }),
  )

it.live("U35 native global Form creation refuses during actual old-owner closure", () =>
  Effect.gen(function* () {
    const entering = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      const f = yield* setup(
        "u35-synthetic",
        false,
        Deferred.succeed(entering, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      yield* f.locations.contextEffect(f.selected.location)
      const changing = yield* f.request().pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entering)
      const created = yield* Effect.promise(() =>
        f.handler(
          new Request(
            `http://opencode.local/api/session/global/form?${new URLSearchParams({ "location[directory]": f.directory })}`,
            {
              method: "POST",
              headers: f.headers,
              body: JSON.stringify({
                id: "frm_u35_late_global",
                title: "late global",
                fields: [{ type: "string", key: "answer", title: "Answer" }],
              }),
            },
          ),
        ),
      )
      expect(created.status).toBe(400)
      expect(yield* Effect.promise(() => created.json())).toMatchObject({ kind: "control_in_progress" })
      expect(f.counts()).toEqual({ builds: 1, disposals: 1 })
      yield* Deferred.succeed(release, undefined)
      const completed = yield* Fiber.join(changing)
      expect(yield* Effect.promise(() => completed.json())).toEqual({ data: { type: "completed" } })
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }),
)

it.live("U35 stale request-selected context refuses before boot, with native missing/decode responses", () =>
  Effect.gen(function* () {
    const f = yield* setup("u35-synthetic")
    const response = yield* f.request(undefined, AbsolutePath.make(`${f.directory}/wrong`))
    expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "refused", reason: "stale_context" } })
    expect(f.counts()).toEqual({ builds: 0, disposals: 0 })
    expect((yield* f.request({ sessionID: "ses_u35_missing" })).status).toBe(404)
    const malformed = yield* Effect.promise(() =>
      f.handler(
        new Request("http://opencode.local/api/location/reload-selected", {
          method: "POST",
          headers: f.headers,
          body: "{",
        }),
      ),
    )
    expect(malformed.status).toBe(400)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.live("U35 HTTP native Form blocker remains replyable, then cold/ready completion restores admission", () =>
  Effect.gen(function* () {
    const f = yield* setup("u35-synthetic")
    const first = yield* f.locations.contextEffect(f.selected.location)
    const forms = Context.get(first, Form.Service)
    yield* forms.create({
      id: Form.ID.make("frm_u35_http"),
      sessionID: f.selected.id,
      title: "private",
      fields: [{ type: "string", key: "answer", title: "private" }],
    })
    const blocked = yield* f.request()
    expect(yield* Effect.promise(() => blocked.json())).toEqual({ data: { type: "refused", reason: "blocked" } })
    expect(f.counts()).toEqual({ builds: 1, disposals: 0 })
    const reply = yield* Effect.promise(() =>
      f.handler(
        new Request(`http://opencode.local/api/session/${f.selected.id}/form/frm_u35_http/reply`, {
          method: "POST",
          headers: f.headers,
          body: JSON.stringify({ answer: { answer: "kept" } }),
        }),
      ),
    )
    expect(reply.status).toBe(204)
    expect((yield* forms.state(Form.ID.make("frm_u35_http"))).status).toBe("answered")
    const completed = yield* f.request()
    expect(yield* Effect.promise(() => completed.json())).toEqual({ data: { type: "completed" } })
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.live("U35 HTTP reports actual bootstrap failure and restores admission", () =>
  Effect.gen(function* () {
    const f = yield* setup("u35-synthetic", true)
    const response = yield* f.request()
    expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "recovery_failed" } })
    yield* MkChadAdmission.make(f.db).work({ sessionID: f.selected.id }, Effect.void)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

for (const loss of ["before-dispatch", "after-completion"] as const)
  it.live(`U35 generated client ${loss} loss dispatches at most once and exact reads never retry reload`, () =>
    Effect.gen(function* () {
      const f = yield* setup("u35-synthetic")
      let mutations = 0
      const client = OpenCode.make({
        baseUrl: "http://opencode.local",
        headers: f.headers,
        fetch: Object.assign(
          async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init)
            if (request.method !== "POST") return f.handler(request)
            mutations++
            if (loss === "after-completion") {
              const response = await f.handler(request)
              expect(response.status).toBe(200)
              await response.arrayBuffer()
            }
            throw new Error(`U35 simulated ${loss} response loss`)
          },
          { preconnect: () => undefined },
        ),
      })
      const failed = yield* Effect.promise(() =>
        client.location.reloadSelected({ sessionID: f.selected.id, location: { directory: f.directory } }).then(
          () => undefined,
          (error: unknown) => error,
        ),
      )
      expect(failed).toBeDefined()
      expect(mutations).toBe(1)
      expect(f.counts().builds).toBe(loss === "after-completion" ? 1 : 0)
      expect((yield* Effect.promise(() => client.session.get({ sessionID: f.selected.id }))).id).toBe(f.selected.id)
      expect((yield* Effect.promise(() => client.session.inspect({ sessionID: f.selected.id }))).control.control).toBe(
        "none",
      )
      expect(mutations).toBe(1)
      expect(f.counts().builds).toBe(loss === "after-completion" ? 1 : 0)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )
