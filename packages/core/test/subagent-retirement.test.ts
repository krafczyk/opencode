import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { TestLLM } from "@opencode/ai/testing"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionEnvironment } from "@opencode/core/session/environment"
import { SessionRestart } from "@opencode/core/session/execution/restart"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionStore } from "@opencode/core/session/store"
import { SessionInboxTable } from "@opencode/core/session/sql"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Tool } from "@opencode/core/tool"
import { Global } from "@opencode/util/global"
import { trackedFixture, trackedIt, trackedLayer, trackedSettled } from "./fixture/subagent"

describe("exact native subagent retirement", () => {
  trackedIt.live("explicit tracked cancellation preserves pending input without granting it a restart wake", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      yield* fixture.call()
      yield* gate.started
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing cancellation receipt")
      yield* fixture.sessions.prompt({
        sessionID: receipt.reference.childSessionID,
        text: "pending steer must not restart",
      })
      const database = yield* Database.Service
      const pending = () =>
        database.db
          .select()
          .from(SessionInboxTable)
          .where(eq(SessionInboxTable.session_id, receipt.reference.childSessionID))
          .all()
      expect(yield* pending()).toMatchObject([{ wake_on_restart: false }])
      const jobs = yield* Job.Service
      yield* jobs.cancel(receipt.reference.childSessionID)
      const executions = yield* SessionExecution.Service
      yield* executions.awaitIdle(receipt.reference.childSessionID)
      expect(yield* pending()).toMatchObject([{ wake_on_restart: false }])
      expect(yield* fixture.sessions.inbox(receipt.reference.childSessionID)).toHaveLength(1)
      yield* trackedSettled(fixture.subagents, receipt.reference)
    }),
  )

  trackedIt.live("native host shutdown preserves recovery but never recreates exact tracking authority", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const global = yield* Global.Service
      const host = trackedLayer([
        Database.node.replace(Layer.succeed(Database.Service, database)),
        Global.node.replace(Layer.succeed(Global.Service, global)),
      ])
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
      const context = yield* Layer.buildWithScope(host.pipe(Layer.fresh), scope)
      const fixture = yield* trackedFixture.pipe(Effect.provide(context))
      yield* fixture.install(fixture.binding("attempt-1"))
      const llm = Context.get(context, TestLLM.Test)
      const gate = yield* llm.gate()
      yield* fixture.call()
      yield* gate.started
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing shutdown receipt")
      yield* Scope.close(scope, Exit.void)
      expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({ state: "unsettled" })
      const store = Context.get(context, SessionStore.Service)
      expect(yield* store.listSuspended()).toContain(receipt.reference.childSessionID)
      const jobs = Context.get(context, Job.Service)
      expect(yield* jobs.pendingBackground).toMatchObject([
        { id: receipt.reference.childSessionID, status: "running", notificationID: receipt.info?.notificationID },
      ])

      const restartedScope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(restartedScope, Exit.void))
      const restarted = yield* Layer.buildWithScope(host.pipe(Layer.fresh), restartedScope)
      const subagents = Context.get(restarted, SubagentJob.Service)
      expect(yield* subagents.observe(receipt.reference)).toEqual({ state: "unknown" })
      expect(yield* subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      yield* Context.get(restarted, SessionRestart.Service).resumeSuspendedSessions
      const executions = Context.get(restarted, SessionExecution.Service)
      yield* executions.awaitIdle(receipt.reference.childSessionID)
      yield* executions.awaitIdle(fixture.parent.id)
      const sessions = Context.get(restarted, Session.Service)
      expect(
        (yield* sessions.context(receipt.reference.childSessionID)).filter((message) => message.type === "user"),
      ).toMatchObject([{ id: receipt.reference.inputMessageID }])
      expect(
        (yield* sessions.context(fixture.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toHaveLength(1)
      expect(yield* Context.get(restarted, Job.Service).pendingBackground).toEqual([])
      expect(yield* store.listSuspended()).toEqual([])
      expect(yield* subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
    }),
  )

  trackedIt.live("preserves a progress defect without leaving an unadmitted child restart claim", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      const started = yield* Deferred.make<void>()
      const bus = yield* Bus.Service
      const unsubscribe = yield* bus.listen((event) =>
        event.type === SessionEvent.Execution.Started.type ? Deferred.succeed(started, undefined) : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const error = new Tool.Error({ message: "Progress refused before prompt admission" })
      const result = yield* fixture
        .call("call-tracked", {}, () => Deferred.await(started).pipe(Effect.andThen(Effect.die(error))))
        .pipe(Effect.exit)
      expect(Exit.isFailure(result)).toBe(true)
      if (Exit.isFailure(result)) expect(Cause.squash(result.cause)).toBe(error)
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing failed native admission")
      const executions = yield* SessionExecution.Service
      yield* executions.awaitIdle(receipt.reference.childSessionID)
      yield* executions.awaitIdle(fixture.parent.id)
      expect(
        (yield* fixture.sessions.context(receipt.reference.childSessionID)).filter(
          (message) => message.type === "user",
        ),
      ).toEqual([])
      const store = yield* SessionStore.Service
      expect(yield* store.listSuspended()).toEqual([])
    }),
  )

  trackedIt.live(
    "reconciles lost response across transform disposal without work or notification/history dependence",
    () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const registration = yield* fixture.install(fixture.binding("attempt-1"))
        const llm = yield* TestLLM.Test
        const gate = yield* llm.gate()
        yield* fixture.tools.transform((editor) =>
          editor.update("ce_task", (tool) => {
            const execute = tool.execute
            tool.execute = (input, context) =>
              execute(input, context).pipe(Effect.andThen(Effect.die("lost dispatch response")))
          }),
        )
        expect(Exit.isFailure(yield* fixture.call().pipe(Effect.exit))).toBe(true)
        yield* gate.started
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Lost-response native correlation missing")
        yield* registration.dispose
        const requests = (yield* llm.requests()).length
        for (const wrong of [
          { ...receipt.reference, id: "wrong" },
          { ...receipt.reference, childSessionID: Session.ID.make("ses_wrong") },
          { ...receipt.reference, requestID: "wrong" },
        ]) {
          expect(yield* fixture.subagents.observe(wrong)).toEqual({ state: "unknown" })
          expect(yield* fixture.subagents.retire(wrong)).toEqual({ state: "unknown" })
        }
        expect(yield* fixture.subagents.reconcile({ ...fixture.correlation(), requestID: "wrong" })).toEqual({
          state: "unknown",
        })
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        expect(yield* llm.requests()).toHaveLength(requests)
        yield* gate.release
        const settled = yield* trackedSettled(fixture.subagents, receipt.reference)
        const jobs = yield* Job.Service
        if (receipt.info?.notificationID) yield* jobs.completeBackground(receipt.info.notificationID)
        expect(yield* fixture.subagents.observe(receipt.reference)).toEqual(settled)
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "retired" })
        expect(yield* fixture.subagents.observe(receipt.reference)).toEqual({ state: "unknown" })
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unknown" })
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
      }),
  )

  for (const mode of ["complete", "cancel", "parent-cancel", "delete", "failure"] as const)
    trackedIt.live(`withholds settlement through actual child resource closure (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        yield* fixture.install(fixture.binding("attempt-1"))
        const entered = yield* Deferred.make<void>()
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const failed = mode === "failure"
        const resources = yield* Job.Service
        yield* fixture.tools.transform((editor) =>
          editor.add({
            name: "held_resource",
            description: "Native execution resource",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_, context) =>
              Effect.gen(function* () {
                yield* resources.start({
                  id: `${context.sessionID}-resource`,
                  type: "test",
                  metadata: { sessionID: context.sessionID },
                  run: Effect.gen(function* () {
                    yield* Effect.addFinalizer(() =>
                      Deferred.succeed(closing, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.andThen(failed ? Effect.die("native closure failed") : Effect.void),
                      ),
                    )
                    yield* Deferred.succeed(entered, undefined)
                    return "native output"
                  }),
                })
                return { content: "resource retained" }
              }),
          }),
        )
        const llm = yield* TestLLM.Test
        yield* llm.push(
          TestLLM.toolCall("held", "held_resource", {}),
          TestLLM.text("final answer before closure", "final"),
        )
        yield* fixture.call()
        yield* Deferred.await(entered)
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Native receipt missing")
        yield* fixture.sessions.context(receipt.reference.childSessionID).pipe(
          Effect.repeat({
            until: (messages) =>
              messages.some(
                (message) =>
                  message.type === "assistant" &&
                  message.time.completed !== undefined &&
                  message.content.some((part) => part.type === "text" && part.text === "final answer before closure"),
              ),
          }),
          Effect.timeout("2 seconds"),
        )
        const jobs = yield* Job.Service
        const cancellation =
          mode === "cancel"
            ? yield* jobs
                .cancel(receipt.reference.childSessionID)
                .pipe(Effect.asVoid, Effect.forkChild({ startImmediately: true }))
            : mode === "parent-cancel"
              ? yield* jobs
                  .cancelSession(fixture.parent.id)
                  .pipe(Effect.asVoid, Effect.forkChild({ startImmediately: true }))
              : mode === "delete"
                ? yield* fixture.sessions.remove(fixture.parent.id).pipe(Effect.forkChild({ startImmediately: true }))
                : undefined
        yield* Deferred.await(closing)
        if (cancellation) expect(cancellation.pollUnsafe()).toBeUndefined()
        expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({ state: "unsettled" })
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        const before = (yield* llm.requests()).length
        yield* Deferred.succeed(release, undefined)
        if (cancellation) yield* Fiber.join(cancellation)
        if (failed) {
          const executions = yield* SessionExecution.Service
          yield* executions.awaitIdle(receipt.reference.childSessionID)
          expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({ state: "unsettled" })
          expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
          expect(yield* llm.requests()).toHaveLength(before)
          return
        }
        yield* trackedSettled(fixture.subagents, receipt.reference)
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "retired" })
        if (mode === "delete")
          expect((yield* fixture.sessions.get(fixture.parent.id).pipe(Effect.exit))._tag).toBe("Failure")
      }),
    )

  trackedIt.live("requires exact Job admission-finalizer closure even after child execution is idle", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* fixture.hooks.register("session", "prompt", () =>
        Effect.gen(function* () {
          const scope = yield* Effect.serviceOption(Scope.Scope)
          if (scope._tag === "None") return yield* Effect.die("Native Job Scope missing")
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
          ).pipe(Scope.provide(scope.value))
        }),
      )
      yield* fixture.call()
      yield* Deferred.await(closing)
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Native receipt missing")
      expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
        state: "unsettled",
        info: { status: "completed" },
      })
      const executions = yield* SessionExecution.Service
      expect(yield* executions.isActive(receipt.reference.childSessionID)).toBe(false)
      const jobs = yield* Job.Service
      if (receipt.info?.notificationID) yield* jobs.completeBackground(receipt.info.notificationID)
      expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
      yield* Deferred.succeed(release, undefined)
      yield* trackedSettled(fixture.subagents, receipt.reference)
    }),
  )

  for (const mode of ["complete", "cancel"] as const)
    trackedIt.live(`tracks ordinary native descendant closure after the root's final answer (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        yield* fixture.install(fixture.binding("attempt-1"))
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const inherited = yield* Deferred.make<NativeResources.Owner>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const resources = yield* Job.Service
        yield* fixture.tools.transform((editor) => {
          editor.add({
            name: "descendant_resource",
            description: "Descendant native resource",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_, context) =>
              Effect.gen(function* () {
                const owner = yield* Effect.serviceOption(NativeResources.Service)
                if (owner._tag === "None") return yield* Effect.die("Missing inherited native owner")
                yield* Deferred.succeed(inherited, owner.value)
                yield* resources.start({
                  id: `${context.sessionID}-resource`,
                  type: "test",
                  run: Effect.addFinalizer(() =>
                    Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release))),
                  ).pipe(Effect.as("native descendant output")),
                })
                if (mode === "cancel") yield* Deferred.await(release)
                return { content: "descendant retained" }
              }),
          })
          editor.add({
            name: "spawn_descendant",
            description: "Use native background subagent",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_, context) =>
              Effect.gen(function* () {
                const result = yield* context.tool.call("subagent", {
                  agent: "reviewer",
                  description: "descendant",
                  prompt: "native descendant input",
                })
                const child = Schema.decodeUnknownSync(Schema.Struct({ sessionID: Session.ID }))(result.output)
                yield* Deferred.await(closing)
                if (mode === "complete")
                  yield* fixture.sessions.context(child.sessionID).pipe(
                    Effect.repeat({
                      until: (messages) =>
                        messages.some(
                          (message) =>
                            message.type === "assistant" &&
                            message.time.completed !== undefined &&
                            message.content.some((part) => part.type === "text" && part.text === "descendant final"),
                        ),
                    }),
                    Effect.timeout("2 seconds"),
                  )
                return { content: "native descendant working" }
              }).pipe(Effect.mapError((error) => new Tool.Error({ message: "Descendant fixture failed", error }))),
          })
        })
        const llm = yield* TestLLM.Test
        yield* llm.push(
          TestLLM.toolCall("spawn", "spawn_descendant", {}),
          TestLLM.toolCall("held-descendant", "descendant_resource", {}),
          ...(mode === "complete"
            ? [
                TestLLM.text("descendant final", "descendant-final"),
                TestLLM.text("root final while descendant closing", "root-final"),
              ]
            : [
                TestLLM.text("root final while descendant closing", "root-final"),
                TestLLM.text("descendant final", "descendant-final"),
              ]),
        )
        yield* fixture.call()
        yield* Deferred.await(closing)
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Native root receipt missing")
        yield* fixture.sessions.context(receipt.reference.childSessionID).pipe(
          Effect.repeat({
            until: (messages) =>
              messages.some(
                (message) =>
                  message.type === "assistant" &&
                  message.time.completed !== undefined &&
                  message.content.some(
                    (part) => part.type === "text" && part.text === "root final while descendant closing",
                  ),
              ),
          }),
          Effect.timeout("2 seconds"),
        )
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        const descendants = (yield* fixture.sessions.list({ parentID: receipt.reference.childSessionID })).data
        expect(descendants).toHaveLength(1)
        expect(yield* llm.requests()).toHaveLength(mode === "complete" ? 4 : 3)
        const executions = yield* SessionExecution.Service
        const cancellation =
          mode === "cancel"
            ? yield* resources
                .cancel(receipt.reference.childSessionID)
                .pipe(Effect.forkChild({ startImmediately: true }))
            : undefined
        if (cancellation) {
          const owner = yield* Deferred.await(inherited)
          yield* Effect.sync(owner.stopped).pipe(
            Effect.repeat({ until: (stopped) => stopped }),
            Effect.timeout("2 seconds"),
          )
          expect(cancellation.pollUnsafe()).toBeUndefined()
          expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        }
        yield* Deferred.succeed(release, undefined)
        if (cancellation) yield* Fiber.join(cancellation)
        yield* trackedSettled(fixture.subagents, receipt.reference)
        yield* executions.awaitIdle(receipt.reference.childSessionID)
        yield* executions.awaitIdle(fixture.parent.id)
        if (cancellation) {
          expect(yield* fixture.sessions.inbox(receipt.reference.childSessionID)).toMatchObject([
            {
              type: "synthetic",
              payload: { metadata: { source: "subagent", childID: descendants[0].id, state: "completed" } },
            },
          ])
          expect(
            (yield* fixture.sessions.context(receipt.reference.childSessionID)).filter(
              (message) => message.type === "assistant",
            ),
          ).toHaveLength(2)
          yield* fixture.sessions.userPrompt({
            sessionID: receipt.reference.childSessionID,
            text: "new direct input after cancellation",
          })
          yield* executions.awaitIdle(receipt.reference.childSessionID)
          yield* executions.awaitIdle(fixture.parent.id)
          expect(yield* fixture.sessions.inbox(receipt.reference.childSessionID)).toEqual([])
          expect(
            (yield* fixture.sessions.context(receipt.reference.childSessionID)).filter(
              (message) => message.type === "user",
            ),
          ).toMatchObject([{ id: receipt.reference.inputMessageID }, { text: "new direct input after cancellation" }])
        }
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "retired" })
      }),
    )

  trackedIt.live("recreated host cannot reconstruct consumed authority from native history", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      yield* fixture.call()
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Native receipt missing")
      yield* trackedSettled(fixture.subagents, receipt.reference)
      const jobs = yield* Job.Service
      const executions = yield* SessionExecution.Service
      const kv = yield* KV.Service
      const environments = yield* SessionEnvironment.Service
      const restarted = yield* SubagentJob.Service.pipe(
        Effect.provide(
          SubagentJob.layer.pipe(
            Layer.fresh,
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(Session.Service, fixture.sessions),
                Layer.succeed(Job.Service, jobs),
                Layer.succeed(SessionExecution.Service, executions),
                Layer.succeed(KV.Service, kv),
                Layer.succeed(SessionEnvironment.Service, environments),
              ),
            ),
          ),
        ),
      )
      expect(yield* restarted.observe(receipt.reference)).toEqual({ state: "unknown" })
      expect(yield* restarted.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      const leaf = (yield* fixture.tools.list()).find((tool) => tool.id === "subagent")
      if (!leaf) return yield* Effect.die("Native leaf missing")
      yield* fixture.tools.transform((editor) =>
        editor.add({
          ...leaf,
          name: "ce_task",
          execute: restarted.track(leaf.execute, () => Effect.succeed(fixture.binding("attempt-1"))),
        }),
      )
      expect((yield* fixture.call()).status).toBe("error")
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
    }),
  )
})
