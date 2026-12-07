import { describe, expect } from "bun:test"
import { Context, Deferred, Effect, Exit, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Bus } from "@opencode/core/bus"
import { Form } from "@opencode/core/form"
import { Permission } from "@opencode/core/permission"
import { SessionExecution } from "@opencode/core/session/execution"
import { QuestionTool } from "@opencode/core/tool/plugin/question"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Job } from "@opencode/core/job"
import { Session } from "@opencode/core/session"
import { TestLLM } from "@opencode/ai/testing"
import { Tool } from "@opencode/core/tool"
import { trackedIt, trackedFixture, trackedSettled } from "./fixture/subagent"
import { registerToolPlugin } from "./lib/tool"

describe("canonical native tracked subagent", () => {
  for (const interaction of ["question", "permission"] as const)
    trackedIt.effect(`keeps a native child waiting through two hours of inactivity sweeps (${interaction})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const native = yield* fixture.locations.contextEffect(fixture.parent.location)
        const forms = Context.get(native, Form.Service)
        const permissions = Context.get(native, Permission.Service)
        yield* registerToolPlugin(QuestionTool.Plugin).pipe(
          Effect.provide(fixture.locations.get(fixture.parent.location)),
        )
        yield* fixture.sessions.setPermissions({
          sessionID: fixture.parent.id,
          permissions: [
            { action: "*", resource: "*", effect: "allow" },
            ...(interaction === "permission" ? [{ action: "question", resource: "*", effect: "ask" } as const] : []),
          ],
        })
        const asked = yield* Deferred.make<void>()
        const formCreated = yield* Deferred.make<void>()
        const bus = yield* Bus.Service
        const unsubscribe = yield* bus.listen((event) =>
          Effect.gen(function* () {
            if (event.type === "form.created") yield* Deferred.succeed(formCreated, undefined)
            if (event.type === (interaction === "question" ? "form.created" : "permission.asked"))
              yield* Deferred.succeed(asked, undefined)
          }),
        )
        yield* Effect.addFinalizer(() => unsubscribe)
        yield* fixture.install(fixture.binding("attempt-1"))
        const llm = yield* TestLLM.Test
        yield* llm.push(
          TestLLM.toolCall("waiting-question", "question", {
            questions: [
              { question: "Continue?", header: "Continue", options: [{ label: "Yes", description: "Continue" }] },
            ],
          }),
          TestLLM.text("child completed after answer", "answered"),
        )
        expect((yield* fixture.call()).status).toBe("completed")
        yield* Deferred.await(asked)
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Missing waiting child")
        const executions = yield* SessionExecution.Service
        yield* TestClock.adjust("1 minute")
        yield* TestClock.adjust("2 hours")
        expect(yield* fixture.locations.has(fixture.parent.location)).toBe(true)
        expect(yield* executions.isActive(receipt.reference.childSessionID)).toBe(true)
        expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({ state: "unsettled" })
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        expect(yield* llm.requests()).toHaveLength(1)
        if (interaction === "permission") {
          const pending = yield* permissions.forSession(receipt.reference.childSessionID)
          expect(pending).toHaveLength(1)
          yield* permissions.reply({ requestID: pending[0].id, reply: "once" })
        }
        yield* Deferred.await(formCreated)
        const pending = yield* forms.list({ sessionID: receipt.reference.childSessionID })
        expect(pending).toHaveLength(1)
        yield* forms.reply({ id: pending[0].id, answer: { q0: "Yes" } })
        yield* executions.awaitIdle(receipt.reference.childSessionID)
        expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
          state: "settled",
          info: { status: "completed" },
        })
        expect(yield* llm.requests()).toHaveLength(2)
      }),
    )

  trackedIt.live("refuses duplicate requests and invocations while native permission is still in flight", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const hook = yield* fixture.hooks.register("permission", "evaluate", () =>
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      const first = yield* fixture.call().pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      expect((yield* fixture.call("call-other")).status).toBe("error")
      yield* fixture.install(fixture.binding("attempt-2"))
      expect((yield* fixture.call()).status).toBe("error")
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
      yield* hook.dispose
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(first)).status).toBe("completed")
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing first admission")
      yield* trackedSettled(fixture.subagents, receipt.reference)
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
    }),
  )

  trackedIt.live("exposes read-only exact correlation without creating native work", () =>
    Effect.gen(function* () {
      const subagents = yield* SubagentJob.Service
      expect(
        yield* subagents.reconcile({
          parentSessionID: Session.ID.make("ses_unknown"),
          messageID: Schema.decodeUnknownSync(SubagentJob.Correlation.fields.messageID)("msg_unknown"),
          toolCallID: Tool.CallID.make("call_unknown"),
          requestID: "unknown",
        }),
      ).toEqual({ state: "unknown" })
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

  trackedIt.live("admits one exact child/input and awaits progress before returning its background handle", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const binding = { ...fixture.binding("attempt-1"), request: { requested: "not evidence" } }
      yield* fixture.install(binding)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const progress: Tool.Metadata[] = []
      const call = yield* fixture
        .call("call-tracked", {}, (value) =>
          Effect.sync(() => progress.push(value)).pipe(
            Effect.andThen(Deferred.succeed(entered, undefined)),
            Effect.andThen(Deferred.await(release)),
          ),
        )
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      expect(call.pollUnsafe()).toBeUndefined()
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing correlated native Job")
      expect(receipt.state).toBe("unsettled")
      expect(yield* fixture.sessions.inbox(receipt.reference.childSessionID)).toEqual([])
      binding.request.requested = "mutated"
      expect(receipt.binding.request).toEqual({ requested: "not evidence" })
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(call)).toMatchObject({
        status: "completed",
        output: { status: "running", sessionID: receipt.reference.childSessionID },
      })
      expect(progress).toEqual([{ sessionID: receipt.reference.childSessionID, status: "running" }])
      yield* trackedSettled(fixture.subagents, receipt.reference)
      expect(
        (yield* fixture.sessions.context(receipt.reference.childSessionID)).filter((item) => item.type === "user"),
      ).toMatchObject([
        { id: receipt.reference.inputMessageID, text: "You are a subagent spawned by another session.\nchild input" },
      ])
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
      expect((yield* fixture.call()).status).toBe("error")
      expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "retired" })
      expect((yield* fixture.call()).status).toBe("error")
    }),
  )

  trackedIt.live("rejects raw, copied canonical context and unrelated executors before binding or native work", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const registration = yield* fixture.install(fixture.binding("attempt-1"))
      expect(Exit.isFailure(yield* registration.execute({}, fixture.rawContext).pipe(Effect.exit))).toBe(true)
      yield* fixture.tools.transform((editor) =>
        editor.update("ce_task", (tool) => {
          const execute = tool.execute
          tool.execute = (input, context) => execute(input, { ...context })
        }),
      )
      expect((yield* fixture.call()).status).toBe("error")
      let foreign = 0
      const execute = fixture.subagents.track(
        () =>
          Effect.sync(() => {
            foreign++
            return { content: "foreign" }
          }),
        () =>
          Effect.sync(() => {
            foreign++
            return fixture.binding("foreign")
          }),
      )
      yield* fixture.tools.transform((editor) =>
        editor.add({
          name: "ce_task",
          options: { codemode: false },
          description: "not a native leaf",
          input: Schema.Struct({}),
          execute,
        }),
      )
      expect((yield* fixture.call()).status).toBe("error")
      expect(foreign).toBe(0)
      expect(fixture.correlations).toEqual([])
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
    }),
  )

  for (const kind of ["stale", "malformed", "unsupported", "capacity"] as const)
    trackedIt.live(`refuses ${kind} tracking before child effects/admission`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const original = fixture.binding("attempt-1")
        const binding = {
          ...original,
          ...(kind === "stale"
            ? { delivery: { ...original.delivery, generation: original.delivery.generation + 1 } }
            : {}),
          ...(kind === "malformed" ? { requestID: "" } : {}),
          ...(kind === "unsupported" ? { child: { permissions: [], scratch: { directory: "/not-implemented" } } } : {}),
        }
        yield* fixture.install(binding)
        const jobs = yield* Job.Service
        if (kind === "capacity")
          yield* Effect.forEach(Array.from({ length: Job.TRACKED_LIMIT }), (_, i) =>
            jobs.startTracked({ id: `capacity-${i}`, type: "test", run: Effect.succeed("") }),
          )
        expect((yield* fixture.call()).status).toBe("error")
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        expect(yield* jobs.pendingBackground).toEqual([])
        expect(yield* fixture.subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      }),
    )

  for (const invalidation of ["lifetime", "direct", "synthetic"] as const)
    trackedIt.live(`rechecks binding after awaited native permission (${invalidation})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const binding = {
          ...fixture.binding("attempt-1"),
          direct: { epoch: fixture.delivery.epoch, generation: fixture.delivery.direct.generation },
        }
        const registration = yield* fixture.install(binding)
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const hook = yield* fixture.hooks.register("permission", "evaluate", () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        const running = yield* fixture.call().pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(entered)
        if (invalidation === "lifetime") yield* registration.dispose
        if (invalidation === "direct") {
          yield* fixture.sessions.userPrompt({ sessionID: fixture.parent.id, text: "new direct", resume: false })
          yield* fixture.promote()
        }
        if (invalidation === "synthetic") {
          yield* fixture.sessions.synthetic({ sessionID: fixture.parent.id, text: "internal notice", resume: false })
          yield* fixture.promote()
        }
        yield* Deferred.succeed(release, undefined)
        yield* hook.dispose
        expect((yield* Fiber.join(running)).status).toBe(invalidation === "synthetic" ? "completed" : "error")
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(
          invalidation === "synthetic" ? 1 : 0,
        )
      }),
    )

  trackedIt.live("refuses competing same-Session continuation without admitting another input", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      yield* fixture.call()
      yield* gate.started
      const first = yield* fixture.subagents.reconcile(fixture.correlation())
      if (first.state === "unknown") return yield* Effect.die("Missing native owner")
      yield* fixture.install(fixture.binding("attempt-2"))
      expect((yield* fixture.call("call-competing", { sessionID: first.reference.childSessionID })).status).toBe(
        "error",
      )
      expect(
        (yield* fixture.sessions.context(first.reference.childSessionID)).filter((item) => item.type === "user"),
      ).toHaveLength(1)
      expect(yield* llm.requests()).toHaveLength(1)
      yield* gate.release
      yield* trackedSettled(fixture.subagents, first.reference)
      expect((yield* fixture.call("call-successor", { sessionID: first.reference.childSessionID })).status).toBe(
        "completed",
      )
      const successor = yield* fixture.subagents.reconcile(fixture.correlation("attempt-2", "call-successor"))
      if (successor.state === "unknown") return yield* Effect.die("Missing successor")
      expect(successor.jobGeneration).not.toBe(first.jobGeneration)
      expect(successor.drainGeneration).not.toBe(first.drainGeneration)
      expect(yield* fixture.subagents.retire(first.reference)).toEqual({ state: "retired" })
      yield* trackedSettled(fixture.subagents, successor.reference)
    }),
  )
})
