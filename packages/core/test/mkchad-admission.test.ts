import { expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { Instance } from "../src/instance"
import { Environment } from "../src/environment/index"
import { PersistentPty } from "../src/persistent-pty"
import { Shell } from "../src/shell"
import { eq } from "drizzle-orm"
import { Session } from "../src/session"
import { Database } from "../src/database/database"
import { LocationServiceMap } from "../src/location-service-map"
import { AbsolutePath } from "../src/schema"
import { MkChadAdmission } from "../src/session/mkchad-admission"
import { MkChadInspect } from "../src/session/mkchad-inspect"
import { SessionInbox } from "../src/session/inbox"
import { SessionMessage } from "../src/session/message"
import { SessionEvent } from "../src/session/event"
import { SessionStore } from "../src/session/store"
import { SessionExecution } from "../src/session/execution"
import { SessionTransfer } from "../src/session/transfer"
import { Skill } from "@opencode/schema/skill"
import { JobTable } from "../src/job/sql"
import { TestClock } from "effect/testing"
import { SessionTable } from "../src/session/sql"
import { WorktreeTable } from "../src/worktree/sql"
import { Bus } from "../src/bus"
import { Form } from "../src/form"
import { Permission } from "../src/permission"
import { Plugin } from "../src/plugin"
import { PluginHooks } from "../src/plugin/hooks"
import { Command } from "../src/command"
import { Job } from "../src/job"
import { Model } from "@opencode/schema/model"
import { Agent } from "@opencode/schema/agent"
import { Money } from "@opencode/schema/money"
import { FSUtil } from "@opencode/util/fs-util"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { offlineModels } from "./fixture/models"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { initRepo } from "./fixture/git"
import { trackedFixture, trackedIt } from "./fixture/subagent"
import { disabledPersistentPtyLayer } from "./fixture/persistent-pty"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Session.node,
      Database.node,
      LocationServiceMap.node,
      MkChadInspect.node,
      SessionStore.node,
      SessionExecution.node,
      SessionTransfer.node,
      Bus.node,
      Job.node,
      SessionInbox.node,
      FSUtil.node,
    ]),
    [Global.node.replace(tempGlobalLayer), offlineModels, PersistentPty.node.replace(disabledPersistentPtyLayer)],
  ),
)

const setup = Effect.gen(function* () {
  const sessions = yield* Session.Service
  const database = yield* Database.Service
  const dir = yield* tmpdirScoped()
  const selected = yield* sessions.create({
    location: { directory: AbsolutePath.make(dir.path) },
    permissions: [{ action: "read", resource: "*", effect: "ask" }],
  })
  const locations = yield* LocationServiceMap.Service
  const context = yield* locations.contextEffect(selected.location)
  yield* Context.get(context, Plugin.Service).awaitActivation
  return { sessions, database, selected, context, controls: MkChadAdmission.make(database.db) }
})

const refused = <A, E, R>(effect: Effect.Effect<A, E, R>, scope: "session" | "location") =>
  effect.pipe(
    Effect.exit,
    Effect.map((result) => {
      expect(Exit.isFailure(result)).toBe(true)
      if (Exit.isFailure(result))
        expect(Cause.squash(result.cause)).toMatchObject({ _tag: "MkChadControls.InProgress", scope })
    }),
  )

it.live("captured native placement rechecks after delayed prompt preparation without admitting or waking", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    yield* Context.get(f.context, PluginHooks.Service).register("session", "prompt", () =>
      Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
    )
    const pending = yield* f.sessions
      .prompt({
        sessionID: f.selected.id,
        text: "captured",
        resume: false,
        expectedPlacement: { projectID: f.selected.projectID, directory: f.selected.location.directory },
      })
      .pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(entered)
    const destination = yield* tmpdirScoped()
    const bus = yield* Bus.Service
    yield* bus.publish(SessionEvent.Moved, {
      sessionID: f.selected.id,
      projectID: f.selected.projectID,
      location: { directory: AbsolutePath.make(destination.path) },
      subpath: f.selected.subpath,
    })
    yield* Deferred.succeed(release, undefined)
    const result = yield* Fiber.await(pending)
    expect(Exit.isFailure(result)).toBe(true)
    if (Exit.isFailure(result)) expect(Cause.squash(result.cause)).toMatchObject({ _tag: "Session.SubmissionConflict" })
    expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
    expect(yield* f.sessions.active).toEqual(new Set())
  }),
)

it.live("captured native placement rechecks after Shell hooks before process dispatch", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    yield* Context.get(f.context, PluginHooks.Service).register("shell", "create.before", () =>
      Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
    )
    const pending = yield* f.sessions
      .shell({
        sessionID: f.selected.id,
        command: process.platform === "win32" ? "Write-Output stale" : ":",
        expectedPlacement: { projectID: f.selected.projectID, directory: f.selected.location.directory },
      })
      .pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(entered)
    const destination = yield* tmpdirScoped()
    const bus = yield* Bus.Service
    yield* bus.publish(SessionEvent.Moved, {
      sessionID: f.selected.id,
      projectID: f.selected.projectID,
      location: { directory: AbsolutePath.make(destination.path) },
      subpath: f.selected.subpath,
    })
    yield* Deferred.succeed(release, undefined)
    const result = yield* Fiber.await(pending)
    expect(Exit.isFailure(result)).toBe(true)
    if (Exit.isFailure(result)) expect(Cause.squash(result.cause)).toMatchObject({ _tag: "Session.SubmissionConflict" })
    expect(yield* Context.get(f.context, Shell.Service).list()).toEqual([])
    expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
    expect((yield* f.sessions.messages({ sessionID: f.selected.id })).map((message) => message.type)).toEqual([
      "location-switched",
    ])
  }),
)

it.live(
  "an exact Session control refuses overlapping prompt admission before preparation while unrelated Sessions proceed",
  () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const database = yield* Database.Service
      const dir = yield* tmpdirScoped()
      const location = { directory: AbsolutePath.make(dir.path) }
      const selected = yield* sessions.create({ location })
      const unrelated = yield* sessions.create({ location })
      const controls = MkChadAdmission.make(database.db)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const control = yield* controls
        .withSession(selected.id, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))))
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      const result = yield* sessions
        .prompt({ sessionID: selected.id, text: "must refuse", resume: false })
        .pipe(Effect.exit)
      expect(Exit.isFailure(result)).toBe(true)
      if (Exit.isFailure(result))
        expect(Cause.squash(result.cause)).toMatchObject({ _tag: "MkChadControls.InProgress", scope: "session" })
      yield* sessions.prompt({ sessionID: unrelated.id, text: "unrelated", resume: false })
      expect(yield* sessions.inbox(selected.id)).toEqual([])
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(control)
      yield* sessions.prompt({ sessionID: selected.id, text: "restored", resume: false })
    }),
)

it.live(
  "command callbacks, children, Forms, raw inbox, synthetic, Shell, skill and compaction cannot bypass a Session fence",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const hooks = Context.get(f.context, PluginHooks.Service)
      let prepared = 0
      let callbacks = 0
      yield* hooks.register("session", "prompt", () =>
        Effect.sync(() => {
          prepared++
        }),
      )
      yield* Context.get(f.context, Command.Service).transform((editor) =>
        editor.add({
          name: "controlled",
          execute: () =>
            Effect.sync(() => {
              callbacks++
            }),
        }),
      )
      const entered = yield* Deferred.make<void>()
      const control = yield* f.controls
        .withSession(f.selected.id, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      yield* refused(f.sessions.userPrompt({ sessionID: f.selected.id, text: "blocked", resume: false }), "session")
      yield* refused(
        f.sessions.command({ sessionID: f.selected.id, command: "controlled", text: "blocked" }),
        "session",
      )
      yield* refused(f.sessions.create({ parentID: f.selected.id }), "session")
      yield* refused(f.sessions.fork({ sessionID: f.selected.id }), "session")
      const forms = Context.get(f.context, Form.Service)
      yield* refused(
        forms.create({ sessionID: f.selected.id, title: "blocked", fields: [{ key: "answer", type: "string" }] }),
        "session",
      )
      const permissions = Context.get(f.context, Permission.Service)
      yield* refused(permissions.ask({ sessionID: f.selected.id, action: "read", resources: ["private"] }), "session")
      const inbox = yield* SessionInbox.Service
      yield* refused(
        inbox.admit({
          sessionID: f.selected.id,
          id: SessionMessage.ID.create(),
          item: { type: "synthetic", delivery: "queue", payload: { text: "blocked" } },
        }),
        "session",
      )
      yield* refused(f.sessions.synthetic({ sessionID: f.selected.id, text: "blocked", resume: false }), "session")
      yield* refused(f.sessions.compact({ sessionID: f.selected.id }), "session")
      yield* refused(
        f.sessions.skill({ sessionID: f.selected.id, skill: Skill.ID.make("missing"), resume: false }),
        "session",
      )
      yield* refused(f.sessions.resume(f.selected.id), "session")
      const execution = yield* SessionExecution.Service
      yield* refused(execution.resume(f.selected.id), "session")
      yield* execution.wake(f.selected.id)
      expect(yield* execution.isActive(f.selected.id)).toBe(false)
      if (!execution.startOwned) return yield* Effect.die("Missing native owned execution")
      expect(yield* execution.startOwned(f.selected.id, (drain) => drain)).toBeUndefined()
      yield* refused(f.sessions.shell({ sessionID: f.selected.id, command: "must-not-run" }), "session")
      yield* refused(
        Context.get(f.context, Shell.Service).create({
          command: "must-not-run",
          timeout: 0,
          metadata: { sessionID: f.selected.id },
        }),
        "session",
      )
      expect(callbacks).toBe(0)
      expect(prepared).toBe(0)
      expect(yield* forms.list()).toEqual([])
      expect(yield* permissions.list()).toEqual([])
      expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.selected.id })).data).toEqual([])
      yield* Fiber.interrupt(control)
      yield* f.sessions.command({ sessionID: f.selected.id, command: "controlled", text: "restored" })
      expect(callbacks).toBe(1)
    }),
)

it.live(
  "exact Location fences reserve inbound native moves and creation before destination discovery, without blocking other Locations",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const target = yield* tmpdirScoped()
      const destination = { directory: AbsolutePath.make(target.path) }
      const locations = yield* LocationServiceMap.Service
      expect(yield* locations.has(destination)).toBe(false)
      const entered = yield* Deferred.make<void>()
      const control = yield* f.controls
        .withLocation(destination, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      yield* refused(f.sessions.move({ sessionID: f.selected.id, directory: destination.directory }), "location")
      yield* refused(f.sessions.create({ location: destination }), "location")
      yield* refused(f.sessions.create({ parentID: f.selected.id, childLocation: destination }), "location")
      const transfer = yield* SessionTransfer.Service
      yield* refused(
        transfer.import({
          location: destination,
          data: { info: { ...f.selected, id: Session.ID.create() }, messages: [] },
        }),
        "location",
      )
      expect(yield* locations.has(destination)).toBe(false)
      expect((yield* f.sessions.get(f.selected.id)).location).toEqual(f.selected.location)
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "other Location continues", resume: false })
      yield* Fiber.interrupt(control)
    }),
)

it.live(
  "earlier command claims drain with nested prompt admission; overlapping controls refuse and all exits restore ownership",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const started = yield* Deferred.make<void>()
      yield* Context.get(f.context, Command.Service).transform((editor) =>
        editor.add({
          name: "drain",
          execute: () =>
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(
                f.sessions.prompt({ sessionID: f.selected.id, text: "nested earlier work", resume: false }),
              ),
              Effect.asVoid,
            ),
        }),
      )
      const command = yield* f.sessions
        .command({ sessionID: f.selected.id, command: "drain", text: "" })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      const control = yield* f.controls
        .withSession(f.selected.id, Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* f.controls.observe(f.selected.id, f.selected.location).pipe(
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: (state) => state.control === "session" }),
        Effect.timeout("2 seconds"),
      )
      expect(yield* Deferred.isDone(started)).toBe(false)
      yield* refused(f.controls.withLocation(f.selected.location, Effect.die("must not enter")), "session")
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(command)
      yield* Deferred.await(started)
      expect((yield* f.sessions.inbox(f.selected.id)).length).toBe(1)
      yield* Fiber.interrupt(control)
      expect(yield* f.controls.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
      expect(
        Exit.isFailure(yield* f.controls.work({ sessionID: f.selected.id }, Effect.fail("failure")).pipe(Effect.exit)),
      ).toBe(true)
      expect(
        Exit.isFailure(yield* f.controls.withSession(f.selected.id, Effect.fail("failure")).pipe(Effect.exit)),
      ).toBe(true)
      const claimed = yield* Deferred.make<void>()
      const claim = yield* f.controls
        .work({ sessionID: f.selected.id }, Deferred.succeed(claimed, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(claimed)
      yield* Fiber.interrupt(claim)
      expect(yield* f.controls.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "restored", resume: false })
    }),
)

it.live(
  "one durable aggregate counts delivered users, completed assistants and queue/steer; native pending interactions are body-free observations",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const inbox = yield* SessionInbox.Service
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "delivered private", resume: false })
      yield* inbox.promote(f.selected.id, "input")
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "queued private", delivery: "queue", resume: false })
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "steered private", resume: false })
      yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "synthetic private", resume: false })
      const bus = yield* Bus.Service
      const assistantMessageID = SessionMessage.ID.create()
      yield* bus.publish(SessionEvent.Step.Started, {
        sessionID: f.selected.id,
        assistantMessageID,
        agent: Agent.ID.make("build"),
        model: Model.Ref.make({
          providerID: Model.Ref.fields.providerID.make("fixture"),
          id: Model.ID.make("fixture"),
        }),
        started: 0,
      })
      yield* bus.publish(SessionEvent.Step.Ended, {
        sessionID: f.selected.id,
        assistantMessageID,
        finish: "stop",
        cost: Money.USD.make(0),
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      })
      const forms = Context.get(f.context, Form.Service)
      const form = yield* forms.create({
        sessionID: f.selected.id,
        title: "private title",
        fields: [{ key: "answer", type: "string" }],
      })
      yield* forms.create({
        sessionID: "global",
        title: "independent global",
        fields: [{ key: "answer", type: "string" }],
      })
      const permissions = Context.get(f.context, Permission.Service)
      const permission = yield* permissions.ask({
        sessionID: f.selected.id,
        action: "read",
        resources: ["private-resource"],
      })
      expect(permission.effect).toBe("ask")
      const inspect = yield* MkChadInspect.Service
      const snapshot = yield* inspect.inspect(f.selected.id)
      expect(snapshot.counts).toEqual({ userPrompts: 1, completedAssistantResponses: 1 })
      expect(snapshot.control.pendingInputs).toEqual({ queue: 1, steer: 2 })
      expect(snapshot.control.pendingInteractions).toEqual({ permission: 1, form: 1 })
      expect(MkChadInspect.hasBlockers(snapshot.control)).toBe(true)
      expect(JSON.stringify(snapshot)).not.toContain("private")
      yield* forms.cancel(form.id)
      yield* permissions.reply({ requestID: permission.id, reply: "reject" })
      expect((yield* inspect.inspect(f.selected.id)).control.pendingInteractions).toEqual({ permission: 0, form: 0 })
    }),
)

it.live("a retained execution claim without local execution is unknown, never eligible for idle-only controls", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const store = yield* SessionStore.Service
    yield* store.claim(f.selected.id)
    const inspect = yield* MkChadInspect.Service
    const snapshot = yield* inspect.inspect(f.selected.id)
    expect(snapshot.control.activity).toBe("unknown")
    expect(MkChadInspect.hasBlockers(snapshot.control)).toBe(true)
    yield* store.release(f.selected.id)
    const idle = yield* inspect.inspect(f.selected.id)
    expect(idle.control.activity).toBe("idle")
    expect(MkChadInspect.hasBlockers(idle.control)).toBe(false)
  }),
)

it.live("an unrecovered durable background Job is counted as unknown activity rather than false idle", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const id = SessionMessage.ID.create()
    yield* f.database.db
      .insert(JobTable)
      .values({
        notification_id: id,
        id: "orphan",
        session_id: f.selected.id,
        kind: "codemode",
        status: "running",
        recovery: { kind: "codemode", sessionID: f.selected.id, jobID: "orphan" },
      })
      .run()
      .pipe(Effect.orDie)
    const inspect = yield* MkChadInspect.Service
    const snapshot = yield* inspect.inspect(f.selected.id)
    expect(snapshot.control.jobs).toBe(1)
    expect(snapshot.control.activity).toBe("unknown")
    expect(MkChadInspect.hasBlockers(snapshot.control)).toBe(true)
  }),
)

it.effect(
  "a stalled short claim times out control entry and restores its fence without cancelling the earlier owner",
  () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const database = yield* Database.Service
      const dir = yield* tmpdirScoped()
      const selected = yield* sessions.create({ location: { directory: AbsolutePath.make(dir.path) } })
      const controls = MkChadAdmission.make(database.db)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const claim = yield* controls
        .work(
          { sessionID: selected.id },
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      let ran = false
      const control = yield* controls
        .withSession(
          selected.id,
          Effect.sync(() => {
            ran = true
          }),
        )
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* controls.observe(selected.id, selected.location).pipe(
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: (state) => state.control === "session" }),
      )
      yield* Effect.yieldNow
      yield* TestClock.adjust("5 seconds")
      const result = yield* Fiber.await(control)
      expect(Exit.isFailure(result)).toBe(true)
      if (Exit.isFailure(result))
        expect(Cause.squash(result.cause)).toMatchObject({ _tag: "MkChadControls.InProgress" })
      expect(ran).toBe(false)
      expect(yield* controls.observe(selected.id, selected.location)).toEqual({ control: "none", claims: 1 })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(claim)
      expect(yield* controls.observe(selected.id, selected.location)).toEqual({ control: "none", claims: 0 })
    }),
)

it.live("visible Job completion is not idle while its exact native finalizers are still closing", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const jobs = yield* Job.Service
    const closing = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const run = yield* Deferred.make<void>()
    yield* jobs.start({
      id: "inspection-resource",
      type: "fixture",
      metadata: { sessionID: f.selected.id },
      run: Effect.addFinalizer(() =>
        Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
      ).pipe(Effect.andThen(Deferred.await(run)), Effect.as("done")),
    })
    yield* Deferred.succeed(run, undefined)
    yield* Deferred.await(closing)
    expect((yield* jobs.get("inspection-resource"))?.status).toBe("completed")
    const inspect = yield* MkChadInspect.Service
    const snapshot = yield* inspect.inspect(f.selected.id)
    expect(snapshot.control.jobs).toBe(1)
    expect(snapshot.control.activity).toBe("active")
    expect(MkChadInspect.hasBlockers(snapshot.control)).toBe(true)
    yield* Deferred.succeed(release, undefined)
    if (!jobs.activeCount) return yield* Effect.die("Missing native Job observer")
    yield* jobs.activeCount(f.selected.id).pipe(
      Effect.tap(() => Effect.yieldNow),
      Effect.repeat({ until: (count) => count === 0 }),
      Effect.timeout("2 seconds"),
    )
    expect((yield* inspect.inspect(f.selected.id)).control.activity).toBe("idle")
  }),
)

it.live("an independent real Shell's visible exit cannot hide its unclosed process resources", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const environment = Context.get(f.context, Environment.Service)
    const shell = Context.get(f.context, Shell.Service)
    const closing = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    const target = {
      ...environment,
      spawner: {
        ...environment.spawner,
        spawn: (command: Parameters<typeof environment.spawner.spawn>[0]) =>
          Effect.gen(function* () {
            yield* Effect.addFinalizer(() =>
              Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
            )
            return yield* environment.spawner.spawn(command)
          }),
      },
    }
    const info = yield* shell.create({
      shell: process.platform === "win32" ? "cmd.exe" : "sh",
      command: "exit 0",
      timeout: 0,
      metadata: { sessionID: f.selected.id },
      environment: target,
    })
    yield* Deferred.await(closing)
    expect((yield* shell.wait(info.id)).status).toBe("exited")
    expect(yield* shell.list()).toEqual([])
    const inspect = yield* MkChadInspect.Service
    const snapshot = yield* inspect.inspect(f.selected.id)
    expect(snapshot.control.activity).toBe("active")
    expect(MkChadInspect.hasBlockers(snapshot.control)).toBe(true)
    yield* Deferred.succeed(release, undefined)
    yield* inspect.inspect(f.selected.id).pipe(
      Effect.tap(() => Effect.yieldNow),
      Effect.repeat({ until: (state) => state.control.activity === "idle" }),
      Effect.timeout("2 seconds"),
    )
  }),
)

it.live("a pending private native graph is unknown and never awaited by inspection", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const locations = yield* LocationServiceMap.Service
    if (!locations.instances) return yield* Effect.die("Missing native private-instance owner")
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const privateInstances = yield* locations.instances((ref, _key, host) =>
      Layer.unwrap(
        Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.as(Instance.layer(ref, { host })),
        ),
      ),
    )
    const building = yield* Layer.build(privateInstances.get(f.selected.location, "pending")).pipe(
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* Deferred.await(entered)
    const inspect = yield* MkChadInspect.Service
    const snapshot = yield* inspect.inspect(f.selected.id).pipe(Effect.timeout("2 seconds"))
    expect(snapshot.control.activity).toBe("unknown")
    expect(MkChadInspect.hasBlockers(snapshot.control)).toBe(true)
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(building)
    expect((yield* inspect.inspect(f.selected.id)).control.activity).toBe("idle")
  }),
)

it.live("nested registered roots win over a containing primary Git worktree", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    yield* Effect.promise(() => initRepo(dir.path))
    const sessions = yield* Session.Service
    const selected = yield* sessions.create({ location: { directory: AbsolutePath.make(dir.path) } })
    const fs = yield* FSUtil.Service
    const root = AbsolutePath.make(`${dir.path}/nested`)
    const deep = AbsolutePath.make(`${root}/deep`)
    yield* fs.ensureDir(deep).pipe(Effect.orDie)
    const database = yield* Database.Service
    yield* database.db
      .insert(WorktreeTable)
      .values({ project_id: selected.projectID, directory: root })
      .run()
      .pipe(Effect.orDie)
    yield* database.db
      .update(SessionTable)
      .set({ directory: deep })
      .where(eq(SessionTable.id, selected.id))
      .run()
      .pipe(Effect.orDie)
    const inspect = yield* MkChadInspect.Service
    expect((yield* inspect.inspect(selected.id)).location).toEqual({ classification: "registered_directory", root })
  }),
)

for (const scope of ["parent", "child", "destination"] as const)
  trackedIt.live(`native tracked child dispatch cannot bypass the ${scope} fence`, () =>
    Effect.gen(function* () {
      const f = yield* trackedFixture
      const database = yield* Database.Service
      const controls = MkChadAdmission.make(database.db)
      const target = yield* tmpdirScoped()
      const child = scope === "child" ? yield* f.sessions.create({ parentID: f.parent.id }) : undefined
      yield* f.install({
        ...f.binding("fenced"),
        ...(scope === "destination" ? { child: { directory: target.path } } : {}),
      })
      const entered = yield* Deferred.make<void>()
      const hold = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))
      const control = yield* (
        scope === "destination"
          ? controls.withLocation({ directory: AbsolutePath.make(target.path) }, hold)
          : controls.withSession(child?.id ?? f.parent.id, hold)
      ).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      let progress = 0
      const result = yield* f.call("fenced-call", child ? { sessionID: child.id } : {}, () =>
        Effect.sync(() => {
          progress++
        }),
      )
      expect(result.status).toBe("error")
      expect(progress).toBe(0)
      const jobs = yield* Job.Service
      expect(yield* jobs.backgroundJobs).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data.length).toBe(child ? 1 : 0)
      yield* Fiber.interrupt(control)
    }),
  )
