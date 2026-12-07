import { describe, expect } from "bun:test"
import { Context, Deferred, Effect, Fiber } from "effect"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Model } from "@opencode/core/model"
import { Permission } from "@opencode/core/permission"
import { Provider } from "@opencode/core/provider"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { trackedFixture, trackedIt, trackedSettled } from "./fixture/subagent"
import { tmpdirScoped } from "./fixture/tmpdir"
import { executeTool, toolIdentity } from "./lib/tool"

const ordered: Permission.Ruleset = [
  { action: "read", resource: "*", effect: "deny" },
  { action: "read", resource: "public.txt", effect: "deny" },
  { action: "read", resource: "public.txt", effect: "allow" },
  { action: "external_directory", resource: "*", effect: "deny" },
]

describe("trusted native child permissions", () => {
  trackedIt.live("applies ordered host rules before progress and admission", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* Effect.promise(() => Bun.write(`${fixture.parent.location.directory}/public.txt`, "public fixture"))
      const binding = { ...fixture.binding("attempt-1"), child: { permissions: ordered } }
      yield* fixture.install(binding)
      const llm = yield* TestLLM.Test
      let progress = 0
      let admission = 0
      yield* fixture.hooks.register("session", "prompt", (event) =>
        Effect.gen(function* () {
          if (event.sessionID === fixture.parent.id) return
          admission++
          expect(progress).toBe(1)
          expect((yield* fixture.sessions.get(event.sessionID)).permissions).toEqual(ordered)
          expect(yield* llm.requests()).toEqual([])
        }).pipe(Effect.orDie),
      )
      expect(
        (yield* fixture.call("call-tracked", {}, (update) =>
          Effect.gen(function* () {
            progress++
            const childID = SubagentJob.Reference.fields.childSessionID.make(String(update.sessionID))
            expect((yield* fixture.sessions.get(childID)).permissions).toEqual(ordered)
            expect(yield* fixture.sessions.inbox(childID)).toEqual([])
            expect(yield* llm.requests()).toEqual([])
            for (const [path, status] of [
              ["public.txt", "completed"],
              ["private.txt", "error"],
            ] as const) {
              const read = yield* executeTool(fixture.tools, {
                sessionID: childID,
                ...toolIdentity,
                agent: Agent.ID.make("reviewer"),
                call: { type: "tool-call", id: `read-${path}`, name: "read", input: { path } },
              })
              expect(read.status).toBe(status)
              if (status === "error") expect(read.error?.message).toContain("Permission denied: read")
            }
          }).pipe(Effect.orDie),
        )).status,
      ).toBe("completed")
      expect(progress).toBe(1)
      expect(admission).toBe(1)
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing child owner")
      expect(receipt.binding.child?.permissions).toEqual(ordered)
      expect((yield* fixture.sessions.get(fixture.parent.id)).permissions).toEqual(fixture.parent.permissions)
      yield* trackedSettled(fixture.subagents, receipt.reference)
    }),
  )

  trackedIt.live("retains a trailing deny instead of sorting or merging ordered rules", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const permissions = ordered.toReversed()
      yield* fixture.install({ ...fixture.binding("attempt-1"), child: { permissions } })
      expect((yield* fixture.call()).status).toBe("completed")
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing child owner")
      const result = yield* executeTool(fixture.tools, {
        sessionID: receipt.reference.childSessionID,
        ...toolIdentity,
        agent: Agent.ID.make("reviewer"),
        call: { type: "tool-call", id: "read-public", name: "read", input: { path: "public.txt" } },
      })
      expect(result).toMatchObject({ status: "error", error: { message: "Permission denied: read" } })
      expect((yield* fixture.sessions.get(receipt.reference.childSessionID)).permissions).toEqual(permissions)
      yield* trackedSettled(fixture.subagents, receipt.reference)
    }),
  )

  for (const mode of ["omitted", "empty"] as const)
    trackedIt.live(`preserves native inheritance versus explicit no Session rules (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const inherited: Permission.Ruleset = [{ action: "read", resource: "*", effect: "deny" }]
        yield* fixture.sessions.setPermissions({ sessionID: fixture.parent.id, permissions: inherited })
        yield* fixture.install({
          ...fixture.binding("attempt-1"),
          ...(mode === "empty" ? { child: { permissions: [] } } : {}),
        })
        expect((yield* fixture.call()).status).toBe("completed")
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Missing child owner")
        const child = yield* fixture.sessions.get(receipt.reference.childSessionID)
        expect(child.permissions).toEqual(mode === "empty" ? [] : inherited)
        const native = yield* fixture.locations.contextEffect(child.location)
        const permission = Context.get(native, Permission.Service)
        expect(yield* permission.allows({ sessionID: child.id, action: "read", resources: ["private.txt"] })).toBe(
          mode === "empty",
        )
        expect((yield* fixture.sessions.get(fixture.parent.id)).permissions).toEqual(inherited)
        yield* trackedSettled(fixture.subagents, receipt.reference)
      }),
    )

  for (const mode of ["equal", "omitted", "different", "reordered", "empty"] as const)
    trackedIt.live(`checks continuation rules before switching, progress and admission (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const child = yield* fixture.sessions.create({
          parentID: fixture.parent.id,
          agent: Agent.ID.make("build"),
          model: Model.Ref.make({ id: Model.ID.make("before"), providerID: Provider.ID.make("test") }),
          permissions: ordered,
        })
        const native = yield* fixture.locations.contextEffect(child.location)
        const agents = Context.get(native, Agent.Service)
        yield* agents.transform((editor) =>
          editor.update(Agent.ID.make("reviewer"), (agent) => {
            agent.model = Model.Ref.make({ id: Model.ID.make("after"), providerID: Provider.ID.make("test") })
          }),
        )
        const environment = { UNCHANGED: "before" }
        yield* fixture.sessions.environment({ sessionID: child.id, variables: environment })
        const permissions =
          mode === "different"
            ? [...ordered, { action: "read", resource: "*", effect: "allow" } as const]
            : mode === "reordered"
              ? ordered.toReversed()
              : mode === "empty"
                ? []
                : ordered.map((rule) => ({ effect: rule.effect, resource: rule.resource, action: rule.action }))
        yield* fixture.install({
          ...fixture.binding("attempt-1"),
          ...(mode === "omitted" ? {} : { child: { permissions } }),
        })
        let progress = 0
        let admissions = 0
        yield* fixture.hooks.register("session", "prompt", () =>
          Effect.sync(() => {
            admissions++
          }),
        )
        const result = yield* fixture.call("call-tracked", { sessionID: child.id }, () =>
          Effect.sync(() => {
            progress++
          }),
        )
        const llm = yield* TestLLM.Test
        const updated = yield* fixture.sessions.get(child.id)
        expect(updated.permissions).toEqual(ordered)
        expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual(environment)
        if (mode === "equal" || mode === "omitted") {
          expect(result.status).toBe("completed")
          expect(updated.agent).toBe(Agent.ID.make("reviewer"))
          expect(updated.model?.id).toBe(Model.ID.make("after"))
          expect(progress).toBe(1)
          expect(admissions).toBe(1)
          const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
          if (receipt.state === "unknown") return yield* Effect.die("Missing continuation owner")
          yield* trackedSettled(fixture.subagents, receipt.reference)
          return
        }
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
        expect(yield* fixture.subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
        yield* fixture.install({ ...fixture.binding("recovery"), child: { permissions: ordered } })
        expect((yield* fixture.call("call-recovery", { sessionID: child.id })).status).toBe("completed")
        const recovered = yield* fixture.subagents.reconcile(fixture.correlation("recovery", "call-recovery"))
        if (recovered.state === "unknown") return yield* Effect.die("Missing recovery owner")
        yield* trackedSettled(fixture.subagents, recovered.reference)
      }),
    )

  trackedIt.live("explicit empty continuation does not match absent Session rules", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const parent = yield* fixture.sessions.create({ location: fixture.parent.location })
      const existing = yield* fixture.sessions.create({ parentID: parent.id })
      expect(existing.permissions).toBeUndefined()
      yield* fixture.sessions.userPrompt({ sessionID: parent.id, text: "new direct", resume: false })
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      yield* SessionInbox.promote(database.db, bus, parent.id, "input")
      const delivery = yield* fixture.sessions.delivery(parent.id)
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        delivery: { epoch: delivery.epoch, generation: delivery.generation },
        child: { permissions: [] },
      })
      const result = yield* executeTool(fixture.tools, {
        sessionID: parent.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-empty",
          name: "ce_task",
          input: { agent: "reviewer", description: "empty", prompt: "continue", sessionID: existing.id },
        },
      })
      expect(result).toMatchObject({
        status: "error",
        error: { message: "Subagent child permissions do not match the existing session" },
      })
      expect(yield* fixture.sessions.get(existing.id)).toEqual(existing)
      expect(yield* fixture.sessions.inbox(existing.id)).toEqual([])
    }),
  )

  for (const mode of ["mismatch", "matching"] as const)
    trackedIt.live(`uses child rules reloaded after awaited parent approval (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const child = yield* fixture.sessions.create({ parentID: fixture.parent.id, permissions: ordered })
        const changed: Permission.Ruleset = [...ordered, { action: "read", resource: "*", effect: "allow" }]
        yield* fixture.install({
          ...fixture.binding("attempt-1"),
          child: { permissions: mode === "matching" ? changed : ordered },
        })
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const hook = yield* fixture.hooks.register("permission", "evaluate", () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        const running = yield* fixture
          .call("call-tracked", { sessionID: child.id })
          .pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(entered)
        yield* fixture.sessions.setPermissions({ sessionID: child.id, permissions: changed })
        const before = yield* fixture.sessions.get(child.id)
        yield* hook.dispose
        yield* Deferred.succeed(release, undefined)
        const result = yield* Fiber.join(running)
        expect(result.status).toBe(mode === "matching" ? "completed" : "error")
        if (mode === "mismatch") {
          expect(result.error?.message).toBe("Subagent child permissions do not match the existing session")
          expect(yield* fixture.sessions.get(child.id)).toEqual(before)
          expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
          const llm = yield* TestLLM.Test
          expect(yield* llm.requests()).toEqual([])
        }
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (mode === "mismatch") {
          expect(receipt).toEqual({ state: "unknown" })
          return
        }
        if (receipt.state === "unknown") return yield* Effect.die("Missing dispatch owner")
        yield* trackedSettled(fixture.subagents, receipt.reference)
      }),
    )

  for (const mode of ["parent-deny", "primary", "unknown"] as const)
    trackedIt.live(`trusted widening cannot bypass native leaf checks through a CE alias (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        yield* fixture.install({
          ...fixture.binding("attempt-1"),
          child: { permissions: [{ action: "*", resource: "*", effect: "allow" }] },
        })
        if (mode === "parent-deny")
          yield* fixture.sessions.setPermissions({
            sessionID: fixture.parent.id,
            permissions: [
              { action: "ce_task", resource: "*", effect: "allow" },
              { action: "subagent", resource: "*", effect: "deny" },
            ],
          })
        if (mode === "primary") {
          const native = yield* fixture.locations.contextEffect(fixture.parent.location)
          const agents = Context.get(native, Agent.Service)
          yield* agents.transform((editor) =>
            editor.update(Agent.ID.make("reviewer"), (agent) => {
              agent.mode = "primary"
            }),
          )
        }
        let progress = 0
        const result = yield* fixture.call("call-tracked", mode === "unknown" ? { agent: "not-an-agent" } : {}, () =>
          Effect.sync(() => {
            progress++
          }),
        )
        expect(result.status).toBe("error")
        expect(result.error?.message).toContain(
          mode === "parent-deny"
            ? "Permission denied: subagent"
            : mode === "primary"
              ? "cannot run as a subagent"
              : "Unknown agent",
        )
        expect(progress).toBe(0)
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
    )

  trackedIt.live("keeps native external-directory authorization in the child read leaf", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(`${outside.path}/private.txt`, "outside fixture"))
      yield* fixture.install({ ...fixture.binding("attempt-1"), child: { permissions: ordered } })
      expect((yield* fixture.call()).status).toBe("completed")
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing child owner")
      const result = yield* executeTool(fixture.tools, {
        sessionID: receipt.reference.childSessionID,
        ...toolIdentity,
        agent: Agent.ID.make("reviewer"),
        call: { type: "tool-call", id: "read-outside", name: "read", input: { path: `${outside.path}/private.txt` } },
      })
      expect(result).toMatchObject({ status: "error", error: { message: "Permission denied: external_directory" } })
      yield* trackedSettled(fixture.subagents, receipt.reference)
    }),
  )

  trackedIt.live("trusted allow rules do not bypass the native depth limit through a CE alias", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const first = yield* fixture.sessions.create({ parentID: fixture.parent.id })
      const second = yield* fixture.sessions.create({ parentID: first.id })
      const deep = yield* fixture.sessions.create({ parentID: second.id })
      yield* fixture.sessions.prompt({ sessionID: deep.id, text: "deep input", resume: false })
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      yield* SessionInbox.promote(database.db, bus, deep.id, "input")
      const delivery = yield* fixture.sessions.delivery(deep.id)
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        delivery: { epoch: delivery.epoch, generation: delivery.generation },
        child: { permissions: [{ action: "*", resource: "*", effect: "allow" }] },
      })
      const result = yield* executeTool(fixture.tools, {
        sessionID: deep.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-deep",
          name: "ce_task",
          input: { agent: "reviewer", description: "too deep", prompt: "never admitted" },
        },
      })
      expect(result).toMatchObject({
        status: "error",
        error: { message: expect.stringContaining("Subagent depth limit reached (3)") },
      })
      expect((yield* fixture.sessions.list({ parentID: deep.id })).data).toEqual([])
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

  trackedIt.live("detaches trusted rules before permission waits and ignores model-supplied binding fields", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const permissions = ordered.map((rule) => ({ ...rule }))
      yield* fixture.install({ ...fixture.binding("attempt-1"), child: { permissions } })
      yield* fixture.hooks.register("permission", "evaluate", () =>
        Effect.sync(() => {
          permissions.splice(0, permissions.length, { action: "*", resource: "*", effect: "allow" })
        }),
      )
      const widening = { permissions: [], child: { permissions: [] }, binding: { child: { permissions: [] } } }
      expect((yield* fixture.call("call-tracked", widening)).status).toBe("completed")
      expect(SubagentTool.Input.fields).not.toHaveProperty("permissions")
      expect(SubagentTool.Input.fields).not.toHaveProperty("child")
      expect(SubagentTool.Input.fields).not.toHaveProperty("binding")
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing detached owner")
      expect((yield* fixture.sessions.get(receipt.reference.childSessionID)).permissions).toEqual(ordered)
      expect(receipt.binding.child?.permissions).toEqual(ordered)
      Object.assign(receipt.binding.child?.permissions?.[0] ?? {}, { effect: "allow" })
      expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
        binding: { child: { permissions: ordered } },
      })
      yield* trackedSettled(fixture.subagents, receipt.reference)
    }),
  )

  for (const [label, permissions] of [
    ["non-array", {}],
    ["null", null],
    ["not-rule", ["allow"]],
    ["action", [{ action: 1, resource: "*", effect: "allow" }]],
    ["resource", [{ action: "read", resource: 1, effect: "allow" }]],
    ["effect", [{ action: "read", resource: "*", effect: "invalid" }]],
    ["v1", [{ permission: "read", pattern: "*", action: "deny" }]],
    ["excess", [{ action: "read", resource: "*", effect: "allow", injected: true }]],
  ] as const)
    trackedIt.live(`rejects malformed host rules once before native side effects (${label})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const malformed = { ...fixture.binding("attempt-1"), child: { permissions } }
        yield* fixture.install(malformed as unknown as SubagentJob.Binding)
        let progress = 0
        expect(
          (yield* fixture.call("call-tracked", {}, () =>
            Effect.sync(() => {
              progress++
            }),
          )).status,
        ).toBe("error")
        expect(fixture.correlations).toHaveLength(1)
        expect(progress).toBe(0)
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        expect(yield* fixture.subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
    )
})
