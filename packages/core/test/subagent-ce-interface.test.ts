import { describe, expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { LanguageModel } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { TestClock } from "effect/testing"
import { Form } from "@opencode/core/form"
import { Permission } from "@opencode/core/permission"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { Location } from "@opencode/core/location"
import { LocationActivity } from "@opencode/core/location-activity"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Session } from "@opencode/core/session"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { PromptReference } from "@opencode/core/session/prompt-reference"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { Tool } from "@opencode/core/tool"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { QuestionTool } from "@opencode/core/tool/plugin/question"
import { ShellTool } from "@opencode/core/tool/plugin/shell"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { NativeResources } from "@opencode/core/session/native-resources"
import { Shell } from "@opencode/core/shell"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/core/agent"
import { FSUtil } from "@opencode/util/fs-util"
import { pathToFileURL } from "node:url"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import type { MkChadDomain } from "@opencode/plugin/promise/mkchad"
import type { Info, ToolContext } from "@opencode/plugin/promise/tool"
import type { SubagentBinding, SubagentCorrelation } from "@opencode/plugin/effect/mkchad"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("child served", "answer") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(
      LayerNode.group([
        Session.node,
        Job.node,
        SubagentJob.node,
        LocationServiceMap.node,
        LocationActivity.node,
        Database.node,
        Bus.node,
        FSUtil.node,
        PromptReference.node,
      ]),
      [
        Global.node.replace(tempGlobalLayer),
        offlineModels,
        Watcher.node.replace(Watcher.configured({ enabled: false })),
        LayerNodePlatform.llmClient.replace(llmLayer),
        SessionRunnerModel.node.replace(
          Layer.succeed(SessionRunnerModel.Service, {
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(
                  LanguageModel.make({ id: "served", provider: "fixture", route: OpenAIChat.route }),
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
  const dir = yield* tmpdirScoped()
  const fs = yield* FSUtil.Service
  yield* fs.writeFileString(
    `${dir.path}/opencode.json`,
    JSON.stringify({
      agents: { reviewer: { mode: "subagent" } },
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    }),
  )
  const sessions = yield* Session.Service
  const locations = yield* LocationServiceMap.Service
  const parent = yield* sessions.create({
    location: { directory: AbsolutePath.make(dir.path) },
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  const native = yield* locations.contextEffect(parent.location)
  const plugins = Context.get(native, Plugin.Service)
  const tools = Context.get(native, Tool.Service)
  const hooks = Context.get(native, PluginHooks.Service)
  yield* plugins.awaitActivation
  const agents = Context.get(native, Agent.Service)
  yield* agents.transform((editor) => {
    editor.update(toolIdentity.agent, (agent) => {
      agent.mode = "primary"
      agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
    })
    for (const name of ["reviewer", "general"])
      editor.update(Agent.ID.make(name), (agent) => {
        agent.mode = "subagent"
        agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
      })
  })
  yield* registerToolPlugin(SubagentTool.Plugin, {}, (name, callback) => hooks.register("tool", name, callback)).pipe(
    Effect.provide(locations.get(parent.location)),
  )
  const database = yield* Database.Service
  const bus = yield* Bus.Service
  const promote = () => SessionInbox.promote(database.db, bus, parent.id, "input")
  const direct = yield* sessions.userPrompt({ sessionID: parent.id, text: "DIRECT carrier fixture", resume: false })
  yield* promote()
  const delivery = yield* sessions.delivery(parent.id)
  let host: MkChadDomain | undefined
  const calls: SubagentCorrelation[] = []
  let captured: Info["execute"] | undefined
  let caller: ToolContext | undefined
  const install = (name: "subagent" | "ce_task", binding: SubagentBinding, codemode = false) =>
    plugins
      .activate([
        {
          ...fromPromise({
            id: "test.ce-interface",
            async setup(ctx) {
              host = ctx.mkchad
              await ctx.tool.transform((editor) => {
                const native = editor.get("subagent")
                if (!native) throw new Error("Native subagent is absent")
                const execute = ctx.mkchad.trackSubagent(native.execute, async (context) => {
                  calls.push({
                    parentSessionID: context.sessionID,
                    messageID: context.messageID,
                    toolCallID: context.id,
                    requestID: binding.requestID,
                  })
                  return binding
                })
                captured = execute
                if (name === "subagent")
                  editor.update(name, (tool) => {
                    tool.execute = execute
                  })
                else {
                  editor.add({
                    ...native,
                    name,
                    options: { codemode },
                    execute: async (input, context) => {
                      caller = context
                      return execute(input, context)
                    },
                  })
                  editor.add({
                    name: "ce_task_prepare",
                    options: { codemode },
                    description: "Read trusted host facts",
                    input: Schema.Struct({}),
                    output: Schema.Unknown,
                    execute: async (_, context) => ({
                      output: await ctx.mkchad.delivery({ sessionID: context.sessionID }),
                    }),
                  })
                }
              })
            },
          }),
          revision: binding.requestID,
        },
      ])
      .pipe(Effect.andThen(plugins.awaitActivation))
  const access = () => {
    if (!host) throw new Error("Host absent")
    return host
  }
  const call = (name: string, id = "call-ce", input: Record<string, unknown> = {}) =>
    executeTool(tools, {
      sessionID: parent.id,
      ...toolIdentity,
      call: {
        type: "tool-call",
        id,
        name,
        input: { agent: "reviewer", description: "CE task", prompt: "child input", ...input },
      },
    })
  const receipt = () =>
    Effect.promise(() => access().reconcileSubagent(calls.at(-1)!)).pipe(
      Effect.repeat({ until: (result) => result.state === "settled" }),
      Effect.timeout("2 seconds"),
    )
  const raw = (input: Record<string, unknown>, context?: ToolContext) => {
    if (!captured) throw new Error("Executor absent")
    return captured(
      input,
      context ?? {
        ...toolIdentity,
        sessionID: parent.id,
        id: Tool.CallID.make("forged"),
        signal: new AbortController().signal,
        progress: async () => {},
      },
    )
  }
  return {
    dir,
    fs,
    sessions,
    locations,
    parent,
    plugins,
    tools,
    hooks,
    promote,
    direct,
    delivery,
    install,
    access,
    calls,
    call,
    receipt,
    raw,
    caller: () => caller,
  }
})

describe("CE interface over native Subagent", () => {
  for (const interaction of ["question", "permission"] as const)
    it.effect(`keeps a tracked child waiting for an unanswered ${interaction}`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const native = yield* fixture.locations.contextEffect(fixture.parent.location)
        const forms = Context.get(native, Form.Service)
        const permissions = Context.get(native, Permission.Service)
        yield* registerToolPlugin(QuestionTool.Plugin, {}, (name, callback) =>
          fixture.hooks.register("tool", name, callback),
        ).pipe(Effect.provide(fixture.locations.get(fixture.parent.location)))
        yield* registerToolPlugin(ShellTool.Plugin, {}, (name, callback) =>
          fixture.hooks.register("tool", name, callback),
        ).pipe(Effect.provide(fixture.locations.get(fixture.parent.location)))
        const asked = yield* Deferred.make<void>()
        const bus = yield* Bus.Service
        yield* Effect.acquireRelease(
          bus.listen((event) =>
            event.type === (interaction === "question" ? "form.created" : "permission.asked")
              ? Deferred.succeed(asked, undefined)
              : Effect.void,
          ),
          (unsubscribe) => unsubscribe,
        )
        yield* fixture.install("ce_task", {
          requestID: `waiting-${interaction}`,
          request: {},
          delivery: fixture.delivery,
          child: {
            permissions: [
              { action: "*", resource: "*", effect: "allow" },
              { action: "shell", resource: "*", effect: "ask" },
            ],
          },
        })
        const llm = yield* TestLLM.Test
        yield* llm.push(
          interaction === "question"
            ? TestLLM.tool("waiting-question", "question", {
                questions: [
                  { question: "Continue?", header: "Continue", options: [{ label: "Yes", description: "Continue" }] },
                ],
              })
            : TestLLM.tool("waiting-permission", "shell", {
                command: "echo approved",
                description: "Require approval",
              }),
          TestLLM.text("child served after answer", "answered"),
        )
        const running = yield* fixture.call("ce_task").pipe(Effect.forkScoped({ startImmediately: true }))
        yield* TestClock.adjust("1 second")
        yield* Effect.raceFirst(
          Deferred.await(asked),
          Fiber.join(running).pipe(
            Effect.flatMap((result) => Effect.die(`Child did not ask: ${JSON.stringify(result)}`)),
          ),
        )
        yield* TestClock.adjust("2 hours")
        expect(running.pollUnsafe()).toBeUndefined()
        const observation = yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls[0]!))
        if (observation.state === "unknown") return yield* Effect.die("Missing tracked child")
        const childID = Session.ID.make(observation.reference.childSessionID)
        expect(observation.state).toBe("unsettled")
        if (interaction === "question") {
          const pending = yield* forms.list({ sessionID: childID })
          expect(pending).toHaveLength(1)
          yield* forms.reply({ id: pending[0].id, answer: { q0: "Yes" } })
        }
        if (interaction === "permission") {
          const pending = (yield* permissions.list()).filter((request) => request.sessionID === childID)
          expect(pending).toHaveLength(1)
          yield* permissions.reply({ requestID: pending[0].id, reply: "once" })
        }
        expect(yield* Fiber.join(running)).toMatchObject({ status: "completed" })
        expect(yield* fixture.receipt()).toMatchObject({ state: "settled", info: { status: "completed" } })
      }),
    )

  for (const mode of ["foreground", "background", "cancel", "defect", "background-defect", "unload"] as const)
    it.live(
      `retains depth-2 tracked native Job admission closure in both owners (${mode})`,
      () =>
        Effect.gen(function* () {
          const fixture = yield* setup
          const directory = `${fixture.dir.path}/nested`
          yield* fixture.fs.makeDirectory(directory)
          yield* fixture.fs.writeFileString(
            `${directory}/opencode.json`,
            JSON.stringify({
              experimental: { subagent_depth: 2 },
              agents: { reviewer: { mode: "subagent" } },
              permissions: [{ action: "*", resource: "*", effect: "allow" }],
            }),
          )
          const native = yield* fixture.locations.contextEffect(
            Location.Ref.make({ directory: AbsolutePath.make(directory) }),
          )
          const plugins = Context.get(native, Plugin.Service)
          const hooks = Context.get(native, PluginHooks.Service)
          yield* plugins.awaitActivation
          const agents = Context.get(native, Agent.Service)
          yield* agents.transform((editor) =>
            editor.update(Agent.ID.make("reviewer"), (agent) => {
              agent.mode = "subagent"
              agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
            }),
          )
          yield* registerToolPlugin(SubagentTool.Plugin, {}, (name, callback) =>
            hooks.register("tool", name, callback),
          ).pipe(Effect.provide(fixture.locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory) }))))
          const admitted = yield* Deferred.make<void>()
          const admission = yield* Deferred.make<void>()
          const closing = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const releasing = yield* Deferred.make<void>()
          const finish = yield* Deferred.make<void>()
          const finalized = yield* Deferred.make<void>()
          const defect = new Error("actual nested tracked Job admission finalizer failed")
          const background = mode === "background" || mode === "background-defect"
          const failed = mode === "defect" || mode === "background-defect"
          const cleanup = Deferred.succeed(admission, undefined).pipe(
            Effect.andThen(Deferred.succeed(release, undefined)),
            Effect.andThen(Deferred.succeed(finish, undefined)),
          )
          yield* Effect.addFinalizer(() => cleanup)
          const owners = new Map<Session.ID, NativeResources.Owner>()
          let admissionOwner: NativeResources.Owner | undefined
          let finalizations = 0
          const permissions: Array<{ sessionID: string; source: unknown }> = []
          yield* hooks.register("permission", "evaluate", (event) =>
            Effect.sync(() => {
              if (event.action === "subagent") permissions.push({ sessionID: event.sessionID, source: event.source })
            }),
          )
          yield* hooks.register("session", "context", (event) =>
            Effect.gen(function* () {
              const owner = yield* Effect.serviceOption(NativeResources.Service)
              if (owner._tag === "Some") owners.set(event.sessionID, owner.value)
            }),
          )
          yield* hooks.register("session", "prompt", (event) =>
            Effect.gen(function* () {
              if (!event.prompt.text?.endsWith("nested tracked input")) return
              const scope = yield* Effect.serviceOption(Scope.Scope)
              if (scope._tag === "None") return yield* Effect.die("Nested Job admission Scope missing")
              const owner = yield* Effect.serviceOption(NativeResources.Service)
              admissionOwner = owner._tag === "Some" ? owner.value : undefined
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Deferred.succeed(releasing, undefined)),
                  Effect.andThen(Deferred.await(finish)),
                  Effect.andThen(Effect.sync(() => finalizations++)),
                  Effect.andThen(failed ? Effect.die(defect) : Effect.void),
                  Effect.onExit((exit) => Deferred.done(finalized, exit)),
                ),
              ).pipe(Effect.provideService(Scope.Scope, scope.value))
              yield* Deferred.succeed(admitted, undefined)
              yield* Deferred.await(admission)
            }),
          )
          const calls: SubagentCorrelation[] = []
          yield* plugins
            .activate([
              {
                ...fromPromise({
                  id: "test.nested-tracked",
                  async setup(ctx) {
                    await ctx.tool.transform((editor) => {
                      const leaf = editor.get("subagent")
                      if (!leaf) throw new Error("Nested native Subagent absent")
                      editor.add({
                        ...leaf,
                        name: "ce_task",
                        options: { codemode: false },
                        execute: ctx.mkchad.trackSubagent(leaf.execute, async (context) => {
                          calls.push({
                            parentSessionID: context.sessionID,
                            messageID: context.messageID,
                            toolCallID: context.id,
                            requestID: "nested-tracked",
                          })
                          return {
                            requestID: "nested-tracked",
                            request: {},
                            delivery: await ctx.mkchad.delivery({ sessionID: context.sessionID }),
                          }
                        }),
                      })
                    })
                  },
                }),
                revision: "nested-tracked",
              },
            ])
            .pipe(Effect.andThen(plugins.awaitActivation))
          yield* fixture.install("ce_task", {
            requestID: "outer-tracked",
            request: {},
            delivery: fixture.delivery,
            child: { directory },
          })
          const llm = yield* TestLLM.Test
          yield* llm.push(
            TestLLM.tool("nested-tracked-call", "ce_task", {
              agent: "reviewer",
              description: "nested tracked",
              prompt: "nested tracked input",
              background,
            }),
            ...(background
              ? [TestLLM.text("outer final before nested closure", "outer"), TestLLM.text("nested final", "nested")]
              : [TestLLM.text("nested final", "nested"), TestLLM.text("outer final before nested closure", "outer")]),
            TestLLM.text("native nested notification continuation", "notification"),
          )
          const running = yield* fixture
            .call("ce_task", "outer-tracked-call")
            .pipe(Effect.forkScoped({ startImmediately: true }))
          yield* Effect.addFinalizer(() => cleanup)
          yield* Effect.raceFirst(
            Deferred.await(admitted),
            Fiber.join(running).pipe(Effect.flatMap((reply) => Effect.die(JSON.stringify(reply)))),
          ).pipe(Effect.timeout("2 seconds"))
          const host = fixture.access()
          const outer = yield* Effect.promise(() => host.reconcileSubagent(fixture.calls[0]!))
          const nested = yield* Effect.promise(() => host.reconcileSubagent(calls[0]!))
          if (outer.state === "unknown" || nested.state === "unknown")
            return yield* Effect.die("Missing nested receipts")
          const childID = Session.ID.make(outer.reference.childSessionID)
          const grandchildID = Session.ID.make(nested.reference.childSessionID)
          expect(nested.reference.parentSessionID).toBe(childID)
          expect(nested.reference.id).not.toBe(outer.reference.id)
          expect(nested.jobGeneration).not.toBe(outer.jobGeneration)
          expect(nested.drainGeneration).not.toBe(outer.drainGeneration)
          expect(permissions).toContainEqual({
            sessionID: childID,
            source: { type: "tool", messageID: nested.reference.messageID, id: "nested-tracked-call" },
          })
          const jobs = yield* Job.Service
          const cancelling =
            mode === "cancel"
              ? yield* fixture.sessions.interrupt(childID).pipe(
                  Effect.tap((accepted) => Effect.sync(() => expect(accepted).toBe(true))),
                  Effect.andThen(jobs.cancel(childID, outer.jobGeneration)),
                  Effect.forkScoped({ startImmediately: true }),
                )
              : undefined
          if (mode !== "cancel") yield* Deferred.succeed(admission, undefined)
          yield* Deferred.await(closing).pipe(Effect.timeout("2 seconds"))
          expect(yield* Effect.promise(() => host.observeSubagent(nested.reference))).toMatchObject({
            state: "unsettled",
            info: { status: mode === "cancel" ? "cancelled" : "completed" },
          })
          if (mode !== "cancel") {
            yield* fixture.sessions.context(childID).pipe(
              Effect.repeat({
                until: (messages) =>
                  messages.some(
                    (message) =>
                      message.type === "assistant" &&
                      message.time.completed !== undefined &&
                      message.error === undefined &&
                      message.content.some(
                        (part) => part.type === "text" && part.text === "outer final before nested closure",
                      ),
                  ),
              }),
              Effect.timeout("2 seconds"),
            )
          }
          // A bounded absence check gives the native owner time to close; no status mock supplies settlement.
          const completed = yield* Fiber.await(running).pipe(Effect.timeoutOption("50 millis"))
          for (const receipt of [outer, nested]) {
            expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toMatchObject({
              state: "unsettled",
            })
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
          }
          if (mode !== "cancel") {
            expect(completed._tag).toBe("None")
            expect(owners.get(childID)?.generation).toBe(outer.drainGeneration)
            expect(owners.get(grandchildID)?.generation).toBe(nested.drainGeneration)
            expect(owners.get(childID)).not.toBe(owners.get(grandchildID))
          }
          expect(admissionOwner).toBe(owners.get(childID))
          expect(admissionOwner?.generation).toBe(outer.drainGeneration)
          const requests = (yield* llm.requests()).length
          expect(requests).toBe(mode === "cancel" ? 1 : 3)
          if (mode === "unload") yield* plugins.activate([])
          yield* Deferred.succeed(release, undefined)
          yield* Deferred.await(releasing)
          for (const receipt of [outer, nested]) {
            expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toMatchObject({
              state: "unsettled",
            })
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
          }
          expect(finalizations).toBe(0)
          expect(yield* Deferred.isDone(finalized)).toBe(false)
          expect(yield* llm.requests()).toHaveLength(requests)
          yield* Deferred.succeed(finish, undefined)
          const closure = yield* Deferred.await(finalized).pipe(Effect.exit)
          expect(Exit.isFailure(closure)).toBe(failed)
          if (Exit.isFailure(closure)) expect(Cause.squash(closure.cause)).toBe(defect)
          expect(finalizations).toBe(1)
          yield* Fiber.await(running).pipe(Effect.timeout("2 seconds"))
          if (cancelling) yield* Fiber.join(cancelling).pipe(Effect.timeout("2 seconds"))
          yield* fixture.sessions.wait(childID).pipe(Effect.timeout("2 seconds"))
          expect(calls).toHaveLength(1)
          expect((yield* fixture.sessions.list({ parentID: childID })).data.map((child) => child.id)).toEqual([
            grandchildID,
          ])
          if (failed) {
            const inherited = yield* owners.get(childID)!.await.pipe(Effect.exit)
            expect(Exit.isFailure(inherited)).toBe(true)
            if (Exit.isFailure(inherited)) expect(Cause.squash(inherited.cause)).toBe(defect)
            for (const receipt of [outer, nested]) {
              expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toMatchObject({
                state: "unsettled",
              })
              expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({
                state: "unsettled",
              })
            }
            expect(yield* llm.requests()).toHaveLength(requests)
            return
          }
          for (const receipt of [outer, nested]) {
            const settled = yield* Effect.promise(() => host.observeSubagent(receipt.reference)).pipe(
              Effect.repeat({ until: (value) => value.state === "settled" }),
              Effect.timeout("2 seconds"),
            )
            expect(settled).toMatchObject({
              state: "settled",
              info: { status: mode === "cancel" ? "cancelled" : "completed" },
            })
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "retired" })
          }
          expect(yield* llm.requests()).toHaveLength(background ? 4 : requests)
        }),
      20_000,
    )

  for (const mode of [
    "normal",
    "unload",
    "cancel",
    "shell-cancel",
    "closure-failure",
    "timeout-failure",
    "descendant",
    "native-child",
  ] as const)
    it.live(
      `retains real native background shell scratch through final answer and actual closure (${mode})`,
      () =>
        Effect.gen(function* () {
          const fixture = yield* setup
          const scratch = `${fixture.dir.path}/scratch`
          yield* fixture.fs.makeDirectory(scratch)
          const directory = `${fixture.dir.path}/child`
          yield* fixture.fs.makeDirectory(directory)
          if (mode === "native-child")
            yield* fixture.fs.writeFileString(
              `${directory}/opencode.json`,
              JSON.stringify({
                experimental: { subagent_depth: 2 },
                agents: { reviewer: { mode: "subagent" } },
                permissions: [{ action: "*", resource: "*", effect: "allow" }],
              }),
            )
          yield* fixture.fs.writeFileString(`${scratch}/input`, "first")
          yield* fixture.fs.writeFileString(
            `${directory}/held.js`,
            `
        const scratch = process.env.CE_SCRATCH;
        const suffix = process.argv[2] ? '-' + process.argv[2] : '';
        const deadline = Date.now() + 10000;
        while (!(await Bun.file(scratch + '/release' + suffix).exists())) {
          await Bun.write(scratch + '/access' + suffix, await Bun.file(scratch + '/input').text());
          if (Date.now() > deadline) process.exit(70);
          await Bun.sleep(5);
        }
        await Bun.write(scratch + '/closed-body' + suffix, 'released');
      `,
          )
          yield* fixture.install("ce_task", {
            requestID: "native-background",
            request: { scratch },
            delivery: fixture.delivery,
            child: { directory, environment: { CE_SCRATCH: scratch } },
          })
          const jobs = yield* Job.Service
          const bus = yield* Bus.Service
          const exiting = yield* Deferred.make<void>()
          const close = yield* Deferred.make<void>()
          const defect = new Error("native exit publication failed")
          yield* bus.listen((event) =>
            event.type === "shell.exited"
              ? Deferred.succeed(exiting, undefined).pipe(
                  Effect.andThen(Deferred.await(close)),
                  Effect.andThen(
                    mode === "closure-failure" || mode === "timeout-failure" ? Effect.die(defect) : Effect.void,
                  ),
                )
              : Effect.void,
          )
          const releaseWork = fixture.fs
            .writeFileString(`${scratch}/release`, "release")
            .pipe(
              Effect.andThen(Deferred.succeed(close, undefined)),
              Effect.andThen(fixture.fs.writeFileString(`${scratch}/release-descendant`, "release")),
              Effect.andThen(fixture.fs.writeFileString(`${scratch}/release-continuation`, "release")),
              Effect.orDie,
            )
          yield* Effect.addFinalizer(() => releaseWork)
          const llm = yield* TestLLM.Test
          yield* llm.push(
            TestLLM.tool("native-background-shell", "shell", {
              command: "/usr/sbin/bun held.js",
              background: true,
              timeout: 10000,
            }),
            TestLLM.text("final while native shell is live", "initial-final"),
            ...(mode === "descendant"
              ? [
                  TestLLM.tool("descendant-background-shell", "shell", {
                    command: "/usr/sbin/bun held.js descendant",
                    background: true,
                    timeout: 10000,
                  }),
                  TestLLM.text("descendant final while live", "descendant-final"),
                ]
              : []),
            ...(mode === "native-child"
              ? [
                  TestLLM.tool("native-descendant", "subagent", {
                    agent: "reviewer",
                    description: "native descendant",
                    prompt: "use bound scratch",
                  }),
                  TestLLM.tool("grandchild-background-shell", "shell", {
                    command: `CE_SCRATCH='${scratch}' /usr/sbin/bun held.js descendant`,
                    background: true,
                    timeout: 10000,
                  }),
                  TestLLM.text("grandchild final while native shell is live", "grandchild-final"),
                  TestLLM.text("descendant final while live", "descendant-final"),
                ]
              : []),
            ...(mode === "native-child"
              ? [
                  TestLLM.tool("grandchild-notification-shell", "shell", {
                    command: `CE_SCRATCH='${scratch}' /usr/sbin/bun held.js continuation`,
                    background: true,
                    timeout: 10000,
                  }),
                  TestLLM.text("continuation final while live", "continuation-final"),
                ]
              : []),
            TestLLM.text("notification continuation", "notification-final"),
          )
          const running = yield* fixture.call("ce_task").pipe(Effect.forkScoped({ startImmediately: true }))
          yield* Effect.addFinalizer(() => releaseWork)
          let host = fixture.access()
          const receipt = yield* Effect.promise(() => host.reconcileSubagent(fixture.calls.at(-1)!)).pipe(
            Effect.repeat({ until: (value) => value.state !== "unknown" }),
            Effect.timeout("2 seconds"),
          )
          const childID = Session.ID.make(receipt.reference.childSessionID)
          const child = yield* fixture.sessions.get(childID)
          const native = yield* fixture.locations.contextEffect(child.location)
          const shell = Context.get(native, Shell.Service)
          yield* fixture.sessions.context(childID).pipe(
            Effect.repeat({
              until: (messages) =>
                messages.some(
                  (message) =>
                    message.type === "assistant" &&
                    message.time.completed !== undefined &&
                    message.content.some(
                      (part) => part.type === "text" && part.text === "final while native shell is live",
                    ),
                ),
            }),
            Effect.timeout("2 seconds"),
          )
          const info = (yield* shell.list()).find((info) => info.metadata.sessionID === childID)
          if (!info) return yield* Effect.die(JSON.stringify(yield* fixture.sessions.context(childID)))
          expect((yield* jobs.get(info.id))?.status).toBe("running")
          yield* fixture.fs.writeFileString(`${scratch}/input`, "after final answer")
          yield* fixture.fs
            .readFileString(`${scratch}/access`)
            .pipe(Effect.repeat({ until: (value) => value === "after final answer" }), Effect.timeout("2 seconds"))
          expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toMatchObject({
            state: "unsettled",
          })
          expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
          expect(yield* llm.requests()).toHaveLength(2)
          if (mode === "cancel") {
            expect(yield* fixture.sessions.interrupt(childID)).toBe(true)
            yield* jobs.cancel(childID, receipt.jobGeneration).pipe(Effect.forkScoped({ startImmediately: true }))
            yield* Effect.addFinalizer(() => releaseWork)
            expect((yield* jobs.wait({ id: childID })).info?.status).toBe("cancelled")
          }
          if (mode === "unload" || mode === "cancel") {
            yield* fixture.plugins.activate([])
            expect(
              Exit.isFailure(yield* Effect.promise(() => host.observeSubagent(receipt.reference)).pipe(Effect.exit)),
            ).toBe(true)
            yield* fixture.install("ce_task", { requestID: "reader", request: {}, delivery: fixture.delivery })
            host = fixture.access()
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
          }
          if (mode === "shell-cancel")
            expect((yield* jobs.cancel(info.id).pipe(Effect.timeout("2 seconds")))?.status).toBe("cancelled")
          else if (mode === "timeout-failure") yield* shell.timeout(info.id, 1)
          else yield* fixture.fs.writeFileString(`${scratch}/release`, "release")
          yield* Deferred.await(exiting).pipe(Effect.timeout("2 seconds"))
          if (mode === "shell-cancel") {
            expect(Exit.isFailure(yield* shell.get(info.id).pipe(Effect.exit))).toBe(true)
            expect(yield* Effect.promise(() => Bun.file(`${scratch}/closed-body`).exists())).toBe(false)
          } else if (mode === "timeout-failure") {
            expect((yield* shell.get(info.id)).status).toBe("timeout")
            expect(yield* Effect.promise(() => Bun.file(`${scratch}/closed-body`).exists())).toBe(false)
          } else {
            expect((yield* shell.get(info.id)).status).toBe("exited")
            expect(yield* fixture.fs.readFileString(`${scratch}/closed-body`)).toBe("released")
          }
          expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
          yield* Deferred.succeed(close, undefined)
          if (mode === "descendant" || mode === "native-child") {
            yield* fixture.sessions.context(childID).pipe(
              Effect.repeat({
                until: (messages) =>
                  messages.some(
                    (message) =>
                      message.type === "assistant" &&
                      message.time.completed !== undefined &&
                      message.content.some(
                        (part) => part.type === "text" && part.text === "descendant final while live",
                      ),
                  ),
              }),
              Effect.timeout("2 seconds"),
            )
            yield* fixture.fs.writeFileString(`${scratch}/input`, "descendant scratch after final")
            yield* fixture.fs
              .readFileString(`${scratch}/access-descendant`)
              .pipe(
                Effect.repeat({ until: (value) => value === "descendant scratch after final" }),
                Effect.timeout("2 seconds"),
              )
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
            expect(yield* llm.requests()).toHaveLength(mode === "native-child" ? 6 : 4)
            yield* fixture.fs.writeFileString(`${scratch}/release-descendant`, "release")
          }
          if (mode === "native-child") {
            const grandchild = (yield* fixture.sessions.list({ parentID: childID })).data[0]
            if (!grandchild) return yield* Effect.die("Missing native descendant")
            yield* fixture.sessions.context(grandchild.id).pipe(
              Effect.repeat({
                until: (messages) =>
                  messages.some(
                    (message) =>
                      message.type === "assistant" &&
                      message.time.completed !== undefined &&
                      message.content.some(
                        (part) => part.type === "text" && part.text === "continuation final while live",
                      ),
                  ),
              }),
              Effect.timeout("2 seconds"),
            )
            yield* fixture.fs.writeFileString(`${scratch}/input`, "grandchild continuation scratch")
            yield* fixture.fs
              .readFileString(`${scratch}/access-continuation`)
              .pipe(
                Effect.repeat({ until: (value) => value === "grandchild continuation scratch" }),
                Effect.timeout("2 seconds"),
              )
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
            expect(yield* llm.requests()).toHaveLength(8)
            yield* fixture.fs.writeFileString(`${scratch}/release-continuation`, "release")
          }
          expect((yield* Fiber.join(running).pipe(Effect.timeout("2 seconds"))).status).toBe(
            mode === "cancel" || mode === "closure-failure" || mode === "timeout-failure" ? "error" : "completed",
          )
          if (mode === "closure-failure" || mode === "timeout-failure") {
            yield* fixture.sessions.wait(childID)
            expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toMatchObject({
              state: "unsettled",
            })
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
            expect(yield* llm.requests()).toHaveLength(2)
            return
          }
          const settled = yield* fixture.receipt()
          expect(settled.state).toBe("settled")
          expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "retired" })
          yield* fixture.sessions.wait(childID)
          expect(yield* llm.requests()).toHaveLength(
            mode === "cancel" ? 2 : mode === "native-child" ? 9 : mode === "descendant" ? 5 : 3,
          )
          expect(yield* fixture.fs.isDir(scratch)).toBe(true)
        }),
      20000,
    )

  for (const invalidation of ["unload", "direct"] as const)
    it.live(`rechecks unused ownership after native reference permission (${invalidation})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        yield* fixture.fs.writeFileString(`${fixture.dir.path}/held.txt`, "reference")
        yield* fixture.install("ce_task", {
          requestID: "reference-permission",
          request: {},
          delivery: fixture.delivery,
          direct: { epoch: fixture.delivery.epoch, generation: fixture.delivery.direct.generation },
          child: { resolveReferences: true },
        })
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.hooks.register("permission", "evaluate", (event) =>
          event.action === "read"
            ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void,
        )
        const running = yield* fixture
          .call("ce_task", "reference-permission", { prompt: "Read @held.txt" })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        if (invalidation === "unload") yield* fixture.plugins.activate([])
        else {
          yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "new DIRECT", resume: false })
          yield* fixture.promote()
        }
        yield* Deferred.succeed(release, undefined)
        expect((yield* Fiber.join(running)).status).toBe("error")
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
    )

  it.live("keeps ce_task_prepare and ce_task callable through CodeMode with canonical native permission source", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const permissions: Array<{ action: string; source: unknown }> = []
      yield* fixture.hooks.register("permission", "evaluate", (event) =>
        Effect.sync(() => {
          permissions.push({ action: event.action, source: event.source })
        }),
      )
      yield* fixture.install("ce_task", { requestID: "code", request: {}, delivery: fixture.delivery }, true)
      const llm = yield* TestLLM.Test
      yield* llm.push(
        TestLLM.tool("code-parent", "execute", {
          code: 'const prep = await tools.ce_task_prepare({}); const child = await tools.ce_task({agent:"reviewer",description:"CE",prompt:"code child"}); return child;',
        }),
        TestLLM.text("code child served", "child"),
        TestLLM.text("done", "parent"),
      )
      yield* fixture.sessions.resume(fixture.parent.id)
      expect(fixture.calls).toHaveLength(1)
      expect(fixture.calls[0]!.messageID).not.toBe(toolIdentity.messageID)
      expect(fixture.calls[0]!.toolCallID).toBe("code-parent")
      expect(permissions).toContainEqual({
        action: "subagent",
        source: { type: "tool", messageID: fixture.calls[0]!.messageID, id: fixture.calls[0]!.toolCallID },
      })
      expect(yield* fixture.receipt()).toMatchObject({ state: "settled", info: { status: "completed" } })
      expect(yield* llm.requests()).toHaveLength(3)
    }),
  )

  it.live(
    "refuses raw and copied invocation context and preserves the native leaf agent permission under ce_task",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        yield* fixture.install("ce_task", { requestID: "refuse", request: {}, delivery: fixture.delivery })
        const input = { agent: "reviewer", description: "CE", prompt: "input", origin: "direct", requestID: "forged" }
        expect(Exit.isFailure(yield* Effect.promise(() => fixture.raw(input)).pipe(Effect.exit))).toBe(true)
        yield* fixture.sessions.setPermissions({
          sessionID: fixture.parent.id,
          permissions: [
            { action: "*", resource: "*", effect: "allow" },
            { action: "subagent", resource: "reviewer", effect: "deny" },
          ],
        })
        const denied = yield* fixture.call("ce_task", "denied", input)
        expect(denied).toMatchObject({
          status: "error",
          error: { type: "permission.rejected", message: "Permission denied: subagent" },
        })
        expect(
          Exit.isFailure(yield* Effect.promise(() => fixture.raw(input, { ...fixture.caller()! })).pipe(Effect.exit)),
        ).toBe(true)
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
  )

  it.live("refuses a changed context inside the native invocation and a captured non-Subagent executor", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      yield* fixture.install("ce_task", { requestID: "context", request: {}, delivery: fixture.delivery })
      yield* fixture.tools.transform((editor) =>
        editor.update("ce_task", (tool) => {
          const execute = tool.execute
          tool.execute = (input, context) => execute(input, { ...context, id: Tool.CallID.make("changed") })
        }),
      )
      expect((yield* fixture.call("ce_task")).status).toBe("error")
      expect(fixture.calls).toEqual([])
      let foreignCalls = 0
      let foreignBindings = 0
      yield* fixture.tools.transform((editor) =>
        editor.add({
          name: "unrelated_native",
          options: { codemode: false },
          description: "Unrelated native tool",
          input: Schema.Struct({}),
          output: SubagentTool.Output,
          execute: () =>
            Effect.sync(() => {
              foreignCalls++
              return { output: { sessionID: fixture.parent.id, status: "completed" as const, output: "not native" } }
            }),
        }),
      )
      yield* fixture.plugins.activate([
        {
          ...fromPromise({
            id: "test.non-native-provenance",
            async setup(ctx) {
              await ctx.tool.transform((editor) => {
                const unrelated = editor.get("unrelated_native")
                if (!unrelated) throw new Error("Unrelated native executor is absent")
                editor.add({
                  ...unrelated,
                  name: "ce_task",
                  execute: ctx.mkchad.trackSubagent(unrelated.execute, async () => {
                    foreignBindings++
                    return { requestID: "forged-provenance", request: {}, delivery: fixture.delivery }
                  }),
                })
              })
            },
          }),
          revision: "1",
        },
      ])
      expect(yield* fixture.call("ce_task", "non-native")).toMatchObject({
        status: "error",
        error: { message: "Subagent tracking ownership conflict or unavailable" },
      })
      expect(foreignCalls).toBe(0)
      expect(foreignBindings).toBe(0)
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

  for (const kind of ["synthetic", "direct"] as const)
    it.live(`fences unused direct authority separately from native generation during permission (${kind})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        yield* fixture.install("ce_task", {
          requestID: "fence",
          request: {},
          delivery: fixture.delivery,
          direct: { epoch: fixture.delivery.epoch, generation: fixture.delivery.direct.generation },
        })
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.hooks.register("permission", "evaluate", () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        const running = yield* fixture.call("ce_task").pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        const before = yield* fixture.sessions.delivery(fixture.parent.id)
        if (kind === "synthetic")
          yield* fixture.sessions.synthetic({ sessionID: fixture.parent.id, text: "background", resume: false })
        else yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "new DIRECT", resume: false })
        yield* fixture.promote()
        expect((yield* fixture.sessions.delivery(fixture.parent.id)).generation).toBe(before.generation + 1)
        yield* Deferred.succeed(release, undefined)
        expect((yield* Fiber.join(running)).status).toBe(kind === "synthetic" ? "completed" : "error")
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(
          kind === "synthetic" ? 1 : 0,
        )
        if (kind === "synthetic") {
          const receipt = yield* fixture.receipt()
          expect(receipt).toMatchObject({ binding: { direct: { generation: 1 }, delivery: { generation: 1 } } })
          yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "after consumption", resume: false })
          yield* fixture.promote()
          expect(yield* fixture.receipt()).toEqual(receipt)
        }
      }),
    )

  for (const continuation of [false, true])
    it.live(
      `executes the captured native leaf under an actual model ce_task invocation (continuation=${continuation})`,
      () =>
        Effect.gen(function* () {
          const fixture = yield* setup
          const previous = continuation
            ? yield* fixture.sessions.create({ parentID: fixture.parent.id, agent: Agent.ID.make("reviewer") })
            : undefined
          const native = yield* fixture.locations.contextEffect(fixture.parent.location)
          const forms = Context.get(native, Form.Service)
          yield* registerToolPlugin(QuestionTool.Plugin, {}, (name, callback) =>
            fixture.hooks.register("tool", name, callback),
          ).pipe(Effect.provide(fixture.locations.get(fixture.parent.location)))
          const asked = yield* Deferred.make<void>()
          const bus = yield* Bus.Service
          yield* Effect.acquireRelease(
            bus.listen((event) => (event.type === "form.created" ? Deferred.succeed(asked, undefined) : Effect.void)),
            (unsubscribe) => unsubscribe,
          )
          yield* fixture.install("ce_task", { requestID: "alias", request: {}, delivery: fixture.delivery })
          const llm = yield* TestLLM.Test
          yield* llm.push(
            TestLLM.tool("ce-model-call", "ce_task", {
              agent: "reviewer",
              description: "CE",
              prompt: "child",
              requestID: "model-cannot-mint",
              parentSessionID: "ses_wrong",
              origin: "direct",
              ...(previous ? { sessionID: previous.id } : {}),
            }),
            TestLLM.tool("child-question", "question", {
              questions: [
                { question: "Continue?", header: "Continue", options: [{ label: "Yes", description: "Continue" }] },
              ],
            }),
            TestLLM.text("child served", "child"),
            TestLLM.text("parent done", "parent"),
          )
          const running = yield* fixture.sessions
            .resume(fixture.parent.id)
            .pipe(Effect.forkScoped({ startImmediately: true }))
          yield* Deferred.await(asked)
          const waiting = yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls[0]!))
          if (waiting.state === "unknown") return yield* Effect.die("Missing waiting child")
          const childID = Session.ID.make(waiting.reference.childSessionID)
          // A reconnect reads this persisted message, not the live progress event.
          const message = yield* fixture.sessions.message({
            sessionID: fixture.parent.id,
            messageID: SessionMessage.ID.make(fixture.calls[0]!.messageID),
          })
          expect(message).toMatchObject({
            type: "assistant",
            content: [
              {
                type: "tool",
                id: "ce-model-call",
                name: "ce_task",
                state: { status: "running", metadata: { sessionID: childID } },
              },
            ],
          })
          const pending = yield* forms.list({ sessionID: childID })
          expect(pending).toHaveLength(1)
          yield* forms.reply({ id: pending[0].id, answer: { q0: "Yes" } })
          yield* Fiber.join(running)
          expect(fixture.calls).toHaveLength(1)
          expect(fixture.calls[0]).toMatchObject({ parentSessionID: fixture.parent.id, toolCallID: "ce-model-call" })
          expect(fixture.calls[0]!.messageID).not.toBe(toolIdentity.messageID)
          const receipt = yield* fixture.receipt()
          expect(receipt).toMatchObject({
            state: "settled",
            info: { status: "completed" },
            serving: [
              { model: { providerID: "fixture", id: "served" } },
              { model: { providerID: "fixture", id: "served" } },
            ],
          })
          if (receipt.state === "unknown") return yield* Effect.die("Missing receipt")
          expect(yield* Effect.promise(() => fixture.access().retireSubagent(receipt.reference))).toEqual({
            state: "retired",
          })
          expect(yield* llm.requests()).toHaveLength(4)
        }),
    )

  it.live("retains direct delivery before first and later CE preparation across native synthetic input", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      yield* fixture.sessions.synthetic({
        sessionID: fixture.parent.id,
        text: "native background notification",
        resume: false,
      })
      yield* fixture.promote()
      yield* fixture.install("ce_task", {
        requestID: "direct",
        request: {},
        delivery: yield* fixture.sessions.delivery(fixture.parent.id),
      })
      const prepared = yield* fixture.call("ce_task_prepare")
      expect(prepared.output).toMatchObject({
        generation: 2,
        batch: [{ origin: "internal", type: "synthetic" }],
        direct: {
          generation: 1,
          deliveryGeneration: 1,
          batch: [{ messageID: fixture.direct.id, origin: "direct", original: { text: "DIRECT carrier fixture" } }],
        },
      })
      yield* fixture.sessions.prompt({ sessionID: fixture.parent.id, text: "ordinary internal", resume: false })
      yield* fixture.promote()
      expect((yield* fixture.call("ce_task_prepare", "later-prep")).output).toMatchObject({
        generation: 3,
        direct: prepared.output.direct,
      })
      const pending = yield* fixture.sessions.userPrompt({
        sessionID: fixture.parent.id,
        text: "cancelled DIRECT",
        delivery: "queue",
        resume: false,
      })
      yield* fixture.sessions.cancelInbox({ sessionID: fixture.parent.id, inboxID: pending.id })
      expect((yield* fixture.sessions.delivery(fixture.parent.id)).direct).toEqual(prepared.output.direct)
      const queued = yield* fixture.sessions.userPrompt({
        sessionID: fixture.parent.id,
        text: "new DIRECT",
        delivery: "queue",
        resume: false,
        request: { id: "new-direct" },
      })
      expect((yield* fixture.sessions.delivery(fixture.parent.id)).direct).toEqual(prepared.output.direct)
      expect(
        Exit.isFailure(
          yield* fixture.sessions
            .userPrompt({
              sessionID: fixture.parent.id,
              text: "rejected DIRECT",
              resume: false,
              request: { id: "new-direct" },
            })
            .pipe(Effect.exit),
        ),
      ).toBe(true)
      expect((yield* fixture.sessions.delivery(fixture.parent.id)).direct).toEqual(prepared.output.direct)
      yield* fixture.promote()
      expect((yield* fixture.sessions.delivery(fixture.parent.id)).direct).toMatchObject({
        generation: 2,
        deliveryGeneration: 4,
        batch: [{ messageID: queued.id }],
      })
      prepared.output.direct.batch.length = 0
      expect((yield* fixture.sessions.delivery(fixture.parent.id)).direct.batch).toHaveLength(1)
    }),
  )

  it.live("retains the complete ordered direct-bearing batch, keeps child input internal and rotates on removal", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const one = yield* fixture.sessions.userPrompt({
        sessionID: fixture.parent.id,
        text: "DIRECT one",
        resume: false,
      })
      const internal = yield* fixture.sessions.prompt({
        sessionID: fixture.parent.id,
        text: "internal",
        metadata: { origin: "direct" },
        resume: false,
      })
      const two = yield* fixture.sessions.userPrompt({
        sessionID: fixture.parent.id,
        text: "DIRECT two",
        resume: false,
      })
      yield* fixture.promote()
      const batch = yield* fixture.sessions.delivery(fixture.parent.id)
      expect(batch.direct).toMatchObject({ generation: 2, deliveryGeneration: 2 })
      expect(batch.direct.batch.map((fact) => fact.messageID)).toEqual([one.id, internal.id, two.id])
      expect(batch.direct.batch.map((fact) => fact.origin)).toEqual(["direct", "internal", "direct"])
      const child = yield* fixture.sessions.create({ parentID: fixture.parent.id })
      yield* fixture.sessions.userPrompt({ sessionID: child.id, text: "child forged DIRECT", resume: false })
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      yield* SessionInbox.promote(database.db, bus, child.id, "input")
      expect((yield* fixture.sessions.delivery(child.id)).direct).toEqual({
        generation: 0,
        deliveryGeneration: 0,
        batch: [],
      })
      yield* fixture.install("ce_task", { requestID: "child-prep", request: {}, delivery: fixture.delivery })
      const prepared = yield* executeTool(fixture.tools, {
        sessionID: child.id,
        ...toolIdentity,
        call: { type: "tool-call", id: "child-prep", name: "ce_task_prepare", input: {} },
      })
      expect(prepared.output.direct).toEqual({ generation: 0, deliveryGeneration: 0, batch: [] })
      yield* fixture.sessions.remove(fixture.parent.id)
      yield* fixture.sessions.create({ id: fixture.parent.id, location: fixture.parent.location })
      const recreated = yield* fixture.sessions.delivery(fixture.parent.id)
      expect(recreated.direct).toEqual({ generation: 0, deliveryGeneration: 0, batch: [] })
      expect(recreated.epoch).not.toBe(batch.epoch)
    }),
  )

  it.live("materializes native file, directory, quoted path and agent attachments without rewriting prompt text", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      yield* fixture.fs.writeFileString(`${fixture.dir.path}/file with spaces.txt`, "resolved bytes")
      yield* fixture.fs.makeDirectory(`${fixture.dir.path}/folder`)
      yield* fixture.fs.writeFileString(`${fixture.dir.path}/folder/nested.txt`, "nested")
      yield* fixture.install("subagent", {
        requestID: "references",
        request: {},
        delivery: fixture.delivery,
        child: { resolveReferences: true, files: [{ uri: "data:text/plain;base64,YXR0YWNoZWQ=", name: "inline" }] },
      })
      const text = 'Inspect @"file with spaces.txt" @folder @reviewer @unknown-ref'
      const result = yield* fixture.call("subagent", "refs", { prompt: text })
      expect(result.status).toBe("completed")
      const messages = yield* fixture.sessions.context(Session.ID.make(result.output.sessionID))
      const input = messages.find((message) => message.type === "user")
      expect(input).toMatchObject({
        type: "user",
        text: `You are a subagent spawned by another session.\n${text}`,
        agents: [{ name: "reviewer" }],
      })
      if (input?.type !== "user") return yield* Effect.die("No child input")
      expect(input.files).toHaveLength(3)
      expect(input.files?.map((file) => Buffer.from(file.data, "base64").toString())).toEqual([
        "attached",
        "resolved bytes",
        "nested.txt",
      ])
      expect(input.files?.at(-1)?.mime).toBe("application/x-directory")
      expect(input.files?.[1]?.mention).toMatchObject({ text: '@"file with spaces.txt"' })
      const llm = yield* TestLLM.Test
      const requests = yield* llm.requests()
      expect(JSON.stringify(requests[0])).toContain("resolved bytes")
    }),
  )

  for (const action of ["read", "external_directory"] as const)
    for (const spelling of ["uppercase", "mixed-case", "whitespace"] as const)
      it.live(`denies normalized file attachment before native child work (${action}, ${spelling})`, () =>
        Effect.gen(function* () {
          const fixture = yield* setup
          const external = yield* tmpdirScoped()
          const target = `${action === "read" ? fixture.dir.path : external.path}/denied.txt`
          yield* fixture.fs.writeFileString(target, "must not reach child")
          const canonical = `${pathToFileURL(target).href}?start=1&end=1#selection`
          const uri =
            spelling === "uppercase"
              ? canonical.replace("file:", "FILE:")
              : spelling === "mixed-case"
                ? canonical.replace("file:", "FiLe:")
                : ` \t\n${canonical}`
          yield* fixture.sessions.setPermissions({
            sessionID: fixture.parent.id,
            permissions: [
              { action: "*", resource: "*", effect: "allow" },
              { action, resource: action === "read" ? "denied.txt" : "*", effect: "deny" },
            ],
          })
          yield* fixture.install("ce_task", {
            requestID: "normalized-attachment",
            request: {},
            delivery: fixture.delivery,
            child: { files: [{ uri }] },
          })
          const result = yield* fixture.call("ce_task", "normalized-attachment-call")
          const children = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data
          for (const child of children) {
            expect(
              (yield* fixture.sessions.context(child.id)).filter(
                (message) => message.type === "user" || message.type === "assistant",
              ),
            ).toEqual([])
            expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
          }
          const llm = yield* TestLLM.Test
          expect(yield* llm.requests()).toEqual([])
          expect(result).toMatchObject({
            status: "error",
            error: { type: "permission.rejected", message: `Permission denied: ${action}` },
          })
          expect(children).toEqual([])
        }),
      )

  for (const kind of ["mention", "attachment", "external", "malformed", "invalid-uri", "invalid-data"] as const)
    it.live(`refuses native reference/attachment boundary failures before child admission (${kind})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const external = yield* tmpdirScoped()
        const materializing: string[] = []
        yield* fixture.hooks.register("session", "prompt", (event) =>
          Effect.sync(() => {
            materializing.push(...(event.prompt.files ?? []).map((file) => file.uri))
          }),
        )
        yield* fixture.fs.writeFileString(`${fixture.dir.path}/denied.txt`, "unread")
        yield* fixture.fs.writeFileString(`${external.path}/outside.txt`, "unread external")
        yield* fixture.sessions.setPermissions({
          sessionID: fixture.parent.id,
          permissions: [
            { action: "*", resource: "*", effect: "allow" },
            { action: "read", resource: "denied.txt", effect: "deny" },
            { action: "external_directory", resource: "*", effect: "deny" },
          ],
        })
        yield* fixture.install("ce_task", {
          requestID: "boundary",
          request: {},
          delivery: fixture.delivery,
          child: {
            resolveReferences: true,
            files:
              kind === "attachment"
                ? [{ uri: pathToFileURL(`${fixture.dir.path}/denied.txt`).href }]
                : kind === "malformed"
                  ? [{ uri: "https://not-an-attachment.invalid/file" }]
                  : kind === "invalid-uri"
                    ? [{ uri: "not an attachment URI" }]
                    : kind === "invalid-data"
                      ? [{ uri: "data:text/plain;base64,not-base64", name: "inline" }]
                      : undefined,
          },
        })
        const result = yield* fixture.call("ce_task", "boundary-call", {
          prompt: kind === "external" ? `@${external.path}/outside.txt` : kind === "mention" ? "@denied.txt" : "input",
        })
        expect(result.status).toBe("error")
        const children = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data
        if (kind === "malformed" || kind === "invalid-uri" || kind === "invalid-data") {
          expect(children).toHaveLength(1)
          expect(materializing).toEqual([
            kind === "malformed"
              ? "https://not-an-attachment.invalid/file"
              : kind === "invalid-uri"
                ? "not an attachment URI"
                : "data:text/plain;base64,not-base64",
          ])
        }
        for (const child of children) {
          expect(
            (yield* fixture.sessions.context(child.id)).filter(
              (message) => message.type === "user" || message.type === "assistant",
            ),
          ).toEqual([])
          expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
        }
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
    )

  it.live("keeps general/default and explicit agent selection native and enforces depth through the CE alias", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      yield* fixture.install("ce_task", { requestID: "general", request: {}, delivery: fixture.delivery })
      const result = yield* fixture.call("ce_task", "general-call", {
        agent: "general",
        prompt: "@reviewer literal unless opted in",
      })
      expect(result.status).toBe("completed")
      const child = yield* fixture.sessions.get(Session.ID.make(result.output.sessionID))
      expect(child.agent).toBe(Agent.ID.make("general"))
      expect((yield* fixture.sessions.context(child.id)).find((message) => message.type === "user")).not.toHaveProperty(
        "agents",
      )
      yield* fixture.install("ce_task", { requestID: "explicit", request: {}, delivery: fixture.delivery })
      expect((yield* fixture.call("ce_task", "missing-agent", { agent: undefined })).status).toBe("error")
      expect((yield* fixture.call("ce_task", "primary-call", { agent: "build" })).status).toBe("error")
      expect((yield* fixture.call("ce_task", "unknown-call", { agent: "missing" })).status).toBe("error")
      expect(
        (yield* executeTool(fixture.tools, {
          sessionID: child.id,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "nested",
            name: "ce_task",
            input: { agent: "reviewer", description: "nested", prompt: "input" },
          },
        })).status,
      ).toBe("error")
      expect((yield* fixture.sessions.list({ parentID: child.id })).data).toEqual([])
    }),
  )

  it.live("refuses absent, denied and changed continuing cwd before a second native admission", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const external = yield* tmpdirScoped()
      yield* fixture.sessions.setPermissions({
        sessionID: fixture.parent.id,
        permissions: [
          { action: "*", resource: "*", effect: "allow" },
          { action: "external_directory", resource: "*", effect: "deny" },
        ],
      })
      yield* fixture.install("ce_task", {
        requestID: "cwd-absent",
        request: {},
        delivery: fixture.delivery,
        child: { directory: `${fixture.dir.path}/absent` },
      })
      expect((yield* fixture.call("ce_task", "cwd-absent")).status).toBe("error")
      yield* fixture.install("ce_task", {
        requestID: "cwd-denied",
        request: {},
        delivery: fixture.delivery,
        child: { directory: external.path },
      })
      expect((yield* fixture.call("ce_task", "cwd-denied")).status).toBe("error")
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
      yield* fixture.install("ce_task", { requestID: "cwd-original", request: {}, delivery: fixture.delivery })
      const first = yield* fixture.call("ce_task", "cwd-original")
      expect(first.status).toBe("completed")
      yield* fixture.receipt()
      yield* fixture.fs.makeDirectory(`${fixture.dir.path}/other`)
      yield* fixture.install("ce_task", {
        requestID: "cwd-changed",
        request: {},
        delivery: fixture.delivery,
        child: { directory: `${fixture.dir.path}/other` },
      })
      expect((yield* fixture.call("ce_task", "cwd-changed", { sessionID: first.output.sessionID })).status).toBe(
        "error",
      )
      expect(
        (yield* fixture.sessions.context(Session.ID.make(first.output.sessionID))).filter(
          (message) => message.type === "user",
        ),
      ).toHaveLength(1)
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toHaveLength(1)
    }),
  )

  it.live(
    "binds sibling cwd/environment/scratch before actual native shell work and withholds release while resources are held",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const before = { PATH: process.env.PATH, CE_SCRATCH: process.env.CE_SCRATCH }
        yield* fixture.sessions.environment({
          sessionID: fixture.parent.id,
          variables: { PATH: process.env.PATH!, INHERITED_FIXTURE: "parent" },
        })
        const finalizing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const children: Session.ID[] = []
        const llm = yield* TestLLM.Test
        for (const sibling of ["one", "two"]) {
          const directory = `${fixture.dir.path}/${sibling}`
          const scratch = `${directory}/scratch`
          yield* fixture.fs.makeDirectory(scratch, { recursive: true })
          yield* fixture.fs.writeFileString(`${directory}/local.txt`, sibling)
          const location = Location.Ref.make({ directory: AbsolutePath.make(directory) })
          const native = yield* fixture.locations.contextEffect(location)
          const hooks = Context.get(native, PluginHooks.Service)
          yield* hooks.register("shell", "create.before", (event) =>
            Effect.gen(function* () {
              expect(event.cwd).toBe(directory)
              expect(event.env.CE_SCRATCH).toBe(scratch)
              expect(event.env.INHERITED_FIXTURE).toBe("parent")
              expect(event.env.PATH).toBe(before.PATH)
              if (sibling === "one") {
                const scope = yield* Effect.serviceOption(Scope.Scope)
                if (scope._tag === "None") return yield* Effect.die("Missing native resource Scope")
                yield* Effect.addFinalizer(() =>
                  Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))),
                ).pipe(Effect.provideService(Scope.Scope, scope.value))
              }
            }),
          )
          yield* fixture.install("ce_task", {
            requestID: sibling,
            request: { scratch },
            delivery: fixture.delivery,
            child: { directory, environment: { CE_SCRATCH: scratch }, resolveReferences: true },
          })
          yield* llm.push(
            TestLLM.tool(`shell-${sibling}`, "shell", {
              command: 'test "$INHERITED_FIXTURE" = parent && test -n "$PATH" && pwd > "$CE_SCRATCH/cwd"',
              timeout: 2000,
            }),
            TestLLM.text("shell served", sibling),
          )
          const running = yield* fixture
            .call("ce_task", `call-${sibling}`, { prompt: "Read @local.txt" })
            .pipe(Effect.forkScoped({ startImmediately: true }))
          if (sibling === "one") {
            yield* Deferred.await(finalizing)
            const host = fixture.access()
            const receipt = yield* Effect.promise(() => host.reconcileSubagent(fixture.calls.at(-1)!))
            expect(receipt.state).toBe("unsettled")
            if (receipt.state === "unknown") return yield* Effect.die("Missing scratch owner")
            children.push(Session.ID.make(receipt.reference.childSessionID))
            expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
            expect(yield* fixture.fs.readFileString(`${scratch}/cwd`)).toBe(`${directory}\n`)
            yield* Deferred.succeed(release, undefined)
          }
          const result = yield* Fiber.join(running)
          expect(result.status).toBe("completed")
          if (sibling === "two") children.push(Session.ID.make(result.output.sessionID))
          const receipt = yield* fixture.receipt()
          if (receipt.state === "unknown") return yield* Effect.die("Missing settlement")
          expect(receipt.binding.child?.directory).toBe(directory)
          expect(yield* fixture.fs.readFileString(`${scratch}/cwd`)).toBe(`${directory}\n`)
          expect(
            (yield* fixture.sessions.get(Session.ID.make(receipt.reference.childSessionID))).location.directory,
          ).toBe(AbsolutePath.make(directory))
          const projected = yield* fixture.sessions.context(Session.ID.make(receipt.reference.childSessionID))
          const user = projected.find((message) => message.type === "user")
          if (user?.type !== "user") return yield* Effect.die("Missing selected-cwd input")
          expect(user.files?.map((file) => Buffer.from(file.data, "base64").toString())).toEqual([sibling])
          expect(yield* Effect.promise(() => fixture.access().retireSubagent(receipt.reference))).toEqual({
            state: "retired",
          })
          expect(yield* fixture.fs.isDir(scratch)).toBe(true)
        }
        expect((yield* fixture.sessions.environment({ sessionID: children[0]! }))?.CE_SCRATCH).not.toBe(
          (yield* fixture.sessions.environment({ sessionID: children[1]! }))?.CE_SCRATCH,
        )
        expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual({
          PATH: before.PATH!,
          INHERITED_FIXTURE: "parent",
        })
        expect({ PATH: process.env.PATH, CE_SCRATCH: process.env.CE_SCRATCH }).toEqual(before)
      }),
    20_000,
  )
})
