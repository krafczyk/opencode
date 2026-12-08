import { describe, expect } from "bun:test"
import process from "node:process"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Environment } from "@opencode/core/environment/index"
import { Job } from "@opencode/core/job"
import { PersistentPty } from "@opencode/core/persistent-pty"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { SessionEvent } from "@opencode/core/session/event"
import { Global } from "@opencode/util/global"
import { Shell } from "@opencode/core/shell"
import { trackedFixture, trackedLayer, trackedSettled } from "./fixture/subagent"
import { disabledPersistentPtyLayer } from "./fixture/persistent-pty"
import { fakeDaemon } from "./fixture/persistent-pty-daemon"
import { tmpdirScoped } from "./fixture/tmpdir"
import { it, testEffect } from "./lib/effect"
import { executeTool, toolIdentity } from "./lib/tool"

const trackedIt = testEffect(trackedLayer([PersistentPty.node.replace(disabledPersistentPtyLayer)]))

describe("exact native subagent scratch", () => {
  for (const mode of ["drop", "timeout", "interrupt"] as const)
    it.live(`retains scratch after unproven daemon creation (${mode})`, () =>
      Effect.gen(function* () {
        const daemon = yield* fakeDaemon()
        const created = yield* Deferred.make<number>()
        daemon.createResponse.mode = mode === "drop" ? "drop" : "hold"
        daemon.createResponse.created = (id) => Deferred.doneUnsafe(created, Exit.succeed(id))
        const clock = yield* Layer.build(TestClock.layer())
        yield* Effect.gen(function* () {
          const fixture = yield* trackedFixture
          const scratch = yield* tmpdirScoped()
          yield* Effect.promise(() => Bun.write(`${scratch.path}/consumer-owned`, "retain without closure proof"))
          const baseline = { PERSISTENT: "parent", TMPDIR: "/fixture/baseline" }
          yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: baseline })
          const native = yield* fixture.locations.contextEffect(fixture.parent.location)
          const shell = Context.get(native, Shell.Service)
          const started = yield* Deferred.make<{
            fiber: Fiber.Fiber<unknown, unknown>
            owner: NativeResources.Owner
          }>()
          const finished = yield* Deferred.make<void>()
          yield* fixture.tools.transform((editor) =>
            editor.add({
              name: "ambiguous_shell",
              description: "Create a daemon command whose admission reply is lost",
              options: { codemode: false },
              input: Schema.Struct({}),
              execute: (_, context) =>
                Effect.gen(function* () {
                  const owner = yield* Effect.serviceOption(NativeResources.Service)
                  if (owner._tag === "None") return yield* Effect.die("Missing inherited native owner")
                  const fiber = yield* shell
                    .create({ command: "uses scratch", metadata: { sessionID: context.sessionID } })
                    .pipe(Effect.provide(clock), Effect.forkChild({ startImmediately: true }))
                  yield* Deferred.succeed(started, { fiber, owner: owner.value })
                  expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true)
                  yield* Deferred.succeed(finished, undefined)
                  // Like a model-facing tool error, failed creation does not prevent a final assistant.
                  return { content: "command creation failed" }
                }),
            }),
          )
          yield* fixture.install({ ...fixture.binding("attempt-1"), child: { scratch: { directory: scratch.path } } })
          const llm = yield* TestLLM.Test
          yield* llm.push(TestLLM.toolCall("ambiguous-shell", "ambiguous_shell", {}))
          expect((yield* fixture.call()).status).toBe("completed")
          const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
          if (receipt.state === "unknown") return yield* Effect.die("Missing daemon scratch owner")
          const id = yield* Deferred.await(created)
          const creation = yield* Deferred.await(started)
          expect(daemon.requests.find((request) => request.op === "create_pipe")).toMatchObject({
            env: { TMPDIR: scratch.path, TMP: scratch.path, TEMP: scratch.path },
          })
          if (mode === "timeout") yield* TestClock.adjust("5 seconds").pipe(Effect.provide(clock))
          if (mode === "interrupt") yield* Fiber.interrupt(creation.fiber)
          yield* Deferred.await(finished)
          const executions = yield* SessionExecution.Service
          yield* executions.awaitIdle(receipt.reference.childSessionID)
          expect(daemon.processes.find((item) => item.id === id)?.lifecycle.status).toBe("running")
          expect(daemon.ops.filter((op) => op === "create_pipe")).toHaveLength(1)
          expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
            state: "unsettled",
            scratch: { environment: "retained" },
          })
          expect(Exit.isFailure(yield* creation.owner.await.pipe(Effect.exit))).toBe(true)
          expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
          expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toMatchObject({
            TMPDIR: scratch.path,
          })
          expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual(baseline)
          expect(yield* Effect.promise(() => Bun.file(`${scratch.path}/consumer-owned`).text())).toBe(
            "retain without closure proof",
          )
        }).pipe(Effect.provide(trackedLayer([PersistentPty.node.replace(PersistentPty.configured(daemon.options))])))
      }),
    )

  trackedIt.live("acquires temporary keys before progress/admission and restores before successor ownership", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const scratch = yield* tmpdirScoped()
      const baseline = { PERSISTENT: "parent", TMPDIR: "/fixture/base" }
      yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: baseline })
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        child: { permissions: [], scratch: { directory: scratch.path } },
      })
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      expect(
        (yield* fixture.call("call-tracked", {}, (update) =>
          Effect.gen(function* () {
            const childID = SubagentJob.Reference.fields.childSessionID.make(String(update.sessionID))
            expect(yield* fixture.sessions.environment({ sessionID: childID })).toEqual({
              ...baseline,
              TMPDIR: scratch.path,
              TMP: scratch.path,
              TEMP: scratch.path,
            })
            expect(yield* fixture.sessions.inbox(childID)).toEqual([])
          }).pipe(Effect.orDie),
        )).status,
      ).toBe("completed")
      yield* gate.started
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing scratch owner")
      expect(receipt).toMatchObject({ state: "unsettled", scratch: { directory: scratch.path, environment: "active" } })
      expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual(baseline)
      yield* gate.release
      expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
        scratch: { environment: "released" },
      })
      expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toEqual(baseline)
      yield* fixture.install(fixture.binding("successor"))
      expect((yield* fixture.call("call-successor", { sessionID: receipt.reference.childSessionID })).status).toBe(
        "completed",
      )
      const successor = yield* fixture.subagents.reconcile(fixture.correlation("successor", "call-successor"))
      if (successor.state === "unknown") return yield* Effect.die("Missing successor")
      expect(successor).not.toHaveProperty("scratch")
      expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toEqual(baseline)
      yield* trackedSettled(fixture.subagents, successor.reference)
    }),
  )

  for (const mode of ["complete", "failure", "interrupted"] as const)
    trackedIt.live(`retains descendant scratch through a real Shell finalizer (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const scratch = yield* tmpdirScoped()
        yield* Effect.promise(() => Bun.write(`${scratch.path}/consumer-owned`, "keep until proven closed"))
        const baseline = { PERSISTENT: "parent", TMPDIR: "/fixture/parent" }
        yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: baseline })
        const sibling = yield* fixture.sessions.create({ parentID: fixture.parent.id })
        yield* fixture.sessions.environment({ sessionID: sibling.id, variables: { SIBLING: "independent" } })
        const native = yield* fixture.locations.contextEffect(fixture.parent.location)
        const environment = Context.get(native, Environment.Service)
        const shell = Context.get(native, Shell.Service)
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const launched = yield* Deferred.make<{
          id: Parameters<Shell.Interface["get"]>[0]
          manager: Fiber.Fiber<unknown, unknown>
        }>()
        const descendant = yield* Deferred.make<SubagentJob.Reference["childSessionID"]>()
        const manager = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>()
        const independent = yield* Deferred.make<Parameters<Shell.Interface["get"]>[0]>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        const target = {
          ...environment,
          spawner: {
            ...environment.spawner,
            spawn: (command: Parameters<typeof environment.spawner.spawn>[0]) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(manager, yield* Effect.fiber)
                yield* Effect.addFinalizer(() =>
                  Deferred.succeed(closing, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.andThen(mode === "failure" ? Effect.die("scratch Shell closure failed") : Effect.void),
                  ),
                )
                return yield* environment.spawner.spawn(command)
              }),
          },
        }
        yield* fixture.tools.transform((editor) => {
          editor.add({
            name: "descendant_shell",
            description: "Start a real native descendant and its Shell",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_, context) =>
              Effect.gen(function* () {
                expect(yield* fixture.sessions.environment({ sessionID: context.sessionID })).toMatchObject({
                  TMPDIR: scratch.path,
                })
                const result = yield* executeTool(fixture.tools, {
                  sessionID: context.sessionID,
                  ...toolIdentity,
                  agent: Agent.ID.make("reviewer"),
                  call: {
                    type: "tool-call",
                    id: "ordinary-descendant",
                    name: "subagent",
                    input: {
                      agent: "reviewer",
                      description: "scratch descendant",
                      prompt: "ordinary descendant answer",
                    },
                  },
                  progress: (update) =>
                    Effect.gen(function* () {
                      const childID = SubagentJob.Reference.fields.childSessionID.make(String(update.sessionID))
                      yield* Deferred.succeed(descendant, childID)
                      expect(yield* fixture.sessions.environment({ sessionID: childID })).toMatchObject({
                        TMPDIR: scratch.path,
                        TMP: scratch.path,
                        TEMP: scratch.path,
                      })
                    }).pipe(Effect.orDie),
                })
                expect(result.status).toBe("completed")
                return { content: "descendant admitted" }
              }).pipe(Effect.orDie),
          })
          editor.add({
            name: "scratch_shell",
            description: "Run a real Shell in the ordinary descendant's drain",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_, context) =>
              Effect.gen(function* () {
                expect(context.sessionID).toBe(yield* Deferred.await(descendant))
                expect(yield* fixture.sessions.environment({ sessionID: context.sessionID })).toMatchObject({
                  TMPDIR: scratch.path,
                  TEMP: scratch.path,
                })
                const owner = yield* Effect.serviceOption(NativeResources.Service)
                const wait =
                  owner._tag === "None"
                    ? ""
                    : mode === "complete"
                      ? `const watcher=require('fs').watch(${JSON.stringify(scratch.path)},(_,name)=>{if(name==='release-process'){print();watcher.close()}});`
                      : mode === "interrupted"
                        ? `require('fs').watch(${JSON.stringify(scratch.path)},()=>{});`
                        : ""
                const script = `const print=()=>console.log([process.env.TMPDIR,process.env.TMP,process.env.TEMP].join('\\n'));${wait}print()`
                const info = yield* shell.create({
                  command:
                    process.platform === "win32"
                      ? `& '${process.execPath.replaceAll("'", "''")}' -e '${script.replaceAll("'", "''")}'`
                      : `${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)}`,
                  shell: process.platform === "win32" ? "pwsh" : "sh",
                  environment: target,
                  metadata: { sessionID: context.sessionID, background: true },
                })
                yield* Deferred.succeed(launched, { id: info.id, manager: yield* Deferred.await(manager) })
                if (owner._tag === "None") yield* Deferred.succeed(independent, info.id)
                return { content: "descendant Shell started" }
              }).pipe(Effect.orDie),
          })
        })
        const registration = yield* fixture.install({
          ...fixture.binding("attempt-1"),
          child: { scratch: { directory: scratch.path } },
        })
        const llm = yield* TestLLM.Test
        yield* llm.push(TestLLM.toolCall("scratch-descendant", "descendant_shell", {}))
        let shellRequested = false
        yield* llm.serve((request) => {
          if (!shellRequested && JSON.stringify(request.messages).includes("ordinary descendant answer")) {
            shellRequested = true
            return TestLLM.toolCall("actual-descendant-shell", "scratch_shell", {})
          }
          return TestLLM.text("native child answer", "answer")
        })
        expect((yield* fixture.call()).status).toBe("completed")
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Missing Shell scratch owner")
        const spawned = yield* Deferred.await(launched)
        const descendantID = yield* Deferred.await(descendant)
        const output = [scratch.path, scratch.path, scratch.path].join("\n") + "\n"
        yield* shell
          .output(spawned.id)
          .pipe(Effect.repeat({ until: (value) => value.output === output }), Effect.timeout("5 seconds"))
        // A completed assistant is deliberately weaker than resource settlement.
        for (const sessionID of [receipt.reference.childSessionID, descendantID])
          yield* fixture.sessions.context(sessionID).pipe(
            Effect.repeat({
              until: (messages) =>
                messages.some(
                  (message) =>
                    message.type === "assistant" &&
                    message.time.completed !== undefined &&
                    message.content.some((part) => part.type === "text"),
                ),
            }),
            Effect.timeout("5 seconds"),
          )
        const shutdown =
          mode === "interrupted"
            ? yield* Fiber.interrupt(spawned.manager).pipe(Effect.forkChild({ startImmediately: true }))
            : undefined
        yield* registration.dispose
        expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
          state: "unsettled",
          scratch: { environment: "active" },
        })
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toMatchObject({
          TMPDIR: scratch.path,
        })
        expect(yield* fixture.sessions.environment({ sessionID: descendantID })).toMatchObject({ TMPDIR: scratch.path })
        expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual(baseline)
        expect(yield* fixture.sessions.environment({ sessionID: sibling.id })).toEqual({ SIBLING: "independent" })
        yield* fixture.install(fixture.binding("competing"))
        expect((yield* fixture.call("call-competing", { sessionID: receipt.reference.childSessionID })).status).toBe(
          "error",
        )
        expect(
          (yield* executeTool(fixture.tools, {
            sessionID: receipt.reference.childSessionID,
            ...toolIdentity,
            agent: Agent.ID.make("reviewer"),
            call: {
              type: "tool-call",
              id: "ordinary-competing",
              name: "subagent",
              input: {
                agent: "reviewer",
                description: "unowned continuation",
                prompt: "must not inherit scratch",
                sessionID: descendantID,
              },
            },
          })).status,
        ).toBe("error")
        {
          const executions = yield* SessionExecution.Service
          yield* executions.awaitIdle(descendantID)
          yield* fixture.sessions.environment({
            sessionID: descendantID,
            variables: {
              ...(yield* fixture.sessions.environment({ sessionID: descendantID })),
              TMP: "/fixture/later-explicit",
              NEWER: "preserved",
            },
          })
          yield* llm.push(TestLLM.toolCall("independent-successor-shell", "scratch_shell", {}))
          yield* fixture.sessions.prompt({ sessionID: descendantID, text: "independent successor", resume: false })
          const successor = yield* executions.resume(descendantID).pipe(Effect.forkChild({ startImmediately: true }))
          const id = yield* Deferred.await(independent).pipe(Effect.timeout("5 seconds"))
          const actual = yield* shell
            .output(id)
            .pipe(Effect.repeat({ until: (value) => value.output.length > 0 }), Effect.timeout("5 seconds"))
          expect(actual.output).not.toContain(scratch.path)
          expect(actual.output).toBe(
            [process.env.TMPDIR, "/fixture/later-explicit", process.env.TEMP].join("\n") + "\n",
          )
          yield* Fiber.join(successor)
          expect((yield* shell.output(spawned.id)).output).toBe(output)
          if (mode === "complete") {
            expect((yield* shell.get(spawned.id)).status).toBe("running")
            yield* Effect.promise(() => Bun.write(`${scratch.path}/release-process`, "continue"))
            yield* shell
              .output(spawned.id)
              .pipe(Effect.repeat({ until: (value) => value.output === output + output }), Effect.timeout("5 seconds"))
          }
          expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
            state: "unsettled",
            scratch: { environment: "active" },
          })
          expect(yield* fixture.sessions.environment({ sessionID: descendantID })).toMatchObject({
            TMPDIR: scratch.path,
            TMP: "/fixture/later-explicit",
            TEMP: scratch.path,
            NEWER: "preserved",
          })
        }
        yield* Deferred.await(closing)
        expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
          state: "unsettled",
          scratch: { environment: "active" },
        })
        yield* Deferred.succeed(release, undefined)
        if (shutdown) yield* Fiber.join(shutdown)
        const executions = yield* SessionExecution.Service
        yield* executions.awaitIdle(receipt.reference.childSessionID)
        if (mode !== "complete") {
          expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
            state: "unsettled",
            scratch: { environment: "retained" },
          })
          expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
          expect(yield* fixture.sessions.environment({ sessionID: descendantID })).toMatchObject({
            TMPDIR: scratch.path,
          })
          yield* fixture.install(fixture.binding("after-failed-closure"))
          expect(
            (yield* fixture.call("call-after-failed-closure", { sessionID: receipt.reference.childSessionID })).status,
          ).toBe("error")
        } else {
          expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
            scratch: { environment: "released" },
          })
          expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toEqual(baseline)
          expect(yield* fixture.sessions.environment({ sessionID: descendantID })).not.toHaveProperty(
            "TMPDIR",
            scratch.path,
          )
          expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "retired" })
        }
        expect(yield* fixture.sessions.environment({ sessionID: descendantID })).toMatchObject({
          TMP: "/fixture/later-explicit",
          NEWER: "preserved",
        })
        expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual(baseline)
        expect(yield* fixture.sessions.environment({ sessionID: sibling.id })).toEqual({ SIBLING: "independent" })
        expect(yield* Effect.promise(() => Bun.file(`${scratch.path}/consumer-owned`).text())).toBe(
          "keep until proven closed",
        )
      }),
    )

  for (const mode of ["unapplied", "active"] as const)
    trackedIt.live(`preserves exact scratch facts for pre-admission failure (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const scratch = yield* tmpdirScoped()
        yield* fixture.install({ ...fixture.binding("attempt-1"), child: { scratch: { directory: scratch.path } } })
        const executions = yield* SessionExecution.Service
        if (mode === "unapplied") {
          const bus = yield* Bus.Service
          const unsubscribe = yield* bus.project(SessionEvent.Created, (event) =>
            event.data.parentID === fixture.parent.id ? Effect.die("child creation projection refused") : Effect.void,
          )
          yield* Effect.addFinalizer(() => unsubscribe)
        }
        let progress = 0
        const result = yield* fixture
          .call("call-tracked", {}, () =>
            Effect.gen(function* () {
              progress++
              expect(yield* fixture.subagents.reconcile(fixture.correlation())).toMatchObject({
                scratch: { environment: "active" },
              })
              return yield* Effect.die("admission refused after scratch acquisition")
            }),
          )
          .pipe(Effect.exit)
        expect(Exit.isFailure(result)).toBe(true)
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Missing failed admission facts")
        yield* executions.awaitIdle(receipt.reference.childSessionID)
        expect(progress).toBe(mode === "active" ? 1 : 0)
        if (mode === "active") expect(yield* fixture.sessions.inbox(receipt.reference.childSessionID)).toEqual([])
        if (mode === "unapplied")
          expect(Exit.isFailure(yield* fixture.sessions.get(receipt.reference.childSessionID).pipe(Effect.exit))).toBe(
            true,
          )
        expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
          scratch: { environment: mode === "active" ? "released" : "unapplied" },
        })
      }),
    )

  trackedIt.live("continuation permission mismatch refuses scratch before mutation or progress", () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const scratch = yield* tmpdirScoped()
      const child = yield* fixture.sessions.create({ parentID: fixture.parent.id, permissions: [] })
      const baseline = { PERSISTENT: "child" }
      yield* fixture.sessions.environment({ sessionID: child.id, variables: baseline })
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        child: {
          permissions: [{ action: "read", resource: "*", effect: "deny" }],
          scratch: { directory: scratch.path },
        },
      })
      let progress = 0
      const result = yield* fixture.call("call-tracked", { sessionID: child.id }, () =>
        Effect.sync(() => {
          progress++
        }),
      )
      expect(result).toMatchObject({
        status: "error",
        error: { message: "Subagent child permissions do not match the existing session" },
      })
      expect(progress).toBe(0)
      expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual(baseline)
      expect(yield* fixture.subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
    }),
  )

  for (const scratch of [{ directory: "relative" }, { directory: 1 }, { directory: "/fixture/owned", injected: true }])
    trackedIt.live(`rejects malformed trusted scratch before native effects (${JSON.stringify(scratch)})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        yield* fixture.install({
          ...fixture.binding("attempt-1"),
          child: { scratch },
        } as unknown as SubagentJob.Binding)
        expect((yield* fixture.call()).status).toBe("error")
        expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
        expect(yield* fixture.subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      }),
    )

  for (const mode of ["complete", "failure", "cancel", "cancel-failure"] as const)
    trackedIt.live(`admission resource closure precedes temporary restoration (${mode})`, () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const scratch = yield* tmpdirScoped()
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* fixture.install({ ...fixture.binding("attempt-1"), child: { scratch: { directory: scratch.path } } })
        expect(
          (yield* fixture.call("call-tracked", {}, () =>
            Effect.gen(function* () {
              const scope = yield* Effect.serviceOption(Scope.Scope)
              if (scope._tag === "None") return yield* Effect.die("Native admission Scope missing")
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(mode.endsWith("failure") ? Effect.die("admission closure failed") : Effect.void),
                ),
              ).pipe(Scope.provide(scope.value))
            }),
          )).status,
        ).toBe("completed")
        yield* Deferred.await(closing)
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Missing admission scope")
        const jobs = yield* Job.Service
        const cancellation = mode.startsWith("cancel")
          ? yield* jobs.cancel(receipt.reference.childSessionID).pipe(Effect.forkChild({ startImmediately: true }))
          : undefined
        if (cancellation) {
          yield* jobs
            .isCancelled(receipt.reference.childSessionID)
            .pipe(Effect.repeat({ until: (cancelled) => cancelled }), Effect.timeout("5 seconds"))
          expect(cancellation.pollUnsafe()).toBeUndefined()
        }
        expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
          state: "unsettled",
          scratch: { environment: "active" },
        })
        expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
        expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toMatchObject({
          TMPDIR: scratch.path,
        })
        yield* Deferred.succeed(release, undefined)
        const executions = yield* SessionExecution.Service
        yield* executions.awaitIdle(receipt.reference.childSessionID)
        if (cancellation) {
          const cancelled = yield* Fiber.await(cancellation)
          expect(Exit.isFailure(cancelled)).toBe(mode === "cancel-failure")
        }
        if (mode.endsWith("failure")) {
          expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({
            state: "unsettled",
            scratch: { environment: "retained" },
          })
          expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
          return
        }
        expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
          scratch: { environment: "released" },
        })
      }),
    )

  trackedIt.live("restart cannot reconstruct scratch release proof or dispatch authority", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const global = yield* Global.Service
      const host = trackedLayer([
        Database.node.replace(Layer.succeed(Database.Service, database)),
        Global.node.replace(Layer.succeed(Global.Service, global)),
        PersistentPty.node.replace(disabledPersistentPtyLayer),
      ])
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
      const context = yield* Layer.buildWithScope(host.pipe(Layer.fresh), scope)
      const fixture = yield* trackedFixture.pipe(Effect.provide(context))
      const scratch = yield* tmpdirScoped()
      yield* fixture.install({ ...fixture.binding("attempt-1"), child: { scratch: { directory: scratch.path } } })
      const llm = Context.get(context, TestLLM.Test)
      const gate = yield* llm.gate()
      yield* fixture.call()
      yield* gate.started
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die("Missing pre-restart scratch owner")
      expect(receipt).toMatchObject({ scratch: { environment: "active" } })
      yield* Scope.close(scope, Exit.void)
      expect(yield* fixture.subagents.observe(receipt.reference)).toMatchObject({ state: "unsettled" })
      expect(yield* fixture.subagents.retire(receipt.reference)).toEqual({ state: "unsettled" })
      const restartedScope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(restartedScope, Exit.void))
      const restarted = yield* Layer.buildWithScope(host.pipe(Layer.fresh), restartedScope)
      const subagents = Context.get(restarted, SubagentJob.Service)
      expect(yield* subagents.observe(receipt.reference)).toEqual({ state: "unknown" })
      expect(yield* subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      expect(yield* subagents.retire(receipt.reference)).toEqual({ state: "unknown" })
      expect(
        yield* Context.get(restarted, Session.Service).environment({ sessionID: receipt.reference.childSessionID }),
      ).toBeUndefined()
      const jobs = Context.get(restarted, Job.Service)
      expect(yield* jobs.pendingBackground).toMatchObject([{ id: receipt.reference.childSessionID, status: "running" }])
    }),
  )
})
