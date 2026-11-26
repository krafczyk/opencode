import { expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import { Context, Deferred, Effect, Fiber, Layer } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { llmClient } from "@opencode/core/effect/app-node-platform"
import { Form } from "@opencode/core/form"
import { Git } from "@opencode/core/git"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { AbsolutePath } from "@opencode/schema/schema"
import { Global } from "@opencode/util/global"
import { TestLLM } from "../../ai/src/testing"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { initRepo, git } from "../../core/test/fixture/git"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

const payload = (id: string) => ({
  id,
  title: "U20 form placement",
  fields: [{ type: "string", key: "answer", title: "Answer" }],
})
const json = (response: Response) => Effect.promise(() => response.json())

const setup = (gate?: {
  phase: "preflight" | "publication" | "placement" | "registration"
  entered: Deferred.Deferred<void>
  release: Deferred.Deferred<void>
}) =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const source = AbsolutePath.make(`${tmp.path}/source`)
    const destination = AbsolutePath.make(`${tmp.path}/destination/nested`)
    yield* Effect.promise(async () => {
      await mkdir(source)
      await mkdir(destination, { recursive: true })
      await initRepo(source)
      await git(source, "remote", "add", "origin", "git@github.com:owner/project.git")
      await initRepo(`${tmp.path}/destination`)
      await git(`${tmp.path}/destination`, "remote", "add", "origin", "https://github.com/owner/project.git")
    })
    const hold = gate
      ? Deferred.succeed(gate.entered, undefined).pipe(Effect.andThen(Deferred.await(gate.release)))
      : Effect.void
    const sentinel = TestLLM.testLayer({})
    const context = yield* Layer.build(
      Layer.merge(
        sentinel,
        createRoutes(
          {
            database: { path: ":memory:" },
            models: { fetch: false },
            config: { project: false, content: "{}" },
            fs: { filewatcher: false },
            events: { persist: true },
          },
          () => [],
          [
            Global.node.replace(tempGlobalLayer),
            llmClient.replace(sentinel),
            Session.node.replace(
              Session.node.mapLayer((layer) =>
                Layer.effect(
                  Session.Service,
                  Effect.gen(function* () {
                    const sessions = yield* Session.Service
                    return {
                      ...sessions,
                      get: (id) =>
                        (gate?.phase === "placement" ? hold : Effect.void).pipe(Effect.andThen(sessions.get(id))),
                    } satisfies Session.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
            Git.node.replace(
              Git.node.mapLayer((layer) =>
                Layer.effect(
                  Git.Service,
                  Effect.gen(function* () {
                    const service = yield* Git.Service
                    return {
                      ...service,
                      repo: {
                        ...service.repo,
                        discover: (directory) =>
                          (gate?.phase === "preflight" && directory === destination ? hold : Effect.void).pipe(
                            Effect.andThen(service.repo.discover(directory)),
                          ),
                      },
                    } satisfies Git.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
            Bus.node.replace(
              Bus.configured({ persist: true }).mapLayer((layer) =>
                Layer.effect(
                  Bus.Service,
                  Effect.gen(function* () {
                    const bus = yield* Bus.Service
                    return {
                      ...bus,
                      publish: (definition, data, options) =>
                        (gate?.phase === "publication" && definition.type === SessionEvent.Moved.type
                          ? hold
                          : Effect.void
                        ).pipe(Effect.andThen(bus.publish(definition, data, options))),
                    } satisfies Bus.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
            Form.node.replace(
              Form.node.mapLayer((layer) =>
                Layer.effect(
                  Form.Service,
                  Effect.gen(function* () {
                    const form = yield* Form.Service
                    return {
                      ...form,
                      create: (input) =>
                        (gate?.phase === "registration" && input.id === "frm_held" ? hold : Effect.void).pipe(
                          Effect.andThen(form.create(input)),
                        ),
                    } satisfies Form.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
          ],
        ).pipe(Layer.provide(HttpServer.layerServices)),
      ),
    )
    const sessions = Context.get(context, Session.Service)
    const selected = yield* sessions.create({ location: { directory: source }, title: "U20 form race" })
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const request = (
      route: string,
      body?: unknown,
      method = body === undefined ? "GET" : "POST",
      directory = tmp.path,
    ) =>
      Effect.promise(() => {
        const url = new URL(route, "http://opencode.local")
        url.searchParams.set("location[directory]", directory)
        return handler(
          new Request(url, {
            method,
            headers: { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        )
      })
    return {
      source,
      destination,
      selected,
      sessions,
      request,
      admission: MkChadAdmission.make(Context.get(context, Database.Service).db),
      llm: Context.get(context, TestLLM.Test),
      base: `/api/session/${selected.id}`,
    }
  })

for (const phase of ["preflight", "publication"] as const)
  it.live(`U20 HTTP form creation cannot strand an old-Location form during directory ${phase}`, () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const f = yield* setup({ phase, entered, release })
      // Boot the real original Form owner and settle it before the control inspects blockers.
      expect((yield* f.request(`${f.base}/form`, payload("frm_warm"))).status).toBe(200)
      expect((yield* f.request(`${f.base}/form/frm_warm`, undefined, "DELETE")).status).toBe(204)
      const changing = yield* f
        .request(`${f.base}/directory`, { expectedSource: f.source, destination: f.destination })
        .pipe(Effect.forkScoped)
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* Deferred.await(entered)
      expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.source)
      const created = yield* f.request(`${f.base}/form`, payload("frm_raced"))
      yield* Deferred.succeed(release, undefined)
      expect(yield* json(yield* Fiber.join(changing))).toMatchObject({
        data: { type: "completed", session: { location: { directory: f.destination } } },
      })
      const missing = yield* f.request(`${f.base}/form/frm_raced`)
      const inspected = yield* json(yield* f.request(`${f.base}/inspect`))
      expect({
        create: created.status,
        getAfterMove: missing.status,
        pendingFormsAcrossOwners: inspected.data.control.pendingInteractions.form,
      }).toEqual({ create: 400, getAfterMove: 404, pendingFormsAcrossOwners: 0 })
      expect(yield* json(created)).toEqual({
        _tag: "InvalidRequestError",
        kind: "control_in_progress",
        message: "MkChad session control in progress",
      })
      // The same request ID can now register in the fresh owner and settle via native HTTP.
      expect((yield* f.request(`${f.base}/form`, payload("frm_raced"))).status).toBe(200)
      expect(yield* json(yield* f.request(`${f.base}/form/frm_raced`))).toMatchObject({
        data: { id: "frm_raced", state: { status: "pending" } },
      })
      expect((yield* f.request(`${f.base}/form/frm_raced`, undefined, "DELETE")).status).toBe(204)
      expect(
        yield* json(
          yield* f.request(`${f.base}/directory`, {
            expectedSource: f.destination,
            destination: f.source,
          }),
        ),
      ).toMatchObject({ data: { type: "completed" } })
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

for (const scope of ["session", "location"] as const)
  it.live(`U20 HTTP form admission honors ${scope} fences while reads/reply/cancel and global forms settle`, () =>
    Effect.gen(function* () {
      const f = yield* setup()
      for (const id of ["frm_reply", "frm_cancel"])
        expect((yield* f.request(`${f.base}/form`, payload(id))).status).toBe(200)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const hold = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
      const held = yield* (
        scope === "session"
          ? f.admission.withSession(f.selected.id, hold)
          : f.admission.withLocation(f.selected.location, hold)
      ).pipe(Effect.forkScoped)
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* Deferred.await(entered)
      const refused = yield* f.request(`${f.base}/form`, payload("frm_refused"))
      expect(refused.status).toBe(400)
      expect(yield* json(refused)).toEqual({
        _tag: "InvalidRequestError",
        kind: "control_in_progress",
        message: `MkChad ${scope} control in progress`,
      })
      expect((yield* json(yield* f.request(`${f.base}/form`))).data).toHaveLength(2)
      expect((yield* f.request(`${f.base}/form/frm_reply`)).status).toBe(200)
      expect((yield* f.request(`${f.base}/form/frm_reply/reply`, { answer: { answer: "settled" } })).status).toBe(204)
      expect((yield* f.request(`${f.base}/form/frm_cancel`, undefined, "DELETE")).status).toBe(204)
      expect((yield* json(yield* f.request(`${f.base}/form`))).data).toEqual([])
      // Native MCP's global sentinel still selects the requested Location, even under its fence.
      const global = "/api/session/global/form"
      expect((yield* f.request(global, payload("frm_global"), "POST", f.source)).status).toBe(200)
      expect((yield* f.request(`${global}/frm_global`, undefined, "GET", f.source)).status).toBe(200)
      expect((yield* f.request(`${global}/frm_global`, undefined, "DELETE", f.source)).status).toBe(204)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(held)
      expect((yield* f.request(`${f.base}/form`, payload("frm_refused"))).status).toBe(200)
      expect((yield* f.request(`${f.base}/form/frm_refused`, undefined, "DELETE")).status).toBe(204)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

for (const phase of ["placement", "registration"] as const)
  it.live(`U20 HTTP form admission holds a claim at native ${phase}`, () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const f = yield* setup({ phase, entered, release })
      const creating = yield* f.request(`${f.base}/form`, payload("frm_held")).pipe(Effect.forkScoped)
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* Deferred.await(entered)
      const during = yield* f.admission.observe(f.selected.id, f.selected.location)
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(creating)).status).toBe(200)
      expect(during).toEqual({ control: "none", claims: 1 })
      expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
      const input = { expectedSource: f.source, destination: f.destination }
      expect(yield* json(yield* f.request(`${f.base}/directory`, input))).toEqual({
        data: { type: "refused", reason: "blocked" },
      })
      expect((yield* f.request(`${f.base}/form/frm_held`, undefined, "DELETE")).status).toBe(204)
      expect(yield* json(yield* f.request(`${f.base}/directory`, input))).toMatchObject({ data: { type: "completed" } })
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )
