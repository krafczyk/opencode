import { Context, Effect, Layer } from "effect"
import { LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { LocationActivity } from "@opencode/core/location-activity"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionEnvironment } from "@opencode/core/session/environment"
import { SessionRestart } from "@opencode/core/session/execution/restart"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionStore } from "@opencode/core/session/store"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { PromptReference } from "@opencode/core/session/prompt-reference"
import { Tool } from "@opencode/core/tool"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { testEffect } from "../lib/effect"
import { executeTool, toolIdentity, noToolCalls } from "../lib/tool"
import { offlineModels } from "./models"
import { tempGlobalLayer } from "./global"
import { tmpdirScoped } from "./tmpdir"

const llm = TestLLM.testLayer({ fallback: TestLLM.text("native child answer", "answer") })

/** Real native graph with optional owner-layer replacements for scoped host restart tests. Model responses are deterministic; network and filesystem watchers are disabled. */
export const trackedLayer = (replacements: LayerNode.Replacements = []) =>
  Layer.merge(
    llm,
    AppNodeBuilder.build(
      LayerNode.group([
        Session.node,
        SubagentJob.node,
        PromptReference.node,
        Job.node,
        KV.node,
        Database.node,
        Bus.node,
        SessionInbox.node,
        SessionStore.node,
        SessionExecution.node,
        SessionEnvironment.node,
        SessionRestart.node,
        LocationServiceMap.node,
        LocationActivity.node,
        Global.node,
      ]),
      [
        Global.node.replace(tempGlobalLayer),
        offlineModels,
        Watcher.node.replace(Watcher.configured({ enabled: false })),
        LayerNodePlatform.aiClient.replace(llm),
        SessionRunnerModel.node.replace(
          Layer.succeed(SessionRunnerModel.Service, {
            select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(
                  LanguageModel.make({
                    id: "child",
                    provider: "test",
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
        ...replacements,
      ],
    ),
  )

/** Test harness over the real native graph; effect cases inherit TestClock and live cases use the platform clock. */
export const trackedIt = testEffect(trackedLayer())

/** Prepare a real native leaf alias; bindings come from trusted Core consumers, not a premature public plugin domain. Returned install/remove handles scope the registry transform and invalidate unused bindings. */
export const trackedFixture = Effect.gen(function* () {
  const dir = yield* tmpdirScoped()
  yield* Effect.promise(() =>
    Bun.write(`${dir.path}/opencode.json`, JSON.stringify({ experimental: { subagent_depth: 3 } })),
  )
  const sessions = yield* Session.Service
  const subagents = yield* SubagentJob.Service
  const locations = yield* LocationServiceMap.Service
  const parent = yield* sessions.create({
    location: { directory: AbsolutePath.make(dir.path) },
    model: Model.Ref.make({ id: Model.ID.make("parent"), providerID: Provider.ID.make("test") }),
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  const native = yield* locations.contextEffect(parent.location)
  const plugins = Context.get(native, Plugin.Service)
  yield* plugins.awaitActivation
  const tools = Context.get(native, Tool.Service)
  const hooks = Context.get(native, PluginHooks.Service)
  const agents = Context.get(native, Agent.Service)
  yield* agents.transform((editor) => {
    editor.update(toolIdentity.agent, (agent) => {
      agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
    })
    editor.update(Agent.ID.make("reviewer"), (agent) => {
      agent.mode = "subagent"
      agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
    })
  })
  const database = yield* Database.Service
  const bus = yield* Bus.Service
  const promote = () => SessionInbox.promote(database.db, bus, parent.id, "input")
  yield* sessions.userPrompt({ sessionID: parent.id, text: "direct fixture input", resume: false })
  yield* promote()
  const delivery = yield* sessions.delivery(parent.id)
  const correlations: SubagentJob.Correlation[] = []
  const install = (binding: SubagentJob.Binding, callback?: Effect.Effect<void>) =>
    Effect.gen(function* () {
      let active = true
      const leaf = (yield* tools.list()).find((tool) => tool.id === SubagentTool.name)
      if (!leaf) return yield* Effect.die("Native subagent leaf absent")
      const execute = subagents.track(leaf.execute, (context) =>
        Effect.gen(function* () {
          if (callback) yield* callback
          correlations.push({
            parentSessionID: context.sessionID,
            messageID: context.messageID,
            toolCallID: context.id,
            requestID: binding.requestID,
          })
          return binding
        }),
      )
      const registration = yield* tools.transform((editor) =>
        editor.add({
          ...leaf,
          name: "ce_task",
          execute: (input, context) =>
            execute(input, context).pipe(
              Effect.provideService(SubagentJob.TrackingLifetime, { available: () => active }),
            ),
        }),
      )
      return {
        execute,
        dispose: Effect.sync(() => {
          active = false
        }).pipe(Effect.andThen(registration.dispose)),
      }
    })
  const binding = (requestID: string): SubagentJob.Binding => ({
    requestID,
    request: { requested: "not evidence" },
    delivery: { epoch: delivery.epoch, generation: delivery.generation },
  })
  const call = (
    id = "call-tracked",
    input: Record<string, unknown> = {},
    progress?: (value: Tool.Metadata) => Effect.Effect<void>,
  ) =>
    executeTool(tools, {
      sessionID: parent.id,
      ...toolIdentity,
      progress,
      call: {
        type: "tool-call",
        id,
        name: "ce_task",
        input: { agent: "reviewer", description: "tracked child", prompt: "child input", ...input },
      },
    })
  const correlation = (requestID = "attempt-1", toolCallID = "call-tracked"): SubagentJob.Correlation => ({
    parentSessionID: parent.id,
    messageID: toolIdentity.messageID,
    toolCallID: Tool.CallID.make(toolCallID),
    requestID,
  })
  const rawContext: Tool.Context = {
    sessionID: parent.id,
    ...toolIdentity,
    id: Tool.CallID.make("call-tracked"),
    progress: () => Effect.void,
    tool: noToolCalls,
  }
  return {
    sessions,
    subagents,
    parent,
    tools,
    hooks,
    plugins,
    locations,
    delivery,
    correlations,
    promote,
    install,
    binding,
    call,
    correlation,
    rawContext,
  }
})

/** Observe exact settlement with a bounded native effect retry; never starts work or fabricates a terminal receipt. */
export const trackedSettled = (subagents: SubagentJob.Interface, reference: SubagentJob.Reference) =>
  subagents
    .observe(reference)
    .pipe(Effect.repeat({ until: (result) => result.state === "settled" }), Effect.timeout("2 seconds"))
