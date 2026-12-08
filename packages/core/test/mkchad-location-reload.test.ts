import { expect } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { TestLLM } from "@opencode/ai/testing"
import { LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { LayerNodePlatform } from "../src/effect/app-node-platform"
import { LocationWatcher } from "../src/filesystem/location-watcher"
import { Database } from "../src/database/database"
import { Session } from "../src/session"
import { SessionRunnerModel } from "../src/session/runner/model"
import { SessionStore } from "../src/session/store"
import { SessionInbox } from "../src/session/inbox"
import { SessionExecution } from "../src/session/execution"
import { MkChadAdmission } from "../src/session/mkchad-admission"
import { MkChadContextReload } from "../src/session/mkchad-context-reload"
import { MkChadDirectory } from "../src/session/mkchad-directory"
import { MkChadLocationReload } from "../src/mkchad-location-reload"
import { Job } from "../src/job"
import { Form } from "../src/form"
import { Permission } from "../src/permission"
import { Shell } from "../src/shell"
import { Environment } from "../src/environment/index"
import { Plugin } from "../src/plugin"
import { SdkPlugins } from "../src/plugin/sdk"
import { Workspace } from "@opencode/schema/workspace"
import { LocationEvent } from "@opencode/schema/location-event"
import { PersistentPty } from "../src/persistent-pty"
import { disabledPersistentPtyLayer } from "./fixture/persistent-pty"
import { initRepo, git } from "./fixture/git"
import { Bus } from "../src/bus"
import { SessionEvent } from "../src/session/event"
import { InstructionState } from "../src/session/instruction-state"
import { Instance } from "../src/instance"
import { Location } from "../src/location"
import { LocationLifecycle } from "../src/location-lifecycle"
import { LocationServiceMap } from "../src/location-service-map"
import { Watcher } from "../src/filesystem/watcher"
import { AbsolutePath } from "../src/schema"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { it } from "./lib/effect"

const replacements = [
  Global.node.replace(tempGlobalLayer),
  offlineModels,
  Watcher.node.replace(Watcher.configured({ enabled: false })),
]
const ref = Effect.map(tmpdirScoped(), (dir) => Location.Ref.make({ directory: AbsolutePath.make(dir.path) }))

it.live(
  "exact replacement closes actual borrowed default/private Scopes before warming replacements, preserving another Location",
  () =>
    Effect.gen(function* () {
      const target = yield* ref
      const other = yield* ref
      let opened = 0
      let closed = 0
      const locations = Context.get(
        yield* Layer.build(
          AppNodeBuilder.build(LocationServiceMap.node, [
            ...replacements,
            LocationLifecycle.node.replace(
              LocationLifecycle.node.mapLayer((layer) =>
                layer.pipe(
                  Layer.tap(() =>
                    Effect.acquireRelease(
                      Effect.sync(() => {
                        opened++
                      }),
                      () =>
                        Effect.sync(() => {
                          closed++
                        }),
                    ),
                  ),
                ),
              ),
            ),
          ]),
        ),
        LocationServiceMap.Service,
      )
      if (!locations.instances) return yield* Effect.die("Native private instance owner missing")
      const privateOwner = yield* locations.instances((at, _key, host) => Instance.layer(at, { host }))
      const first = yield* locations.contextEffect(target)
      const privateFirst = yield* Layer.build(privateOwner.get(target, "private"))
      const sibling = yield* locations.contextEffect(other)
      expect(opened).toBe(3)
      if (!locations.replaceForControl) return yield* Effect.die("Native exact lifetime owner missing")
      yield* locations.replaceForControl(target, () => Effect.succeed(true))
      expect(closed).toBe(2)
      expect(opened).toBe(5)
      expect(yield* locations.contextEffect(target)).not.toBe(first)
      expect(yield* Layer.build(privateOwner.get(target, "private"))).not.toBe(privateFirst)
      expect(yield* locations.contextEffect(other)).toBe(sibling)
      expect(Context.get(sibling, LocationLifecycle.Service).isClosed()).toBe(false)
    }),
)

const sentinel = TestLLM.testLayer({ fallback: TestLLM.text("done", "u13") })
const nodes = LayerNode.group([
  Session.node,
  SessionInbox.node,
  SessionStore.node,
  SessionExecution.node,
  MkChadLocationReload.node,
  MkChadContextReload.node,
  MkChadDirectory.node,
  Database.node,
  Bus.node,
  Job.node,
  LocationServiceMap.node,
])
const setup = (extra: LayerNode.Replacements = [], placement?: { target: Location.Ref; other: Location.Ref }) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Layer.merge(
        sentinel,
        AppNodeBuilder.build(nodes, [
          ...replacements,
          PersistentPty.node.replace(disabledPersistentPtyLayer),
          LayerNodePlatform.aiClient.replace(sentinel),
          SessionRunnerModel.node.replace(
            Layer.succeed(SessionRunnerModel.Service, {
              select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
              resolve: () =>
                Effect.succeed(
                  SessionRunnerModel.resolved(
                    LanguageModel.make({
                      id: "u13",
                      provider: "fixture",
                      api: OpenAIChat.api.with({ baseURL: "https://example.test", metadataKey: "openai" }),
                    }),
                    {
                      capabilities: { tools: true, input: ["text"], output: ["text"] },
                      cost: [],
                      limit: { context: 200_000, output: 32_000 },
                    },
                  ),
                ),
            }),
          ),
          ...extra,
        ]),
      ),
    )
    const target = placement?.target ?? (yield* ref)
    const otherTarget = placement?.other ?? (yield* ref)
    const sessions = Context.get(context, Session.Service)
    const selected = yield* sessions.create({ location: target, title: "preserve", metadata: { fixture: "u13" } })
    const resident = yield* sessions.create({
      location: target,
      permissions: [{ action: "read", resource: "*", effect: "ask" }],
    })
    const other = yield* sessions.create({ location: otherTarget })
    const locations = Context.get(context, LocationServiceMap.Service)
    const reload = Context.get(context, MkChadLocationReload.Service)
    const db = Context.get(context, Database.Service).db
    const bus = Context.get(context, Bus.Service)
    const admission = MkChadAdmission.make(db)
    return {
      context,
      selected,
      resident,
      other,
      locations,
      reload,
      sessions,
      db,
      bus,
      admission,
      input: { sessionID: selected.id, expectedLocation: selected.location },
      llm: Context.get(context, TestLLM.Test),
    }
  })

it.live(
  "confirmed native replacement preserves resident history/baselines, placement and sibling owner; no provider work",
  () =>
    Effect.gen(function* () {
      const f = yield* setup()
      const first = yield* f.locations.contextEffect(f.selected.location)
      const sibling = yield* f.locations.contextEffect(f.other.location)
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "retained visible history", resume: false })
      yield* SessionInbox.promote(f.db, f.bus, f.selected.id, "input").pipe(Effect.provideContext(f.context))
      const history = yield* f.sessions.messages({ sessionID: f.selected.id })
      expect(history.length).toBeGreaterThan(0)
      for (const session of [f.selected, f.resident, f.other])
        yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: session.id, delta: {} })
      const before = yield* Effect.forEach([f.selected, f.resident, f.other], (session) => f.sessions.get(session.id))
      expect(yield* f.reload.reload(f.input)).toEqual({ type: "completed" })
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(true)
      const next = yield* f.locations.contextEffect(f.selected.location)
      expect(next).not.toBe(first)
      expect(Context.get(next, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(yield* f.locations.contextEffect(f.other.location)).toBe(sibling)
      for (const session of before) {
        expect(yield* f.sessions.get(session.id)).toEqual(session)
        expect(yield* InstructionState.current(f.db, session.id)).toEqual({})
        expect(yield* f.sessions.messages({ sessionID: session.id })).toEqual(
          session.id === f.selected.id ? history : [],
        )
      }
      expect(yield* f.admission.observe(f.resident.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "new explicit admission", resume: false })
      expect(yield* f.sessions.inbox(f.selected.id)).toHaveLength(1)
      expect(yield* f.llm.requests()).toEqual([])
    }),
)

for (const category of [
  "queue",
  "steer",
  "job",
  "claim",
  "permission",
  "form",
  "global",
  "private-global",
  "unknown-shell",
] as const)
  it.effect(`resident or native whole-owner ${category} refuses before disposal and preserves reply/admission`, () =>
    Effect.gen(function* () {
      const f = yield* setup()
      const first = yield* f.locations.contextEffect(f.selected.location)
      let local = first
      if (category === "private-global" || category === "unknown-shell") {
        if (!f.locations.instances) return yield* Effect.die("Missing private registry")
        const privateOwner = yield* f.locations.instances((at, _key, host) =>
          Instance.layer(at, {
            host,
            replacements:
              category === "unknown-shell"
                ? [
                    Shell.node.replace(
                      Shell.node.mapLayer((layer) =>
                        Layer.effect(
                          Shell.Service,
                          Effect.gen(function* () {
                            const shell = yield* Shell.Service
                            return { ...shell, observeActivity: undefined }
                          }),
                        ).pipe(Layer.provide(layer)),
                      ),
                    ),
                  ]
                : [],
          }),
        )
        local = yield* Layer.build(privateOwner.get(f.selected.location, "private"))
      }
      const forms = Context.get(local, Form.Service)
      const permission = Context.get(local, Permission.Service)
      if (category === "queue" || category === "steer")
        yield* f.sessions.prompt({ sessionID: f.resident.id, text: "retained", delivery: category, resume: false })
      if (category === "job")
        yield* Context.get(f.context, Job.Service).start({
          id: "held-u13",
          type: "fixture",
          metadata: { sessionID: f.resident.id },
          run: Effect.never,
        })
      if (category === "claim") yield* Context.get(f.context, SessionStore.Service).claim(f.resident.id)
      if (category === "permission") {
        const pending = yield* permission.ask({ sessionID: f.resident.id, action: "read", resources: ["fixture"] })
        expect(pending.effect).toBe("ask")
      }
      const form =
        category === "form" || category === "global" || category === "private-global"
          ? yield* forms.create({
              sessionID: category === "form" ? f.resident.id : "global",
              title: "retained",
              fields: [{ type: "string", key: "answer" }],
            })
          : undefined
      expect(yield* f.reload.reload(f.input)).toEqual({ type: "refused", reason: "blocked" })
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(yield* f.locations.contextEffect(f.selected.location)).toBe(first)
      if (form) {
        yield* forms.reply({ id: form.id, answer: { answer: "still replyable" } })
        expect(yield* forms.state(form.id)).toEqual({ status: "answered", answer: { answer: "still replyable" } })
      }
      if (category === "permission") {
        const pending = yield* permission.list()
        const request = pending[0]
        if (!request) return yield* Effect.die("Pending permission lost")
        yield* permission.reply({ requestID: request.id, reply: "once" })
      }
      yield* f.admission.work({ sessionID: f.resident.id }, Effect.void)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

it.effect("stale directory/workspace and overlapping resident control refuse before closing or warming", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const first = yield* f.locations.contextEffect(f.selected.location)
    expect(yield* f.reload.reload({ ...f.input, expectedLocation: f.other.location })).toEqual({
      type: "refused",
      reason: "stale_context",
    })
    expect(
      yield* f.reload.reload({
        ...f.input,
        expectedLocation: { ...f.input.expectedLocation, workspaceID: Workspace.ID.make("wrk_u13_stale") },
      }),
    ).toEqual({ type: "refused", reason: "stale_context" })
    const entered = yield* Deferred.make<void>()
    const held = yield* f.admission
      .withSession(f.resident.id, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)))
      .pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(entered)
    expect(yield* f.reload.reload(f.input)).toEqual({ type: "refused", reason: "control_in_progress" })
    expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
    yield* Fiber.interrupt(held)
    expect(yield* f.locations.contextEffect(f.selected.location)).toBe(first)
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.effect("a failed native execution resource gate is unknown after visible idle, not permission to dispose", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const execution = Context.get(f.context, SessionExecution.Service)
    if (!execution.startOwned) return yield* Effect.die("Missing native execution owner")
    const owner = yield* execution.startOwned(f.selected.id, (drain) =>
      Effect.addFinalizer(() => Effect.die("actual drain resource close failed")).pipe(Effect.andThen(drain)),
    )
    if (!owner) return yield* Effect.die("Unexpected busy fixture")
    yield* owner.completion.pipe(Effect.exit)
    expect(Exit.isFailure(yield* owner.resources.pipe(Effect.exit))).toBe(true)
    expect(yield* execution.isActive(f.selected.id)).toBe(false)
    expect(yield* f.reload.reload(f.input)).toEqual({ type: "refused", reason: "blocked" })
    expect(yield* f.locations.has(f.selected.location)).toBe(true)
  }),
)

it.effect("cold exact Location constructs a graph but does not wait for asynchronous plugin activation", () =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const f = yield* setup([
      SdkPlugins.node.replace(
        Layer.succeed(SdkPlugins.Service, {
          register: () => Effect.void,
          all: () => [
            {
              id: "u13.lazy",
              revision: "1",
              source: { type: "sdk" },
              effect: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
            },
          ],
        }),
      ),
    ])
    yield* Effect.gen(function* () {
      expect(yield* f.locations.has(f.selected.location)).toBe(false)
      expect(yield* f.reload.reload(f.input)).toEqual({ type: "completed" })
      yield* Deferred.await(entered)
      const ready = yield* f.locations.contextEffect(f.selected.location)
      expect(Context.get(ready, LocationLifecycle.Service).isClosed()).toBe(false)
      expect(Deferred.isDoneUnsafe(release)).toBe(false)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      expect(yield* f.llm.requests()).toEqual([])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }),
)

for (const placement of ["target", "other"] as const)
  it.effect(
    `pending private graph at ${placement} Location is observed without boot/borrow and never disposed by inspection`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup()
        const first = yield* f.locations.contextEffect(f.selected.location)
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        if (!f.locations.instances) return yield* Effect.die("Missing native private owner")
        const privateOwner = yield* f.locations.instances((at, _key, host) =>
          Layer.unwrap(
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as(Instance.layer(at, { host })),
            ),
          ),
        )
        yield* Effect.gen(function* () {
          const pending = yield* Effect.scoped(
            Layer.build(privateOwner.get(placement === "target" ? f.selected.location : f.other.location, "pending")),
          ).pipe(Effect.forkScoped({ startImmediately: true }))
          yield* Deferred.await(entered)
          expect(yield* f.reload.reload(f.input)).toEqual(
            placement === "target" ? { type: "refused", reason: "blocked" } : { type: "completed" },
          )
          expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(placement === "other")
          expect(pending.pollUnsafe()).toBeUndefined()
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(pending)
        }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      }),
  )

it.live(
  "active resident execution refuses without cancellation; an active other Location does not block replacement",
  () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const target = Location.Ref.make({ directory: AbsolutePath.make(`${root.path}/source`) })
      const other = Location.Ref.make({ directory: AbsolutePath.make(`${root.path}/linked`) })
      yield* Effect.promise(async () => {
        await initRepo(target.directory)
        await git(target.directory, "worktree", "add", "--detach", other.directory, "HEAD")
      })
      const f = yield* setup([], { target, other })
      expect(f.other.projectID).toBe(f.selected.projectID)
      const gate = yield* f.llm.gate()
      yield* f.sessions.prompt({ sessionID: f.resident.id, text: "explicit resident work" })
      yield* gate.started
      const first = yield* f.locations.contextEffect(f.selected.location)
      expect(yield* f.reload.reload(f.input)).toEqual({ type: "refused", reason: "blocked" })
      expect(yield* Context.get(f.context, SessionExecution.Service).isActive(f.resident.id)).toBe(true)
      expect(Context.get(first, LocationLifecycle.Service).isClosed()).toBe(false)
      yield* gate.release
      yield* f.sessions.wait(f.resident.id)
      const siblingGate = yield* f.llm.gate()
      yield* f.sessions.prompt({ sessionID: f.other.id, text: "explicit other work" })
      yield* siblingGate.started
      const sibling = yield* f.locations.contextEffect(f.other.location)
      expect(yield* f.reload.reload(f.input)).toEqual({ type: "completed" })
      expect(yield* Context.get(f.context, SessionExecution.Service).isActive(f.other.id)).toBe(true)
      expect(yield* f.locations.contextEffect(f.other.location)).toBe(sibling)
      yield* siblingGate.release
      yield* f.sessions.wait(f.other.id)
    }),
)

for (const outcome of ["held", "failed"] as const)
  it.live(
    `independent private native Shell ${outcome} process finalizer blocks after visible exit, without cancelling other work`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup()
        if (!f.locations.instances) return yield* Effect.die("Missing native private registry")
        const privateOwner = yield* f.locations.instances((at, _key, host) => Instance.layer(at, { host }))
        const local = yield* Layer.build(privateOwner.get(f.selected.location, "private-shell"))
        yield* Context.get(local, Plugin.Service).awaitActivation
        const environment = Context.get(local, Environment.Service)
        const shell = Context.get(local, Shell.Service)
        const observe = shell.observeActivity
        if (!observe) return yield* Effect.die("Missing native resource observation")
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.gen(function* () {
          const info = yield* shell.create({
            shell: process.platform === "win32" ? "cmd.exe" : "sh",
            command: "exit 0",
            timeout: 0,
            environment: {
              ...environment,
              spawner: {
                ...environment.spawner,
                spawn: (command) =>
                  environment.spawner
                    .spawn(command)
                    .pipe(
                      Effect.tap(() =>
                        Effect.addFinalizer(() =>
                          Deferred.succeed(entered, undefined).pipe(
                            Effect.andThen(Deferred.await(release)),
                            Effect.andThen(
                              outcome === "failed" ? Effect.die("native Shell finalizer failed") : Effect.void,
                            ),
                          ),
                        ),
                      ),
                    ),
              },
            },
          })
          yield* Deferred.await(entered)
          expect((yield* shell.wait(info.id)).status).toBe("exited")
          expect(yield* shell.list()).toEqual([])
          expect(yield* observe()).toEqual({ active: true, known: true })
          if (outcome === "failed") {
            yield* Deferred.succeed(release, undefined)
            yield* observe().pipe(
              Effect.tap(() => Effect.yieldNow),
              Effect.repeat({ until: (state) => !state.known }),
              Effect.timeout("2 seconds"),
            )
          }
          expect(yield* f.reload.reload(f.input)).toEqual({ type: "refused", reason: "blocked" })
          expect(Context.get(local, LocationLifecycle.Service).isClosed()).toBe(false)
          yield* f.admission.work({ sessionID: f.other.id }, Effect.void)
          expect(yield* f.llm.requests()).toEqual([])
        }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      }),
  )

it.effect(
  "reload-only global-Form registration fence drains earlier publication, refuses late registration and leaves Session/directory fences independent",
  () =>
    Effect.gen(function* () {
      const f = yield* setup()
      const local = yield* f.locations.contextEffect(f.selected.location)
      const forms = Context.get(local, Form.Service)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const unsubscribe = yield* f.bus.listen((event) =>
        event.type === Form.Event.Created.type
          ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.void,
      )
      yield* Effect.gen(function* () {
        const creating = yield* forms
          .create({ sessionID: "global", title: "earlier", fields: [{ type: "string", key: "answer" }] })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        const changing = yield* f.reload.reload(f.input).pipe(Effect.forkScoped({ startImmediately: true }))
        expect(changing.pollUnsafe()).toBeUndefined()
        expect(
          (yield* forms
            .create({ sessionID: "global", title: "late", fields: [{ type: "string", key: "answer" }] })
            .pipe(Effect.flip))._tag,
        ).toBe("MkChadControls.InProgress")
        yield* Deferred.succeed(release, undefined)
        const form = yield* Fiber.join(creating)
        expect(yield* Fiber.join(changing)).toEqual({ type: "refused", reason: "blocked" })
        expect(yield* forms.state(form.id)).toEqual({ status: "pending" })
        yield* forms.reply({ id: form.id, answer: { answer: "retained" } })
        yield* f.admission.withSession(
          f.selected.id,
          forms.create({ sessionID: "global", title: "independent", fields: [{ type: "string", key: "answer" }] }),
        )
        yield* f.admission.withLocation(
          f.selected.location,
          forms.create({
            sessionID: "global",
            title: "directory independent",
            fields: [{ type: "string", key: "answer" }],
          }),
        )
        expect(Context.get(local, LocationLifecycle.Service).isClosed()).toBe(false)
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined).pipe(Effect.andThen(unsubscribe))))
    }),
)

for (const fault of [
  "closure-held",
  "closure-failed",
  "build-failed",
  "build-failed-closing",
  "build-held",
  "caller-lost",
] as const)
  it.effect(`native ${fault} retains exact routing/admission until the original terminal lifecycle result`, () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let builds = 0
      let closes = 0
      const f = yield* setup([
        LocationWatcher.node.replace(
          LocationWatcher.node.mapLayer((layer) =>
            layer.pipe(
              Layer.tap(() =>
                Effect.gen(function* () {
                  const build = ++builds
                  yield* Effect.addFinalizer(() =>
                    Effect.gen(function* () {
                      if (build === 2 && fault === "build-failed-closing") {
                        yield* Deferred.succeed(entered, undefined)
                        yield* Deferred.await(release)
                      }
                      if (build !== 1) return
                      if (fault === "closure-held" || fault === "closure-failed" || fault === "caller-lost") {
                        yield* Deferred.succeed(entered, undefined)
                        yield* Deferred.await(release)
                      }
                      closes++
                      if (fault === "closure-failed") return yield* Effect.die("original native Scope.close failed")
                    }),
                  )
                  if (build !== 2) return
                  if (fault === "build-failed" || fault === "build-failed-closing")
                    return yield* Effect.die("native replacement build failed")
                  if (fault === "build-held") {
                    yield* Deferred.succeed(entered, undefined)
                    yield* Deferred.await(release)
                  }
                }),
              ),
            ),
          ),
        ),
      ])
      yield* Effect.gen(function* () {
        const borrower = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(borrower, Exit.void))
        yield* f.locations.contextEffect(f.selected.location).pipe(Scope.provide(borrower))
        const changing = yield* f.reload.reload(f.input).pipe(Effect.forkScoped({ startImmediately: true }))
        if (fault === "build-failed") {
          expect(yield* Fiber.join(changing)).toEqual({ type: "recovery_failed" })
          expect(closes).toBe(1)
          expect(builds).toBe(2)
          yield* f.admission.work({ sessionID: f.resident.id }, Effect.void)
          return
        }
        yield* Deferred.await(entered)
        yield* Scope.close(borrower, Exit.void)
        expect(changing.pollUnsafe()).toBeUndefined()
        expect(builds).toBe(fault === "build-held" || fault === "build-failed-closing" ? 2 : 1)
        expect(closes).toBe(fault === "build-held" || fault === "build-failed-closing" ? 1 : 0)
        const reading = yield* f.locations
          .contextEffect(f.selected.location)
          .pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }))
        expect(reading.pollUnsafe()).toBeUndefined()
        expect(yield* f.reload.reload(f.input)).toEqual({ type: "refused", reason: "control_in_progress" })
        expect(yield* Context.get(f.context, MkChadContextReload.Service).reload({ sessionID: f.resident.id })).toEqual(
          { type: "refused", reason: "control_in_progress" },
        )
        expect((yield* f.admission.work({ sessionID: f.resident.id }, Effect.void).pipe(Effect.flip))._tag).toBe(
          "MkChadControls.InProgress",
        )
        yield* f.admission.work({ sessionID: f.other.id }, Effect.void)
        if (fault === "caller-lost") yield* Fiber.interrupt(changing)
        if (fault === "closure-held" || fault === "build-held" || fault === "build-failed-closing") {
          yield* TestClock.adjust("5 seconds")
          expect(changing.pollUnsafe()).toBeUndefined()
          yield* TestClock.adjust("5 seconds")
          expect(yield* Fiber.join(changing)).toEqual({ type: "uncertain" })
        }
        expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
        // Do not let an independent read retry a failed build after the old close fails.
        yield* Fiber.interrupt(reading)
        const reopened = yield* f.admission
          .whenOpen({ sessionID: f.resident.id })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(reopened)
        if (fault === "closure-failed") expect(yield* Fiber.join(changing)).toEqual({ type: "recovery_failed" })
        expect(closes).toBe(1)
        expect(builds).toBe(fault === "closure-failed" ? 1 : 2)
        yield* f.admission.work({ sessionID: f.resident.id }, Effect.void)
        expect(yield* f.llm.requests()).toEqual([])
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )

it.effect("the last ordinary borrower cannot steal first Scope.close while native shutdown notification is held", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const borrower = yield* Scope.make()
    yield* Effect.addFinalizer(() => Scope.close(borrower, Exit.void))
    const first = yield* f.locations.contextEffect(f.selected.location).pipe(Scope.provide(borrower))
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const unsubscribe = yield* f.bus.listen((event) =>
      event.type === LocationEvent.Shutdown.type
        ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
        : Effect.void,
    )
    yield* Effect.gen(function* () {
      const reloading = yield* f.reload.reload(f.input).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      yield* Scope.close(borrower, Exit.void)
      expect(reloading.pollUnsafe()).toBeUndefined()
      expect((yield* f.admission.observe(f.resident.id, f.selected.location)).control).toBe("location")
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(reloading)).toEqual({ type: "completed" })
      const replacement = yield* f.locations.contextEffect(f.selected.location)
      expect(replacement).not.toBe(first)
      expect(Context.get(replacement, LocationLifecycle.Service).isClosed()).toBe(false)
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined).pipe(Effect.andThen(unsubscribe))))
  }),
)
