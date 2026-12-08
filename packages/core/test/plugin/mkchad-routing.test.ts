import { expect } from "bun:test"
import path from "node:path"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Schema, Scope, Stream } from "effect"
import { PluginHost } from "@opencode/core/plugin/host"
import { PluginMkChad } from "@opencode/core/plugin/mkchad"
import { Plugin } from "@opencode/core/plugin"
import { Agent } from "@opencode/core/agent"
import { Model } from "@opencode/core/model"
import { Command } from "@opencode/core/command"
import { Skill } from "@opencode/core/skill"
import { KV } from "@opencode/core/kv"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { SessionInbox } from "@opencode/core/session/inbox"
import { EventManifest } from "@opencode/schema/event-manifest"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Permission } from "@opencode/core/permission"
import { AIError, InvalidRequestError } from "@opencode/ai/effect"
import { existsSync } from "node:fs"
import { TestLLM } from "@opencode/ai/testing"
import { Message } from "@opencode/ai/effect"
import { Location } from "@opencode/core/location"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { Tool } from "@opencode/core/tool"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { testEffect } from "../lib/effect"
import { executeTool, toolIdentity } from "../lib/tool"
import { trackedFixture, trackedIt, trackedSettled } from "../fixture/subagent"
import { host } from "./host"
import { PluginTestLayer } from "./fixture"
import { tmpdirScoped } from "../fixture/tmpdir"
import { AbsolutePath } from "@opencode/core/schema"

const consumer = process.env.MKCHAD_CE_CONSUMER

const nativeHost = Effect.gen(function* () {
  const fixture = yield* trackedFixture
  const native = yield* fixture.locations.contextEffect(fixture.parent.location)
  const agents = Context.get(native, Agent.Service)
  const models = Context.get(native, Model.Service)
  const commands = Context.get(native, Command.Service)
  const skills = Context.get(native, Skill.Service)
  const kv = yield* KV.Service
  const bus = yield* Bus.Service
  const location = new Location.Info({ ...Context.get(native, Location.Service) })
  const mkchad = yield* PluginMkChad.scoped(PluginMkChad.make(fixture.sessions, fixture.subagents, fixture.hooks))
  const context = host({
    location,
    mkchad,
    agent: { ...host().agent, list: () => agents.list().pipe(Effect.map((data) => ({ location, data }))) },
    model: { ...host().model, list: () => models.available().pipe(Effect.map((data) => ({ location, data }))) },
    session: { get: (input) => fixture.sessions.get(input.sessionID) },
    tool: { ...fixture.tools, hook: (name, callback) => fixture.hooks.register("tool", name, callback) },
    command: {
      transform: commands.transform,
      reload: commands.reload,
      list: () => commands.list().pipe(Effect.map((data) => ({ location, data }))),
    },
    skill: {
      transform: skills.transform,
      reload: skills.reload,
      list: () => skills.list().pipe(Effect.map((data) => ({ location, data }))),
    },
    storage: PluginHost.storage(kv, "compound-engineering"),
    event: { subscribe: () => bus.subscribe().pipe(Stream.filter(EventManifest.isServer)) },
  })
  return { ...fixture, context }
})

const installPublic = (
  fixture: Effect.Success<typeof nativeHost>,
  binding: SubagentJob.Binding,
  api: "effect" | "promise" = "effect",
) =>
  Effect.gen(function* () {
    if (api === "promise")
      return yield* fromPromise({
        id: "native-public-test",
        async setup(context) {
          const track = context.mkchad.trackSubagent
          if (!track) throw new Error("Missing native tracking")
          await context.tool.transform((editor) => {
            const leaf = editor.get("subagent")
            if (!leaf) throw new Error("Missing native leaf")
            editor.add({
              ...leaf,
              name: "ce_task",
              execute: track(leaf.execute, async (context) => {
                fixture.correlations.push({
                  parentSessionID: context.sessionID,
                  messageID: context.messageID,
                  toolCallID: context.id,
                  requestID: binding.requestID,
                })
                return binding
              }),
            })
          })
        },
      }).effect(fixture.context)
    const track = fixture.context.mkchad.trackSubagent
    if (!track) return yield* Effect.die("Missing native tracking")
    return yield* fixture.tools.transform((editor) => {
      const leaf = editor.get("subagent")
      if (!leaf) throw new Error("Missing native leaf")
      editor.add({
        ...leaf,
        name: "ce_task",
        execute: track(leaf.execute, (context) =>
          Effect.sync(() => {
            fixture.correlations.push({
              parentSessionID: context.sessionID,
              messageID: context.messageID,
              toolCallID: context.id,
              requestID: binding.requestID,
            })
            return binding
          }),
        ),
      })
    })
  })

for (const api of ["effect", "promise"] as const)
  for (const codemode of [false, true])
    trackedIt.live(
      `native reference preparation preserves typed mentions before dispatch (${api}, codemode=${codemode})`,
      () =>
        Effect.gen(function* () {
          const fixture = yield* nativeHost
          yield* Effect.promise(() =>
            Bun.write(path.join(fixture.parent.location.directory, "reference file.txt"), "native reference bytes"),
          )
          yield* installPublic(
            fixture,
            {
              ...fixture.binding("reference-attempt"),
              child: {
                directory: fixture.parent.location.directory,
                environment: { U9_PUBLIC_OVERLAY: api },
                resolveReferences: true,
              },
            },
            api,
          )
          yield* fixture.tools.transform((editor) =>
            editor.update("ce_task", (tool) => {
              tool.options = { ...tool.options, codemode }
            }),
          )
          const prompt = 'read @"reference file.txt" then @reviewer and @unknown-reference'
          let approved = 0
          yield* fixture.hooks.register("permission", "evaluate", (event) =>
            Effect.sync(() => {
              if (event.action !== "read") return
              approved++
              expect(event.sessionID).toBe(fixture.parent.id)
              // Native permission presentation folds nested CodeMode calls onto their outer row.
              expect(event.source).toEqual({ type: "tool", messageID: toolIdentity.messageID, id: "call-tracked" })
            }),
          )
          const result = yield* executeTool(fixture.tools, {
            sessionID: fixture.parent.id,
            ...toolIdentity,
            progress: (value) =>
              Effect.gen(function* () {
                if (value.sessionID === undefined) return
                expect(approved).toBe(1)
                expect(
                  yield* fixture.sessions.inbox(
                    SubagentJob.Reference.fields.childSessionID.make(String(value.sessionID)),
                  ),
                ).toEqual([])
              }).pipe(Effect.orDie),
            call: codemode
              ? {
                  type: "tool-call",
                  id: "call-tracked",
                  name: "execute",
                  input: {
                    code: `return await tools.ce_task(${JSON.stringify({ agent: "reviewer", description: "references", prompt })})`,
                  },
                }
              : {
                  type: "tool-call",
                  id: "call-tracked",
                  name: "ce_task",
                  input: { agent: "reviewer", description: "references", prompt },
                },
          })
          expect(result.status).toBe("completed")
          const receipt = yield* fixture.subagents.reconcile(fixture.correlations[0])
          // CodeMode owns its nested canonical call ID, not the outer execute ID.
          const children = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data
          expect(children).toHaveLength(1)
          if (receipt.state === "unknown") return yield* Effect.die("Missing native reference")
          yield* trackedSettled(fixture.subagents, receipt.reference)
          expect((yield* fixture.sessions.environment({ sessionID: children[0].id }))?.U9_PUBLIC_OVERLAY).toBe(api)
          const messages = yield* fixture.sessions.context(children[0].id)
          const user = messages.find((message) => message.type === "user")
          if (user?.type !== "user") return yield* Effect.die("Missing native user")
          expect(user.text).toBe(`You are a subagent spawned by another session.\n${prompt}`)
          expect(user.files?.map((file) => Buffer.from(file.data, "base64").toString())).toEqual([
            "native reference bytes",
          ])
          const mention = user.files?.[0].mention
          expect(mention && user.text.slice(mention.start, mention.end)).toBe('@"reference file.txt"')
          expect(user.agents?.map((agent) => agent.name)).toEqual(["reviewer"])
        }),
    )

for (const api of ["effect", "promise"] as const)
  for (const codemode of [false, true])
    for (const action of ["subagent", "read", "external_directory", "depth"] as const)
      trackedIt.live(`public native ${action} refusal precedes child effects (${api}, codemode=${codemode})`, () =>
        Effect.gen(function* () {
          const fixture = yield* nativeHost
          const external = yield* tmpdirScoped()
          const directory = action === "external_directory" ? external.path : fixture.parent.location.directory
          yield* Effect.promise(() => Bun.write(path.join(directory, "denied.txt"), "must not admit"))
          if (action !== "depth")
            yield* fixture.sessions.setPermissions({
              sessionID: fixture.parent.id,
              permissions: [
                { action: "*", resource: "*", effect: "allow" },
                { action, resource: "*", effect: "deny" },
              ],
            })
          if (action === "depth") {
            const parent = yield* Effect.reduce(
              [0, 1, 2],
              () => fixture.parent,
              (parent) => fixture.sessions.create({ parentID: parent.id }),
            )
            fixture.parent = parent
            yield* fixture.sessions.userPrompt({ sessionID: parent.id, text: "deep authority", resume: false })
            const database = yield* Database.Service
            const bus = yield* Bus.Service
            yield* SessionInbox.promote(database.db, bus, parent.id, "input")
          }
          const delivery = yield* fixture.sessions.delivery(fixture.parent.id)
          yield* installPublic(
            fixture,
            {
              ...fixture.binding("denied"),
              delivery: { epoch: delivery.epoch, generation: delivery.generation },
              child: { resolveReferences: true },
            },
            api,
          )
          yield* fixture.tools.transform((editor) =>
            editor.update("ce_task", (tool) => {
              tool.options = { ...tool.options, codemode }
            }),
          )
          let progress = 0
          const input = { agent: "reviewer", description: "denied", prompt: `@${path.join(directory, "denied.txt")}` }
          const result = yield* executeTool(fixture.tools, {
            sessionID: fixture.parent.id,
            ...toolIdentity,
            progress: (value) =>
              Effect.sync(() => {
                if (value.sessionID !== undefined) progress++
              }),
            call: codemode
              ? {
                  type: "tool-call",
                  id: "denied",
                  name: "execute",
                  input: { code: `return await tools.ce_task(${JSON.stringify(input)})` },
                }
              : { type: "tool-call", id: "denied", name: "ce_task", input },
          })
          expect(JSON.stringify(result)).toContain(action === "depth" ? "depth limit" : "denied")
          expect(progress).toBe(0)
          expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
          expect(yield* fixture.subagents.reconcile(fixture.correlations[0])).toEqual({ state: "unknown" })
        }),
      )

for (const change of ["unload", "direct", "synthetic"] as const)
  trackedIt.live(`reference approval rechecks native authority after ${change}`, () =>
    Effect.gen(function* () {
      const fixture = yield* nativeHost
      const activation = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(activation, Exit.void))
      const domain = yield* PluginMkChad.scoped(
        PluginMkChad.make(fixture.sessions, fixture.subagents, fixture.hooks),
      ).pipe(Scope.provide(activation))
      yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "held.txt"), "held reference"))
      yield* installPublic(
        { ...fixture, context: { ...fixture.context, mkchad: domain } },
        {
          ...fixture.binding("held"),
          direct: { epoch: fixture.delivery.epoch, generation: fixture.delivery.direct.generation },
          child: { resolveReferences: true },
        },
        "promise",
      )
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const hook = yield* fixture.hooks.register("permission", "evaluate", (event) =>
        event.action === "read"
          ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.void,
      )
      const running = yield* fixture
        .call("held", { prompt: "@held.txt" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      if (change === "unload") yield* Scope.close(activation, Exit.void)
      if (change === "direct")
        yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "new authority", resume: false })
      if (change === "synthetic")
        yield* fixture.sessions.synthetic({ sessionID: fixture.parent.id, text: "internal", resume: false })
      if (change !== "unload") yield* fixture.promote()
      yield* hook.dispose
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(running)).status).toBe(change === "synthetic" ? "completed" : "error")
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(
        change === "synthetic" ? 1 : 0,
      )
    }),
  )

for (const api of ["effect", "promise"] as const)
  for (const codemode of [false, true])
    for (const [label, invalid] of [
      ["malformed environment", { child: { permissions: [], environment: { INVALID: 1 } } }],
      ["malformed directory", { child: { permissions: [], directory: 1 } }],
      ["unsupported location", { child: { permissions: [], location: { directory: "/unsupported" } } }],
      ["empty request ID", { requestID: "" }],
      ["non-JSON request", { request: { invalid: undefined } }],
      ["malformed delivery", { delivery: { epoch: "invalid", generation: 0 } }],
      ["stale delivery", { delivery: { epoch: "stale", generation: 1 } }],
      ["excess binding", { injected: true }],
      ["malformed rules", { child: { permissions: [{ action: "read", resource: "*", effect: "invalid" }] } }],
      ["excess rule", { child: { permissions: [{ action: "read", resource: "*", effect: "allow", injected: true }] } }],
      ["relative scratch", { child: { scratch: { directory: "relative" } } }],
      ["malformed scratch", { child: { scratch: { directory: 1 } } }],
      ["excess scratch", { child: { scratch: { directory: "/fixture/owned", injected: true } } }],
    ] as const)
      trackedIt.live(`refuses ${label} before native child effects (${api}, codemode=${codemode})`, () =>
        Effect.gen(function* () {
          const fixture = yield* nativeHost
          const binding = fixture.binding("invalid")
          Object.assign(binding, invalid)
          yield* installPublic(fixture, binding, api)
          yield* fixture.tools.transform((editor) =>
            editor.update("ce_task", (tool) => {
              tool.options = { ...tool.options, codemode }
            }),
          )
          let progress = 0
          const input = { agent: "reviewer", description: "refused", prompt: "never admitted" }
          const result = yield* executeTool(fixture.tools, {
            sessionID: fixture.parent.id,
            ...toolIdentity,
            progress: (value) =>
              Effect.sync(() => {
                if (value.sessionID !== undefined) progress++
              }),
            call: codemode
              ? {
                  type: "tool-call",
                  id: "invalid",
                  name: "execute",
                  input: { code: `return await tools.ce_task(${JSON.stringify(input)})` },
                }
              : { type: "tool-call", id: "invalid", name: "ce_task", input },
          })
          expect(JSON.stringify(result)).toContain("Subagent tracking ownership conflict or unavailable")
          if (!codemode) expect(result.status).toBe("error")
          expect(progress).toBe(0)
          expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
          expect(fixture.correlations).toHaveLength(1)
          expect(yield* fixture.subagents.reconcile(fixture.correlations[0])).toEqual({ state: "unknown" })
          const llm = yield* TestLLM.Test
          expect(yield* llm.requests()).toEqual([])
        }),
      )

for (const feedback of [undefined, "choose a different reference"])
  trackedIt.live(`Promise native reference approval preserves ${feedback ? "feedback" : "decline defect"}`, () =>
    Effect.gen(function* () {
      const fixture = yield* nativeHost
      yield* fixture.sessions.setPermissions({
        sessionID: fixture.parent.id,
        permissions: [
          { action: "*", resource: "*", effect: "allow" },
          { action: "read", resource: "*", effect: "ask" },
        ],
      })
      yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "ask.txt"), "not admitted"))
      yield* installPublic(fixture, { ...fixture.binding("ask"), child: { resolveReferences: true } }, "promise")
      const native = yield* fixture.locations.contextEffect(fixture.parent.location)
      const permissions = Context.get(native, Permission.Service)
      const running = yield* fixture
        .call("ask", { prompt: "@ask.txt" })
        .pipe(Effect.exit, Effect.forkChild({ startImmediately: true }))
      const pending = yield* permissions.forSession(fixture.parent.id).pipe(
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: (requests) => requests.length === 1 }),
        Effect.timeout("2 seconds"),
      )
      expect(pending[0].source).toEqual({ type: "tool", messageID: toolIdentity.messageID, id: "ask" })
      yield* permissions.reply({ requestID: pending[0].id, reply: "reject", message: feedback })
      const exit = yield* Fiber.join(running)
      if (feedback) {
        expect(exit).toMatchObject({
          value: { status: "error", error: { type: "permission.rejected", message: feedback } },
        })
      } else {
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(Permission.DeclinedError)
      }
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
    }),
  )

for (const outcome of ["defect", "interruption"] as const)
  trackedIt.live(`Promise reference preparation preserves native ${outcome}`, () =>
    Effect.gen(function* () {
      const fixture = yield* nativeHost
      yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "cause.txt"), "no child work"))
      yield* installPublic(fixture, { ...fixture.binding("cause"), child: { resolveReferences: true } }, "promise")
      const entered = yield* Deferred.make<void>()
      const marker = new Error("native reference defect")
      yield* fixture.hooks.register("permission", "evaluate", (event) =>
        event.action === "read"
          ? Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(outcome === "defect" ? Effect.die(marker) : Effect.never),
            )
          : Effect.void,
      )
      const running = yield* fixture
        .call("cause", { prompt: "@cause.txt" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      if (outcome === "interruption") yield* Fiber.interrupt(running)
      const exit = yield* Fiber.await(running)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        if (outcome === "defect") expect(Cause.squash(exit.cause)).toBe(marker)
        if (outcome === "interruption") expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      }
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
    }),
  )

trackedIt.live("continuing native reference preparation uses the child's moved Location before switching", () =>
  Effect.gen(function* () {
    const fixture = yield* nativeHost
    const destination = yield* tmpdirScoped()
    yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "same.txt"), "wrong parent"))
    yield* Effect.promise(() => Bun.write(path.join(destination.path, "same.txt"), "selected child"))
    const child = yield* fixture.sessions.create({
      parentID: fixture.parent.id,
      agent: Agent.ID.make("build"),
      model: fixture.parent.model,
    })
    yield* fixture.sessions.move({ sessionID: child.id, directory: AbsolutePath.make(destination.path) })
    const source = yield* fixture.locations.contextEffect(fixture.parent.location)
    const sourceAgents = Context.get(source, Agent.Service)
    const reviewer = yield* sourceAgents.resolve("reviewer")
    if (!reviewer) return yield* Effect.die("Missing fixture reviewer")
    const native = yield* fixture.locations.contextEffect((yield* fixture.sessions.get(child.id)).location)
    const plugins = Context.get(native, Plugin.Service)
    yield* plugins.awaitActivation
    const agents = Context.get(native, Agent.Service)
    yield* agents.transform((editor) =>
      editor.update(reviewer.id, (agent) => {
        Object.assign(agent, structuredClone(reviewer))
      }),
    )
    yield* installPublic(fixture, { ...fixture.binding("continue"), child: { resolveReferences: true } }, "promise")
    expect((yield* fixture.call("continue", { sessionID: child.id, prompt: "@same.txt" })).status).toBe("completed")
    const receipt = yield* fixture.subagents.reconcile(fixture.correlations[0])
    if (receipt.state === "unknown") return yield* Effect.die("Missing continuing attempt")
    expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
      info: { status: "completed" },
      serving: [{ evidence: "native-assistant" }],
    })
    const user = (yield* fixture.sessions.context(child.id)).find((message) => message.type === "user")
    if (user?.type !== "user") return yield* Effect.die("Missing continuing user")
    expect(user.text).toBe("@same.txt")
    expect(Buffer.from(user.files?.[0].data ?? "", "base64").toString()).toBe("selected child")
  }),
)

trackedIt.live("a child moved during reference approval refuses before switching, progress or admission", () =>
  Effect.gen(function* () {
    const fixture = yield* nativeHost
    const destination = yield* tmpdirScoped()
    const child = yield* fixture.sessions.create({
      parentID: fixture.parent.id,
      agent: Agent.ID.make("build"),
      model: fixture.parent.model,
    })
    yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "moving.txt"), "old Location"))
    yield* installPublic(fixture, { ...fixture.binding("moved"), child: { resolveReferences: true } }, "promise")
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    const hook = yield* fixture.hooks.register("permission", "evaluate", (event) =>
      event.action === "read"
        ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
        : Effect.void,
    )
    let progress = 0
    const running = yield* fixture
      .call("moved", { sessionID: child.id, prompt: "@moving.txt" }, () =>
        Effect.sync(() => {
          progress++
        }),
      )
      .pipe(Effect.forkChild({ startImmediately: true }))
    yield* Deferred.await(entered)
    yield* fixture.sessions.move({ sessionID: child.id, directory: AbsolutePath.make(destination.path) })
    const before = yield* fixture.sessions.get(child.id)
    const environment = yield* fixture.sessions.environment({ sessionID: child.id })
    const inbox = yield* fixture.sessions.inbox(child.id)
    yield* hook.dispose
    yield* Deferred.succeed(release, undefined)
    expect((yield* Fiber.join(running)).status).toBe("error")
    expect(progress).toBe(0)
    expect(yield* fixture.sessions.get(child.id)).toMatchObject({
      agent: before.agent,
      model: before.model,
      permissions: before.permissions,
      location: before.location,
    })
    expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual(environment)
    expect(yield* fixture.sessions.inbox(child.id)).toEqual(inbox)
  }),
)

for (const kind of ["direct", "synthetic"] as const)
  trackedIt.live(`public tracking keeps the native delivered-direct fence (${kind})`, () =>
    Effect.gen(function* () {
      const fixture = yield* nativeHost
      yield* installPublic(fixture, {
        ...fixture.binding("attempt-1"),
        direct: { epoch: fixture.delivery.epoch, generation: fixture.delivery.direct.generation },
      })
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const hook = yield* fixture.hooks.register("permission", "evaluate", () =>
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      const running = yield* fixture.call().pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      if (kind === "direct")
        yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "new direct input", resume: false })
      if (kind === "synthetic")
        yield* fixture.sessions.synthetic({ sessionID: fixture.parent.id, text: "internal notice", resume: false })
      yield* fixture.promote()
      yield* hook.dispose
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(running)).status).toBe(kind === "direct" ? "error" : "completed")
    }),
  )

trackedIt.live("unload invalidates unused public wrappers but consumed native Jobs and facts survive", () =>
  Effect.gen(function* () {
    const fixture = yield* nativeHost
    const activation = yield* Scope.make()
    const domain = yield* PluginMkChad.scoped(
      PluginMkChad.make(fixture.sessions, fixture.subagents, fixture.hooks),
    ).pipe(Scope.provide(activation))
    const tracked = { ...fixture, context: { ...fixture.context, mkchad: domain } }
    yield* installPublic(tracked, fixture.binding("attempt-1"))
    const llm = yield* TestLLM.Test
    const gate = yield* llm.gate()
    expect((yield* fixture.call()).status).toBe("completed")
    yield* gate.started
    const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
    if (receipt.state === "unknown") return yield* Effect.die("Missing consumed native attempt")
    yield* Scope.close(activation, Exit.void)
    expect((yield* fixture.call("unused-after-unload")).status).toBe("error")
    expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({ state: "unsettled" })
    if (!domain.observeSubagent) return yield* Effect.die("Missing observation")
    expect(Exit.isFailure(yield* domain.observeSubagent(receipt.reference).pipe(Effect.exit))).toBe(true)
    yield* gate.release
    yield* trackedSettled(fixture.subagents, receipt.reference)
    const observe = fixture.context.mkchad.observeSubagent
    if (!observe) return yield* Effect.die("Missing fresh observation")
    expect(yield* observe(receipt.reference)).toMatchObject({
      state: "settled",
      info: { output: "native child answer" },
    })
  }),
)

trackedIt.live("public output remains pinned to its native completed span after a later child drain", () =>
  Effect.gen(function* () {
    const fixture = yield* nativeHost
    yield* installPublic(fixture, fixture.binding("attempt-1"))
    const llm = yield* TestLLM.Test
    yield* llm.push(TestLLM.text("original exact answer", "original"), TestLLM.text("later unrelated answer", "later"))
    yield* fixture.call()
    const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
    if (receipt.state === "unknown") return yield* Effect.die("Missing native attempt")
    yield* trackedSettled(fixture.subagents, receipt.reference)
    yield* fixture.sessions.prompt({
      sessionID: receipt.reference.childSessionID,
      text: "later unrelated work",
      resume: false,
    })
    yield* fixture.sessions.resume(receipt.reference.childSessionID)
    const observe = fixture.context.mkchad.observeSubagent
    if (!observe) return yield* Effect.die("Missing observation")
    expect(yield* observe(receipt.reference)).toMatchObject({ info: { output: "original exact answer" } })
  }),
)

trackedIt.live("dedicated Promise projector receives its signal and cannot edit after unload", () =>
  Effect.gen(function* () {
    const fixture = yield* nativeHost
    const activation = yield* Scope.make()
    const domain = yield* PluginMkChad.scoped(
      PluginMkChad.make(fixture.sessions, fixture.subagents, fixture.hooks),
    ).pipe(Scope.provide(activation))
    const entered = yield* Deferred.make<AbortSignal>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    yield* fromPromise({
      id: "dedicated-projector",
      async setup(context) {
        if (!context.mkchad.projectText) throw new Error("Missing projector")
        await context.mkchad.projectText(async (event, call) => {
          Effect.runSync(Deferred.succeed(entered, call.signal))
          await Effect.runPromise(Deferred.await(release))
          event.sources.forEach((entry) => {
            entry.text = "late edit"
          })
        })
      },
    }).effect({ ...fixture.context, mkchad: domain })
    const event = {
      sessionID: fixture.parent.id,
      kind: "primary" as const,
      sources: [{ source: { messageID: toolIdentity.messageID, text: "original" }, text: "original" }],
    }
    const running = yield* fixture.hooks
      .trigger("session", "text.project", event)
      .pipe(Effect.forkChild({ startImmediately: true }))
    const signal = yield* Deferred.await(entered)
    yield* Scope.close(activation, Exit.void)
    yield* Deferred.succeed(release, undefined)
    expect(Exit.isFailure(yield* Fiber.await(running))).toBe(true)
    expect(event.sources[0].text).toBe("original")
    expect(signal.aborted).toBe(false)
  }),
)

for (const api of ["effect", "promise"] as const)
  trackedIt.live(`dedicated projection retains source correspondence after callback reordering (${api})`, () =>
    Effect.gen(function* () {
      const fixture = yield* nativeHost
      const edit = (event: { readonly sources: readonly { text: string }[] }) => {
        event.sources.forEach((entry, index) => {
          entry.text = `projected ${index}`
        })
        Object.assign(event, { sources: [...event.sources].reverse() })
      }
      if (api === "effect") {
        const project = fixture.context.mkchad.projectText
        if (!project) return yield* Effect.die("Missing projector")
        yield* project((event) => Effect.sync(() => edit(event)))
      }
      if (api === "promise")
        yield* fromPromise({
          id: "projection-correspondence",
          async setup(context) {
            if (!context.mkchad.projectText) throw new Error("Missing projector")
            await context.mkchad.projectText(edit)
          },
        }).effect(fixture.context)
      const event = {
        sessionID: fixture.parent.id,
        kind: "primary" as const,
        sources: ["first", "second"].map((text) => ({
          source: { messageID: toolIdentity.messageID, text },
          text,
        })),
      }
      yield* fixture.hooks.trigger("session", "text.project", event)
      expect(event.sources.map((source) => source.text)).toEqual(["projected 0", "projected 1"])
      expect(event.sources.map((source) => source.source.text)).toEqual(["first", "second"])
    }),
  )

trackedIt.live("leaves missing native capabilities absent through both plugin APIs", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const limited = yield* PluginMkChad.scoped(PluginMkChad.make(fixture.sessions))
    expect(limited.subagentPermissions).toBeUndefined()
    expect(limited.subagentScratch).toBeUndefined()
    expect(limited.trackSubagent).toBeUndefined()
    expect(limited.projectText).toBeUndefined()
    yield* fromPromise({
      id: "limited",
      async setup(context) {
        expect(context.mkchad.subagentPermissions).toBeUndefined()
        expect(context.mkchad.subagentScratch).toBeUndefined()
        expect(context.mkchad.trackSubagent).toBeUndefined()
        expect(context.mkchad.projectText).toBeUndefined()
      },
    }).effect(host({ mkchad: limited }))
  }),
)

for (const api of ["effect", "promise"] as const)
  for (const codemode of [false, true])
    trackedIt.live(`preserves native invocation and progress policy (${api}, codemode=${codemode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* nativeHost
        const correlations: string[] = []
        if (api === "effect") {
          const track = fixture.context.mkchad.trackSubagent
          if (!track) return yield* Effect.die("Missing native tracking")
          yield* fixture.tools.transform((editor) => {
            const leaf = editor.get("subagent")
            if (!leaf) throw new Error("Missing native leaf")
            editor.add({
              ...leaf,
              name: "ce_task",
              options: { ...leaf.options, codemode },
              execute: track(leaf.execute, (context) =>
                Effect.sync(() => {
                  correlations.push(context.id)
                  return fixture.binding("public-attempt")
                }),
              ),
            })
          })
        }
        if (api === "promise")
          yield* fromPromise({
            id: "public-tracking",
            async setup(context) {
              const track = context.mkchad.trackSubagent
              if (!track) throw new Error("Missing native tracking")
              await context.tool.transform((editor) => {
                const leaf = editor.get("subagent")
                if (!leaf) throw new Error("Missing native leaf")
                editor.add({
                  ...leaf,
                  name: "ce_task",
                  options: { ...leaf.options, codemode },
                  execute: track(leaf.execute, async (call) => {
                    correlations.push(call.id)
                    return fixture.binding("public-attempt")
                  }),
                })
              })
            },
          }).effect(fixture.context)
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        let childProgress = 0
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const running = yield* executeTool(fixture.tools, {
          sessionID: fixture.parent.id,
          ...toolIdentity,
          progress: (value) =>
            Effect.gen(function* () {
              if (value.sessionID === undefined) return
              childProgress++
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(release)
            }),
          call: codemode
            ? {
                type: "tool-call",
                id: "call-tracked",
                name: "execute",
                input: {
                  code: 'return await tools.ce_task({agent:"reviewer",description:"public child",prompt:"child input"})',
                },
              }
            : {
                type: "tool-call",
                id: "call-tracked",
                name: "ce_task",
                input: { agent: "reviewer", description: "public child", prompt: "child input" },
              },
        }).pipe(Effect.forkChild({ startImmediately: true }))
        if (!codemode) {
          yield* Deferred.await(entered)
          expect(running.pollUnsafe()).toBeUndefined()
          yield* Deferred.succeed(release, undefined)
        }
        expect(yield* Fiber.join(running)).toMatchObject({ status: "completed" })
        expect(childProgress).toBe(codemode ? 0 : 1)
        expect(correlations).toHaveLength(1)
        const receipt = yield* fixture.subagents.reconcile({
          ...fixture.correlation("public-attempt"),
          toolCallID: Tool.CallID.make(correlations[0]),
        })
        if (receipt.state === "unknown") return yield* Effect.die("Missing public native receipt")
        expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
          state: "settled",
          serving: [{ evidence: "native-assistant" }],
        })
      }),
    )

if (consumer)
  testEffect(PluginTestLayer).live("registers the exact opt-in installed consumer against the real native host", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const tools = yield* Tool.Service
      const host = yield* PluginHost.make(plugins, "compound-engineering")
      yield* SubagentTool.Plugin.effect(host)
      const entry: { readonly default: Parameters<typeof fromPromise>[0] } = yield* Effect.promise(
        () => import(path.join(consumer, ".opencode/plugins/compound-engineering.js")),
      )
      yield* fromPromise(entry.default).effect(host)
      expect((yield* tools.list()).map((tool) => tool.id)).toContain("ce_task_prepare")
      expect((yield* tools.list()).map((tool) => tool.id)).toContain("ce_task")
    }),
  )

if (consumer)
  trackedIt.live("exact installed consumer refuses missing native tracking capabilities", () =>
    Effect.gen(function* () {
      const fixture = yield* nativeHost
      const limited = yield* PluginMkChad.scoped(PluginMkChad.make(fixture.sessions))
      const entry: { readonly default: Parameters<typeof fromPromise>[0] } = yield* Effect.promise(
        () => import(path.join(consumer, ".opencode/plugins/compound-engineering.js")),
      )
      const exit = yield* fromPromise(entry.default)
        .effect({ ...fixture.context, mkchad: limited })
        .pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(String(Cause.squash(exit.cause))).toContain("CE_V2_UNSUPPORTED_HOST")
      expect((yield* fixture.tools.list()).map((tool) => tool.id)).not.toContain("ce_task")
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
    }),
  )

if (consumer)
  trackedIt.live(
    "exact installed consumer prepares, dispatches, observes, cleans scratch then retires native work",
    () =>
      Effect.gen(function* () {
        const fixture = yield* nativeHost
        yield* Effect.promise(() =>
          Bun.write(
            path.join(fixture.parent.location.directory, "consumer reference.txt"),
            "exact consumer reference bytes",
          ),
        )
        const retired: SubagentJob.Reference[] = []
        const retire = fixture.context.mkchad.retireSubagent
        if (!retire) return yield* Effect.die("Missing native retirement")
        const entry: { readonly default: Parameters<typeof fromPromise>[0] } = yield* Effect.promise(
          () => import(path.join(consumer, ".opencode/plugins/compound-engineering.js")),
        )
        yield* fromPromise(entry.default).effect({
          ...fixture.context,
          mkchad: {
            ...fixture.context.mkchad,
            retireSubagent: (reference) =>
              Effect.gen(function* () {
                const decoded = Schema.decodeUnknownSync(SubagentJob.Reference)(reference)
                const facts = yield* fixture.subagents.observe(decoded)
                if (facts.state === "unknown") return yield* Effect.die("Retirement preceded exact observation")
                expect(facts.state).toBe("settled")
                expect(facts.scratch?.environment).toBe("released")
                expect(facts.scratch && existsSync(facts.scratch.directory)).toBe(false)
                retired.push(decoded)
                return yield* retire(reference)
              }),
          },
        })
        const call = (name: string, id: string, input: Record<string, unknown>) =>
          executeTool(fixture.tools, {
            sessionID: fixture.parent.id,
            ...toolIdentity,
            call: { type: "tool-call", name, id, input },
          })
        const prepared = yield* call("ce_task_prepare", "prepare", {
          role: "ce-work.implementation-worker",
          instances: ["worker"],
        })
        expect(prepared.status).toBe("completed")
        const text = prepared.content?.find((part) => part.type === "text")
        if (!text || text.type !== "text") return yield* Effect.die("Missing prepared handle")
        const wave = JSON.parse(text.text)
        const result = yield* call("ce_task", "dispatch", {
          role: "ce-work.implementation-worker",
          instance: "worker",
          routing_handle: wave.handle,
          description: "consumer child",
          prompt: 'consumer fixture input @"consumer reference.txt"',
        })
        expect(result).toMatchObject({
          status: "completed",
          metadata: {
            kind: "native",
            execution: { physicalProvider: "unverified", serving: [{ evidence: "native-assistant" }] },
          },
        })
        expect(result.content).toEqual([{ type: "text", text: "native child answer" }])
        expect(retired).toHaveLength(1)
        expect(yield* fixture.subagents.observe(retired[0])).toEqual({ state: "unknown" })
        expect(yield* fixture.context.storage.scan({ prefix: "retirement/v1/", limit: 256 })).toEqual({ entries: [] })
        const llm = yield* TestLLM.Test
        expect((yield* llm.requests()).flatMap((request) => request.messages.map(Message.text)).join("\n")).toContain(
          "consumer fixture input",
        )
        const user = (yield* fixture.sessions.context(retired[0].childSessionID)).find(
          (message) => message.type === "user",
        )
        if (user?.type !== "user") return yield* Effect.die("Missing consumer native input")
        expect(Buffer.from(user.files?.[0].data ?? "", "base64").toString()).toBe("exact consumer reference bytes")
      }),
  )

if (consumer)
  for (const outcome of ["failed", "mismatch"] as const)
    trackedIt.live(`exact consumer refuses unsafe shared-checkout fallback after native ${outcome}`, () =>
      Effect.gen(function* () {
        const fixture = yield* nativeHost
        const models = (yield* fixture.context.model.list({})).data
        const selected = models.find((model) => model.id !== "child" && model.enabled !== false)
        if (!selected) return yield* Effect.die("Missing synthetic catalog candidate")
        const carrier = `[[ce-routing-intent/v1 ${Buffer.from(JSON.stringify({ role: "ce-work.implementation-worker", binding: { policy: "prefer", candidates: [{ harness: "opencode", model: `${selected.providerID}/${selected.id}` }, "ce-default"] } })).toString("base64url")}]]\n`
        yield* fixture.sessions.userPrompt({
          sessionID: fixture.parent.id,
          text: carrier + "operator fixture input",
          resume: false,
        })
        yield* fixture.promote()
        const entry: { readonly default: Parameters<typeof fromPromise>[0] } = yield* Effect.promise(
          () => import(path.join(consumer, ".opencode/plugins/compound-engineering.js")),
        )
        yield* fromPromise(entry.default).effect(fixture.context)
        const call = (name: string, id: string, input: Record<string, unknown>) =>
          executeTool(fixture.tools, {
            sessionID: fixture.parent.id,
            ...toolIdentity,
            call: { type: "tool-call", name, id, input },
          })
        const prepared = yield* call("ce_task_prepare", "prepare", {
          role: "ce-work.implementation-worker",
          instances: ["worker"],
        })
        expect(prepared.status).toBe("completed")
        const text = prepared.content?.find((part) => part.type === "text")
        if (!text || text.type !== "text") return yield* Effect.die("Missing prepared handle")
        const wave = JSON.parse(text.text)
        expect(wave.kind).toBe("opencode")
        const llm = yield* TestLLM.Test
        if (outcome === "failed")
          yield* llm.push(
            Stream.fail(new AIError({ reason: new InvalidRequestError({ message: "fixture native failure" }) })),
          )
        const result = yield* call("ce_task", "dispatch", {
          role: "ce-work.implementation-worker",
          instance: "worker",
          routing_handle: wave.handle,
          description: "consumer refused child",
          prompt: "native routed fixture input",
        })
        expect(result.status).toBe("error")
        const children = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data
        expect(children).toHaveLength(1)
        expect(
          (yield* fixture.sessions.context(children[0].id)).filter((message) => message.type === "user"),
        ).toHaveLength(1)
      }),
    )
