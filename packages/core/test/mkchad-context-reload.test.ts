import { expect } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { TestLLM } from "@opencode/ai/testing"
import { LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { LayerNodePlatform } from "../src/effect/app-node-platform"
import { SessionRunnerModel } from "../src/session/runner/model"
import { SessionExecution } from "../src/session/execution"
import { SessionInbox } from "../src/session/inbox"
import { SessionTable } from "../src/session/sql"
import { EventTable } from "../src/event/sql"
import { eq } from "drizzle-orm"
import { Environment } from "../src/environment/index"
import { Shell } from "../src/shell"
import { Form } from "../src/form"
import { Permission } from "../src/permission"
import { Plugin } from "../src/plugin"
import { InstructionDiscovery } from "../src/instruction-discovery"
import { Instance } from "../src/instance"
import { Tool } from "../src/tool"
import { executeTool, toolIdentity } from "./lib/tool"
import { execFileSync } from "node:child_process"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Database } from "../src/database/database"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { Bus } from "../src/bus"
import { Job } from "../src/job"
import { JobTable } from "../src/job/sql"
import { SessionMessage } from "../src/session/message"
import { PersistentPty } from "../src/persistent-pty"
import { Session } from "../src/session"
import { SessionEvent } from "../src/session/event"
import { InstructionState } from "../src/session/instruction-state"
import { Instructions } from "../src/instructions/index"
import { MkChadAdmission } from "../src/session/mkchad-admission"
import { MkChadContextReload } from "../src/session/mkchad-context-reload"
import { LocationServiceMap } from "../src/location-service-map"
import { Watcher } from "../src/filesystem/watcher"
import { AbsolutePath } from "../src/schema"
import { testEffect } from "./lib/effect"
import { offlineModels } from "./fixture/models"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { disabledPersistentPtyLayer } from "./fixture/persistent-pty"

const sentinel = TestLLM.testLayer({ fallback: TestLLM.text("fixture answer", "u11") })
const it = testEffect(
  Layer.merge(
    sentinel,
    AppNodeBuilder.build(
      LayerNode.group([
        MkChadContextReload.node,
        Session.node,
        SessionExecution.node,
        SessionInbox.node,
        Database.node,
        Bus.node,
        Job.node,
        LocationServiceMap.node,
      ]),
      [
        Global.node.replace(tempGlobalLayer),
        offlineModels,
        Watcher.node.replace(Watcher.configured({ enabled: false })),
        PersistentPty.node.replace(disabledPersistentPtyLayer),
        Bus.node.replace(Bus.configured({ persist: true })),
        LayerNodePlatform.aiClient.replace(sentinel),
        SessionRunnerModel.node.replace(
          Layer.succeed(SessionRunnerModel.Service, {
            select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(
                  LanguageModel.make({
                    id: "u11",
                    provider: "fixture",
                    api: OpenAIChat.api.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }),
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
      ],
    ),
  ),
)

const setup = Effect.gen(function* () {
  const sessions = yield* Session.Service
  const db = (yield* Database.Service).db
  const bus = yield* Bus.Service
  const directory = yield* tmpdirScoped()
  const selected = yield* sessions.create({
    location: { directory: AbsolutePath.make(directory.path) },
    model: Model.Ref.make({ id: Model.ID.make("u11"), providerID: Provider.ID.make("fixture") }),
    permissions: [{ action: "read", resource: "*", effect: "ask" }],
  })
  const other = yield* sessions.create({ location: selected.location })
  const source = Instructions.make({
    key: Instructions.Key.make("u11/context"),
    codec: Schema.toCodecJson(Schema.String),
    read: Effect.succeed("retained baseline"),
    render: { initial: String, changed: (_previous, current) => current, removed: String },
  })
  yield* InstructionState.prepare(db, bus, source, selected.id)
  yield* InstructionState.prepare(db, bus, source, other.id)
  const reload = yield* MkChadContextReload.Service
  const locations = yield* LocationServiceMap.Service
  const context = yield* locations.contextEffect(selected.location)
  yield* Context.get(context, Plugin.Service).awaitActivation
  return {
    sessions,
    db,
    bus,
    selected,
    other,
    reload,
    context,
    locations,
    admission: MkChadAdmission.make(db),
    llm: yield* TestLLM.Test,
  }
})

for (const outcome of ["terminal", "success", "failure", "timeout", "interrupt"] as const)
  it.effect(`selected reload joins the exact native Job finalizer: ${outcome}`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const otherBaseline = yield* InstructionState.current(f.db, f.other.id)
      const jobs = yield* Job.Service
      const started = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const job = yield* jobs.startTracked({
        id: "u11-finalizer",
        type: "fixture",
        metadata: { sessionID: f.selected.id },
        run: Effect.addFinalizer(() =>
          Deferred.succeed(closing, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(outcome === "failure" ? Effect.die("u11 native closure failure") : Effect.void),
          ),
        ).pipe(
          Effect.andThen(Deferred.succeed(started, undefined)),
          Effect.andThen(outcome === "terminal" ? Effect.succeed("done") : Effect.never),
        ),
      })
      yield* Deferred.await(started)
      if (outcome === "terminal") yield* Deferred.await(closing)
      const reloading = yield* f.reload
        .reload({ sessionID: f.selected.id })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      expect(
        yield* Effect.raceFirst(
          Deferred.await(closing).pipe(Effect.as("closing")),
          Fiber.join(reloading).pipe(Effect.as("early result")),
        ),
      ).toBe("closing")
      expect((yield* jobs.observeExecution(job.execution)).state).toBe("unsettled")
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(reloading.pollUnsafe()).toBeUndefined()
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "refused",
        reason: "control_in_progress",
      })
      expect(
        Exit.isFailure(
          yield* f.sessions.prompt({ sessionID: f.selected.id, text: "blocked", resume: false }).pipe(Effect.exit),
        ),
      ).toBe(true)
      yield* f.sessions.prompt({ sessionID: f.other.id, text: "unrelated", resume: false })
      if (outcome === "timeout") yield* TestClock.adjust("5 seconds")
      if (outcome === "interrupt") yield* Fiber.interrupt(reloading)
      if (outcome === "terminal" || outcome === "success" || outcome === "failure")
        yield* Deferred.succeed(release, undefined)
      if (outcome !== "interrupt")
        expect(yield* Fiber.join(reloading)).toEqual(
          outcome === "terminal" || outcome === "success"
            ? { type: "interrupted_complete" }
            : {
                type: "failed_before_reset",
                interrupted: true,
                reason: outcome === "failure" ? "quiescence_failed" : "quiescence_timeout",
              },
        )
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(
        outcome === "terminal" || outcome === "success" ? undefined : baseline,
      )
      expect(yield* InstructionState.current(f.db, f.other.id)).toEqual(otherBaseline)
      expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "restored", resume: false })
      yield* Deferred.succeed(release, undefined)
    }),
  )

it.effect(
  "idle reload preserves sibling history and policy; only the next explicit request discovers a fresh baseline",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const discovery = Context.get(f.context, InstructionDiscovery.Service)
      const first = yield* discovery.transform((editor) =>
        editor.add(
          new InstructionDiscovery.File({
            path: AbsolutePath.make(`${f.selected.location.directory}/AGENTS.md`),
            content: "U11_OLD_POLICY",
          }),
        ),
      )
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "initial" })
      yield* f.sessions.wait(f.selected.id)
      expect(JSON.stringify(yield* f.llm.requests())).toContain("U11_OLD_POLICY")
      const history = yield* f.sessions.messages({ sessionID: f.selected.id })
      const siblingHistory = yield* f.sessions.messages({ sessionID: f.other.id })
      const siblingBaseline = yield* InstructionState.current(f.db, f.other.id)
      const before = yield* f.sessions.get(f.selected.id)
      const requests = (yield* f.llm.requests()).length
      yield* first.dispose
      yield* discovery.transform((editor) =>
        editor.add(
          new InstructionDiscovery.File({
            path: AbsolutePath.make(`${f.selected.location.directory}/AGENTS.md`),
            content: "U11_NEW_POLICY",
          }),
        ),
      )
      let notifications = 0
      yield* f.bus.listen((event) =>
        event.type !== SessionEvent.InstructionsReset.type
          ? Effect.void
          : Effect.gen(function* () {
              expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({
                control: "none",
                claims: 0,
              })
              notifications++
            }),
      )
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "idle_complete" })
      expect(notifications).toBe(1)
      expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
      expect(yield* InstructionState.current(f.db, f.other.id)).toEqual(siblingBaseline)
      expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
      expect(yield* f.sessions.messages({ sessionID: f.other.id })).toEqual(siblingHistory)
      expect(yield* f.sessions.get(f.selected.id)).toEqual(before)
      expect((yield* f.llm.requests()).length).toBe(requests)
      const durable = yield* f.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, f.selected.id))
        .all()
        .pipe(Effect.orDie)
      yield* f.bus.remove(f.selected.id)
      yield* f.db.delete(SessionTable).where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie)
      for (const row of durable.toSorted((a, b) => a.seq - b.seq))
        yield* f.bus.replay({
          id: row.id,
          type: row.type,
          created: row.created,
          seq: row.seq,
          aggregateID: row.aggregate_id,
          data: row.data,
        })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
      expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
      expect(Context.get(yield* f.locations.contextEffect(f.selected.location), InstructionDiscovery.Service)).toBe(
        discovery,
      )
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "explicit next" })
      yield* f.sessions.wait(f.selected.id)
      const next = JSON.stringify((yield* f.llm.requests()).at(-1))
      expect(next).toContain("U11_NEW_POLICY")
      expect(next).not.toContain("U11_OLD_POLICY")
    }),
)

for (const failure of [false, true])
  it.effect(`active native drain closure and lifecycle precede reset: ${failure ? "failure" : "success"}`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const execution = yield* SessionExecution.Service
      if (!execution.startOwned) return yield* Effect.die("Native execution owner missing")
      const started = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const owned = yield* execution.startOwned(f.selected.id, () =>
        Effect.addFinalizer(() =>
          Deferred.succeed(closing, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(failure ? Effect.die("native drain finalizer failure") : Effect.void),
          ),
        ).pipe(Effect.andThen(Deferred.succeed(started, undefined)), Effect.andThen(Effect.never)),
      )
      expect(owned).toBeDefined()
      yield* Deferred.await(started)
      const reloading = yield* f.reload
        .reload({ sessionID: f.selected.id })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(closing)
      expect(yield* execution.isActive(f.selected.id)).toBe(true)
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(reloading.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(reloading)).toEqual(
        failure
          ? { type: "failed_before_reset", interrupted: true, reason: "quiescence_failed" }
          : { type: "interrupted_complete" },
      )
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(failure ? baseline : undefined)
      yield* execution.awaitIdle(f.selected.id)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      if (failure) expect((yield* f.reload.reload({ sessionID: f.selected.id })).type).toBe("failed_before_reset")
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

for (const kind of ["permission", "form"] as const)
  it.effect(`native ${kind} cleanup settles and standalone interactions refuse without reset`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const execution = yield* SessionExecution.Service
      if (!execution.startOwned) return yield* Effect.die("Native execution owner missing")
      const forms = Context.get(f.context, Form.Service)
      const permissions = Context.get(f.context, Permission.Service)
      const sibling = yield* forms.create({
        sessionID: f.other.id,
        title: "unrelated",
        fields: [{ key: "answer", type: "string" }],
      })
      const owned = yield* execution.startOwned(f.selected.id, () =>
        kind === "permission"
          ? permissions.assert({ sessionID: f.selected.id, action: "read", resources: ["fixture"] }).pipe(Effect.orDie)
          : forms
              .ask({ sessionID: f.selected.id, title: "pending", fields: [{ key: "answer", type: "string" }] })
              .pipe(Effect.orDie, Effect.asVoid),
      )
      expect(owned).toBeDefined()
      const count = () =>
        kind === "permission"
          ? permissions.pendingCount
            ? permissions.pendingCount(f.selected.id)
            : Effect.die("Native permission observer missing")
          : forms.pendingCount
            ? forms.pendingCount(f.selected.id)
            : Effect.die("Native Form observer missing")
      yield* count().pipe(
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: (value) => value > 0 }),
      )
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "interrupted_complete" })
      expect(yield* count()).toBe(0)
      expect(yield* forms.state(sibling.id)).toEqual({ status: "pending" })
      yield* forms.cancel(sibling.id)
      yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: f.selected.id, delta: {} })
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const standalone = yield* forms.create({
        sessionID: f.selected.id,
        title: "standalone",
        fields: [{ key: "answer", type: "string" }],
      })
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: false,
        reason: "quiescence_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(yield* forms.state(standalone.id)).toEqual({ status: "pending" })
      yield* forms.cancel(standalone.id)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

it.effect(
  "reset transaction failure rolls back baseline and event; native missing identity and unresolved claims never confirm",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const events = yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)
      yield* f.db
        .run(
          "CREATE TRIGGER u11_reset_failure BEFORE DELETE ON instruction_state BEGIN SELECT RAISE(ABORT, 'fixture reset failure'); END",
        )
        .pipe(Effect.orDie)
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: false,
        reason: "reset_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)).toEqual(events)
      const jobs = yield* Job.Service
      const started = yield* Deferred.make<void>()
      yield* jobs.start({
        id: "reset-failure-active",
        type: "fixture",
        metadata: { sessionID: f.selected.id },
        run: Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
      })
      yield* Deferred.await(started)
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: true,
        reason: "reset_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      expect((yield* f.reload.reload({ sessionID: Session.ID.make("ses_missing") }).pipe(Effect.flip))._tag).toBe(
        "Session.NotFoundError",
      )
      yield* f.db
        .update(SessionTable)
        .set({ time_suspended: 1 })
        .where(eq(SessionTable.id, f.selected.id))
        .run()
        .pipe(Effect.orDie)
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: false,
        reason: "quiescence_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(yield* f.llm.requests()).toEqual([])
    }),
)

for (const outcome of ["success", "failure", "timeout", "private"] as const)
  it.effect(`real independent Shell process finalizer joins under the fence: ${outcome}`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const privateInstances =
        outcome === "private" && f.locations.instances
          ? yield* f.locations.instances((ref, _key, host) => Instance.layer(ref, { host }))
          : undefined
      const context = privateInstances
        ? yield* Layer.build(privateInstances.get(f.selected.location, "u11-private"))
        : f.context
      const shell = Context.get(context, Shell.Service)
      const environment = Context.get(context, Environment.Service)
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const info = yield* shell.create({
        shell: process.platform === "win32" ? "cmd.exe" : "sh",
        command: "exit 0",
        timeout: 0,
        metadata: { sessionID: f.selected.id },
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
                      Deferred.succeed(closing, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.andThen(outcome === "failure" ? Effect.die("real Shell closure failure") : Effect.void),
                      ),
                    ),
                  ),
                ),
          },
        },
      })
      yield* Deferred.await(closing)
      expect((yield* shell.wait(info.id)).status).toBe("exited")
      const reloading = yield* f.reload
        .reload({ sessionID: f.selected.id })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* f.admission.observe(f.selected.id, f.selected.location).pipe(
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: (state) => state.control === "session" }),
      )
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(reloading.pollUnsafe()).toBeUndefined()
      if (outcome === "timeout") yield* TestClock.adjust("5 seconds")
      if (outcome !== "timeout") yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(reloading)).toEqual(
        outcome === "success" || outcome === "private"
          ? { type: "interrupted_complete" }
          : {
              type: "failed_before_reset",
              interrupted: true,
              reason: outcome === "timeout" ? "quiescence_timeout" : "quiescence_failed",
            },
      )
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(
        outcome === "success" || outcome === "private" ? undefined : baseline,
      )
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      expect(yield* f.llm.requests()).toEqual([])
      yield* Deferred.succeed(release, undefined)
    }),
  )

for (const timeout of [false, true])
  it.effect(
    `descendant native drains outlive settled bridge Jobs and gate reset through lifecycle${timeout ? " with timeout" : ""}`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup
        const child = yield* f.sessions.create({ parentID: f.selected.id })
        const descendant = yield* f.sessions.create({ parentID: child.id })
        const jobs = yield* Job.Service
        const execution = yield* SessionExecution.Service
        if (!execution.startOwned) return yield* Effect.die("Missing native execution")
        const started = yield* Deferred.make<void>()
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const lifecycle = yield* Deferred.make<void>()
        const releaseLifecycle = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() =>
          Deferred.succeed(release, undefined).pipe(Effect.andThen(Deferred.succeed(releaseLifecycle, undefined))),
        )
        const owned = yield* execution.startOwned(descendant.id, () =>
          Effect.addFinalizer(() =>
            Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
          ).pipe(Effect.andThen(Deferred.succeed(started, undefined)), Effect.andThen(Effect.never)),
        )
        expect(owned).toBeDefined()
        yield* Deferred.await(started)
        yield* f.bus.listen((event) =>
          event.type === SessionEvent.Execution.Interrupted.type &&
          Schema.is(SessionEvent.Execution.Interrupted.data)(event.data) &&
          event.data.sessionID === descendant.id
            ? Deferred.succeed(lifecycle, undefined).pipe(
                Effect.andThen(Deferred.await(releaseLifecycle)),
                Effect.asVoid,
              )
            : Effect.void,
        )
        const waiter = yield* jobs.start({
          id: descendant.id,
          type: "subagent",
          background: true,
          recovery: {
            kind: "subagent",
            parentSessionID: child.id,
            childSessionID: descendant.id,
            agent: "general",
            description: "descendant",
          },
          run: execution.resume(descendant.id).pipe(Effect.as("done")),
        })
        yield* jobs.start({
          id: child.id,
          type: "subagent",
          recovery: {
            kind: "subagent",
            parentSessionID: f.selected.id,
            childSessionID: child.id,
            agent: "general",
            description: "settled bridge",
          },
          run: Effect.succeed("bridge done"),
        })
        yield* jobs.wait({ id: child.id })
        const baseline = yield* InstructionState.current(f.db, f.selected.id)
        const reloading = yield* f.reload
          .reload({ sessionID: f.selected.id })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        expect(
          yield* Effect.raceFirst(
            Deferred.await(closing).pipe(Effect.as("closing")),
            Fiber.join(reloading).pipe(Effect.as("early")),
          ),
        ).toBe("closing")
        expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
        expect(reloading.pollUnsafe()).toBeUndefined()
        if (timeout) {
          yield* TestClock.adjust("5 seconds")
          expect(yield* Fiber.join(reloading)).toEqual({
            type: "failed_before_reset",
            interrupted: true,
            reason: "quiescence_timeout",
          })
          yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
        }
        yield* Deferred.succeed(release, undefined)
        yield* Deferred.await(lifecycle)
        expect(yield* execution.isActive(descendant.id)).toBe(true)
        expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
        if (!timeout) expect(reloading.pollUnsafe()).toBeUndefined()
        yield* Deferred.succeed(releaseLifecycle, undefined)
        if (!timeout) expect(yield* Fiber.join(reloading)).toEqual({ type: "interrupted_complete" })
        yield* execution.awaitIdle(descendant.id)
        expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(timeout ? baseline : undefined)
        expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
        expect(yield* f.llm.requests()).toEqual([])
        expect(waiter.notificationID).toBeDefined()
        yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      }),
  )

it.effect("postcommit response interruption leaves one reset and restored admission without retry", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const notified = yield* Deferred.make<void>()
    yield* f.bus.listen((event) =>
      event.type === SessionEvent.InstructionsReset.type
        ? Deferred.succeed(notified, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.void,
    )
    const reloading = yield* f.reload
      .reload({ sessionID: f.selected.id })
      .pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(notified)
    expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
    expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
    yield* Fiber.interrupt(reloading)
    expect(
      (yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)).filter(
        (event) => event.type === Bus.versionedType(SessionEvent.InstructionsReset.type, 1),
      ),
    ).toHaveLength(1)
    yield* f.sessions.prompt({ sessionID: f.selected.id, text: "after uncertain response", resume: false })
    expect(yield* f.llm.requests()).toEqual([])
  }),
)

it.effect(
  "ordinary background subagent settles through native report ownership without an automatic provider restart",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const parent = yield* f.sessions.create({
        location: f.selected.location,
        model: f.selected.model,
        permissions: [{ action: "*", resource: "*", effect: "allow" }],
      })
      yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: parent.id, delta: {} })
      const gate = yield* f.llm.gate()
      yield* Effect.addFinalizer(() => gate.release)
      const result = yield* executeTool(Context.get(f.context, Tool.Service), {
        sessionID: parent.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "u11-background-child",
          name: "subagent",
          input: { agent: "general", description: "native child", prompt: "existing work", background: true },
        },
      })
      expect(result.status).toBe("completed")
      yield* gate.started
      const jobs = yield* Job.Service
      const pending = yield* jobs.pendingBackground
      expect(pending).toHaveLength(1)
      expect(yield* f.reload.reload({ sessionID: parent.id })).toEqual({ type: "interrupted_complete" })
      yield* gate.release
      const execution = yield* SessionExecution.Service
      for (const item of pending)
        if (item.recovery.kind === "subagent") yield* execution.awaitIdle(item.recovery.childSessionID)
      yield* execution.awaitIdle(parent.id)
      expect((yield* f.llm.requests()).length).toBe(1)
      expect(yield* InstructionState.current(f.db, parent.id)).toBeUndefined()
      // Refusal retains the original durable outbox for native recovery, never
      // waiting for a parent admission fence inside child settlement.
      expect((yield* jobs.pendingBackground).every((item) => item.status !== "running")).toBe(true)
      expect(yield* f.sessions.inbox(parent.id)).toEqual([])
      yield* f.admission.work({ sessionID: parent.id }, Effect.void)
    }),
)

// FIFO supplies a deterministic live process, rather than a timer; Windows has
// no POSIX mkfifo. Process finalizer/timeout cases above cover its shared owner.
if (process.platform !== "win32")
  it.live("ordinary background Shell stops only selected work and never wakes a provider", () =>
    Effect.gen(function* () {
      const f = yield* setup
      const parent = yield* f.sessions.create({
        location: f.selected.location,
        model: f.selected.model,
        permissions: [{ action: "*", resource: "*", effect: "allow" }],
      })
      const fifo = `${parent.location.directory}/u11.fifo`
      yield* Effect.sync(() => execFileSync("mkfifo", [fifo]))
      yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: parent.id, delta: {} })
      const result = yield* executeTool(Context.get(f.context, Tool.Service), {
        sessionID: parent.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "u11-background-shell",
          name: "shell",
          input: { command: `read value < '${fifo}'`, background: true },
        },
      })
      expect(result.status).toBe("completed")
      const shell = Context.get(f.context, Shell.Service)
      expect((yield* shell.list()).length).toBe(1)
      expect(yield* f.reload.reload({ sessionID: parent.id })).toEqual({ type: "interrupted_complete" })
      expect(yield* shell.list()).toEqual([])
      expect(yield* InstructionState.current(f.db, parent.id)).toBeUndefined()
      expect(yield* f.llm.requests()).toEqual([])
      yield* f.admission.work({ sessionID: parent.id }, Effect.void)
    }),
  )

it.effect(
  "pending private graph and unrecovered running Job fail closed without baseline mutation or graph replacement",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      if (!f.locations.instances) return yield* Effect.die("Missing native private instances")
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const privateInstances = yield* f.locations.instances((ref, _key, host) =>
        Layer.unwrap(
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as(Instance.layer(ref, { host })),
          ),
        ),
      )
      const building = yield* Layer.build(privateInstances.get(f.selected.location, "u11-pending")).pipe(
        Effect.forkScoped({ startImmediately: true }),
      )
      yield* Deferred.await(entered)
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: false,
        reason: "quiescence_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(building)
      yield* f.db
        .insert(JobTable)
        .values({
          notification_id: SessionMessage.ID.create(),
          id: "u11-orphan",
          kind: "codemode",
          status: "running",
          session_id: f.selected.id,
          recovery: { kind: "codemode", sessionID: f.selected.id, jobID: "u11-orphan" },
        })
        .run()
        .pipe(Effect.orDie)
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: false,
        reason: "quiescence_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(yield* f.llm.requests()).toEqual([])
    }),
)
