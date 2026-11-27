import { expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import { Context, Effect, Layer } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { TestLLM } from "../../ai/src/testing"
import { llmClient } from "@opencode/core/effect/app-node-platform"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { WorktreeTable } from "@opencode/core/worktree/sql"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { Tool } from "@opencode/core/tool"
import { Form } from "@opencode/core/form"
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { EventTable } from "@opencode/core/event/sql"
import { AbsolutePath } from "@opencode/schema/schema"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { initRepo, git } from "../../core/test/fixture/git"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"
import { OpenCode } from "@opencode/client/promise"
import { executeTool, toolIdentity } from "../../core/test/lib/tool"
import { SessionEvent } from "@opencode/core/session/event"
import { InstructionState } from "@opencode/core/session/instruction-state"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { Job } from "@opencode/core/job"

const setup = (password?: string, persist = true) =>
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
    const sentinel = TestLLM.testLayer({})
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
            events: { persist },
          },
          () => [],
          [Global.node.replace(tempGlobalLayer), llmClient.replace(sentinel)],
        ).pipe(Layer.provide(HttpServer.layerServices)),
      ),
    )
    const sessions = Context.get(context, Session.Service)
    const selected = yield* sessions.create({ location: { directory: source }, title: "U20 HTTP" })
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const request = (route: string, body?: unknown, auth = true) =>
      Effect.promise(() => {
        const url = new URL(route, "http://opencode.local")
        // Request context deliberately selects a different directory. The control owns durable ID/source.
        url.searchParams.set("location[directory]", tmp.path)
        return handler(
          new Request(url, {
            method: body === undefined ? "GET" : "POST",
            headers: {
              "content-type": "application/json",
              ...(auth && password ? { authorization: `Basic ${btoa(`opencode:${password}`)}` } : {}),
            },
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
      handler,
      db: Context.get(context, Database.Service).db,
      locations: Context.get(context, LocationServiceMap.Service),
      bus: Context.get(context, Bus.Service),
      llm: Context.get(context, TestLLM.Test),
      jobs: Context.get(context, Job.Service),
      base: `/api/session/${selected.id}`,
    }
  })

it.live("U20 HTTP preserves an occupied incompatible markerless destination and its native Form routing", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const root = AbsolutePath.make(`${f.source}-occupied`)
    const destination = AbsolutePath.make(`${root}/nested`)
    yield* Effect.promise(() => mkdir(destination, { recursive: true }))
    const unrelated = yield* f.sessions.create({ location: { directory: destination }, title: "native owner" })
    expect(unrelated.projectID).not.toBe(f.selected.projectID)
    yield* f.sessions.synthetic({ sessionID: unrelated.id, text: "native history", resume: false })
    yield* SessionInbox.promote(f.db, f.bus, unrelated.id, "input")
    const preserved = yield* f.sessions.get(unrelated.id)
    const history = yield* f.sessions.context(unrelated.id)
    const owner = yield* f.locations.contextEffect(unrelated.location).pipe(Effect.scoped)
    const forms = Context.get(owner, Form.Service)
    const lifecycle = Context.get(owner, LocationLifecycle.Service)
    const base = `/api/session/${unrelated.id}`
    const created = yield* f.request(`${base}/form`, {
      id: "frm_native_destination",
      title: "native pending interaction",
      fields: [{ type: "string", key: "answer", title: "Answer" }],
    })
    expect(created.status).toBe(200)
    expect(yield* forms.state(Form.ID.make("frm_native_destination"))).toEqual({ status: "pending" })
    // Register only after the unrelated native Session and idle cached Form owner exist.
    yield* f.db
      .insert(WorktreeTable)
      .values({ project_id: f.selected.projectID, directory: root })
      .run()
      .pipe(Effect.orDie)
    const before = yield* f.request(`${base}/inspect`)
    expect(yield* Effect.promise(() => before.json())).toMatchObject({
      data: { control: { activity: "idle", pendingInteractions: { form: 1 } } },
    })
    const response = yield* f.request(`${f.base}/directory`, { expectedSource: f.source, destination })
    const result = yield* Effect.promise(() => response.json())
    const get = yield* f.request(`${base}/form/frm_native_destination`)
    const inspection = yield* f.request(`${base}/inspect`)
    const inspected = yield* Effect.promise(() => inspection.json())
    const next = yield* f.locations.contextEffect(unrelated.location).pipe(Effect.scoped)
    console.log(
      "U20 occupied destination witness",
      JSON.stringify({
        destination,
        originalProject: unrelated.projectID,
        selectedProject: f.selected.projectID,
        result,
        ownerClosed: lifecycle.isClosed(),
        formState: yield* forms.state(Form.ID.make("frm_native_destination")),
        nativeGetStatus: get.status,
        inspected,
        routedProject: Context.get(next, Location.Service).project.id,
      }),
    )
    expect(yield* f.sessions.get(unrelated.id)).toEqual(preserved)
    expect(yield* f.sessions.context(unrelated.id)).toEqual(history)
    expect(lifecycle.isClosed()).toBe(false)
    expect(Context.get(next, Form.Service)).toBe(forms)
    expect(Context.get(next, Location.Service).project.id).toBe(unrelated.projectID)
    expect(get.status).toBe(200)
    expect(inspected).toMatchObject({ data: { control: { pendingInteractions: { form: 1 } } } })
    expect(result).toEqual({ data: { type: "refused", reason: "blocked" } })
    expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.source)
    const reply = yield* f.request(`${base}/form/frm_native_destination/reply`, { answer: { answer: "retained" } })
    expect(reply.status).toBe(204)
    expect(yield* forms.state(Form.ID.make("frm_native_destination"))).toEqual({
      status: "answered",
      answer: { answer: "retained" },
    })
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.live(
  "U20 HTTP markerless registered completion binds the runtime Project without event archival or provider work",
  () =>
    Effect.gen(function* () {
      const f = yield* setup("u20-synthetic", false)
      const root = AbsolutePath.make(`${f.source}-plain`)
      const destination = AbsolutePath.make(`${root}/nested`)
      yield* Effect.promise(() => mkdir(destination, { recursive: true }))
      yield* f.db
        .insert(WorktreeTable)
        .values({ project_id: f.selected.projectID, directory: root })
        .run()
        .pipe(Effect.orDie)
      const response = yield* f.request(`${f.base}/directory`, { expectedSource: f.source, destination })
      expect(response.status).toBe(200)
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        data: {
          type: "completed",
          session: { projectID: f.selected.projectID, location: { directory: destination }, subpath: "nested" },
        },
      })
      const current = yield* f.sessions.get(f.selected.id)
      const local = yield* f.locations.contextEffect(current.location)
      expect(Context.get(local, Location.Service).project).toEqual({
        id: current.projectID,
        directory: root,
        canonical: f.source,
      })
      yield* Context.get(local, Plugin.Service).awaitActivation
      const listed = yield* executeTool(Context.get(local, Tool.Service), {
        sessionID: current.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "u20-http-worktree-list",
          name: "execute",
          input: { code: "return await tools.opencode.worktree_list({})" },
        },
      })
      expect(listed.status).toBe("completed")
      expect(JSON.parse(listed.content?.[0]?.type === "text" ? listed.content[0].text : "").worktrees).toContainEqual({
        directory: root,
      })
      const inspection = yield* f.request(`${f.base}/inspect`)
      expect(yield* Effect.promise(() => inspection.json())).toMatchObject({
        data: { project: { id: current.projectID }, session: { id: current.id, location: { directory: destination } } },
      })
      expect(yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)).toEqual([])
      expect(yield* f.llm.requests()).toEqual([])
    }),
)

for (const password of ["u20-synthetic", undefined])
  it.live(
    `U20 direct HTTP completion/inspection preserves native ${password ? "authenticated" : "optional-auth"} context and creates no provider work`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup(password)
        const input = { expectedSource: f.source, destination: f.destination }
        if (password) {
          expect((yield* f.request(`${f.base}/directory`, input, false)).status).toBe(401)
          expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.source)
        }
        const response = yield* f.request(`${f.base}/directory`, input)
        expect(response.status).toBe(200)
        expect(yield* Effect.promise(() => response.json())).toMatchObject({
          data: { type: "completed", session: { id: f.selected.id, location: { directory: f.destination } } },
        })
        const inspection = yield* f.request(`${f.base}/inspect`)
        expect(inspection.status).toBe(200)
        expect(yield* Effect.promise(() => inspection.json())).toMatchObject({
          data: {
            session: { id: f.selected.id, location: { directory: f.destination } },
            control: { activity: "idle", control: "none" },
            counts: { userPrompts: 0, completedAssistantResponses: 0 },
          },
        })
        const before = yield* f.db.select().from(WorktreeTable).all().pipe(Effect.orDie)
        const delayed = yield* f.request(`${f.base}/directory`, { ...input, destination: f.source })
        expect(yield* Effect.promise(() => delayed.json())).toEqual({
          data: { type: "refused", reason: "stale_source" },
        })
        expect(yield* f.db.select().from(WorktreeTable).all().pipe(Effect.orDie)).toEqual(before)
        expect(yield* f.sessions.context(f.selected.id)).toMatchObject([{ type: "location-switched" }])
        expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
        expect(yield* f.llm.requests()).toEqual([])
      }),
  )

it.live("U20 HTTP distinguishes typed not-found, malformed input, refusal and noop", () =>
  Effect.gen(function* () {
    const f = yield* setup("u20-synthetic")
    for (const suffix of ["inspect", "directory"]) {
      const response = yield* f.request(
        `/api/session/ses_missing/${suffix}`,
        suffix === "directory" ? { expectedSource: f.source, destination: f.destination } : undefined,
      )
      expect(response.status).toBe(404)
      expect(yield* Effect.promise(() => response.json())).toMatchObject({ _tag: "SessionNotFoundError" })
    }
    expect((yield* f.request(`${f.base}/directory`, { destination: f.destination })).status).toBe(400)
    yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "pending", resume: false })
    const blocked = yield* f.request(`${f.base}/directory`, { expectedSource: f.source, destination: f.destination })
    expect(yield* Effect.promise(() => blocked.json())).toEqual({ data: { type: "refused", reason: "blocked" } })
    const noop = yield* f.request(`${f.base}/directory`, { expectedSource: f.source, destination: f.source })
    expect(yield* Effect.promise(() => noop.json())).toMatchObject({
      data: { type: "noop", session: { id: f.selected.id } },
    })
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.live("U20 HTTP returns atomic precommit failure without registration or placement", () =>
  Effect.gen(function* () {
    const f = yield* setup("u20-synthetic")
    const before = yield* f.db.select().from(WorktreeTable).all().pipe(Effect.orDie)
    yield* f.db
      .run("CREATE TRIGGER u20_fail BEFORE INSERT ON worktree BEGIN SELECT RAISE(ABORT, 'registration failed'); END")
      .pipe(Effect.orDie)
    const response = yield* f.request(`${f.base}/directory`, { expectedSource: f.source, destination: f.destination })
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "precommit_failed" } })
    expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.source)
    expect(yield* f.db.select().from(WorktreeTable).all().pipe(Effect.orDie)).toEqual(before)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.live("U20 generated client dispatches once on committed response loss and repairs through exact reads", () =>
  Effect.gen(function* () {
    const f = yield* setup("u20-synthetic")
    let mutations = 0
    const client = OpenCode.make({
      baseUrl: "http://opencode.local",
      headers: { authorization: `Basic ${btoa("opencode:u20-synthetic")}` },
      fetch: Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = input instanceof Request ? input : new Request(input, init)
          const response = await f.handler(request)
          if (request.method !== "POST") return response
          mutations++
          expect(response.status).toBe(200)
          await response.arrayBuffer()
          throw new Error("U20 simulated response loss after real commit")
        },
        { preconnect: () => undefined },
      ),
    })
    const failure = yield* Effect.promise(() =>
      client.session
        .changeDirectory({ sessionID: f.selected.id, expectedSource: f.source, destination: f.destination })
        .then(
          () => undefined,
          (error: unknown) => error,
        ),
    )
    expect(failure).toBeDefined()
    expect(mutations).toBe(1)
    const repaired = yield* Effect.promise(() => client.session.get({ sessionID: f.selected.id }))
    expect(repaired.location.directory).toBe(f.destination)
    const inspected = yield* Effect.promise(() => client.session.inspect({ sessionID: f.selected.id }))
    expect(inspected.session.location.directory).toBe(f.destination)
    expect(mutations).toBe(1)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

for (const password of ["u21-synthetic", undefined])
  it.live(
    `U21 direct HTTP reload preserves native ${password ? "authenticated" : "optional-auth"} routing and no-provider behavior`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup(password)
        yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: f.selected.id, delta: {} })
        if (password) expect((yield* f.request(`${f.base}/context/reload`, {}, false)).status).toBe(401)
        const before = yield* f.sessions.get(f.selected.id)
        const history = yield* f.sessions.messages({ sessionID: before.id })
        const response = yield* f.request(`${f.base}/context/reload`, {})
        expect(response.status).toBe(200)
        expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "idle_complete" } })
        expect(yield* f.sessions.get(before.id)).toEqual(before)
        expect(yield* f.sessions.messages({ sessionID: before.id })).toEqual(history)
        expect(yield* InstructionState.current(f.db, before.id)).toBeUndefined()
        expect((yield* f.request("/api/session/ses_missing/context/reload", {})).status).toBe(404)
        const malformed = yield* Effect.promise(() =>
          f.handler(
            new Request(`http://opencode.local${f.base}/context/reload`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...(password ? { authorization: `Basic ${btoa(`opencode:${password}`)}` } : {}),
              },
              body: "{",
            }),
          ),
        )
        expect(malformed.status).toBe(400)
        expect(yield* f.llm.requests()).toEqual([])
      }),
  )

it.live("U21 HTTP returns reset failure with restoration and overlapping controls refuse rather than queue", () =>
  Effect.gen(function* () {
    const f = yield* setup("u21-synthetic")
    yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: f.selected.id, delta: {} })
    yield* MkChadAdmission.make(f.db).withSession(
      f.selected.id,
      Effect.gen(function* () {
        const response = yield* f.request(`${f.base}/context/reload`, {})
        expect(yield* Effect.promise(() => response.json())).toEqual({
          data: { type: "refused", reason: "control_in_progress" },
        })
      }),
    )
    yield* f.db
      .run(
        "CREATE TRIGGER u21_http_reset_fail BEFORE DELETE ON instruction_state BEGIN SELECT RAISE(ABORT, 'reset failed'); END",
      )
      .pipe(Effect.orDie)
    const failed = yield* f.request(`${f.base}/context/reload`, {})
    expect(yield* Effect.promise(() => failed.json())).toEqual({
      data: { type: "failed_before_reset", interrupted: false, reason: "reset_failed" },
    })
    expect(yield* InstructionState.current(f.db, f.selected.id)).toBeDefined()
    yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "admission restored", resume: false })
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.live("U21 HTTP reports interrupted completion for a native background Job without provider work", () =>
  Effect.gen(function* () {
    const f = yield* setup("u21-synthetic")
    yield* f.jobs.start({
      id: "u21-http-job",
      type: "shell",
      metadata: { sessionID: f.selected.id },
      run: Effect.never,
    })
    const response = yield* f.request(`${f.base}/context/reload`, {})
    expect(yield* Effect.promise(() => response.json())).toEqual({ data: { type: "interrupted_complete" } })
    expect(yield* f.jobs.activeCount(f.selected.id)).toBe(0)
    yield* MkChadAdmission.make(f.db).work({ sessionID: f.selected.id }, Effect.void)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

for (const loss of ["before-dispatch", "after-commit"] as const)
  it.live(`U21 generated client sends at most once on ${loss} loss and exact reads do not repeat reset`, () =>
    Effect.gen(function* () {
      const f = yield* setup("u21-synthetic")
      yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: f.selected.id, delta: {} })
      let mutations = 0
      const client = OpenCode.make({
        baseUrl: "http://opencode.local",
        headers: { authorization: `Basic ${btoa("opencode:u21-synthetic")}` },
        fetch: Object.assign(
          async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init)
            if (request.method !== "POST") return f.handler(request)
            mutations++
            if (loss === "after-commit") {
              const response = await f.handler(request)
              expect(response.status).toBe(200)
              await response.arrayBuffer()
            }
            throw new Error(`U21 simulated ${loss} response loss`)
          },
          { preconnect: () => undefined },
        ),
      })
      const failure = yield* Effect.promise(() =>
        client.session.reloadContext({ sessionID: f.selected.id }).then(
          () => undefined,
          (error: unknown) => error,
        ),
      )
      expect(failure).toBeDefined()
      expect(mutations).toBe(1)
      const reset = yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)
      expect(
        reset.filter((event) => event.type === Bus.versionedType(SessionEvent.InstructionsReset.type, 1)),
      ).toHaveLength(loss === "after-commit" ? 1 : 0)
      const selected = yield* Effect.promise(() => client.session.get({ sessionID: f.selected.id }))
      expect(selected.id).toBe(f.selected.id)
      const inspection = yield* Effect.promise(() => client.session.inspect({ sessionID: f.selected.id }))
      expect(inspection.control.control).toBe("none")
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(loss === "after-commit" ? undefined : {})
      expect(mutations).toBe(1)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )
