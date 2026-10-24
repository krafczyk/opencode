import { describe, expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect"
import { LanguageModel } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Job } from "@opencode/core/job"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { PromptReference } from "@opencode/core/session/prompt-reference"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { AbsolutePath } from "@opencode/core/schema"
import { Tool } from "@opencode/core/tool"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import type { MkChadDomain } from "@opencode/plugin/promise/mkchad"
import type { SubagentChild, SubagentCorrelation } from "@opencode/plugin/effect/mkchad"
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
        Database.node,
        Bus.node,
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

const parentRules: Permission.Ruleset = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "read", resource: "*", effect: "deny" },
  { action: "external_directory", resource: "*", effect: "allow" },
]
const filteredRules = parentRules.slice(1)
const continuationModel = Model.Ref.make({
  id: Model.ID.make("next"),
  providerID: Provider.ID.make("fixture"),
  variant: Model.VariantID.make("default"),
})
const explicitRules: Permission.Ruleset = [
  ...filteredRules,
  { action: "subagent", resource: "*", effect: "deny" },
  { action: "write", resource: "*", effect: "deny" },
]

const setup = Effect.gen(function* () {
  const dir = yield* tmpdirScoped()
  yield* Effect.promise(() =>
    Bun.write(
      `${dir.path}/opencode.json`,
      JSON.stringify({
        experimental: { subagent_depth: 2 },
        agents: {
          general: {
            mode: "subagent",
            permissions: [
              { action: "*", resource: "*", effect: "allow" },
              { action: "subagent", resource: "*", effect: "deny" },
            ],
          },
          reviewer: { mode: "subagent" },
        },
      }),
    ),
  )
  const sessions = yield* Session.Service
  const locations = yield* LocationServiceMap.Service
  const parent = yield* sessions.create({
    location: { directory: AbsolutePath.make(dir.path) },
    permissions: parentRules,
  })
  const native = yield* locations.contextEffect(parent.location)
  const plugins = Context.get(native, Plugin.Service)
  const tools = Context.get(native, Tool.Service)
  const hooks = Context.get(native, PluginHooks.Service)
  const permission = Context.get(native, Permission.Service)
  const agents = Context.get(native, Agent.Service)
  yield* plugins.awaitActivation
  yield* agents.transform((editor) => {
    editor.update(toolIdentity.agent, (agent) => {
      agent.mode = "primary"
      agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
    })
    // Native plugin activation below replaces built-in agent producers too.
    editor.update(Agent.ID.make("general"), (agent) => {
      agent.mode = "subagent"
      agent.model = continuationModel
      agent.permissions = [
        { action: "*", resource: "*", effect: "allow" },
        { action: "subagent", resource: "*", effect: "deny" },
      ]
    })
    editor.update(Agent.ID.make("reviewer"), (agent) => {
      agent.mode = "subagent"
      agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
    })
  })
  yield* registerToolPlugin(SubagentTool.Plugin, {}, (name, callback) => hooks.register("tool", name, callback)).pipe(
    Effect.provide(locations.get(parent.location)),
  )
  yield* sessions.userPrompt({ sessionID: parent.id, text: "direct fixture input", resume: false })
  const database = yield* Database.Service
  const bus = yield* Bus.Service
  yield* SessionInbox.promote(database.db, bus, parent.id, "input")
  const delivery = yield* sessions.delivery(parent.id)
  let host: MkChadDomain | undefined
  const calls: SubagentCorrelation[] = []
  const install = (requestID: string, child?: SubagentChild) =>
    plugins.activate([
      {
        ...fromPromise({
          id: "test.child-permissions",
          async setup(ctx) {
            host = ctx.mkchad
            await ctx.tool.transform((editor) => {
              const leaf = editor.get("subagent")
              if (!leaf) throw new Error("Native leaf absent")
              editor.add({
                ...leaf,
                name: "u11_probe",
                options: { codemode: false },
                execute: ctx.mkchad.trackSubagent(leaf.execute, async (context) => {
                  calls.push({
                    parentSessionID: context.sessionID,
                    messageID: context.messageID,
                    toolCallID: context.id,
                    requestID,
                  })
                  return { requestID, request: { attempt: requestID }, delivery, ...(child === undefined ? {} : { child }) }
                }),
              })
            })
          },
        }),
        revision: requestID,
      },
    ]).pipe(Effect.andThen(plugins.awaitActivation))
  const access = () => {
    if (!host) throw new Error("Host absent")
    return host
  }
  const call = (id: string, input: Record<string, unknown> = {}, progress: Tool.Context["progress"] = () => Effect.void) =>
    executeTool(tools, {
      sessionID: parent.id,
      ...toolIdentity,
      progress,
      call: {
        type: "tool-call",
        id,
        name: "u11_probe",
        input: { agent: "general", description: "permission fixture", prompt: "child input", ...input },
      },
    })
  const receipt = () =>
    Effect.promise(() => access().reconcileSubagent(calls.at(-1)!)).pipe(
      Effect.repeat({ until: (result) => result.state === "settled" }),
      Effect.timeout("2 seconds"),
    )
  return { sessions, locations, parent, tools, plugins, hooks, permission, agents, install, access, call, calls, receipt }
})

describe("host-only native child permissions", () => {
  for (const mode of ["explicit", "filtered", "filtered-parent", "empty", "omitted", "ordinary"] as const)
    it.live(`p02 native effective recursion/read/external policy (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        const rules =
          mode === "explicit" ? explicitRules : mode === "filtered" ? filteredRules : mode === "empty" ? [] : undefined
        if (mode === "filtered-parent")
          yield* fixture.sessions.setPermissions({ sessionID: fixture.parent.id, permissions: filteredRules })
        const recursive = rules === undefined && mode !== "filtered-parent"
        yield* fixture.install(mode, rules === undefined ? undefined : { permissions: rules })
        yield* llm.push(
          TestLLM.tool("nested-call", "subagent", {
            agent: "reviewer",
            description: "nested child",
            prompt: "nested input",
          }),
          TestLLM.text("nested or denied answer", "second"),
          TestLLM.text("outer answer", "third"),
        )
        let childID: Session.ID | undefined
        if (mode !== "ordinary")
          yield* fixture.hooks.register("session", "prompt", (event) =>
            Effect.gen(function* () {
              if (event.sessionID !== childID) return
              expect(yield* llm.requests()).toEqual([])
              const facts = yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls.at(-1)!))
              expect(facts.state).toBe("unsettled")
              if (facts.state !== "unknown") expect(facts.binding.child?.permissions).toEqual(rules)
            }),
          )
        const progress = (update: Tool.Metadata) =>
          Effect.gen(function* () {
            childID = Session.ID.make(String(update.sessionID))
            expect(yield* llm.requests()).toEqual([])
            expect(yield* fixture.sessions.inbox(childID)).toEqual([])
            const child = yield* fixture.sessions.get(childID)
            expect(child.permissions).toEqual(rules ?? (mode === "filtered-parent" ? filteredRules : parentRules))
            expect(
              (yield* fixture.permission.ask({ sessionID: childID, action: "subagent", resources: ["reviewer"] })).effect,
            ).toBe(recursive ? "allow" : "deny")
            expect(
              (yield* fixture.permission.ask({ sessionID: childID, action: "read", resources: ["private.txt"] })).effect,
            ).toBe(mode === "empty" ? "allow" : "deny")
            expect(
              (yield* fixture.permission.ask({ sessionID: childID, action: "external_directory", resources: ["/outside"] })).effect,
            ).toBe("allow")
          }).pipe(Effect.orDie)
        const result =
          mode === "ordinary"
            ? yield* executeTool(fixture.tools, {
                sessionID: fixture.parent.id,
                ...toolIdentity,
                progress,
                call: {
                  type: "tool-call",
                  id: mode,
                  name: "subagent",
                  input: { agent: "general", description: "ordinary", prompt: "child input" },
                },
              })
            : yield* fixture.call(mode, {}, progress)
        expect(result.status).toBe("completed")
        if (!childID) return yield* Effect.die("No native child")
        const requests = yield* llm.requests()
        expect(requests[0]!.tools?.map((tool) => tool.name).includes("subagent")).toBe(recursive)
        expect((yield* fixture.sessions.list({ parentID: childID })).data).toHaveLength(recursive ? 1 : 0)
        expect(requests).toHaveLength(recursive ? 3 : 2)
        if (mode !== "ordinary") {
          const settled = yield* fixture.receipt()
          if (settled.state === "unknown") return yield* Effect.die("No retained receipt")
          expect(settled.binding.child?.permissions).toEqual(rules)
          expect(settled.jobGeneration).toBeDefined()
          expect(settled.drainGeneration).toBeDefined()
          expect(settled.serving).toHaveLength(2)
          expect(yield* Effect.promise(() => fixture.access().observeSubagent(settled.reference))).toEqual(settled)
          expect(yield* llm.requests()).toHaveLength(recursive ? 3 : 2)
        }
      }),
    )

  for (const [label, permissions] of [
    ["non-array", {}],
    ["null", null],
    ["bad-rule", "allow"],
    ["action", [{ action: 1, resource: "*", effect: "deny" }]],
    ["resource", [{ action: "*", resource: 1, effect: "deny" }]],
    ["effect", [{ action: "*", resource: "*", effect: "invalid" }]],
    ["v1", [{ permission: "read", pattern: "*", action: "deny" }]],
  ] as const)
    it.live(`malformed binding refuses before native side effects (${label})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        yield* fixture.install(label, { permissions } as unknown as SubagentChild)
        let progress = 0
        expect(yield* fixture.call(label, {}, () => Effect.sync(() => { progress++ }))).toMatchObject({ status: "error" })
        expect(progress).toBe(0)
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        expect(yield* llm.requests()).toEqual([])
        expect(yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls[0]!))).toEqual({ state: "unknown" })
      }),
    )

  it.live("detaches mutable rules and ignores model-visible permission widening", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const llm = yield* TestLLM.Test
      const rules = explicitRules.map((rule) => ({ ...rule }))
      yield* fixture.install("detach", { permissions: rules })
      yield* fixture.hooks.register("permission", "evaluate", (event) =>
        Effect.sync(() => {
          if (event.sessionID !== fixture.parent.id || event.action !== "subagent") return
          rules[0]!.effect = "allow"
          rules.splice(0, rules.length, ...parentRules)
        }),
      )
      const result = yield* fixture.call(
        "detach",
        { permissions: parentRules, child: { permissions: parentRules } },
        (update) =>
          Effect.gen(function* () {
            rules.splice(0, rules.length, ...parentRules)
            const childID = Session.ID.make(String(update.sessionID))
            expect((yield* fixture.sessions.get(childID)).permissions).toEqual(explicitRules)
            expect(
              (yield* fixture.permission.ask({ sessionID: childID, action: "subagent", resources: ["reviewer"] })).effect,
            ).toBe("deny")
          }).pipe(Effect.orDie),
      )
      expect(result.status).toBe("completed")
      const settled = yield* fixture.receipt()
      if (settled.state === "unknown") return yield* Effect.die("No receipt")
      expect(settled.binding.child?.permissions).toEqual(explicitRules)
      expect((yield* llm.requests())[0]!.tools?.map((tool) => tool.name)).not.toContain("subagent")
      expect(SubagentTool.Input.fields).not.toHaveProperty("permissions")
      expect(SubagentTool.Input.fields).not.toHaveProperty("child")
      Object.assign(settled.binding.child!.permissions![0]!, { effect: "allow" })
      const retained = yield* Effect.promise(() => fixture.access().observeSubagent(settled.reference))
      if (retained.state === "unknown") return yield* Effect.die("No retained receipt")
      expect(retained.binding.child?.permissions).toEqual(explicitRules)
    }),
  )

  for (const mode of ["equal", "omitted", "different", "reordered"] as const)
    it.live(`continuation authority is immutable before switching/admission (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        const child = yield* fixture.sessions.create({
          parentID: fixture.parent.id,
          agent: Agent.ID.make("reviewer"),
          permissions: explicitRules,
        })
        const rules =
          mode === "omitted"
            ? undefined
            : mode === "different"
              ? parentRules
              : mode === "reordered"
                ? explicitRules.toReversed()
                : explicitRules.map(({ resource, effect, action }) => ({ resource, effect, action }))
        yield* fixture.install(mode, rules === undefined ? undefined : { permissions: rules })
        let progress = 0
        let admissions = 0
        yield* fixture.hooks.register("session", "prompt", () =>
          Effect.sync(() => {
            admissions++
          }),
        )
        const result = yield* fixture.call(mode, { sessionID: child.id, agent: "general" }, () =>
          Effect.sync(() => {
            progress++
          }),
        )
        const updated = yield* fixture.sessions.get(child.id)
        expect(updated.permissions).toEqual(explicitRules)
        if (mode === "different" || mode === "reordered") {
          expect(result).toMatchObject({
            status: "error",
            error: { message: "Subagent child permissions do not match the existing session" },
          })
          expect(updated).toEqual(child)
          expect(progress).toBe(0)
          expect(admissions).toBe(0)
          expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
          expect(yield* fixture.sessions.context(child.id)).toEqual([])
          expect(yield* llm.requests()).toEqual([])
          const refused = fixture.calls.at(-1)!
          expect(yield* Effect.promise(() => fixture.access().reconcileSubagent(refused))).toEqual({ state: "unknown" })
          expect(yield* fixture.call(mode, { sessionID: child.id })).toMatchObject({
            status: "error",
            error: { message: "Subagent tracking ownership conflict or unavailable" },
          })
          expect(yield* Effect.promise(() => fixture.access().reconcileSubagent(refused))).toEqual({ state: "unknown" })
          expect(yield* fixture.sessions.get(child.id)).toEqual(child)
          expect(progress).toBe(0)
          expect(admissions).toBe(0)
          expect(yield* llm.requests()).toEqual([])
          yield* fixture.install(`${mode}-recovery`, { permissions: explicitRules })
          expect((yield* fixture.call(`${mode}-recovery`, { sessionID: child.id })).status).toBe("completed")
          expect((yield* fixture.sessions.get(child.id)).permissions).toEqual(explicitRules)
          expect(admissions).toBe(1)
          expect(yield* llm.requests()).toHaveLength(1)
          const settled = yield* fixture.receipt()
          if (settled.state === "unknown") return yield* Effect.die("No recovery receipt")
          expect(settled).toMatchObject({
            state: "settled",
            reference: { ...fixture.calls.at(-1)!, childSessionID: child.id },
            binding: { child: { permissions: explicitRules } },
            info: { status: "completed", output: "child served" },
          })
          expect(settled.jobGeneration).toBeDefined()
          expect(settled.drainGeneration).toBeDefined()
          expect(settled.serving).toHaveLength(1)
          expect(yield* Effect.promise(() => fixture.access().observeSubagent(settled.reference))).toEqual(settled)
          expect(yield* Effect.promise(() => fixture.access().reconcileSubagent(refused))).toEqual({ state: "unknown" })
          expect(yield* llm.requests()).toHaveLength(1)
        } else {
          expect(result.status).toBe("completed")
          expect(updated.agent).toBe(Agent.ID.make("general"))
          expect(updated.model).toEqual(continuationModel)
          expect(progress).toBe(1)
          expect(admissions).toBe(1)
          expect(yield* llm.requests()).toHaveLength(1)
          yield* fixture.receipt()
        }
      }),
    )

  for (const mode of ["mismatch", "matching"] as const)
    it.live(`reloads continuation rules after held native reference approval (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        yield* Effect.promise(() => Bun.write(`${fixture.parent.location.directory}/held.txt`, "reference"))
        yield* fixture.sessions.setPermissions({
          sessionID: fixture.parent.id,
          permissions: [...parentRules, { action: "read", resource: "*", effect: "ask" }],
        })
        const child = yield* fixture.sessions.create({
          parentID: fixture.parent.id,
          agent: Agent.ID.make("reviewer"),
          permissions: explicitRules,
        })
        yield* fixture.sessions.environment({ sessionID: child.id, variables: { UNCHANGED: "before" } })
        const changedRules: Permission.Ruleset = [...explicitRules, { action: "read", resource: "*", effect: "allow" }]
        const rules = mode === "mismatch" ? explicitRules : changedRules
        yield* fixture.install(`held-${mode}`, {
          permissions: rules,
          resolveReferences: true,
          environment: { BOUND: "after" },
        })
        const asked = yield* Deferred.make<Permission.Request>()
        const bus = yield* Bus.Service
        yield* bus.subscribe(Permission.Event.Asked).pipe(
          Stream.filter((event) => event.data.sessionID === fixture.parent.id && event.data.action === "read"),
          Stream.take(1),
          Stream.runForEach((event) => Deferred.succeed(asked, event.data)),
          Effect.forkScoped({ startImmediately: true }),
        )
        let progress = 0
        let admissions = 0
        yield* fixture.hooks.register("session", "prompt", () =>
          Effect.sync(() => {
            admissions++
          }),
        )
        const running = yield* fixture.call(
          `held-${mode}`,
          { sessionID: child.id, prompt: "Read @held.txt", agent: "general" },
          () => Effect.sync(() => {
            progress++
          }),
        ).pipe(Effect.forkScoped({ startImmediately: true }))
        const request = yield* Deferred.await(asked).pipe(Effect.timeout("2 seconds"))
        expect(request).toMatchObject({
          sessionID: fixture.parent.id,
          action: "read",
          source: { type: "tool", messageID: toolIdentity.messageID, id: `held-${mode}` },
        })
        expect(progress).toBe(0)
        expect(admissions).toBe(0)
        expect(yield* llm.requests()).toEqual([])
        yield* fixture.sessions.setPermissions({ sessionID: child.id, permissions: changedRules })
        if (mode === "matching") {
          yield* fixture.sessions.switchAgent({ sessionID: child.id, agent: Agent.ID.make("general") })
          yield* fixture.sessions.switchModel({
            sessionID: child.id,
            model: Model.Ref.make({ ...continuationModel, id: Model.ID.make("kept") }),
          })
        }
        const updated = yield* fixture.sessions.get(child.id)
        expect(updated.permissions).toEqual(changedRules)
        expect(
          (yield* fixture.permission.ask({ sessionID: child.id, action: "read", resources: ["held.txt"] })).effect,
        ).toBe("allow")
        expect(
          (yield* fixture.permission.ask({ sessionID: child.id, action: "subagent", resources: ["reviewer"] })).effect,
        ).toBe("deny")
        yield* fixture.permission.reply({ requestID: request.id, reply: "once" })
        const result = yield* Fiber.join(running)
        if (mode === "mismatch") {
          expect(result).toMatchObject({
            status: "error",
            error: { message: "Subagent child permissions do not match the existing session" },
          })
          expect(yield* fixture.sessions.get(child.id)).toEqual(updated)
          expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({ UNCHANGED: "before" })
          expect(progress).toBe(0)
          expect(admissions).toBe(0)
          expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
          expect(yield* fixture.sessions.context(child.id)).toEqual([])
          expect(yield* llm.requests()).toEqual([])
          const refused = fixture.calls.at(-1)!
          expect(yield* Effect.promise(() => fixture.access().reconcileSubagent(refused))).toEqual({ state: "unknown" })
          expect(yield* fixture.call(`held-${mode}`, { sessionID: child.id })).toMatchObject({
            status: "error",
            error: { message: "Subagent tracking ownership conflict or unavailable" },
          })
          expect(yield* fixture.sessions.get(child.id)).toEqual(updated)
          expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({ UNCHANGED: "before" })
          expect(progress).toBe(0)
          expect(admissions).toBe(0)
          expect(yield* llm.requests()).toEqual([])
          yield* fixture.install("held-recovery", { permissions: changedRules })
          expect((yield* fixture.call("held-recovery", { sessionID: child.id })).status).toBe("completed")
          expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({ UNCHANGED: "before" })
        } else {
          expect(result.status).toBe("completed")
          expect(progress).toBe(1)
          expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({ UNCHANGED: "before", BOUND: "after" })
          expect((yield* fixture.sessions.get(child.id)).agent).toBe(updated.agent)
          expect((yield* fixture.sessions.get(child.id)).model).toEqual(updated.model)
        }
        expect((yield* fixture.sessions.get(child.id)).permissions).toEqual(changedRules)
        expect(admissions).toBe(1)
        expect(yield* llm.requests()).toHaveLength(1)
        expect((yield* llm.requests())[0]!.tools?.map((tool) => tool.name)).not.toContain("subagent")
        const settled = yield* fixture.receipt()
        if (settled.state === "unknown") return yield* Effect.die("No held-approval continuation receipt")
        expect(settled).toMatchObject({
          state: "settled",
          reference: { ...fixture.calls.at(-1)!, childSessionID: child.id },
          binding: { child: { permissions: changedRules } },
          info: { status: "completed", output: "child served" },
        })
        expect(settled.jobGeneration).toBeDefined()
        expect(settled.drainGeneration).toBeDefined()
        expect(settled.serving).toHaveLength(1)
        expect(yield* Effect.promise(() => fixture.access().observeSubagent(settled.reference))).toEqual(settled)
        if (mode === "mismatch")
          expect(yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls[0]!))).toEqual({ state: "unknown" })
        expect(yield* llm.requests()).toHaveLength(1)
      }),
    )

  for (const reply of ["deny", "reject", "once"] as const)
    it.live(`native parent approval precedes child rules (${reply})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        yield* fixture.sessions.setPermissions({
          sessionID: fixture.parent.id,
          permissions: [{ action: "subagent", resource: "*", effect: reply === "deny" ? "deny" : "ask" }],
        })
        yield* fixture.install(reply, { permissions: parentRules })
        const asked = yield* Deferred.make<Permission.Request>()
        const bus = yield* Bus.Service
        yield* bus.subscribe(Permission.Event.Asked).pipe(
          Stream.take(1),
          Stream.runForEach((event) => Deferred.succeed(asked, event.data)),
          Effect.forkScoped({ startImmediately: true }),
        )
        let progress = 0
        const running = yield* fixture.call(reply, {}, () =>
          Effect.sync(() => {
            progress++
          }),
        ).pipe(Effect.forkScoped)
        if (reply !== "deny") {
          const request = yield* Deferred.await(asked)
          expect(request).toMatchObject({
            sessionID: fixture.parent.id,
            action: "subagent",
            source: { type: "tool", messageID: toolIdentity.messageID, id: reply },
          })
          expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
          expect(yield* llm.requests()).toEqual([])
          yield* fixture.permission.reply({ requestID: request.id, reply })
        }
        const exit = yield* Fiber.await(running)
        if (reply === "reject") {
          expect(Exit.isFailure(exit)).toBe(true)
          if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(Permission.DeclinedError)
        } else {
          expect(Exit.isSuccess(exit)).toBe(true)
          if (Exit.isSuccess(exit)) expect(exit.value.status).toBe(reply === "deny" ? "error" : "completed")
        }
        expect(progress).toBe(reply === "once" ? 1 : 0)
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(reply === "once" ? 1 : 0)
        expect(yield* llm.requests()).toHaveLength(reply === "once" ? 1 : 0)
      }),
    )

  it.live("older host capability refusal happens before binding/child side effects", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      let registered = false
      yield* fixture.plugins.activate([
        {
          id: "test.old-permission-host",
          revision: "1",
          effect: (host) =>
            Effect.gen(function* () {
              const { subagentPermissions, ...oldMkChad } = host.mkchad
              expect(subagentPermissions).toBe(true)
              const exit = yield* fromPromise({
                id: "test.old-permission-consumer",
                async setup(ctx) {
                  expect(ctx.mkchad.trackSubagent).toBeFunction()
                  if (ctx.mkchad.subagentPermissions !== true) throw new Error("Native child permissions unavailable")
                  registered = true
                  await ctx.tool.transform(() => {
                    throw new Error("must not register")
                  })
                },
              }).effect({ ...host, mkchad: oldMkChad }).pipe(Effect.exit)
              expect(Exit.isFailure(exit)).toBe(true)
              if (Exit.isFailure(exit)) expect(Cause.pretty(exit.cause)).toContain("Native child permissions unavailable")
            }),
        },
      ]).pipe(Effect.andThen(fixture.plugins.awaitActivation))
      expect((yield* fixture.plugins.list())[0]?.state).toEqual({ status: "active" })
      expect(registered).toBe(false)
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

  for (const mode of ["cancel", "unload"] as const)
    it.live(`explicit rules, scoped scratch and exact settlement survive consumed activation lifetime (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        const environment = { BASE: "lifetime", TMPDIR: "/fixture/lifetime-base", TMP: "/fixture/lifetime-base", TEMP: "/fixture/lifetime-base" }
        yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: environment })
        yield* fixture.install(mode, { permissions: explicitRules, scratch: { directory: "/fixture/lifetime-owned" } })
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.hooks.register("session", "prompt", () =>
          Effect.gen(function* () {
            const scope = yield* Effect.serviceOption(Scope.Scope)
            if (scope._tag === "None") return yield* Effect.die("Native Job admission Scope absent")
            yield* Scope.addFinalizer(
              scope.value,
              Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
            )
          }),
        )
        const gate = yield* llm.gate()
        const running = yield* fixture.call(mode).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* gate.started.pipe(Effect.timeout("2 seconds"))
        const host = fixture.access()
        const observed = yield* Effect.promise(() => host.reconcileSubagent(fixture.calls[0]!))
        if (observed.state === "unknown") return yield* Effect.die("No native owner")
        expect(observed.binding.child?.permissions).toEqual(explicitRules)
        expect(observed.scratch).toEqual({ directory: "/fixture/lifetime-owned", environment: "active" })
        const childID = Session.ID.make(observed.reference.childSessionID)
        expect((yield* fixture.sessions.get(childID)).permissions).toEqual(explicitRules)
        const cancelling =
          mode === "cancel"
            ? yield* Fiber.interrupt(running).pipe(Effect.forkScoped({ startImmediately: true }))
            : undefined
        yield* gate.release
        yield* Deferred.await(closing).pipe(Effect.timeout("2 seconds"))
        const pending = yield* Effect.promise(() => host.observeSubagent(observed.reference))
        expect(pending).toMatchObject({ state: "unsettled", binding: { child: { permissions: explicitRules } } })
        expect(yield* Effect.promise(() => host.retireSubagent(observed.reference))).toEqual({ state: "unsettled" })
        expect((yield* llm.requests())[0]!.tools?.map((tool) => tool.name)).not.toContain("subagent")
        if (mode === "unload") {
          yield* fixture.plugins.activate([])
          const unloaded = yield* Effect.promise(() => host.observeSubagent(observed.reference)).pipe(Effect.exit)
          expect(Exit.isFailure(unloaded)).toBe(true)
          yield* fixture.install("new-observer")
        }
        yield* Deferred.succeed(release, undefined)
        if (cancelling) yield* Fiber.join(cancelling)
        yield* Fiber.await(running)
        const settled = yield* Effect.promise(() => fixture.access().observeSubagent(observed.reference)).pipe(
          Effect.repeat({ until: (result) => result.state === "settled" }),
          Effect.timeout("2 seconds"),
        )
        expect(settled).toMatchObject({
          state: "settled",
          reference: observed.reference,
          jobGeneration: observed.jobGeneration,
          drainGeneration: observed.drainGeneration,
          binding: { child: { permissions: explicitRules } },
          info: { status: mode === "cancel" ? "cancelled" : "completed" },
          scratch: { directory: "/fixture/lifetime-owned", environment: "released" },
        })
        expect(yield* fixture.sessions.environment({ sessionID: childID })).toEqual(environment)
        expect(yield* llm.requests()).toHaveLength(1)
        expect(yield* Effect.promise(() => fixture.access().retireSubagent(observed.reference))).toEqual({ state: "retired" })
        expect(yield* Effect.promise(() => fixture.access().observeSubagent(observed.reference))).toEqual({ state: "unknown" })
        expect(yield* llm.requests()).toHaveLength(1)
      }),
    )
})

describe("native scoped scratch binding", () => {
  for (const scratch of [null, {}, { directory: 1 }, { directory: "relative" }] as const)
    it.live(`malformed scratch refuses before child work (${JSON.stringify(scratch)})`, () =>
      Effect.gen(function* () {
        const fixture = yield* setup
        const llm = yield* TestLLM.Test
        yield* fixture.install("scratch-invalid", { scratch } as unknown as SubagentChild)
        expect(yield* fixture.call("scratch-invalid-call")).toMatchObject({ status: "error" })
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        expect(yield* llm.requests()).toEqual([])
      }),
    )

  it.live("acquires before admission and restores before exact settlement and later child work", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const base = { CANARY: "parent", TMPDIR: "/fixture/base", TMP: "/fixture/base", TEMP: "/fixture/base" }
      yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: base })
      yield* fixture.install("scratch", { scratch: { directory: "/fixture/owned" }, permissions: explicitRules })
      expect(fixture.access().subagentScratch).toBe(true)
      let childID: Session.ID | undefined
      let admission = false
      const admissionHook = yield* fixture.hooks.register("session", "prompt", (event) =>
        Effect.gen(function* () {
          if (event.sessionID !== childID) return
          admission = true
          expect(yield* fixture.sessions.environment({ sessionID: event.sessionID })).toEqual({ ...base, TMPDIR: "/fixture/owned", TMP: "/fixture/owned", TEMP: "/fixture/owned" })
          const facts = yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls.at(-1)!))
          expect(facts.state).toBe("unsettled")
          if (facts.state !== "unknown") expect(facts.scratch).toEqual({ directory: "/fixture/owned", environment: "active" })
        }).pipe(Effect.orDie),
      )
      const result = yield* fixture.call("scratch-call", {}, (update) => Effect.sync(() => { childID = Session.ID.make(String(update.sessionID)) }))
      expect(result.status).toBe("completed")
      expect(admission).toBe(true)
      const receipt = yield* fixture.receipt()
      expect(receipt.state).toBe("settled")
      if (receipt.state === "unknown") return
      expect(receipt.scratch).toEqual({ directory: "/fixture/owned", environment: "released" })
      expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID as Session.ID })).toEqual(base)
      yield* admissionHook.dispose
      yield* fixture.sessions.prompt({ sessionID: receipt.reference.childSessionID as Session.ID, text: "later ordinary work" })
      yield* fixture.sessions.wait(receipt.reference.childSessionID as Session.ID)
      expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID as Session.ID })).toEqual(base)
      expect(yield* Effect.promise(() => fixture.access().observeSubagent(receipt.reference))).toEqual(receipt)
    }),
  )

  it.live("retains scoped temp values through background finalizers and restores before successor ownership", () =>
    Effect.gen(function* () {
      const fixture = yield* setup
      const base = { CANARY: "base", TMPDIR: "/fixture/base" }
      yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: base })
      yield* fixture.install("scratch-held", { scratch: { directory: "/fixture/held" } })
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* fixture.hooks.register("session", "context", () =>
        Effect.gen(function* () {
          const scope = yield* Effect.serviceOption(Scope.Scope)
          if (scope._tag === "None") return yield* Effect.die("Native child context Scope absent")
          yield* Scope.addFinalizer(scope.value, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))))
        }),
      )
      const running = yield* fixture.call("scratch-held-call", { background: true }).pipe(Effect.forkChild)
      yield* Deferred.await(entered).pipe(Effect.timeout("2 seconds"))
      const facts = yield* Effect.promise(() => fixture.access().reconcileSubagent(fixture.calls.at(-1)!))
      expect(facts.state).toBe("unsettled")
      if (facts.state === "unknown") return
      expect(facts.scratch).toEqual({ directory: "/fixture/held", environment: "active" })
      expect(yield* fixture.sessions.environment({ sessionID: facts.reference.childSessionID as Session.ID })).toEqual({ ...base, TMPDIR: "/fixture/held", TMP: "/fixture/held", TEMP: "/fixture/held" })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(running)
      const receipt = yield* fixture.receipt()
      expect(receipt.state).toBe("settled")
      if (receipt.state !== "unknown") expect(receipt.scratch).toEqual({ directory: "/fixture/held", environment: "released" })
    }),
  )
})
