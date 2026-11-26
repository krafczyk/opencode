import { expect } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { ChildProcess } from "effect/process"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import { writeFile } from "node:fs/promises"
import { AppProcess } from "@opencode/util/process"
import { CrossSpawnSpawner } from "@opencode/util/cross-spawn-spawner"
import { Command } from "@opencode/core/command"
import { SessionExecution } from "@opencode/core/session/execution"
import { TestLLM } from "@opencode/ai/testing"
import { LanguageModel } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Permission } from "@opencode/core/permission"
import { Form } from "@opencode/core/form"
import { Job } from "@opencode/core/job"
import { KVTable } from "@opencode/core/kv/sql"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { LocationWatcher } from "@opencode/core/filesystem/location-watcher"
import { Location } from "@opencode/core/location"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { Shell } from "@opencode/core/shell"
import { Bus } from "@opencode/core/bus"
import { SessionEvent } from "@opencode/core/session/event"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { SessionInbox } from "@opencode/core/session/inbox"
import { InstructionState } from "@opencode/core/session/instruction-state"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { executeTool, toolIdentity } from "./lib/tool"
import { Session } from "@opencode/core/session"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { WorktreeTable } from "@opencode/core/worktree/sql"
import { FSUtil } from "@opencode/util/fs-util"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { SessionMessage } from "@opencode/schema/session-message"
import { SessionInboxTable, SessionMessageTable, SessionTable } from "@opencode/core/session/sql"
import { MkChadInspect } from "@opencode/core/session/mkchad-inspect"
import { sql } from "drizzle-orm"
import { testEffect } from "./lib/effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { git } from "./fixture/git"
import { offlineModels } from "./fixture/models"

const sentinel = TestLLM.testLayer({})
const it = testEffect(
  Layer.merge(
    sentinel,
    AppNodeBuilder.build(
      LayerNode.group([
        Database.node,
        MkChadInspect.node,
        Session.node,
        SessionStore.node,
        Bus.node,
        Job.node,
        SubagentJob.node,
        LocationServiceMap.node,
        FSUtil.node,
      ]),
      [
        offlineModels,
        Watcher.node.replace(Watcher.configured({ enabled: false })),
        LayerNodePlatform.llmClient.replace(sentinel),
        SessionRunnerModel.node.replace(
          Layer.succeed(SessionRunnerModel.Service, {
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(
                  LanguageModel.make({ id: "u19", provider: "fixture", route: OpenAIChat.route }),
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

it.effect(
  "U19 counts projected users and completed assistants separately from queued/steered input without decoding bodies",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const inspect = yield* MkChadInspect.Service
      const sessionID = Session.ID.make("ses_inspect")
      const directory = AbsolutePath.make("/unavailable/inspection")
      yield* database.db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: directory, sandboxes: [] })
        .run()
        .pipe(Effect.orDie)
      yield* database.db
        .insert(SessionTable)
        .values({ id: sessionID, project_id: Project.ID.global, directory, slug: "inspect", version: "test" })
        .run()
        .pipe(Effect.orDie)
      // Intentionally incomplete body projections: the inspector must select aggregates, not decode transcripts.
      yield* database.db
        .insert(SessionMessageTable)
        .values([
          {
            id: SessionMessage.ID.create(),
            session_id: sessionID,
            seq: 1,
            type: "user",
            data: sql`'{"text":"private"}'`,
          },
          {
            id: SessionMessage.ID.create(),
            session_id: sessionID,
            seq: 2,
            type: "assistant",
            data: sql`'{"time":{"created":0,"completed":1}}'`,
          },
          {
            id: SessionMessage.ID.create(),
            session_id: sessionID,
            seq: 3,
            type: "assistant",
            data: sql`'{"time":{"created":0}}'`,
          },
        ])
        .run()
        .pipe(Effect.orDie)
      yield* database.db
        .insert(SessionInboxTable)
        .values([
          {
            id: SessionMessage.ID.create(),
            session_id: sessionID,
            enqueued_seq: 4,
            type: "user",
            delivery: "queue",
            payload: { text: "private queue" },
          },
          {
            id: SessionMessage.ID.create(),
            session_id: sessionID,
            enqueued_seq: 5,
            type: "user",
            delivery: "steer",
            payload: { text: "private steer" },
          },
        ])
        .run()
        .pipe(Effect.orDie)
      const result = yield* inspect.inspect(sessionID)
      expect(yield* database.db.select().from(WorktreeTable).all().pipe(Effect.orDie)).toEqual([])
      expect(result.session.location).toEqual({ directory })
      expect(result.counts).toEqual({ userPrompts: 1, completedAssistantResponses: 1 })
      expect(result.control.pendingInputs).toEqual({ queue: 1, steer: 1 })
      expect(result.control.activity).toBe("idle")
      expect(JSON.stringify(result)).not.toContain("private")
      expect(MkChadInspect.hasBlockers(result.control)).toBe(true)
      const store = yield* SessionStore.Service
      yield* store.claim(sessionID)
      const recovery = yield* inspect.inspect(sessionID)
      expect(recovery.control.activity).toBe("unknown")
      expect(MkChadInspect.hasBlockers(recovery.control)).toBe(true)
      expect((yield* inspect.inspect(Session.ID.make("ses_missing")).pipe(Effect.flip))._tag).toBe(
        "Session.NotFoundError",
      )
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
)

testEffect(Layer.empty).live(
  "U19 inspection releases its control while an unrelated native Location build is held",
  () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const unrelated = yield* tmpdirScoped()
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const builds = { started: 0 }
      yield* Effect.gen(function* () {
        const sessions = yield* Session.Service
        const locations = yield* LocationServiceMap.Service
        const inspect = yield* MkChadInspect.Service
        const database = yield* Database.Service
        const llm = yield* TestLLM.Test
        const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
        yield* locations.contextEffect(session.location)
        expect((yield* inspect.inspect(session.id)).control.activity).toBe("idle")
        const ref = Location.Ref.make({ directory: AbsolutePath.make(unrelated.path) })
        const boot = yield* locations.contextEffect(ref).pipe(Effect.forkScoped)
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* Deferred.await(entered)
        const admission = MkChadAdmission.make(database.db)
        const observation = yield* admission
          .withSession(session.id, inspect.inspect(session.id))
          .pipe(Effect.timeoutOption("2 seconds"), Effect.forkScoped)
        const result = yield* Fiber.join(observation)
        expect(yield* Deferred.isDone(release)).toBe(false)
        expect(result._tag).toBe("Some")
        if (result._tag !== "Some") return
        expect(result.value.control).toMatchObject({ activity: "unknown", control: "session", claims: 0 })
        expect(MkChadInspect.hasBlockers(result.value.control)).toBe(true)
        expect((yield* admission.observe(session.id, session.location)).control).toBe("none")
        yield* admission.withSession(session.id, Effect.void)
        expect(builds.started).toBe(2)
        expect(yield* llm.requests()).toEqual([])
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(boot)
        expect((yield* inspect.inspect(session.id)).control.activity).toBe("idle")
        expect(builds.started).toBe(2)
        expect(yield* llm.requests()).toEqual([])
      }).pipe(
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(
              LayerNode.group([Database.node, MkChadInspect.node, Session.node, LocationServiceMap.node]),
              [
                offlineModels,
                Watcher.node.replace(Watcher.configured({ enabled: false })),
                LayerNodePlatform.llmClient.replace(sentinel),
                LocationWatcher.node.replace(
                  LocationWatcher.node.mapLayer((layer) =>
                    layer.pipe(
                      Layer.tap(() =>
                        Effect.gen(function* () {
                          if (++builds.started !== 2) return
                          yield* Deferred.succeed(entered, undefined)
                          yield* Deferred.await(release)
                        }),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      )
    }),
)

it.effect(
  "U19 native inspection reports jobs and pending permission/form categories, existing directories and no provider work",
  () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const inspect = yield* MkChadInspect.Service
      const locations = yield* LocationServiceMap.Service
      const jobs = yield* Job.Service
      const database = yield* Database.Service
      const root = yield* tmpdirScoped()
      const alternate = yield* tmpdirScoped()
      const session = yield* sessions.create({
        location: { directory: AbsolutePath.make(root.path) },
        permissions: [{ action: "u19-private", resource: "*", effect: "ask" }],
      })
      const native = yield* locations.contextEffect(session.location)
      yield* Context.get(native, Plugin.Service).awaitActivation
      const permissions = Context.get(native, Permission.Service)
      const forms = Context.get(native, Form.Service)
      const permission = yield* permissions.ask({
        sessionID: session.id,
        action: "u19-private",
        resources: ["private resource"],
      })
      expect(permission.effect).toBe("ask")
      yield* forms.create({
        sessionID: session.id,
        title: "private form",
        fields: [{ type: "string", key: "answer", title: "private field" }],
      })
      const release = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const closed = yield* Deferred.make<void>()
      yield* jobs.start({
        id: "u19-job",
        type: "fixture",
        metadata: { sessionID: session.id },
        run: Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(closed))),
          )
          yield* Deferred.await(release)
          return "private output"
        }),
      })
      yield* database.db
        .insert(WorktreeTable)
        .values({ project_id: session.projectID, directory: AbsolutePath.make(alternate.path) })
        .run()
        .pipe(Effect.orDie)
      const before = yield* inspect.inspect(session.id)
      expect(before.control).toMatchObject({
        activity: "active",
        jobs: 1,
        pendingInteractions: { permission: 1, form: 1 },
      })
      expect(before.directories).toContainEqual({
        directory: AbsolutePath.make(alternate.path),
        classification: "registered_directory",
      })
      expect(MkChadInspect.hasBlockers(before.control)).toBe(true)
      expect(JSON.stringify(before)).not.toContain("private")
      yield* Deferred.succeed(release, undefined)
      yield* Deferred.await(closing)
      yield* jobs.wait({ id: "u19-job" })
      expect((yield* inspect.inspect(session.id)).control.jobs).toBe(1)
      yield* Deferred.succeed(closed, undefined)
      yield* jobs.cancel("u19-job")
      while ((yield* jobs.activeCount(session.id)) !== 0) yield* Effect.yieldNow
      yield* permissions.close
      yield* forms.close
      expect((yield* inspect.inspect(session.id)).control.activity).toBe("idle")
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
)

it.effect("U19 fences native preparation/admission before inspection and restores admission", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const inspect = yield* MkChadInspect.Service
    const database = yield* Database.Service
    const locations = yield* LocationServiceMap.Service
    const root = yield* tmpdirScoped()
    const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
    const native = yield* locations.contextEffect(session.location)
    yield* Context.get(native, Plugin.Service).awaitActivation
    const hooks = Context.get(native, PluginHooks.Service)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* hooks.register("session", "prompt", () =>
      Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
    )
    const prompt = yield* sessions
      .prompt({ sessionID: session.id, text: "private prompt", resume: false })
      .pipe(Effect.forkScoped)
    yield* Deferred.await(entered)
    const admission = MkChadAdmission.make(database.db)
    const committed = yield* Deferred.make<void>()
    const stop = yield* Deferred.make<void>()
    const control = yield* admission
      .withSession(session.id, Deferred.succeed(committed, undefined).pipe(Effect.andThen(Deferred.await(stop))))
      .pipe(Effect.forkScoped)
    while ((yield* admission.observe(session.id, session.location)).control === "none") yield* Effect.yieldNow
    expect(yield* Deferred.isDone(committed)).toBe(false)
    expect((yield* inspect.inspect(session.id)).control.activity).toBe("active")
    expect(
      (yield* sessions.prompt({ sessionID: session.id, text: "refused", resume: false }).pipe(Effect.flip))._tag,
    ).toBe("MkChadControls.InProgress")
    expect((yield* sessions.resume(session.id).pipe(Effect.flip))._tag).toBe("MkChadControls.InProgress")
    const before = yield* database.db.select({ key: KVTable.key }).from(KVTable).all().pipe(Effect.orDie)
    expect(
      (yield* sessions
        .userPrompt({
          sessionID: session.id,
          text: "refused strict",
          request: { id: "u19-fenced-request" },
          resume: false,
        })
        .pipe(Effect.flip))._tag,
    ).toBe("MkChadControls.InProgress")
    expect(yield* database.db.select({ key: KVTable.key }).from(KVTable).all().pipe(Effect.orDie)).toEqual(before)
    expect((yield* sessions.shell({ sessionID: session.id, command: "exit 99" }).pipe(Effect.flip))._tag).toBe(
      "MkChadControls.InProgress",
    )
    expect((yield* sessions.remove(session.id).pipe(Effect.flip))._tag).toBe("MkChadControls.InProgress")
    const tools = Context.get(native, Tool.Service)
    for (const call of [
      { type: "tool-call" as const, id: "u19-shell", name: "shell", input: { command: "exit 99" } },
      {
        type: "tool-call" as const,
        id: "u19-child",
        name: "subagent",
        input: { agent: "general", description: "refused child", prompt: "refused" },
      },
    ]) {
      const result = yield* executeTool(tools, {
        sessionID: session.id,
        ...toolIdentity,
        progress: () => Effect.die("refused work progressed"),
        call,
      })
      expect(result.status).toBe("error")
      expect(result.error?.message).toContain(
        call.name === "shell" ? "Unable to execute command" : "Session control in progress",
      )
    }
    expect((yield* sessions.list({ parentID: session.id })).data).toEqual([])
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(prompt)
    yield* Deferred.await(committed)
    expect((yield* inspect.inspect(session.id)).control.pendingInputs).toEqual({ queue: 0, steer: 1 })
    expect((yield* inspect.inspect(session.id)).counts.userPrompts).toBe(0)
    yield* Deferred.succeed(stop, undefined)
    yield* Fiber.join(control)
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

it.effect("U19 counts a native background shell after its foreground subagent has settled", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const locations = yield* LocationServiceMap.Service
    const jobs = yield* Job.Service
    const inspect = yield* MkChadInspect.Service
    const llm = yield* TestLLM.Test
    const root = yield* tmpdirScoped()
    const parent = yield* sessions.create({
      location: { directory: AbsolutePath.make(root.path) },
      title: "U19 descendant shell",
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    const unrelated = yield* sessions.create({ location: parent.location, title: "U19 unrelated" })
    const native = yield* locations.contextEffect(parent.location)
    yield* Context.get(native, Plugin.Service).awaitActivation
    const tools = Context.get(native, Tool.Service)
    const shell = Context.get(native, Shell.Service)
    const childStarted = yield* Deferred.make<Session.ID>()
    yield* llm.push(
      TestLLM.tool("u19-background-shell", "shell", { command: "mkfifo u19-hold; cat u19-hold", background: true }),
      TestLLM.text("child finished while its shell remains running", "u19-child-finished"),
    )
    yield* llm.always(TestLLM.text("background notification received", "u19-notification"))
    const result = yield* executeTool(tools, {
      sessionID: parent.id,
      ...toolIdentity,
      progress: (update) =>
        Deferred.succeed(
          childStarted,
          Schema.decodeUnknownSync(Schema.Struct({ sessionID: Session.ID }))(update).sessionID,
        ).pipe(Effect.asVoid),
      call: {
        type: "tool-call",
        id: "u19-foreground-child",
        name: "subagent",
        input: { agent: "general", description: "U19 foreground child", prompt: "start a background shell and finish" },
      },
    })
    expect(result.status).toBe("completed")
    const childID = yield* Deferred.await(childStarted)
    yield* sessions.wait(childID)
    const running = (yield* shell.list()).filter((item) => item.metadata?.sessionID === childID)
    expect(running).toHaveLength(1)
    const background = running[0]!
    yield* Effect.addFinalizer(() => jobs.cancel(background.id).pipe(Effect.asVoid))
    while ((yield* jobs.activeCount(childID)) !== 1) yield* Effect.yieldNow
    expect((yield* jobs.get(childID))?.status).toBe("completed")
    expect((yield* sessions.get(childID)).parentID).toBe(parent.id)
    const requests = (yield* llm.requests()).length
    expect(requests).toBe(2)
    const observed = yield* inspect.inspect(parent.id)
    expect(observed.control).toMatchObject({ jobs: 1, activity: "active" })
    expect(MkChadInspect.hasBlockers(observed.control)).toBe(true)
    const other = yield* inspect.inspect(unrelated.id)
    expect(other.control).toMatchObject({ jobs: 0, activity: "idle" })
    expect(MkChadInspect.hasBlockers(other.control)).toBe(false)
    expect((yield* llm.requests()).length).toBe(requests)
    yield* jobs.cancel(background.id)
    expect(yield* jobs.activeCount(parent.id)).toBe(0)
    expect((yield* inspect.inspect(parent.id)).control).toMatchObject({ jobs: 0, activity: "idle" })
  }),
)

for (const scope of ["session", "location"] as const) {
  testEffect(Layer.empty).live(`U19 command interpolation drains before ${scope} control callback admission`, () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const started = yield* Effect.forEach([1, 2, 3], () => Deferred.make<void>())
      const release = yield* Effect.forEach([1, 2], () => Deferred.make<void>())
      const entered = yield* Deferred.make<void>()
      const stop = yield* Deferred.make<void>()
      yield* Effect.promise(() =>
        writeFile(
          `${root.path}/opencode.json`,
          JSON.stringify({
            commands: {
              held: {
                template:
                  "!`cat u19-command-1; printf first` !`cat u19-command-2; printf second` !`printf third > u19-command-third; printf third`",
              },
            },
          }),
        ),
      )
      yield* Effect.gen(function* () {
        const sessions = yield* Session.Service
        const inspect = yield* MkChadInspect.Service
        const database = yield* Database.Service
        const processes = yield* AppProcess.Service
        const fs = yield* FSUtil.Service
        const llm = yield* TestLLM.Test
        const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
        yield* processes.run(ChildProcess.make("mkfifo", ["u19-command-1", "u19-command-2"], { cwd: root.path }))
        for (const index of [0, 1])
          yield* Deferred.await(release[index]!).pipe(
            Effect.andThen(Effect.promise(() => writeFile(`${root.path}/u19-command-${index + 1}`, ""))),
            Effect.forkScoped,
          )
        const running = yield* sessions
          .userCommand({ sessionID: session.id, command: "held", text: "" })
          .pipe(Effect.exit, Effect.forkScoped)
        yield* Deferred.await(started[0]!)
        yield* Deferred.await(started[1]!)
        expect(yield* Deferred.isDone(started[2]!)).toBe(false)
        const before = yield* inspect.inspect(session.id)
        const admission = MkChadAdmission.make(database.db)
        const body = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(stop)))
        const control = yield* (
          scope === "session" ? admission.withSession(session.id, body) : admission.withLocation(session.location, body)
        ).pipe(Effect.forkScoped)
        yield* Effect.addFinalizer(() =>
          Effect.all([...release.map((gate) => Deferred.succeed(gate, undefined)), Deferred.succeed(stop, undefined)]),
        )
        while ((yield* admission.observe(session.id, session.location)).control === "none") yield* Effect.yieldNow
        const enteredBeforeRelease = yield* Deferred.isDone(entered)
        yield* Deferred.succeed(release[0]!, undefined)
        yield* Deferred.await(started[2]!)
        const enteredAtThirdSpawn = yield* Deferred.isDone(entered)
        yield* Deferred.succeed(release[1]!, undefined)
        const result = yield* Fiber.join(running)
        yield* Deferred.await(entered)
        expect(yield* fs.readFileString(`${root.path}/u19-command-third`)).toBe("third")
        const after = yield* inspect.inspect(session.id)
        expect(
          (yield* sessions.userCommand({ sessionID: session.id, command: "held", text: "" }).pipe(Effect.flip))._tag,
        ).toBe("MkChadControls.InProgress")
        yield* Deferred.succeed(stop, undefined)
        yield* Fiber.join(control)
        expect({
          enteredBeforeRelease,
          enteredAtThirdSpawn,
          activity: before.control.activity,
          claims: before.control.claims,
        }).toEqual({ enteredBeforeRelease: false, enteredAtThirdSpawn: false, activity: "active", claims: 1 })
        expect(result).toEqual(Exit.void)
        expect(after.control).toMatchObject({ claims: 0, pendingInputs: { queue: 0, steer: 1 } })
        expect((yield* sessions.inbox(session.id))[0]).toMatchObject({ payload: { text: "first second third" } })
        expect(yield* llm.requests()).toEqual([])
      }).pipe(
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(
              LayerNode.group([Session.node, MkChadInspect.node, Database.node, AppProcess.node, FSUtil.node]),
              [
                offlineModels,
                Watcher.node.replace(Watcher.configured({ enabled: false })),
                LayerNodePlatform.llmClient.replace(sentinel),
                SessionExecution.node.replace(SessionExecution.noopLayer),
                CrossSpawnSpawner.node.replace(
                  CrossSpawnSpawner.node.mapLayer((layer) =>
                    Layer.effect(
                      ChildProcessSpawner,
                      Effect.gen(function* () {
                        const spawner = yield* ChildProcessSpawner
                        return {
                          ...spawner,
                          spawn: (command) =>
                            spawner.spawn(command).pipe(
                              Effect.tap(() => {
                                if (command._tag !== "StandardCommand") return Effect.void
                                const index = [
                                  "cat u19-command-1",
                                  "cat u19-command-2",
                                  "printf third > u19-command-third",
                                ].findIndex((source) => command.args.some((arg) => arg.includes(source)))
                                return index < 0
                                  ? Effect.void
                                  : Deferred.succeed(started[index]!, undefined).pipe(Effect.asVoid)
                              }),
                            ),
                        } satisfies ChildProcessSpawner["Service"]
                      }),
                    ).pipe(Layer.provide(layer)),
                  ),
                ),
              ],
            ),
          ),
        ),
      )
    }),
  )

  testEffect(Layer.empty).effect(`U19 command activation and callback drain before ${scope} control entry`, () =>
    Effect.gen(function* () {
      const activating = yield* Deferred.make<void>()
      let armed = false
      yield* Effect.gen(function* () {
        const sessions = yield* Session.Service
        const locations = yield* LocationServiceMap.Service
        const database = yield* Database.Service
        const inspect = yield* MkChadInspect.Service
        const root = yield* tmpdirScoped()
        const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
        const native = yield* locations.contextEffect(session.location)
        const plugins = Context.get(native, Plugin.Service)
        yield* plugins.awaitActivation
        const called = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        yield* Context.get(native, Command.Service).transform((editor) =>
          editor.add({
            name: "u19-held-callback",
            execute: () => Deferred.succeed(called, undefined).pipe(Effect.andThen(Deferred.await(finish))),
          }),
        )
        const activate = yield* plugins.hold()
        armed = true
        const running = yield* sessions
          .command({ sessionID: session.id, command: "u19-held-callback", text: "" })
          .pipe(Effect.forkScoped)
        const admission = MkChadAdmission.make(database.db)
        yield* Deferred.await(activating)
        const entered = yield* Deferred.make<void>()
        const stop = yield* Deferred.make<void>()
        const body = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(stop)))
        const control = yield* (
          scope === "session" ? admission.withSession(session.id, body) : admission.withLocation(session.location, body)
        ).pipe(Effect.forkScoped)
        yield* Effect.addFinalizer(() =>
          Effect.all([activate, Deferred.succeed(finish, undefined), Deferred.succeed(stop, undefined)]),
        )
        while ((yield* admission.observe(session.id, session.location)).control === "none") yield* Effect.yieldNow
        yield* activate
        yield* Deferred.await(called)
        const enteredAtCallback = yield* Deferred.isDone(entered)
        const during = yield* inspect.inspect(session.id)
        yield* Deferred.succeed(finish, undefined)
        yield* Fiber.join(running)
        yield* Deferred.await(entered)
        yield* Deferred.succeed(stop, undefined)
        yield* Fiber.join(control)
        expect(enteredAtCallback).toBe(false)
        expect(during.control).toMatchObject({ activity: "active", control: scope })
        expect(during.control.claims).toBeGreaterThan(0)
        expect((yield* inspect.inspect(session.id)).control).toMatchObject({ activity: "idle", claims: 0 })
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }).pipe(
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(
              LayerNode.group([Session.node, LocationServiceMap.node, Database.node, MkChadInspect.node]),
              [
                offlineModels,
                Watcher.node.replace(Watcher.configured({ enabled: false })),
                LayerNodePlatform.llmClient.replace(sentinel),
                Plugin.node.replace(
                  Plugin.node.mapLayer((layer) =>
                    Layer.effect(
                      Plugin.Service,
                      Effect.gen(function* () {
                        const plugins = yield* Plugin.Service
                        return {
                          ...plugins,
                          awaitActivation: Effect.suspend(() =>
                            armed
                              ? Deferred.succeed(activating, undefined).pipe(Effect.andThen(plugins.awaitActivation))
                              : plugins.awaitActivation,
                          ),
                        }
                      }),
                    ).pipe(Layer.provide(layer)),
                  ),
                ),
              ],
            ),
          ),
        ),
      )
    }),
  )
}

it.live("U19 configured command releases admission before provider completion waits", () =>
  Effect.gen(function* () {
    const root = yield* tmpdirScoped()
    yield* Effect.promise(() =>
      writeFile(
        `${root.path}/opencode.json`,
        JSON.stringify({
          commands: { ready: { template: "native !`printf ready`" } },
        }),
      ),
    )
    const sessions = yield* Session.Service
    const database = yield* Database.Service
    const inspect = yield* MkChadInspect.Service
    const llm = yield* TestLLM.Test
    const session = yield* sessions.create({
      location: { directory: AbsolutePath.make(root.path) },
      title: "U19 command completion",
    })
    const gate = yield* llm.gate()
    yield* llm.push(TestLLM.text("finished", "u19-command-complete"))
    yield* sessions.command({ sessionID: session.id, command: "ready", text: "" })
    yield* gate.started
    const waiting = yield* sessions.wait(session.id).pipe(Effect.forkScoped)
    yield* MkChadAdmission.make(database.db).withSession(
      session.id,
      Effect.gen(function* () {
        expect((yield* inspect.inspect(session.id)).control).toMatchObject({ activity: "active", claims: 0 })
        expect((yield* llm.requests()).length).toBe(1)
        yield* sessions.interrupt(session.id)
        yield* Fiber.join(waiting)
      }),
    )
    yield* gate.release
    expect((yield* inspect.inspect(session.id)).control).toMatchObject({ activity: "idle", claims: 0 })
    expect((yield* llm.requests()).length).toBe(1)
  }),
)

for (const kind of ["compaction", "instructions"] as const) {
  for (const scope of ["session", "location"] as const) {
    testEffect(Layer.empty).effect(`U19 continuation ${kind} registration drains before ${scope} control entry`, () =>
      Effect.gen(function* () {
        const registering = yield* Deferred.make<void>()
        const publish = yield* Deferred.make<void>()
        const registered = yield* Deferred.make<void>()
        const finishRegistration = yield* Deferred.make<void>()
        const entered = yield* Deferred.make<void>()
        const stopExecution = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        let armed = false
        const hold = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Deferred.succeed(registering, undefined).pipe(
            Effect.andThen(Deferred.await(publish)),
            Effect.andThen(effect),
            Effect.tap(() => Deferred.succeed(registered, undefined)),
            Effect.tap(() => Deferred.await(finishRegistration)),
          )
        yield* Effect.gen(function* () {
          const sessions = yield* Session.Service
          const locations = yield* LocationServiceMap.Service
          const database = yield* Database.Service
          const inspect = yield* MkChadInspect.Service
          const llm = yield* TestLLM.Test
          const root = yield* tmpdirScoped()
          const session = yield* sessions.create({
            location: { directory: AbsolutePath.make(root.path) },
            title: "U19 continuation registration",
            permissions: [{ action: "*", resource: "*", effect: "allow" }],
          })
          const native = yield* locations.contextEffect(session.location)
          yield* Context.get(native, Plugin.Service).awaitActivation
          const discovery = Context.get(native, InstructionDiscovery.Service)
          const path = AbsolutePath.make(`${root.path}/AGENTS.md`)
          yield* discovery.transform((editor) => editor.add({ path, content: "initial continuation instructions" }))
          const first = yield* llm.gate()
          yield* llm.push(
            TestLLM.tool("u19-continue", "shell", { command: "printf continuation" }),
            TestLLM.text("compaction summary", "u19-summary"),
          )
          yield* sessions.prompt({ sessionID: session.id, text: "continue after the tool", resume: false })
          const running = yield* sessions.resume(session.id).pipe(Effect.exit, Effect.forkScoped)
          yield* first.started
          const baseline = yield* InstructionState.current(database.db, session.id)
          expect(baseline).toBeDefined()
          const compact = kind === "compaction" ? yield* sessions.compact({ sessionID: session.id }) : undefined
          if (kind === "instructions")
            yield* discovery.transform((editor) =>
              editor.update(path, (file) => {
                file.content = "changed continuation instructions"
              }),
            )
          armed = true
          yield* Effect.addFinalizer(() =>
            Effect.all([
              Deferred.succeed(publish, undefined),
              Deferred.succeed(finishRegistration, undefined),
              Deferred.succeed(stopExecution, undefined),
              Deferred.succeed(release, undefined),
            ]),
          )
          yield* first.release
          yield* Deferred.await(registering)
          const provider = yield* llm.gate()
          const waiting = yield* sessions.wait(session.id).pipe(Effect.forkScoped)
          const admission = MkChadAdmission.make(database.db)
          const body = Effect.gen(function* () {
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(stopExecution)
            yield* sessions.interrupt(session.id)
            yield* Fiber.join(waiting)
            yield* Deferred.await(release)
          })
          const control = yield* (
            scope === "session"
              ? admission.withSession(session.id, body)
              : admission.withLocation(session.location, body)
          ).pipe(Effect.forkScoped)
          while ((yield* admission.observe(session.id, session.location)).control === "none") yield* Effect.yieldNow
          const before = yield* inspect.inspect(session.id)
          const enteredBeforePublication = yield* Deferred.isDone(entered)
          yield* Deferred.succeed(publish, undefined)
          yield* Deferred.await(registered)
          const during = yield* inspect.inspect(session.id)
          const enteredBeforeRegistrationReturn = yield* Deferred.isDone(entered)
          const current = yield* InstructionState.current(database.db, session.id)
          const messages = yield* sessions.context(session.id)
          const inbox = yield* sessions.inbox(session.id)
          const requestsAtRegistration = (yield* llm.requests()).length
          yield* Deferred.succeed(finishRegistration, undefined)
          yield* Deferred.await(entered)
          if (kind === "compaction") yield* provider.started
          const executing = yield* inspect.inspect(session.id)
          yield* Deferred.succeed(stopExecution, undefined)
          yield* Fiber.join(waiting)
          yield* Fiber.join(running)
          yield* provider.release
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(control)
          expect({ enteredBeforePublication, enteredBeforeRegistrationReturn }).toEqual({
            enteredBeforePublication: false,
            enteredBeforeRegistrationReturn: false,
          })
          expect(before.control.claims).toBeGreaterThan(0)
          expect(during.control).toMatchObject({ activity: "active", control: scope })
          expect(during.control.claims).toBeGreaterThan(0)
          expect(requestsAtRegistration).toBe(1)
          if (compact) {
            expect(inbox.some((item) => item.id === compact.id)).toBe(false)
            expect(messages.find((message) => message.id === compact.id)).toMatchObject({
              type: "compaction",
              status: "running",
              reason: "manual",
            })
            expect(executing.control).toMatchObject({ activity: "active", claims: 0, control: scope })
            expect((yield* llm.requests()).length).toBe(2)
          } else {
            expect(current).not.toEqual(baseline)
            expect((yield* llm.requests()).length).toBe(1)
          }
          expect((yield* inspect.inspect(session.id)).control).toMatchObject({
            activity: "idle",
            claims: 0,
            control: "none",
          })
        }).pipe(
          Effect.provide(
            Layer.merge(
              sentinel,
              AppNodeBuilder.build(
                LayerNode.group([Session.node, LocationServiceMap.node, Database.node, MkChadInspect.node]),
                [
                  offlineModels,
                  Watcher.node.replace(Watcher.configured({ enabled: false })),
                  LayerNodePlatform.llmClient.replace(sentinel),
                  SessionRunnerModel.node.replace(
                    Layer.succeed(SessionRunnerModel.Service, {
                      resolve: () =>
                        Effect.succeed(
                          SessionRunnerModel.resolved(
                            LanguageModel.make({ id: "u19", provider: "fixture", route: OpenAIChat.route }),
                            {
                              capabilities: { tools: true, input: ["text"], output: ["text"] },
                              cost: [],
                              limit: { context: 200_000, output: 32_000 },
                            },
                          ),
                        ),
                    }),
                  ),
                  Bus.node.replace(
                    Bus.node.mapLayer((layer) =>
                      Layer.effect(
                        Bus.Service,
                        Effect.gen(function* () {
                          const bus = yield* Bus.Service
                          return {
                            ...bus,
                            publish: (definition, data, options) =>
                              armed &&
                              kind === "instructions" &&
                              definition.type === SessionEvent.InstructionsUpdated.type
                                ? hold(bus.publish(definition, data, options))
                                : bus.publish(definition, data, options),
                            publishAll: (events) =>
                              armed &&
                              kind === "compaction" &&
                              events.some(([definition]) => definition.type === SessionEvent.Compaction.Started.type)
                                ? hold(bus.publishAll(events))
                                : bus.publishAll(events),
                          } satisfies Bus.Interface
                        }),
                      ).pipe(Layer.provide(layer)),
                    ),
                  ),
                ],
              ),
            ),
          ),
        )
      }),
    )
  }
}

it.effect("U19 retains transitive native Job ancestry through descendant resource closure", () =>
  Effect.gen(function* () {
    const jobs = yield* Job.Service
    const parent = Session.ID.make("ses_u19_ancestor")
    const child = Session.ID.make("ses_u19_child")
    const grandchild = Session.ID.make("ses_u19_grandchild")
    const childDone = yield* Deferred.make<void>()
    const grandchildDone = yield* Deferred.make<void>()
    const shellStarted = yield* Deferred.make<void>()
    const shellDone = yield* Deferred.make<void>()
    const shellClosing = yield* Deferred.make<void>()
    const shellClosed = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      for (const [parentSessionID, childSessionID, done] of [
        [parent, child, childDone],
        [child, grandchild, grandchildDone],
      ] as const)
        yield* jobs.start({
          id: childSessionID,
          type: "subagent",
          recovery: {
            kind: "subagent",
            parentSessionID,
            childSessionID,
            agent: "general",
            description: "ancestry fixture",
          },
          run: Deferred.await(done).pipe(Effect.as("subagent finished")),
        })
      yield* jobs.start({
        id: "u19-descendant-shell",
        type: "shell",
        recovery: { kind: "shell", sessionID: grandchild, shellID: "u19-descendant-shell", command: "fixture" },
        run: Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(shellClosing, undefined).pipe(Effect.andThen(Deferred.await(shellClosed))),
          )
          yield* Deferred.succeed(shellStarted, undefined)
          yield* Deferred.await(shellDone)
          return "private shell output"
        }),
      })
      yield* jobs.background("u19-descendant-shell")
      yield* Deferred.await(shellStarted)
      expect(yield* jobs.activeCount(parent)).toBe(3)
      yield* Deferred.succeed(childDone, undefined)
      yield* jobs.wait({ id: child })
      while ((yield* jobs.activeCount(child)) !== 2) yield* Effect.yieldNow
      expect(yield* jobs.activeCount(parent)).toBe(2)
      yield* Deferred.succeed(grandchildDone, undefined)
      yield* jobs.wait({ id: grandchild })
      while ((yield* jobs.activeCount(grandchild)) !== 1) yield* Effect.yieldNow
      expect(yield* jobs.activeCount(parent)).toBe(1)
      expect(yield* jobs.activeCount(child)).toBe(1)
      yield* Deferred.succeed(shellDone, undefined)
      yield* Deferred.await(shellClosing)
      expect((yield* jobs.wait({ id: "u19-descendant-shell" })).info?.status).toBe("completed")
      expect(yield* jobs.activeCount(parent)).toBe(1)
      expect(yield* jobs.activeCount(child)).toBe(1)
      yield* Deferred.succeed(shellClosed, undefined)
      while ((yield* jobs.activeCount(grandchild)) !== 0) yield* Effect.yieldNow
      expect(yield* jobs.activeCount(parent)).toBe(0)
      expect(yield* jobs.activeCount(child)).toBe(0)
      // Once the subtree is settled, unrelated later work cannot revive the retired edge.
      yield* jobs.start({
        id: "u19-later-shell",
        type: "shell",
        metadata: { sessionID: grandchild },
        run: Effect.never,
      })
      expect(yield* jobs.activeCount(grandchild)).toBe(1)
      expect(yield* jobs.activeCount(parent)).toBe(0)
      expect(yield* jobs.activeCount(child)).toBe(0)
      yield* jobs.cancel("u19-later-shell")
    }).pipe(
      Effect.ensuring(
        Effect.all([
          Deferred.succeed(childDone, undefined),
          Deferred.succeed(grandchildDone, undefined),
          Deferred.succeed(shellDone, undefined),
          Deferred.succeed(shellClosed, undefined),
        ]),
      ),
    )
  }),
)

for (const [kind, stopped] of [
  ["shell", false],
  ["subagent", false],
  ["shell", true],
  ["subagent", true],
] as const) {
  it.live(
    `U19 replays fenced native background ${kind} completion after genuine resource settlement (stopped=${stopped})`,
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const locations = yield* LocationServiceMap.Service
        const jobs = yield* Job.Service
        const subagents = yield* SubagentJob.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const llm = yield* TestLLM.Test
        const root = yield* tmpdirScoped()
        const parent = yield* sessions.create({
          location: { directory: AbsolutePath.make(root.path) },
          title: "U19 completion proof",
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        const native = yield* locations.contextEffect(parent.location)
        yield* Context.get(native, Plugin.Service).awaitActivation
        const tools = Context.get(native, Tool.Service)
        const resources = NativeResources.make(`u19-${kind}-resources`)
        const closing = yield* Deferred.make<void>()
        const closed = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() =>
          Effect.all([Deferred.succeed(closed, undefined), Deferred.succeed(release, undefined)]),
        )
        const requestID = `u19-${kind}-completion`
        if (kind === "subagent") {
          yield* sessions.prompt({ sessionID: parent.id, text: "parent input", resume: false })
          yield* SessionInbox.promote(database.db, bus, parent.id, "input")
          const delivery = yield* sessions.delivery(parent.id)
          yield* tools.transform((editor) =>
            editor.update("subagent", (tool) => {
              tool.execute = subagents.track(tool.execute, () =>
                Effect.succeed({
                  requestID,
                  request: {},
                  delivery: { epoch: delivery.epoch, generation: delivery.generation },
                }),
              )
            }),
          )
          yield* Context.get(native, PluginHooks.Service).register("session", "prompt", (event) =>
            Effect.gen(function* () {
              if (event.sessionID === parent.id) return
              const scope = yield* Effect.serviceOption(Scope.Scope)
              if (scope._tag === "None") return yield* Effect.die("Job admission scope missing")
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(closed))),
              ).pipe(Effect.provideService(Scope.Scope, scope.value))
            }),
          )
        }
        if (kind === "shell") {
          expect(
            (yield* executeTool(tools, {
              sessionID: parent.id,
              ...toolIdentity,
              call: { type: "tool-call", id: "u19-fifo", name: "shell", input: { command: "mkfifo completion-hold" } },
            })).status,
          ).toBe("completed")
        }
        const gate = kind === "subagent" ? yield* llm.gate() : undefined
        yield* llm.always(TestLLM.text("completion received", "u19-completion-received"))
        const result = yield* executeTool(tools, {
          sessionID: parent.id,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: requestID,
            name: kind,
            input:
              kind === "shell"
                ? { command: "cat completion-hold", background: true }
                : { agent: "general", description: "completion proof", prompt: "finish", background: true },
          },
        }).pipe(Effect.provideService(NativeResources.Service, resources))
        expect(result.status).toBe("completed")
        if (gate) yield* gate.started
        const pending = yield* jobs.pendingBackground
        expect(pending).toHaveLength(1)
        const notification = pending[0]!
        yield* Effect.addFinalizer(() => jobs.cancel(notification.id).pipe(Effect.asVoid))
        const entered = yield* Deferred.make<void>()
        const finished = yield* Deferred.make<Exit.Exit<void, unknown>>()
        const admission = MkChadAdmission.make(database.db)
        const body = Effect.gen(function* () {
          yield* Deferred.succeed(entered, undefined)
          yield* resources.await.pipe(
            Effect.timeout("2 seconds"),
            Effect.exit,
            Effect.flatMap((exit) => Deferred.succeed(finished, exit)),
          )
          yield* Deferred.await(release)
        })
        const control = yield* (
          kind === "shell" ? admission.withLocation(parent.location, body) : admission.withSession(parent.id, body)
        ).pipe(Effect.forkScoped)
        yield* Deferred.await(entered)
        expect(
          (yield* sessions
            .synthetic({ sessionID: parent.id, text: "fresh submission", resume: false })
            .pipe(Effect.flip))._tag,
        ).toBe("MkChadControls.InProgress")
        const requests = (yield* llm.requests()).length
        if (gate) {
          yield* gate.release
          yield* Deferred.await(closing)
          expect(yield* Deferred.isDone(finished)).toBe(false)
          expect(
            (yield* subagents.reconcile({
              parentSessionID: parent.id,
              messageID: toolIdentity.messageID,
              toolCallID: requestID,
              requestID,
            })).state,
          ).toBe("unsettled")
          yield* Deferred.succeed(closed, undefined)
        } else {
          yield* Effect.promise(() => writeFile(`${root.path}/completion-hold`, "native shell completion proof\n"))
        }
        const settlement = yield* Deferred.await(finished)
        expect(settlement).toEqual(Exit.void)
        expect((yield* admission.observe(parent.id, parent.location)).control).toBe(
          kind === "shell" ? "location" : "session",
        )
        expect(
          yield* jobs
            .activeCount(parent.id)
            .pipe(Effect.repeat({ until: (count) => count === 0 }), Effect.timeout("2 seconds")),
        ).toBe(0)
        expect((yield* jobs.pendingBackground).map((item) => item.notificationID)).toEqual([
          notification.notificationID,
        ])
        expect(yield* sessions.inbox(parent.id)).toEqual([])
        expect((yield* sessions.context(parent.id)).filter((message) => message.type === "synthetic")).toEqual([])
        expect((yield* llm.requests()).length).toBe(requests)
        if (kind === "subagent")
          expect(
            (yield* subagents.reconcile({
              parentSessionID: parent.id,
              messageID: toolIdentity.messageID,
              toolCallID: requestID,
              requestID,
            })).state,
          ).toBe("settled")
        if (kind === "shell") expect(yield* Context.get(native, Shell.Service).list()).toEqual([])
        if (stopped) resources.stop()
        if (kind === "shell") {
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(control)
        } else yield* Fiber.interrupt(control)
        if (stopped) {
          yield* jobs.pendingBackground.pipe(
            Effect.repeat({ until: (pending) => pending.length === 0 }),
            Effect.timeout("2 seconds"),
          )
          const inbox = yield* sessions.inbox(parent.id)
          expect(inbox).toHaveLength(1)
          expect(inbox[0]).toMatchObject({ id: notification.notificationID, type: "synthetic" })
          expect((yield* llm.requests()).length).toBe(requests)
        } else {
          yield* llm.wait(requests + 1).pipe(Effect.timeout("2 seconds"))
          yield* sessions.wait(parent.id)
          const notices = (yield* sessions.context(parent.id)).filter((message) => message.type === "synthetic")
          expect(notices).toHaveLength(1)
          expect(notices[0]).toMatchObject({
            id: notification.notificationID,
            metadata: { source: kind, state: "completed" },
          })
          expect(notices[0]?.text).toContain(kind === "shell" ? "native shell completion proof" : "completion received")
        }
        expect(yield* jobs.pendingBackground).toEqual([])
        yield* resources.await
        expect((yield* llm.requests()).length).toBe(requests + (stopped ? 0 : 1))
      }),
  )
}

it.effect("U19 native inbound moves refuse before destination registration while source work remains admissible", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const database = yield* Database.Service
    const root = yield* tmpdirScoped()
    const destination = yield* tmpdirScoped()
    const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
    const location = { directory: AbsolutePath.make(destination.path) }
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const control = yield* MkChadAdmission.make(database.db)
      .withLocation(location, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))))
      .pipe(Effect.forkScoped)
    yield* Deferred.await(entered)
    const before = yield* database.db.select().from(WorktreeTable).all().pipe(Effect.orDie)
    for (const directory of [
      location.directory,
      AbsolutePath.make(location.directory + "/../" + location.directory.split("/").at(-1)),
    ]) {
      expect((yield* sessions.move({ sessionID: session.id, directory }).pipe(Effect.flip))._tag).toBe(
        "MkChadControls.InProgress",
      )
    }
    expect((yield* sessions.create({ location }).pipe(Effect.flip))._tag).toBe("MkChadControls.InProgress")
    expect(yield* database.db.select().from(WorktreeTable).all().pipe(Effect.orDie)).toEqual(before)
    expect((yield* sessions.get(session.id)).location).toEqual(session.location)
    yield* sessions.prompt({ sessionID: session.id, text: "source proceeds", resume: false })
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(control)
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

it.effect("U19 can fence an already-active native execution, interrupt and await it before restoring", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const database = yield* Database.Service
    const inspect = yield* MkChadInspect.Service
    const llm = yield* TestLLM.Test
    const root = yield* tmpdirScoped()
    const session = yield* sessions.create({
      location: { directory: AbsolutePath.make(root.path) },
      title: "U19 active",
    })
    yield* llm.push(TestLLM.hangAfter())
    yield* sessions.prompt({ sessionID: session.id, text: "stay active", resume: false })
    const running = yield* sessions.resume(session.id).pipe(Effect.forkScoped)
    yield* llm.wait(1)
    yield* MkChadAdmission.make(database.db).withSession(
      session.id,
      Effect.gen(function* () {
        expect((yield* inspect.inspect(session.id)).control.activity).toBe("active")
        yield* sessions.interrupt(session.id)
        yield* sessions.wait(session.id)
        expect((yield* inspect.inspect(session.id)).control.activity).toBe("idle")
      }),
    )
    yield* Fiber.await(running)
    expect((yield* llm.requests()).length).toBe(1)
  }),
)

it.effect("U19 observes original native owners after placement changes and fences the shell's actual Location", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const locations = yield* LocationServiceMap.Service
    const database = yield* Database.Service
    const bus = yield* Bus.Service
    const inspect = yield* MkChadInspect.Service
    const source = yield* tmpdirScoped()
    const destination = yield* tmpdirScoped()
    const session = yield* sessions.create({ location: { directory: AbsolutePath.make(source.path) } })
    const context = yield* locations.contextEffect(session.location)
    const shell = Context.get(context, Shell.Service)
    const running = yield* shell.create({ command: "sleep 60", metadata: { sessionID: session.id } })
    yield* Effect.addFinalizer(() => shell.remove(running.id).pipe(Effect.ignore))
    yield* bus.publish(SessionEvent.Moved, {
      sessionID: session.id,
      projectID: session.projectID,
      location: { directory: AbsolutePath.make(destination.path) },
    })
    expect((yield* inspect.inspect(session.id)).session.location.directory).toBe(AbsolutePath.make(destination.path))
    expect((yield* inspect.inspect(session.id)).control.activity).toBe("active")
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const control = yield* MkChadAdmission.make(database.db)
      .withLocation(
        session.location,
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      .pipe(Effect.forkScoped)
    yield* Deferred.await(entered)
    expect(
      (yield* shell.create({ command: "exit 99", metadata: { sessionID: session.id } }).pipe(Effect.flip))._tag,
    ).toBe("MkChadControls.InProgress")
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(control)
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

for (const metadata of [undefined, { sessionID: { tag: "opaque" }, correlation: ["native", 4] }]) {
  for (const duringPreparation of [false, true]) {
    it.effect(
      `U19 Location-only native shell respects a fence (metadata=${metadata ? "opaque" : "omitted"}, duringPreparation=${duringPreparation})`,
      () =>
        Effect.gen(function* () {
          const sessions = yield* Session.Service
          const locations = yield* LocationServiceMap.Service
          const database = yield* Database.Service
          const bus = yield* Bus.Service
          const fs = yield* FSUtil.Service
          const root = yield* tmpdirScoped()
          yield* Effect.promise(() => git(root.path, "init"))
          const alternate = AbsolutePath.make(`${root.path}/alternate`)
          yield* fs.makeDirectory(alternate)
          const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
          const other = yield* sessions.create({ location: { directory: alternate } })
          expect(other.projectID).toBe(session.projectID)
          const native = yield* locations.contextEffect(session.location)
          const unrelated = yield* locations.contextEffect(other.location)
          yield* Context.get(native, Plugin.Service).awaitActivation
          yield* Context.get(unrelated, Plugin.Service).awaitActivation
          const shell = Context.get(native, Shell.Service)
          const otherShell = Context.get(unrelated, Shell.Service)
          const preparing = yield* Deferred.make<void>()
          const prepared = yield* Deferred.make<void>()
          const entered = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          let hooks = 0
          let created = 0
          yield* Context.get(native, PluginHooks.Service).register("shell", "create.before", () =>
            Effect.gen(function* () {
              hooks++
              if (!duringPreparation) return
              yield* Deferred.succeed(preparing, undefined)
              yield* Deferred.await(prepared)
            }),
          )
          const unsubscribe = yield* bus.listen((event) =>
            Effect.sync(() => {
              if (event.type === "shell.created") created++
            }),
          )
          yield* Effect.addFinalizer(() => unsubscribe)
          yield* Effect.addFinalizer(() =>
            Effect.all([Deferred.succeed(prepared, undefined), Deferred.succeed(release, undefined)]),
          )
          const input = {
            command:
              "printf 'location-only-native-proof' > u19-location-shell.txt; printf 'location-only-native-proof'",
            shell: "/bin/sh",
            ...(metadata ? { metadata } : {}),
          }
          const request = shell.create(input).pipe(
            Effect.match({
              onFailure: (error) => error._tag,
              onSuccess: () => "spawned",
            }),
          )
          const preparingRequest = duringPreparation ? yield* request.pipe(Effect.forkScoped) : undefined
          if (preparingRequest) yield* Deferred.await(preparing)
          const control = yield* MkChadAdmission.make(database.db)
            .withLocation(
              session.location,
              Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
            )
            .pipe(Effect.forkScoped)
          yield* Deferred.await(entered)
          yield* Deferred.succeed(prepared, undefined)
          const result = preparingRequest ? yield* Fiber.join(preparingRequest) : yield* request
          expect(result).toBe("MkChadControls.InProgress")
          expect(hooks).toBe(duringPreparation ? 1 : 0)
          expect(created).toBe(0)
          expect(yield* shell.list()).toEqual([])
          expect(yield* fs.exists(`${root.path}/u19-location-shell.txt`)).toBe(false)
          const otherStarted = yield* otherShell.create(input)
          expect(otherStarted.metadata).toEqual(metadata ?? {})
          expect((yield* otherShell.wait(otherStarted.id)).exit).toBe(0)
          expect((yield* otherShell.output(otherStarted.id)).output).toBe("location-only-native-proof")
          expect(yield* Deferred.isDone(release)).toBe(false)
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(control)
          const started = yield* shell.create(input)
          expect(started.metadata).toEqual(metadata ?? {})
          expect((yield* shell.wait(started.id)).exit).toBe(0)
          expect((yield* shell.output(started.id)).output).toBe("location-only-native-proof")
          expect(yield* fs.exists(`${root.path}/u19-location-shell.txt`)).toBe(true)
          const llm = yield* TestLLM.Test
          expect(yield* llm.requests()).toEqual([])
        }),
    )
  }
}

it.effect("U19 shell startup retains admission after its caller disconnects until native registration settles", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const locations = yield* LocationServiceMap.Service
    const database = yield* Database.Service
    const bus = yield* Bus.Service
    const root = yield* tmpdirScoped()
    const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
    const context = yield* locations.contextEffect(session.location)
    const shell = Context.get(context, Shell.Service)
    const registering = yield* Deferred.make<void>()
    const registered = yield* Deferred.make<void>()
    const unsubscribe = yield* bus.listen((event) =>
      event.type === "shell.created"
        ? Deferred.succeed(registering, undefined).pipe(Effect.andThen(Deferred.await(registered)))
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    yield* Effect.addFinalizer(() => Deferred.succeed(registered, undefined))
    const creating = yield* shell
      .create({ command: "sleep 60", metadata: { sessionID: session.id } })
      .pipe(Effect.forkScoped)
    yield* Deferred.await(registering)
    const running = (yield* shell.list())[0]!
    yield* Effect.addFinalizer(() => shell.remove(running.id).pipe(Effect.ignore))
    yield* Fiber.interrupt(creating)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const admission = MkChadAdmission.make(database.db)
    const control = yield* admission
      .withLocation(
        session.location,
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      .pipe(Effect.forkScoped)
    while ((yield* admission.observe(session.id, session.location)).control === "none") yield* Effect.yieldNow
    expect(yield* Deferred.isDone(entered)).toBe(false)
    yield* Deferred.succeed(registered, undefined)
    yield* Deferred.await(entered)
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(control)
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

it.effect("U19 preserves legacy containing registered-root classification inside a primary directory", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const database = yield* Database.Service
    const bus = yield* Bus.Service
    const inspect = yield* MkChadInspect.Service
    const fs = yield* FSUtil.Service
    const root = yield* tmpdirScoped()
    const session = yield* sessions.create({ location: { directory: AbsolutePath.make(root.path) } })
    const registered = AbsolutePath.make(root.path + "/registered")
    const nested = AbsolutePath.make(registered + "/nested")
    yield* fs.makeDirectory(nested, { recursive: true })
    yield* database.db
      .insert(WorktreeTable)
      .values({ project_id: session.projectID, directory: registered })
      .run()
      .pipe(Effect.orDie)
    yield* bus.publish(SessionEvent.Moved, {
      sessionID: session.id,
      projectID: session.projectID,
      location: { directory: nested },
    })
    const result = yield* inspect.inspect(session.id)
    expect(result.location).toEqual({ classification: "registered_directory", root: registered })
    expect(result.directories[0]?.directory).toBe(session.location.directory)
  }),
)

it.effect("U19 wire contract rejects malformed categories/counts and omits optional roots", () =>
  Effect.sync(() => {
    const state = {
      activity: "idle",
      control: "none",
      claims: 0,
      jobs: 0,
      pendingInputs: { queue: 0, steer: 0 },
      pendingInteractions: { permission: 0, form: 0 },
    }
    expect(Schema.decodeUnknownExit(MkChadControls.Control)({ ...state, control: "all-projects" })).toMatchObject({
      _tag: "Failure",
    })
    expect(Schema.decodeUnknownExit(MkChadControls.Control)({ ...state, claims: -1 })).toMatchObject({
      _tag: "Failure",
    })
    expect(
      Schema.encodeSync(MkChadControls.Inspection)({
        session: { id: Session.ID.make("ses_wire"), location: { directory: AbsolutePath.make("/wire") } },
        project: { id: Project.ID.global, primaryDirectory: AbsolutePath.make("/wire") },
        location: { classification: "unregistered" },
        directories: [],
        counts: { userPrompts: 0, completedAssistantResponses: 0 },
        control: {
          activity: "unknown",
          control: "none",
          claims: 0,
          jobs: 0,
          pendingInputs: { queue: 0, steer: 0 },
          pendingInteractions: { permission: 0, form: 0 },
        },
      }).location,
    ).toEqual({ classification: "unregistered" })
  }),
)
