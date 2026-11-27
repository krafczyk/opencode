import { expect } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Layer, MutableHashMap, Option, RcMap, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { mkdir, readdir } from "node:fs/promises"
import { AIError, LanguageModel, RateLimitError } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Environment } from "@opencode/core/environment/index"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { LocationWatcher } from "@opencode/core/filesystem/location-watcher"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { MkChadLocationReload } from "@opencode/core/mkchad-location-reload"
import { MkChadContextReload } from "@opencode/core/session/mkchad-context-reload"
import { MkChadDirectory } from "@opencode/core/session/mkchad-directory"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { Session } from "@opencode/core/session"
import { SessionStore } from "@opencode/core/session/store"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionTable, InstructionStateTable } from "@opencode/core/session/sql"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Job } from "@opencode/core/job"
import { Form } from "@opencode/core/form"
import { Permission } from "@opencode/core/permission"
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Shell } from "@opencode/core/shell"
import { Mcp } from "@opencode/core/mcp/index"
import { WorktreeTable } from "@opencode/core/worktree/sql"
import { EventTable } from "@opencode/core/event/sql"
import { Workspace } from "@opencode/schema/workspace"
import { LocationEvent } from "@opencode/schema/location-event"
import { AbsolutePath } from "@opencode/schema/schema"
import { testEffect } from "./lib/effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { offlineModels } from "./fixture/models"
import { initRepo, git } from "./fixture/git"

const sentinel = TestLLM.testLayer({})

testEffect(Layer.empty).effect("U35 completion requires old native owner closure even with a retained borrower", () =>
  Effect.gen(function* () {
    const closed: string[] = []
    const layer = Layer.merge(
      sentinel,
      AppNodeBuilder.build(LayerNode.group([LocationServiceMap.node]), [
        offlineModels,
        Watcher.node.replace(Watcher.configured({ enabled: false })),
        LayerNodePlatform.llmClient.replace(sentinel),
        LocationWatcher.node.replace(
          LocationWatcher.node.mapLayer((layer) =>
            layer.pipe(Layer.tap(() => Effect.addFinalizer(() => Effect.sync(() => closed.push("old owner"))))),
          ),
        ),
      ]),
    )
    yield* Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const ref = Location.Ref.make({ directory: AbsolutePath.make(tmp.path) })
      const locations = yield* LocationServiceMap.Service
      const first = yield* locations.contextEffect(ref)
      yield* Context.get(first, Plugin.Service).awaitActivation
      yield* LocationServiceMap.invalidateForControl(locations, ref)
      expect(closed).toEqual(["old owner"])
      const replacement = yield* locations.contextEffect(ref)
      expect(replacement).not.toBe(first)
    }).pipe(Effect.provide(layer))
  }),
)

const nodes = LayerNode.group([
  MkChadLocationReload.node,
  MkChadContextReload.node,
  MkChadDirectory.node,
  Session.node,
  SessionStore.node,
  LocationServiceMap.node,
  Database.node,
  Bus.node,
  Job.node,
  SessionExecution.node,
])
const replacements = [
  offlineModels,
  Watcher.node.replace(Watcher.configured({ enabled: false })),
  Bus.node.replace(Bus.configured({ persist: true })),
  LayerNodePlatform.llmClient.replace(sentinel),
  SessionRunnerModel.node.replace(
    Layer.succeed(SessionRunnerModel.Service, {
      resolve: () =>
        Effect.succeed(
          SessionRunnerModel.resolved(LanguageModel.make({ id: "u35", provider: "fixture", route: OpenAIChat.route }), {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            cost: [],
            limit: { context: 200_000, output: 32_000 },
          }),
        ),
    }),
  ),
]
const it = testEffect(Layer.merge(sentinel, AppNodeBuilder.build(nodes, replacements)))
const setup = Effect.gen(function* () {
  const tmp = yield* tmpdirScoped()
  const source = AbsolutePath.make(`${tmp.path}/source`)
  const otherDirectory = AbsolutePath.make(`${tmp.path}/other`)
  yield* Effect.promise(async () => {
    await mkdir(source)
    await initRepo(source)
    await git(source, "worktree", "add", "--detach", otherDirectory, "HEAD")
  })
  const sessions = yield* Session.Service
  const reload = yield* MkChadLocationReload.Service
  const locations = yield* LocationServiceMap.Service
  const db = (yield* Database.Service).db
  const bus = yield* Bus.Service
  const llm = yield* TestLLM.Test
  const selected = yield* sessions.create({
    location: { directory: source },
    title: "U35 preserved",
    metadata: { u35: true },
  })
  const resident = yield* sessions.create({
    location: selected.location,
    title: "resident",
    permissions: [{ action: "shell", resource: "*", effect: "ask" }],
  })
  const other = yield* sessions.create({ location: { directory: otherDirectory }, title: "other" })
  expect(other.projectID).toBe(selected.projectID)
  const request = { sessionID: selected.id, expectedLocation: selected.location }
  const admission = MkChadAdmission.make(db)
  const snapshot = Effect.gen(function* () {
    return {
      sessions: yield* db.select().from(SessionTable).all().pipe(Effect.orDie),
      instructions: yield* db.select().from(InstructionStateTable).all().pipe(Effect.orDie),
      events: yield* db.select().from(EventTable).all().pipe(Effect.orDie),
    }
  })
  return {
    source,
    otherDirectory,
    sessions,
    reload,
    locations,
    db,
    bus,
    llm,
    selected,
    resident,
    other,
    request,
    admission,
    snapshot,
  }
})

for (const outcome of ["completion", "failure", "deadline"] as const)
  testEffect(Layer.empty).effect(`U35 last borrower cannot steal first Scope.close ${outcome}`, () =>
    Effect.gen(function* () {
      const shutdownEntered = yield* Deferred.make<void>()
      const shutdownRelease = yield* Deferred.make<void>()
      const disposerEntered = yield* Deferred.make<void>()
      const disposerRelease = yield* Deferred.make<void>()
      let builds = 0
      let settled = false
      yield* Effect.gen(function* () {
        const f = yield* setup
        const readerScope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(readerScope, Exit.void))
        const first = yield* f.locations
          .contextEffect(f.selected.location)
          .pipe(Effect.provideService(Scope.Scope, readerScope))
        yield* Context.get(first, Plugin.Service).awaitActivation
        const state = f.locations.rcMap.state
        if (state._tag === "Closed") return yield* Effect.die("fixture map closed")
        const entry = Option.getOrThrow(
          MutableHashMap.get(state.map, LocationServiceMap.canonical(f.selected.location)),
        )
        expect(entry.refCount).toBe(1)
        const unsubscribe = yield* f.bus.listen((event) =>
          event.type === LocationEvent.Shutdown.type && event.location?.directory === f.source
            ? Deferred.succeed(shutdownEntered, undefined).pipe(Effect.andThen(Deferred.await(shutdownRelease)))
            : Effect.void,
        )
        yield* Effect.addFinalizer(() => unsubscribe)
        const changing = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(shutdownEntered)
        expect(yield* RcMap.has(f.locations.rcMap, LocationServiceMap.canonical(f.selected.location))).toBe(false)
        const releasing = yield* Scope.close(readerScope, Exit.void).pipe(Effect.forkScoped({ startImmediately: true }))
        // A Scope is marked Closed before its finalizers settle. The control pin
        // must keep this borrower from starting that first close during shutdown.
        expect(entry.scope.state._tag).toBe("Open")
        expect((yield* Fiber.await(releasing))._tag).toBe("Success")
        expect(entry.refCount).toBe(1)
        yield* Deferred.succeed(shutdownRelease, undefined)
        yield* Deferred.await(disposerEntered)
        expect(entry.scope.state._tag).toBe("Closed")
        expect(settled).toBe(false)
        expect(builds).toBe(1)
        expect(changing.pollUnsafe()).toBeUndefined()
        const reading = yield* f.locations
          .contextEffect(f.selected.location)
          .pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }))
        expect(yield* RcMap.has(f.locations.rcMap, LocationServiceMap.canonical(f.selected.location))).toBe(false)
        if (outcome === "deadline") {
          yield* TestClock.adjust("10 seconds")
          expect(yield* Fiber.join(changing)).toEqual({ type: "uncertain" })
        }
        expect(reading.pollUnsafe()).toBeUndefined()
        expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
        expect((yield* f.admission.work({ sessionID: f.selected.id }, Effect.void).pipe(Effect.flip))._tag).toBe(
          "MkChadControls.InProgress",
        )
        yield* Fiber.interrupt(reading)
        const reopened = yield* f.admission
          .whenOpen({ sessionID: f.selected.id })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.succeed(disposerRelease, undefined)
        yield* Fiber.join(reopened)
        if (outcome !== "deadline")
          expect(yield* Fiber.join(changing)).toEqual({ type: outcome === "failure" ? "recovery_failed" : "completed" })
        expect(settled).toBe(true)
        expect(builds).toBe(outcome === "failure" ? 1 : 2)
        expect(entry.refCount).toBe(0)
        // A later close succeeds even after a defect: it cannot certify the first Exit.
        expect((yield* Scope.close(entry.scope, Exit.void).pipe(Effect.exit))._tag).toBe("Success")
        yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
        expect(yield* f.llm.requests()).toEqual([])
      }).pipe(
        Effect.ensuring(
          Deferred.succeed(shutdownRelease, undefined).pipe(
            Effect.andThen(Deferred.succeed(disposerRelease, undefined)),
          ),
        ),
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              LocationWatcher.node.replace(
                LocationWatcher.node.mapLayer((layer) =>
                  layer.pipe(
                    Layer.tap(() =>
                      Effect.gen(function* () {
                        const build = ++builds
                        if (build !== 1) return
                        yield* Effect.addFinalizer(() =>
                          Effect.gen(function* () {
                            yield* Deferred.succeed(disposerEntered, undefined)
                            yield* Deferred.await(disposerRelease)
                            settled = true
                            if (outcome === "failure") return yield* Effect.die("U35 first Scope.close failure")
                          }),
                        )
                      }),
                    ),
                  ),
                ),
              ),
            ]),
          ),
        ),
      )
    }),
  )

it.effect("U35 replaces only the idle durable target while another same-Project worktree executes", () =>
  Effect.gen(function* () {
    const f = yield* setup
    yield* f.sessions.prompt({ sessionID: f.selected.id, text: "retained user history", resume: false })
    yield* SessionInbox.promote(f.db, f.bus, f.selected.id, "input")
    for (const id of [f.selected.id, f.resident.id, f.other.id])
      yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: id, delta: {} })
    const first = yield* f.locations.contextEffect(f.selected.location)
    const otherOwner = yield* f.locations.contextEffect(f.other.location)
    const gate = yield* f.llm.gate()
    yield* f.llm.push(TestLLM.text("other completed", "u35"))
    yield* f.sessions.prompt({ sessionID: f.other.id, text: "unrelated active work" })
    yield* gate.started
    const execution = yield* SessionExecution.Service
    expect(yield* execution.isActive(f.other.id)).toBe(true)
    const history = yield* f.sessions.messages({ sessionID: f.selected.id })
    const before = yield* f.snapshot
    expect(yield* f.reload.reload(f.request)).toEqual({ type: "completed" })
    const replacement = yield* f.locations.contextEffect(f.selected.location)
    expect(replacement).not.toBe(first)
    expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(true)
    yield* Context.get(replacement, Plugin.Service).awaitActivation
    expect(Context.get(replacement, LocationLifecycle.Service).isClosed()).toBe(false)
    expect(yield* f.locations.contextEffect(f.other.location)).toBe(otherOwner)
    expect(Context.get(otherOwner, LocationLifecycle.Service).isClosed()).toBe(false)
    expect(yield* execution.isActive(f.other.id)).toBe(true)
    expect(yield* f.snapshot).toEqual(before)
    expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
    expect((yield* f.llm.requests()).length).toBe(1)
    yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
    yield* gate.release
    yield* f.sessions.wait(f.other.id)
  }),
)

it.effect("U35 cold target boots exactly one native ready graph without changing durable state", () =>
  Effect.gen(function* () {
    const f = yield* setup
    expect(Array.from(yield* RcMap.keys(f.locations.rcMap))).toEqual([])
    const before = yield* f.snapshot
    expect(yield* f.reload.reload(f.request)).toEqual({ type: "completed" })
    const first = yield* f.locations.contextEffect(f.selected.location)
    expect(yield* f.locations.contextEffect(f.selected.location)).toBe(first)
    expect(yield* f.snapshot).toEqual(before)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

for (const stale of ["directory", "workspace"] as const)
  it.effect(`U35 refuses stale expected ${stale} before any disposal/bootstrap`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      expect(
        yield* f.reload.reload({
          ...f.request,
          expectedLocation: {
            directory: stale === "directory" ? f.otherDirectory : f.source,
            workspaceID: stale === "workspace" ? Workspace.ID.make("wrk_u35_stale") : undefined,
          },
        }),
      ).toEqual({ type: "refused", reason: "stale_context" })
      expect(yield* f.locations.contextEffect(f.selected.location)).toBe(first)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

for (const delivery of ["queue", "steer"] as const)
  it.effect(`U35 refuses a resident's pending ${delivery} without rejecting input`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      yield* f.sessions.prompt({ sessionID: f.resident.id, text: "private pending input", delivery, resume: false })
      const before = yield* f.snapshot
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
      expect(yield* f.snapshot).toEqual(before)
      expect(yield* f.sessions.inbox(f.resident.id)).toHaveLength(1)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

it.effect("U35 unresolved durable execution claim is not idle", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const store = yield* SessionStore.Service
    yield* store.claim(f.resident.id)
    expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
    expect(Array.from(yield* RcMap.keys(f.locations.rcMap))).toEqual([])
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

for (const activity of ["active", "retrying"] as const)
  testEffect(Layer.empty).effect(`U35 refuses resident native ${activity} without interrupting execution`, () =>
    Effect.gen(function* () {
      const retrying = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        const f = yield* setup
        const gate = yield* f.llm.gate()
        yield* f.llm.push(
          activity === "active"
            ? TestLLM.text("held", "u35")
            : Stream.fail(AIError.make({ reason: new RateLimitError({ message: "U35 retry" }) })),
        )
        yield* f.sessions.prompt({ sessionID: f.resident.id, text: "existing work" })
        yield* gate.started
        const execution = yield* SessionExecution.Service
        expect(yield* execution.isActive(f.resident.id)).toBe(true)
        if (activity === "retrying") {
          yield* gate.release
          yield* Deferred.await(retrying)
        }
        const first = yield* f.locations.contextEffect(f.selected.location)
        expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
        expect(yield* execution.isActive(f.resident.id)).toBe(true)
        expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
        expect((yield* f.llm.requests()).length).toBe(1)
        yield* f.sessions.interrupt(f.resident.id)
        yield* f.sessions.wait(f.resident.id)
        yield* gate.release
      }).pipe(
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              Bus.node.replace(
                Bus.configured({ persist: true }).mapLayer((layer) =>
                  Layer.effect(
                    Bus.Service,
                    Effect.gen(function* () {
                      const bus = yield* Bus.Service
                      return {
                        ...bus,
                        publish: (definition, data, options) =>
                          bus
                            .publish(definition, data, options)
                            .pipe(
                              Effect.tap(() =>
                                definition.type === SessionEvent.RetryScheduled.type
                                  ? Deferred.succeed(retrying, undefined)
                                  : Effect.void,
                              ),
                            ),
                      } satisfies Bus.Interface
                    }),
                  ).pipe(Layer.provide(layer)),
                ),
              ),
            ]),
          ),
        ),
      )
    }),
  )

for (const category of ["permission", "form", "location-form"] as const)
  it.effect(`U35 refuses pending ${category} in native owner and preserves its reply path`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      yield* Context.get(first, Plugin.Service).awaitActivation
      const forms = Context.get(first, Form.Service)
      const permissions = Context.get(first, Permission.Service)
      if (category === "permission") {
        const pending = yield* permissions.ask({
          sessionID: f.resident.id,
          action: "shell",
          resources: ["private permission"],
          metadata: {},
        })
        expect(pending.effect).toBe("ask")
      } else
        yield* forms.create({
          id: Form.ID.make("frm_u35"),
          sessionID: category === "form" ? f.resident.id : "global",
          title: "private form",
          fields: [{ type: "string", key: "answer", title: "private answer" }],
        })
      const before = yield* f.snapshot
      const result = yield* f.reload.reload(f.request)
      expect(result).toEqual({ type: "refused", reason: "blocked" })
      expect(JSON.stringify(result)).not.toContain("private")
      expect(yield* f.snapshot).toEqual(before)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      if (category === "permission") {
        const requests = yield* permissions.list()
        yield* permissions.reply({ requestID: requests[0]!.id, reply: "once" })
      } else {
        yield* forms.reply({ id: Form.ID.make("frm_u35"), answer: { answer: "retained" } })
        expect((yield* forms.state(Form.ID.make("frm_u35"))).status).toBe("answered")
      }
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

it.effect("U35 refuses running native Job without cancellation", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const jobs = yield* Job.Service
    const release = yield* Deferred.make<void>()
    yield* jobs.start({
      id: "job_u35",
      type: "u35",
      metadata: { sessionID: f.resident.id },
      title: "U35 job",
      run: Deferred.await(release).pipe(Effect.as("done")),
    })
    expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
    expect(yield* jobs.activeCount(f.resident.id)).toBe(1)
    yield* Deferred.succeed(release, undefined)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

testEffect(Layer.empty).effect(
  "U35 earlier claims become blocker-visible before evaluation; late admission refuses",
  () =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const f = yield* setup
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const claim = yield* f.admission
          .work(
            { sessionID: f.resident.id },
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(f.sessions.prompt({ sessionID: f.resident.id, text: "earlier input", resume: false })),
            ),
          )
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        const reloading = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
        expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
        expect(
          (yield* f.sessions.prompt({ sessionID: f.resident.id, text: "late input", resume: false }).pipe(Effect.flip))
            ._tag,
        ).toBe("MkChadControls.InProgress")
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(claim)
        expect(yield* Fiber.join(reloading)).toEqual({ type: "refused", reason: "blocked" })
        expect(yield* f.sessions.inbox(f.resident.id)).toHaveLength(1)
        yield* f.admission.work({ sessionID: f.resident.id }, Effect.void)
      }).pipe(Effect.provide(Layer.merge(sentinel, AppNodeBuilder.build(nodes, replacements))))
    }),
)

for (const fault of [
  "disposer",
  "bootstrap",
  "activation",
  "interruption",
  "deadline",
  "cold-bootstrap",
  "acquiring",
] as const)
  testEffect(Layer.empty).effect(`U35 native ${fault} obeys closure/readiness and admission ordering`, () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const reopened = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      let builds = 0
      let closes = 0
      const watching = LocationWatcher.node.replace(
        LocationWatcher.node.mapLayer((layer) =>
          layer.pipe(
            Layer.tap(() =>
              Effect.gen(function* () {
                const build = ++builds
                yield* Effect.addFinalizer(() =>
                  Effect.gen(function* () {
                    closes++
                    if (build !== 1 || fault === "cold-bootstrap" || fault === "acquiring") return
                    if (fault === "disposer") return yield* Effect.die("actual U35 disposer failed")
                    if (fault === "interruption" || fault === "deadline") {
                      yield* Deferred.succeed(entered, undefined)
                      yield* Deferred.await(release)
                    }
                  }),
                )
                if ((build === 2 && fault === "bootstrap") || fault === "cold-bootstrap")
                  return yield* Effect.die("actual U35 boot failed")
                if (fault === "acquiring" || (build === 2 && fault === "activation")) {
                  yield* Deferred.succeed(entered, undefined)
                  yield* Deferred.await(release)
                }
              }),
            ),
          ),
        ),
      )
      yield* Effect.gen(function* () {
        const f = yield* setup
        const first =
          fault === "cold-bootstrap"
            ? undefined
            : fault === "acquiring"
              ? yield* f.locations
                  .contextEffect(f.selected.location)
                  .pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }))
              : yield* f.locations.contextEffect(f.selected.location)
        if (fault === "acquiring") {
          yield* Deferred.await(entered)
          expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
          yield* Deferred.succeed(release, undefined)
          return
        }
        const before = yield* f.snapshot
        const changing = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
        if (fault === "disposer" || fault === "bootstrap" || fault === "cold-bootstrap") {
          expect(yield* Fiber.join(changing)).toEqual({ type: "recovery_failed" })
          expect(builds).toBe(fault === "disposer" || fault === "cold-bootstrap" ? 1 : 2)
          yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
        } else {
          yield* Deferred.await(entered)
          expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
          expect(builds).toBe(fault === "activation" ? 2 : 1)
          expect(changing.pollUnsafe()).toBeUndefined()
          const contextControl = yield* MkChadContextReload.Service
          expect(yield* contextControl.reload({ sessionID: f.resident.id })).toEqual({
            type: "refused",
            reason: "control_in_progress",
          })
          expect((yield* f.admission.work({ location: f.selected.location }, Effect.void).pipe(Effect.flip))._tag).toBe(
            "MkChadControls.InProgress",
          )
          expect((yield* f.sessions.move({ sessionID: f.other.id, directory: f.source }).pipe(Effect.flip))._tag).toBe(
            "MkChadControls.InProgress",
          )
          const directory = yield* MkChadDirectory.Service
          expect(
            yield* directory.change({ sessionID: f.other.id, expectedSource: f.otherDirectory, destination: f.source }),
          ).toEqual({ type: "refused", reason: "blocked" })
          expect((yield* f.sessions.get(f.other.id)).location).toEqual(f.other.location)
          yield* f.admission.work({ sessionID: f.other.id }, Effect.void)
          if (fault === "interruption") {
            yield* Fiber.interrupt(changing)
            expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
          }
          if (fault === "deadline") {
            yield* TestClock.adjust("10 seconds")
            expect(yield* Fiber.join(changing)).toEqual({ type: "uncertain" })
            expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
          }
          const waiting = yield* f.admission
            .whenOpen({ sessionID: f.selected.id })
            .pipe(Effect.andThen(Deferred.succeed(reopened, undefined)), Effect.forkScoped({ startImmediately: true }))
          yield* Deferred.succeed(release, undefined)
          yield* Deferred.await(reopened)
          yield* Fiber.join(waiting)
          if (fault === "activation") expect(yield* Fiber.join(changing)).toEqual({ type: "completed" })
          expect(builds).toBe(2)
          expect(closes).toBe(1)
          yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
          const ready = yield* f.locations.contextEffect(f.selected.location)
          yield* Context.get(ready, Plugin.Service).awaitActivation
        }
        expect(yield* f.snapshot).toEqual(before)
        expect(yield* f.llm.requests()).toEqual([])
        if (fault !== "cold-bootstrap") expect(first).toBeDefined()
      }).pipe(
        Effect.ensuring(Deferred.succeed(release, undefined)),
        Effect.provide(Layer.merge(sentinel, AppNodeBuilder.build(nodes, [...replacements, watching]))),
      )
    }),
  )

it.effect("U35 preserves U20 markerless Project binding and unrelated baseline on replacement", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const destination = AbsolutePath.make(`${f.source}-plain`)
    yield* Effect.promise(() => mkdir(destination))
    yield* f.db
      .insert(WorktreeTable)
      .values({ project_id: f.selected.projectID, directory: destination })
      .run()
      .pipe(Effect.orDie)
    const directory = yield* MkChadDirectory.Service
    expect((yield* directory.change({ sessionID: f.selected.id, expectedSource: f.source, destination })).type).toBe(
      "completed",
    )
    const selected = yield* f.sessions.get(f.selected.id)
    const first = yield* f.locations.contextEffect(selected.location)
    const before = yield* f.snapshot
    expect(yield* f.reload.reload({ sessionID: selected.id, expectedLocation: selected.location })).toEqual({
      type: "completed",
    })
    const replacement = yield* f.locations.contextEffect(selected.location)
    expect(Context.get(replacement, Location.Service).project).toEqual(Context.get(first, Location.Service).project)
    expect(Context.get(replacement, Location.Service).project.id).toBe(selected.projectID)
    expect(yield* f.snapshot).toEqual(before)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

testEffect(Layer.empty).effect(
  "U35 replacement native plugin activation must settle before completion and admission",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let activations = 0
      let disposals = 0
      yield* Effect.gen(function* () {
        const f = yield* setup
        const first = yield* f.locations.contextEffect(f.selected.location)
        yield* Context.get(first, Plugin.Service).awaitActivation
        expect(activations).toBe(1)
        const changing = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        expect(disposals).toBe(1)
        // The actual LayerMap build has completed, but ordinary reads await activation.
        const state = f.locations.rcMap.state
        expect(state._tag).toBe("Open")
        if (state._tag === "Closed") return
        const entry = Option.getOrThrow(
          MutableHashMap.get(state.map, LocationServiceMap.canonical(f.selected.location)),
        )
        expect(Deferred.isDoneUnsafe(entry.deferred)).toBe(true)
        const replacement = yield* f.locations
          .contextEffect(f.selected.location)
          .pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }))
        const optional = yield* f.locations
          .contextEffectOption(f.selected.location)
          .pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }))
        expect(replacement.pollUnsafe()).toBeUndefined()
        expect(optional.pollUnsafe()).toBeUndefined()
        expect(changing.pollUnsafe()).toBeUndefined()
        expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
        yield* Deferred.succeed(release, undefined)
        expect(yield* Fiber.join(changing)).toEqual({ type: "completed" })
        expect(yield* Fiber.join(replacement)).not.toBe(first)
        expect(Option.isSome(yield* Fiber.join(optional))).toBe(true)
        yield* f.admission.work({ sessionID: f.resident.id }, Effect.void)
        expect(activations).toBe(2)
        expect(yield* f.llm.requests()).toEqual([])
      }).pipe(
        Effect.ensuring(Deferred.succeed(release, undefined)),
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              SdkPlugins.node.replace(
                Layer.succeed(SdkPlugins.Service, {
                  register: () => Effect.void,
                  all: () => [
                    {
                      id: "u35.native-readiness",
                      revision: "1",
                      effect: () =>
                        Effect.gen(function* () {
                          const activation = ++activations
                          yield* Effect.addFinalizer(() =>
                            Effect.sync(() => {
                              disposals++
                            }),
                          )
                          if (activation !== 2) return
                          yield* Deferred.succeed(entered, undefined)
                          yield* Deferred.await(release)
                        }),
                    },
                  ],
                }),
              ),
            ]),
          ),
        ),
      )
    }),
)

testEffect(Layer.empty).live("U35 retired Shell rejects delayed native preparation after successful replacement", () =>
  Effect.gen(function* () {
    const preparing = yield* Deferred.make<void>()
    const prepared = yield* Deferred.make<void>()
    let observing = false
    let spawns = 0
    yield* Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      yield* Context.get(first, Plugin.Service).awaitActivation
      const shells = Context.get(first, Shell.Service)
      const state = f.locations.rcMap.state
      if (state._tag === "Closed") return yield* Effect.die("fixture map closed")
      const entry = Option.getOrThrow(MutableHashMap.get(state.map, LocationServiceMap.canonical(f.selected.location)))
      yield* Context.get(first, PluginHooks.Service)
        .register("shell", "create.before", () =>
          Deferred.succeed(preparing, undefined).pipe(Effect.andThen(Deferred.await(prepared))),
        )
        .pipe(Effect.provideService(Scope.Scope, entry.scope))
      const created: string[] = []
      const unsubscribe = yield* f.bus.listen((event) =>
        Effect.sync(() => {
          if (event.type === "shell.created") created.push(event.type)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const files = () => Effect.promise(() => readdir(`${Global.Path.data}/shell/${f.selected.projectID}`))
      const before = yield* files()
      const input = {
        command: "printf 'u35-fresh-shell' > u35-shell-proof.txt; printf 'u35-fresh-shell'",
        shell: "/bin/sh",
      }
      const delayed = yield* shells.create(input).pipe(Effect.result, Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(preparing)
      expect((yield* f.admission.observe(f.selected.id, f.selected.location)).claims).toBe(0)
      expect(yield* shells.activeCountForControl!()).toBe(0)
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "completed" })
      const replacement = yield* f.locations.contextEffect(f.selected.location)
      const fresh = Context.get(replacement, Shell.Service)
      expect(replacement).not.toBe(first)
      expect(fresh).not.toBe(shells)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(true)
      expect(Context.get(replacement, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(Deferred.isDoneUnsafe(prepared)).toBe(false)
      expect(delayed.pollUnsafe()).toBeUndefined()
      expect((yield* f.admission.observe(f.selected.id, f.selected.location)).control).toBe("none")
      observing = true
      yield* Deferred.succeed(prepared, undefined)
      const result = yield* Fiber.join(delayed)
      // Join an unexpected real spawn before checking its side effects in the red witness.
      if (result._tag === "Success") yield* shells.wait(result.success.id)
      expect({
        result:
          result._tag === "Failure"
            ? { tag: result.failure._tag, scope: "scope" in result.failure ? result.failure.scope : undefined }
            : "spawned",
        spawns,
        created,
        oldCommands: yield* shells.list(),
        freshCommands: yield* fresh.list(),
        files: yield* files(),
        commandFile: yield* Effect.promise(() => Bun.file(`${f.source}/u35-shell-proof.txt`).exists()),
      }).toEqual({
        result: { tag: "MkChadControls.InProgress", scope: "location" },
        spawns: 0,
        created: [],
        oldCommands: [],
        freshCommands: [],
        files: before,
        commandFile: false,
      })
      const retry = yield* fresh.create(input)
      expect((yield* fresh.wait(retry.id)).exit).toBe(0)
      expect((yield* fresh.get(retry.id)).status).toBe("exited")
      expect((yield* fresh.output(retry.id)).output).toBe("u35-fresh-shell")
      expect(yield* Effect.promise(() => Bun.file(`${f.source}/u35-shell-proof.txt`).text())).toBe("u35-fresh-shell")
      expect(spawns).toBe(1)
      expect(created).toEqual(["shell.created"])
      expect((yield* shells.get(retry.id).pipe(Effect.flip))._tag).toBe("Shell.NotFoundError")
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(
      Effect.ensuring(Deferred.succeed(prepared, undefined)),
      Effect.provide(
        Layer.merge(
          sentinel,
          AppNodeBuilder.build(nodes, [
            ...replacements,
            Environment.node.replace(
              Environment.node.mapLayer((layer) =>
                Layer.effect(
                  Environment.Service,
                  Effect.gen(function* () {
                    const environment = yield* Environment.Service
                    return {
                      ...environment,
                      spawner: {
                        ...environment.spawner,
                        spawn: (command) =>
                          Effect.suspend(() => {
                            if (observing) spawns++
                            return environment.spawner.spawn(command)
                          }),
                      },
                    } satisfies Environment.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
          ]),
        ),
      ),
    )
  }),
)

for (const metadata of [undefined, { sessionID: "opaque-native-session" }])
  it.live(`U35 refuses a real Location Shell with ${metadata ? "opaque" : "omitted"} metadata`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      const shells = Context.get(first, Shell.Service)
      const command = yield* shells.create({ command: "sleep 60", metadata, timeout: 10_000 })
      expect((yield* shells.get(command.id)).status).toBe("running")
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
      expect((yield* shells.get(command.id)).status).toBe("running")
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      yield* shells.remove(command.id)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

testEffect(Layer.empty).effect("U35 unknown compatibility observations refuse without closure", () =>
  Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(
      Effect.provide(
        Layer.merge(
          sentinel,
          AppNodeBuilder.build(nodes, [
            ...replacements,
            Permission.node.replace(
              Permission.node.mapLayer((layer) =>
                Layer.effect(
                  Permission.Service,
                  Effect.gen(function* () {
                    const permission = yield* Permission.Service
                    return { ...permission, pendingCount: undefined }
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
          ]),
        ),
      ),
    )
  }),
)

it.effect("U35 drains earlier global-Form registration into an observed blocker", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const first = yield* f.locations.contextEffect(f.selected.location)
    const forms = Context.get(first, Form.Service)
    const entering = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const creating = yield* f.admission
      .globalForm(
        f.selected.location,
        Effect.gen(function* () {
          yield* Deferred.succeed(entering, undefined)
          yield* Deferred.await(release)
          return yield* forms.create({
            id: Form.ID.make("frm_u35_earlier_global"),
            sessionID: "global",
            title: "pending global",
            fields: [{ type: "string", key: "answer", title: "Answer" }],
          })
        }),
      )
      .pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(entering)
    const changing = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
    expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
    expect(changing.pollUnsafe()).toBeUndefined()
    expect((yield* f.admission.globalForm(f.selected.location, Effect.void).pipe(Effect.flip))._tag).toBe(
      "MkChadControls.InProgress",
    )
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(creating)
    expect(yield* Fiber.join(changing)).toEqual({ type: "refused", reason: "blocked" })
    expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
    expect(yield* forms.pendingCount()).toBe(1)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.effect("U35 native direct ask drains registration but not its answer wait", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const first = yield* f.locations.contextEffect(f.selected.location)
    const forms = Context.get(first, Form.Service)
    const entered = yield* Deferred.make<Form.Info>()
    const release = yield* Deferred.make<void>()
    const unsubscribe = yield* f.bus.listen((event) =>
      event.type === Form.Event.Created.type
        ? Deferred.succeed(entered, (event.data as { form: Form.Info }).form).pipe(
            Effect.andThen(Deferred.await(release)),
          )
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    yield* Effect.gen(function* () {
      const asking = yield* forms
        .ask({ sessionID: "global", title: "direct", fields: [{ type: "string", key: "answer" }] })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      const form = yield* Deferred.await(entered)
      const changing = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
      expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
      expect(changing.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("5 seconds")
      expect(yield* Fiber.join(changing)).toEqual({ type: "refused", reason: "control_in_progress" })
      yield* Deferred.succeed(release, undefined)
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "blocked" })
      expect(asking.pollUnsafe()).toBeUndefined()
      expect(yield* forms.state(form.id)).toEqual({ status: "pending" })
      expect(yield* forms.pendingCount()).toBe(1)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      yield* forms.reply({ id: form.id, answer: { answer: "kept" } })
      expect(yield* Fiber.join(asking)).toEqual({ status: "answered", answer: { answer: "kept" } })
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }),
)

it.effect("U35 reload-only native Form registration does not block an eligible U20 move", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const first = yield* f.locations.contextEffect(f.selected.location)
    yield* Context.get(first, Plugin.Service).awaitActivation
    const forms = Context.get(first, Form.Service)
    const entered = yield* Deferred.make<Form.Info>()
    const release = yield* Deferred.make<void>()
    const unsubscribe = yield* f.bus.listen((event) =>
      event.type === Form.Event.Created.type
        ? Deferred.succeed(entered, (event.data as { form: Form.Info }).form).pipe(
            Effect.andThen(Deferred.await(release)),
          )
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    yield* Effect.gen(function* () {
      const asking = yield* forms
        .ask({ sessionID: "global", title: "earlier global", fields: [{ type: "string", key: "answer" }] })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      const form = yield* Deferred.await(entered)
      const directory = yield* MkChadDirectory.Service
      const result = yield* directory.change({
        sessionID: f.selected.id,
        expectedSource: f.source,
        destination: f.otherDirectory,
      })
      expect(result.type).toBe("completed")
      expect((yield* f.admission.observe(f.resident.id, f.selected.location)).claims).toBe(0)
      expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.otherDirectory)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(asking.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(release, undefined)
      yield* forms.reply({ id: form.id, answer: { answer: "survived U20" } })
      expect(yield* Fiber.join(asking)).toEqual({ status: "answered", answer: { answer: "survived U20" } })
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }),
)

for (const mode of ["direct", "form", "url"] as const)
  testEffect(Layer.empty).live(`U35 late native ${mode} ask is refused after zero Forms before disposal`, () =>
    Effect.gen(function* () {
      const checked = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let armed = false
      yield* Effect.gen(function* () {
        const f = yield* setup
        const first = yield* f.locations.contextEffect(f.selected.location)
        yield* Context.get(first, Plugin.Service).awaitActivation
        const forms = Context.get(first, Form.Service)
        const mcp = Context.get(first, Mcp.Service)
        if (mode !== "direct") {
          yield* mcp.add("u35", {
            type: "local",
            command: [process.execPath, `${import.meta.dir}/fixture/mcp-u35-elicitation.ts`],
          })
          yield* mcp.connect("u35")
          expect((yield* mcp.servers()).find((server) => server.name === "u35")?.status.status).toBe("connected")
        }
        const created = yield* Deferred.make<Form.Info>()
        const unsubscribe = yield* f.bus.listen((event) =>
          event.type === Form.Event.Created.type
            ? Deferred.succeed(created, (event.data as { form: Form.Info }).form).pipe(Effect.asVoid)
            : Effect.void,
        )
        yield* Effect.addFinalizer(() => unsubscribe)
        armed = true
        const changing = yield* f.reload.reload(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(checked)
        const asking = yield* (
          mode === "direct"
            ? forms
                .ask({ sessionID: "global", title: "late", fields: [{ type: "string", key: "answer" }] })
                .pipe(Effect.match({ onSuccess: () => "settled", onFailure: (error) => error._tag }))
            : mcp
                .callTool({ server: "u35", name: "ask", args: { mode } })
                .pipe(Effect.map((result) => result.structured))
        ).pipe(Effect.forkScoped({ startImmediately: true }))
        const outcome = yield* Fiber.join(asking).pipe(
          Effect.raceFirst(Deferred.await(created).pipe(Effect.as("created"))),
        )
        // Release before assertions so the red witness cannot strand a native owner.
        yield* Deferred.succeed(release, undefined)
        if (outcome === "created") yield* forms.cancel((yield* Deferred.await(created)).id).pipe(Effect.ignore)
        expect(yield* Fiber.join(changing)).toEqual({ type: "completed" })
        if (mode === "direct") expect(outcome).toBe("MkChadControls.InProgress")
        else expect(outcome).toEqual({ error: expect.stringContaining("MkChad location control in progress") })
        expect(Deferred.isDoneUnsafe(created)).toBe(false)
        expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(true)
        expect(yield* forms.list()).toEqual([])
        expect(yield* f.llm.requests()).toEqual([])
      }).pipe(
        Effect.ensuring(Deferred.succeed(release, undefined)),
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              Form.node.replace(
                Form.locationNode.mapLayer((layer) =>
                  Layer.effect(
                    Form.Service,
                    Effect.gen(function* () {
                      const forms = yield* Form.Service
                      return {
                        ...forms,
                        pendingCount: (sessionID) =>
                          forms
                            .pendingCount(sessionID)
                            .pipe(
                              Effect.tap(() =>
                                sessionID === undefined && armed
                                  ? Deferred.succeed(checked, undefined).pipe(Effect.andThen(Deferred.await(release)))
                                  : Effect.void,
                              ),
                            ),
                      } satisfies Form.Interface
                    }),
                  ).pipe(Layer.provide(layer)),
                ),
              ),
            ]),
          ),
        ),
      )
    }),
  )

it.effect("U35 refuses a resident context control before native invalidation", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const first = yield* f.locations.contextEffect(f.selected.location)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const started = yield* Deferred.make<void>()
    const jobs = yield* Job.Service
    const context = yield* MkChadContextReload.Service
    yield* jobs.start({
      id: "u35-context-order",
      type: "u35",
      metadata: { sessionID: f.resident.id },
      run: Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        yield* Deferred.succeed(started, undefined)
        return yield* Effect.never
      }),
    })
    yield* Deferred.await(started)
    const held = yield* context.reload({ sessionID: f.resident.id }).pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(entered)
    expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "control_in_progress" })
    expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(held)).toEqual({ type: "interrupted_complete" })
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

testEffect(Layer.empty).effect("U35 orders after an inbound direct move's actual destination ownership", () =>
  Effect.gen(function* () {
    const entering = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      const f = yield* setup
      const first = yield* f.locations.contextEffect(f.selected.location)
      const directory = yield* MkChadDirectory.Service
      const moving = yield* directory
        .change({ sessionID: f.other.id, expectedSource: f.otherDirectory, destination: f.source })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entering)
      expect((yield* f.sessions.get(f.other.id)).location).toEqual(f.other.location)
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "refused", reason: "control_in_progress" })
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(moving)).type).toBe("completed")
      expect((yield* f.sessions.get(f.other.id)).location.directory).toBe(f.source)
      expect(yield* f.reload.reload(f.request)).toEqual({ type: "completed" })
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(
      Effect.ensuring(Deferred.succeed(release, undefined)),
      Effect.provide(
        Layer.merge(
          sentinel,
          AppNodeBuilder.build(nodes, [
            ...replacements,
            Bus.node.replace(
              Bus.configured({ persist: true }).mapLayer((layer) =>
                Layer.effect(
                  Bus.Service,
                  Effect.gen(function* () {
                    const bus = yield* Bus.Service
                    return {
                      ...bus,
                      publish: (definition, data, options) =>
                        (definition.type === SessionEvent.Moved.type
                          ? Deferred.succeed(entering, undefined).pipe(Effect.andThen(Deferred.await(release)))
                          : Effect.void
                        ).pipe(Effect.andThen(bus.publish(definition, data, options))),
                    } satisfies Bus.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
          ]),
        ),
      ),
    )
  }),
)
