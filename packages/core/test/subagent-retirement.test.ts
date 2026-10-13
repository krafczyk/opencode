import { describe, expect } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { LanguageModel } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Session } from "@opencode/core/session"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { Tool } from "@opencode/core/tool"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/core/agent"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import type { MkChadDomain } from "@opencode/plugin/promise/mkchad"
import type { SubagentCorrelation } from "@opencode/plugin/effect/mkchad"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("actual child answer", "answer") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(
      LayerNode.group([
        Database.node,
        Bus.node,
        Session.node,
        Job.node,
        SubagentJob.node,
        SessionExecution.node,
        LocationServiceMap.node,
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
                  LanguageModel.make({ id: "served-model", provider: "observed-provider", route: OpenAIChat.route }),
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
  yield* Effect.promise(() =>
    Bun.write(
      `${dir.path}/opencode.json`,
      JSON.stringify({
        agents: { reviewer: { mode: "subagent" } },
        permissions: [{ action: "*", resource: "*", effect: "allow" }],
      }),
    ),
  )
  const sessions = yield* Session.Service
  const locations = yield* LocationServiceMap.Service
  const parent = yield* sessions.create({
    location: { directory: AbsolutePath.make(dir.path) },
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  const context = yield* locations.contextEffect(parent.location)
  const plugins = Context.get(context, Plugin.Service)
  const tools = Context.get(context, Tool.Service)
  yield* plugins.awaitActivation
  const hooks = Context.get(context, PluginHooks.Service)
  const agents = Context.get(context, Agent.Service)
  yield* agents.transform((editor) => {
    editor.update(Agent.ID.make("reviewer"), (agent) => {
      agent.mode = "subagent"
    })
    editor.update(toolIdentity.agent, (agent) => {
      agent.mode = "primary"
      agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
    })
  })
  yield* registerToolPlugin(SubagentTool.Plugin, {}, (name, callback) => hooks.register("tool", name, callback)).pipe(
    Effect.provide(locations.get(parent.location)),
  )
  yield* sessions.userPrompt({ sessionID: parent.id, text: "owned parent input", resume: false })
  const database = yield* Database.Service
  const bus = yield* Bus.Service
  yield* SessionInbox.promote(database.db, bus, parent.id, "input")
  const delivery = yield* sessions.delivery(parent.id)
  let host: MkChadDomain | undefined
  const invocations: SubagentCorrelation[] = []
  const install = (requestID: string, selected = delivery) =>
    plugins
      .activate([
        {
          ...fromPromise({
            id: "test.tracked-subagent",
            async setup(ctx) {
              host = ctx.mkchad
              await ctx.tool.transform((editor) =>
                editor.update("subagent", (tool) => {
                  tool.execute = ctx.mkchad.trackSubagent(tool.execute, async (context) => {
                    invocations.push({
                      parentSessionID: context.sessionID,
                      messageID: context.messageID,
                      toolCallID: context.id,
                      requestID,
                    })
                    return {
                      requestID,
                      request: { attempt: requestID, requestedModel: "not-serving-evidence" },
                      delivery: { epoch: selected.epoch, generation: selected.generation },
                    }
                  })
                }),
              )
            },
          }),
          revision: requestID,
        },
      ])
      .pipe(Effect.andThen(plugins.awaitActivation))
  yield* install("attempt-1")
  const access = () => {
    if (!host) throw new Error("Plugin host not captured")
    return host
  }
  const call = (id = "call-tracked", input: Record<string, unknown> = {}) =>
    executeTool(tools, {
      sessionID: parent.id,
      ...toolIdentity,
      call: {
        type: "tool-call",
        id,
        name: "subagent",
        input: { agent: "reviewer", description: "tracked", prompt: "child input", ...input },
      },
    })
  const correlation = {
    parentSessionID: parent.id,
    messageID: toolIdentity.messageID,
    toolCallID: "call-tracked",
    requestID: "attempt-1",
  }
  return { sessions, plugins, tools, hooks, parent, delivery, invocations, install, access, call, correlation }
})

describe("native correlated Subagent retirement", () => {
  for (const invalidation of ["unload", "delivery"] as const) {
    it.live(`refuses an unclaimed attempt invalidated after native permission starts (${invalidation})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.hooks.register("permission", "evaluate", () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        const running = yield* fixture.call().pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        if (invalidation === "unload") yield* fixture.plugins.activate([])
        if (invalidation === "delivery") {
          yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "new delivery", resume: false })
          const database = yield* Database.Service
          const bus = yield* Bus.Service
          yield* SessionInbox.promote(database.db, bus, fixture.parent.id, "input")
        }
        yield* Deferred.succeed(release, undefined)
        expect(yield* Fiber.join(running)).toMatchObject({ status: "error" })
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
    )
  }

  it.live("settles an exact owner interrupted before its first drain without cancelling its successor", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const child = yield* fixture.sessions.create({ parentID: fixture.parent.id })
      const executions = yield* SessionExecution.Service
      const gate = yield* Deferred.make<void>()
      const owned = yield* executions.startOwned!(child.id, (drain) => Deferred.await(gate).pipe(Effect.andThen(drain)))
      if (!owned) return yield* Effect.die("Missing exclusive owner")
      expect(yield* owned.interrupt).toBe(true)
      yield* owned.resources.pipe(Effect.timeout("2 seconds"))
      yield* owned.completion.pipe(Effect.ignoreCause)
      const successor = yield* executions.startOwned!(child.id, (drain) =>
        Deferred.await(gate).pipe(Effect.andThen(drain)),
      )
      if (!successor) return yield* Effect.die("Missing successor")
      expect(successor.generation).not.toBe(owned.generation)
      expect(yield* owned.interrupt).toBe(false)
      expect(yield* executions.isActive(child.id)).toBe(true)
      expect(yield* successor.interrupt).toBe(true)
      yield* successor.resources.pipe(Effect.timeout("2 seconds"))
      yield* successor.completion.pipe(Effect.ignoreCause)
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

  it.live(
    "binds an actual parent model tool call through native child execution and serving publication",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        yield* llm.push(
          TestLLM.tool("call-native-parent", "subagent", {
            agent: "reviewer",
            description: "native",
            prompt: "native child input",
          }),
          TestLLM.text("native child served answer", "native-child"),
          TestLLM.text("native parent final", "native-parent"),
        )
        yield* fixture.sessions.resume(fixture.parent.id)
        expect(fixture.invocations).toHaveLength(1)
        const correlation = fixture.invocations[0]!
        expect(correlation.messageID).not.toBe(toolIdentity.messageID)
        expect(correlation).toMatchObject({
          parentSessionID: fixture.parent.id,
          toolCallID: "call-native-parent",
          requestID: "attempt-1",
        })
        const message = yield* fixture.sessions.message({
          sessionID: fixture.parent.id,
          messageID: SessionMessage.ID.make(correlation.messageID),
        })
        expect(message).toMatchObject({
          type: "assistant",
          content: [{ type: "tool", id: "call-native-parent", state: { status: "completed" } }],
        })
        const host = fixture.access()
        const receipt = yield* Effect.promise(() => host.reconcileSubagent(correlation)).pipe(
          Effect.repeat({ until: (result) => result.state === "settled" }),
          Effect.timeout("2 seconds"),
        )
        expect(receipt).toMatchObject({
          state: "settled",
          binding: { delivery: { epoch: fixture.delivery.epoch, generation: fixture.delivery.generation } },
          info: { status: "completed", output: "native child served answer" },
          serving: [{ model: { providerID: "observed-provider", id: "served-model" } }],
        })
        if (receipt.state === "unknown") return yield* Effect.die("Native parent correlation lost")
        const child = yield* fixture.sessions.context(Session.ID.make(receipt.reference.childSessionID))
        expect(
          child.some((message) => message.id === receipt.reference.inputMessageID && message.type === "user"),
        ).toBe(true)
        expect(
          child.some(
            (message) => message.id === receipt.serving[0]!.assistantMessageID && message.type === "assistant",
          ),
        ).toBe(true)
        expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "retired" })
        expect(yield* llm.requests()).toHaveLength(3)
      }),
    20_000,
  )

  it.live(
    "retains background/lost-response facts across unload and history loss without redispatch",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        const gate = yield* llm.gate()
        const reply = yield* fixture.call("call-tracked", { background: true })
        expect(reply).toMatchObject({ status: "completed" })
        yield* gate.started
        const old = fixture.access()
        const receipt = yield* Effect.promise(() => old.reconcileSubagent(fixture.correlation))
        expect(receipt.state).toBe("unsettled")
        if (receipt.state === "unknown") return yield* Effect.die("Missing accepted native receipt")
        expect(receipt.reference.childSessionID).toBe(reply.output.sessionID)
        expect(yield* Effect.promise(() => old.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
        expect((yield* fixture.call()).status).toBe("error")
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
        yield* fixture.install("attempt-2")
        expect(yield* fixture.call("call-competing", { sessionID: receipt.reference.childSessionID })).toMatchObject({
          status: "error",
        })
        expect(
          (yield* fixture.sessions.context(Session.ID.make(receipt.reference.childSessionID))).filter(
            (message) => message.type === "user",
          ),
        ).toHaveLength(1)
        yield* fixture.plugins.activate([])
        expect(
          Exit.isFailure(yield* Effect.promise(() => old.observeSubagent(receipt.reference)).pipe(Effect.exit)),
        ).toBe(true)
        yield* gate.release
        yield* fixture.sessions.wait(Session.ID.make(receipt.reference.childSessionID))
        yield* fixture.install("reader-2")
        const host = fixture.access()
        const settled = yield* Effect.promise(() => host.observeSubagent(receipt.reference)).pipe(
          Effect.repeat({ until: (result) => result.state === "settled" }),
          Effect.timeout("2 seconds"),
        )
        expect(settled).toMatchObject({
          state: "settled",
          info: { status: "completed", output: "actual child answer" },
          serving: [
            {
              model: { providerID: "observed-provider", id: "served-model" },
              variant: "unverified",
              physicalProvider: "unverified",
              evidence: "native-assistant",
            },
          ],
        })
        const jobs = yield* Job.Service
        const job = yield* jobs.get(receipt.reference.childSessionID)
        if (job?.notificationID) yield* jobs.completeBackground(job.notificationID)
        expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toEqual(settled)
        expect(
          yield* Effect.promise(() => host.observeSubagent({ ...receipt.reference, childSessionID: "ses_wrong" })),
        ).toEqual({ state: "unknown" })
        expect(
          yield* Effect.promise(() => host.observeSubagent({ ...receipt.reference, id: "wrong-generation" })),
        ).toEqual({ state: "unknown" })
        expect(
          yield* Effect.promise(() => host.retireSubagent({ ...receipt.reference, parentSessionID: "ses_wrong" })),
        ).toEqual({ state: "unknown" })
        expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "retired" })
        expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toEqual({ state: "unknown" })
        yield* llm.wait(2)
        yield* fixture.sessions.wait(fixture.parent.id)
        expect(yield* llm.requests()).toHaveLength(2)
      }),
    20_000,
  )

  it.live(
    "requires exact Job finalizer closure after foreground native completion and lost response",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const held = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.hooks.register("session", "prompt", () =>
          Effect.gen(function* () {
            const scope = yield* Effect.serviceOption(Scope.Scope)
            if (scope._tag === "None") return yield* Effect.die("Job admission scope missing")
            yield* Effect.addFinalizer(() =>
              Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(release))),
            ).pipe(Effect.provideService(Scope.Scope, scope.value))
          }),
        )
        yield* fixture.tools.transform((editor) =>
          editor.update("subagent", (tool) => {
            const execute = tool.execute
            tool.execute = (input, context) =>
              execute(input, context).pipe(Effect.andThen(Effect.die("synthetic response loss")))
          }),
        )
        const lost = yield* fixture.call().pipe(Effect.exit)
        expect(Exit.isFailure(lost)).toBe(true)
        yield* Deferred.await(held)
        const host = fixture.access()
        const receipt = yield* Effect.promise(() => host.reconcileSubagent(fixture.correlation))
        expect(receipt).toMatchObject({
          state: "unsettled",
          info: { status: "completed" },
          serving: [{ model: { providerID: "observed-provider", id: "served-model" } }],
        })
        if (receipt.state === "unknown") return yield* Effect.die("Lost-response correlation missing")
        expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
        expect(yield* fixture.call()).toMatchObject({ status: "error" })
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
        yield* Deferred.succeed(release, undefined)
        const settled = yield* Effect.promise(() => host.observeSubagent(receipt.reference)).pipe(
          Effect.repeat({ until: (result) => result.state === "settled" }),
          Effect.timeout("2 seconds"),
        )
        expect(settled.state).toBe("settled")
        expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "retired" })
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toHaveLength(1)
      }),
    20_000,
  )

  it.live(
    "does not qualify a reused child's older assistant and expires unclaimed captured wrappers",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const first = yield* fixture.call()
        expect(first).toMatchObject({ status: "completed" })
        const host = fixture.access()
        const prior = yield* Effect.promise(() => host.reconcileSubagent(fixture.correlation)).pipe(
          Effect.repeat({ until: (result) => result.state === "settled" }),
          Effect.timeout("2 seconds"),
        )
        if (prior.state === "unknown") return yield* Effect.die("Missing prior receipt")
        expect(prior.serving).toHaveLength(1)
        yield* fixture.install("attempt-2")
        const llm = yield* TestLLM.Test
        const gate = yield* llm.gate()
        const running = yield* fixture
          .call("call-reused", { sessionID: first.output.sessionID })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* gate.started
        const reader = fixture.access()
        const current = yield* Effect.promise(() =>
          reader.reconcileSubagent({ ...fixture.correlation, requestID: "attempt-2", toolCallID: "call-reused" }),
        )
        if (current.state === "unknown") return yield* Effect.die("Missing current receipt")
        expect(current.reference.id).not.toBe(prior.reference.id)
        expect(current.jobGeneration).not.toBe(prior.jobGeneration)
        expect(current.drainGeneration).not.toBe(prior.drainGeneration)
        expect(current.serving).toEqual([])
        const jobs = yield* Job.Service
        expect(
          yield* jobs.block({
            id: current.reference.childSessionID,
            sessionID: fixture.parent.id,
            execution: { id: prior.reference.childSessionID, generation: prior.jobGeneration! },
          }),
        ).toMatchObject({ type: "finished", info: { status: "completed", output: "actual child answer" } })
        expect(yield* jobs.cancel(current.reference.childSessionID, prior.jobGeneration)).toBeUndefined()
        expect(yield* jobs.background(current.reference.childSessionID, prior.jobGeneration)).toBeUndefined()
        expect((yield* jobs.get(current.reference.childSessionID))?.status).toBe("running")
        expect(yield* Effect.promise(() => reader.retireSubagent(prior.reference))).toEqual({ state: "retired" })
        expect(yield* Effect.promise(() => reader.observeSubagent(current.reference))).toMatchObject({
          state: "unsettled",
          serving: [],
        })
        const childID = Session.ID.make(current.reference.childSessionID)
        yield* fixture.sessions.interrupt(childID)
        yield* fixture.sessions.wait(childID)
        yield* Fiber.join(running)
        yield* gate.release
        const cancelled = yield* Effect.promise(() => reader.observeSubagent(current.reference)).pipe(
          Effect.repeat({ until: (result) => result.state === "settled" }),
          Effect.timeout("2 seconds"),
        )
        expect(cancelled).toMatchObject({ state: "settled", serving: [] })
        yield* fixture.install("stale", { ...fixture.delivery, generation: fixture.delivery.generation + 1 })
        expect(yield* fixture.call("call-stale")).toMatchObject({ status: "error" })
        const captured = yield* fixture.tools.snapshot()
        yield* fixture.plugins.activate([])
        expect(
          Exit.isFailure(
            yield* captured
              .execute({
                sessionID: fixture.parent.id,
                ...toolIdentity,
                call: {
                  type: "tool-call",
                  id: "call-unused",
                  name: "subagent",
                  input: { agent: "reviewer", description: "unused", prompt: "never" },
                },
              })
              .pipe(Effect.exit),
          ),
        ).toBe(true)
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
        expect(yield* llm.requests()).toHaveLength(2)
      }),
    20_000,
  )

  it.live(
    "refuses dispatch if a binding callback finishes after activation unload",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.plugins.activate([
          {
            id: "test.held-binding",
            revision: "held",
            effect: (ctx) =>
              ctx.tool
                .transform((editor) =>
                  editor.update("subagent", (tool) => {
                    tool.execute = ctx.mkchad.trackSubagent(tool.execute, () =>
                      Deferred.succeed(entered, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.as({ requestID: "held", request: { attempt: "held" }, delivery: fixture.delivery }),
                      ),
                    )
                  }),
                )
                .pipe(Effect.asVoid),
          },
        ])
        const running = yield* fixture.call().pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        yield* fixture.plugins.activate([])
        yield* Deferred.succeed(release, undefined)
        expect(yield* Fiber.join(running)).toMatchObject({ status: "error" })
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
    20_000,
  )

  it.live(
    "keeps cancelled ownership pending while actual child resource finalizers are held",
    () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const entered = yield* Deferred.make<void>()
        const finalizing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.tools.transform((editor) =>
          editor.add({
            name: "held_resource",
            options: { codemode: false },
            description: "held native resource",
            input: Schema.Struct({}),
            execute: () =>
              Effect.gen(function* () {
                const scope = yield* Effect.serviceOption(Scope.Scope)
                if (scope._tag === "None") return yield* Effect.die("Native resource scope is missing")
                yield* Effect.addFinalizer(() =>
                  Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))),
                ).pipe(Effect.provideService(Scope.Scope, scope.value))
                yield* Deferred.succeed(entered, undefined)
                return yield* Effect.never
              }),
          }),
        )
        const llm = yield* TestLLM.Test
        yield* llm.push(TestLLM.tool("call-held", "held_resource", {}))
        const running = yield* fixture.call().pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Effect.raceFirst(
          Deferred.await(entered),
          Fiber.join(running).pipe(Effect.flatMap((reply) => Effect.die(JSON.stringify(reply)))),
        )
        const host = fixture.access()
        const receipt = yield* Effect.promise(() => host.reconcileSubagent(fixture.correlation))
        if (receipt.state === "unknown") return yield* Effect.die("Missing native receipt")
        const childID = Session.ID.make(receipt.reference.childSessionID)
        expect(yield* fixture.sessions.interrupt(childID)).toBe(true)
        const jobs = yield* Job.Service
        const cancelling = yield* jobs.cancel(childID).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(finalizing)
        expect((yield* jobs.wait({ id: childID })).info?.status).toBe("cancelled")
        expect(yield* Effect.promise(() => host.observeSubagent(receipt.reference))).toMatchObject({
          state: "unsettled",
        })
        expect(yield* Effect.promise(() => host.retireSubagent(receipt.reference))).toEqual({ state: "unsettled" })
        yield* fixture.plugins.activate([])
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(cancelling)
        yield* fixture.sessions.wait(childID)
        yield* fixture.install("reader-2")
        expect(yield* Effect.promise(() => fixture.access().observeSubagent(receipt.reference))).toMatchObject({
          state: "settled",
          info: { status: "cancelled" },
          serving: [],
        })
        expect(yield* Effect.promise(() => fixture.access().retireSubagent(receipt.reference))).toEqual({
          state: "retired",
        })
        yield* Fiber.join(running)
        expect(yield* llm.requests()).toHaveLength(1)
      }),
    20_000,
  )
})
