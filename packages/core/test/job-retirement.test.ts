import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { Job } from "@opencode/core/job"
import { Database } from "@opencode/core/database/database"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SessionSchema } from "@opencode/core/session/schema"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Job.node, Database.node])))

const settled = (jobs: Job.Interface, execution: Job.Execution) =>
  Effect.gen(function* () {
    for (;;) {
      const observation = yield* jobs.observeExecution(execution)
      if (observation.state !== "unsettled") return observation
      yield* Effect.yieldNow
    }
  }).pipe(Effect.timeout("2 seconds"))

describe("Job exact execution retirement", () => {
  it.live("retains completed ownership through native reporting until exact settled acknowledgement", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const finalizing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const tracked = yield* jobs.startTracked({
        id: "tracked-notification",
        type: "subagent",
        background: true,
        recovery: {
          kind: "subagent",
          parentSessionID: SessionSchema.ID.make("ses_tracked_parent"),
          childSessionID: SessionSchema.ID.make("ses_tracked_child"),
          agent: "explore",
          description: "Native background acknowledgement",
        },
        run: Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))),
          )
          return "background output"
        }),
      })
      yield* Effect.gen(function* () {
        yield* Deferred.await(finalizing)
        expect(yield* tracked.completion).toMatchObject({ status: "completed", output: "background output" })
        expect((yield* jobs.cancel(tracked.info.id))?.status).toBe("completed")
        if (!tracked.info.notificationID) return yield* Effect.die("Missing native notification identity")
        yield* jobs.completeBackground(tracked.info.notificationID)
        expect(yield* jobs.get(tracked.info.id)).toBeUndefined()
        expect(yield* jobs.pendingBackground).toEqual([])
        expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
          state: "unsettled",
          info: { status: "completed", output: "background output" },
        })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
        yield* Deferred.succeed(release, undefined)
        expect(yield* settled(jobs, tracked.execution)).toMatchObject({
          state: "settled",
          info: { output: "background output" },
        })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
        expect(yield* jobs.observeExecution(tracked.execution)).toEqual({ state: "unknown" })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unknown" })
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )

  it.live("captures a superseded settling generation without changing numeric report generations", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const firstOutput = yield* Deferred.make<string>()
      const secondOutput = yield* Deferred.make<string>()
      const recovery = {
        kind: "subagent" as const,
        parentSessionID: SessionSchema.ID.make("ses_replaced_parent"),
        childSessionID: SessionSchema.ID.make("ses_replaced_child"),
        agent: "explore",
        description: "Replaced report",
      }
      const first = yield* jobs.startTracked({
        id: recovery.childSessionID,
        type: "subagent",
        recovery,
        run: Deferred.await(firstOutput),
      })
      const background = yield* jobs.background(first.info.id)
      if (!background?.notificationID) return yield* Effect.die("Missing native notification identity")
      const generation = (yield* jobs.currentGeneration(first.info.id))?.generation
      expect(typeof generation).toBe("number")
      expect(yield* jobs.prepareSubagentReport(first.info.id, generation)).toMatchObject({ mode: "background" })
      const second = yield* jobs.startTracked({
        id: first.info.id,
        type: "subagent",
        recovery,
        background: true,
        run: Deferred.await(secondOutput),
      })
      expect(second.execution.generation).not.toBe(first.execution.generation)
      expect((yield* jobs.currentGeneration(first.info.id))?.generation).not.toBe(generation)
      yield* Deferred.succeed(secondOutput, "second")
      expect(yield* second.completion).toMatchObject({ output: "second" })
      expect(yield* settled(jobs, second.execution)).toMatchObject({ state: "settled", info: { output: "second" } })
      expect(yield* jobs.observeExecution(first.execution)).toMatchObject({
        state: "unsettled",
        info: { status: "running" },
      })
      expect(yield* jobs.retireExecution(first.execution)).toEqual({ state: "unsettled" })
      yield* Deferred.succeed(firstOutput, "first")
      expect(yield* first.completion).toMatchObject({ output: "first" })
      expect(yield* settled(jobs, first.execution)).toMatchObject({
        state: "settled",
        info: { output: "first", notificationID: background.notificationID },
      })
      expect(yield* jobs.retireExecution(first.execution)).toEqual({ state: "retired" })
      expect(yield* jobs.get(second.info.id)).toMatchObject({ output: "second" })
      expect(yield* jobs.observeExecution(second.execution)).toMatchObject({
        state: "settled",
        info: { output: "second" },
      })
      expect(yield* jobs.retireExecution(second.execution)).toEqual({ state: "retired" })
    }),
  )

  it.live("retains a running generation after early notification acknowledgement removes its native entry", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const output = yield* Deferred.make<string>()
      const tracked = yield* jobs.startTracked({
        id: "tracked-consumed-running",
        type: "shell",
        recovery: {
          kind: "shell",
          sessionID: SessionSchema.ID.make("ses_consumed_running"),
          shellID: "tracked-consumed-running",
          command: "fixture",
        },
        background: true,
        run: Deferred.await(output),
      })
      if (!tracked.info.notificationID) return yield* Effect.die("Missing native notification identity")
      yield* jobs.completeBackground(tracked.info.notificationID)
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      yield* Deferred.succeed(output, "consumed output")
      expect(yield* tracked.completion).toMatchObject({ output: "consumed output" })
      expect(yield* settled(jobs, tracked.execution)).toMatchObject({
        state: "settled",
        info: { output: "consumed output" },
      })
      expect(yield* jobs.get(tracked.info.id)).toBeUndefined()
      expect(yield* jobs.pendingBackground).toEqual([])
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
    }),
  )

  it.live("outlives caller Scope and consumed history with detached admission and observation facts", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const caller = yield* Scope.make()
      const output = yield* Deferred.make<string>()
      const metadata = { nested: { retained: true } }
      const tracked = yield* jobs
        .startTracked({
          id: "tracked-history",
          type: "test",
          metadata,
          run: Deferred.await(output),
        })
        .pipe(Scope.provide(caller))
      yield* Scope.close(caller, Exit.void)
      metadata.nested.retained = false
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
        state: "unsettled",
        info: { status: "running" },
      })
      yield* Deferred.succeed(output, "retained")
      yield* tracked.completion
      yield* jobs.wait({ id: tracked.info.id })
      yield* Effect.forEach(Array.from({ length: 30 }), (_, index) =>
        jobs
          .start({ id: `ordinary-history-${index}`, type: "test", run: Effect.succeed("ordinary") })
          .pipe(Effect.andThen(jobs.wait({ id: `ordinary-history-${index}` }))),
      )
      expect(yield* jobs.get(tracked.info.id)).toBeUndefined()
      const observation = yield* settled(jobs, tracked.execution)
      expect(observation).toMatchObject({
        state: "settled",
        info: { output: "retained", metadata: { nested: { retained: true } } },
      })
      if (observation.state !== "unknown" && observation.info.metadata) observation.info.metadata.nested = "modified"
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
        info: { metadata: { nested: { retained: true } } },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
    }),
  )

  for (const mode of ["cancel", "failure", "shutdown", "shutdown-cancel"] as const)
    it.live(`retains the exact closure outcome after quiet cancellation or shutdown (${mode})`, () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void).pipe(Effect.exit))
        const jobs = yield* Job.make.pipe(Scope.provide(scope))
        const owner = NativeResources.make(`tracked-${mode}`)
        const entered = yield* Deferred.make<void>()
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const defect = new Error("tracked resource closure failed")
        const shutdown = mode === "shutdown" || mode === "shutdown-cancel"
        const tracked = yield* jobs
          .startTracked({
            id: "tracked-closing",
            type: "shell",
            run: Effect.gen(function* () {
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(mode === "failure" ? Effect.die(defect) : Effect.void),
                ),
              )
              yield* Deferred.succeed(entered, undefined)
              return yield* Effect.never
            }),
          })
          .pipe(Effect.provideService(NativeResources.Service, owner))
        yield* Effect.gen(function* () {
          yield* Deferred.await(entered)
          const closure = yield* (
            shutdown ? Scope.close(scope, Exit.void) : jobs.cancel(tracked.info.id, { quiet: true })
          ).pipe(Effect.forkChild({ startImmediately: true }))
          yield* Deferred.await(closing)
          const cancellation =
            mode === "shutdown-cancel"
              ? yield* jobs.cancel(tracked.info.id).pipe(Effect.forkChild({ startImmediately: true }))
              : undefined
          expect(closure.pollUnsafe()).toBeUndefined()
          if (cancellation) expect(cancellation.pollUnsafe()).toBeUndefined()
          expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
          expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
          const successor = shutdown
            ? undefined
            : yield* jobs.startTracked({
                id: tracked.info.id,
                type: "replacement",
                run: Effect.succeed("successor"),
              })
          if (successor) {
            yield* successor.completion
            expect(yield* settled(jobs, successor.execution)).toMatchObject({ state: "settled" })
            expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
              state: "unsettled",
              info: { status: "cancelled", quiet: true },
            })
          }
          yield* Deferred.succeed(release, undefined)
          const result = yield* Fiber.await(closure)
          if (cancellation) yield* Fiber.join(cancellation)
          expect(Exit.isFailure(result)).toBe(mode === "failure")
          if (Exit.isFailure(result)) expect(Cause.squash(result.cause)).toBe(defect)
          if (mode === "cancel") {
            yield* owner.await
            expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
              state: "settled",
              info: { status: "cancelled", quiet: true },
            })
            expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
          }
          if (mode !== "cancel") {
            expect(Exit.isFailure(yield* owner.await.pipe(Effect.exit))).toBe(true)
            expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
          }
          if (successor)
            expect(yield* jobs.observeExecution(successor.execution)).toMatchObject({
              state: "settled",
              info: { output: "successor" },
            })
          const restarted = yield* Job.make
          expect(yield* restarted.observeExecution(tracked.execution)).toEqual({ state: "unknown" })
        }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      }),
    )

  it.live("refuses capacity before native admission; only exact settled acknowledgement releases one slot", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      let refusedRuns = 0
      const first = yield* jobs.startTracked({ id: "tracked-capacity-running", type: "test", run: Effect.never })
      const duplicate = yield* jobs
        .startTracked({
          id: first.info.id,
          type: "duplicate",
          run: Effect.sync(() => {
            refusedRuns++
            return "unexpected"
          }),
        })
        .pipe(Effect.exit)
      expect(Exit.isFailure(duplicate) && Cause.squash(duplicate.cause)).toBeInstanceOf(Job.TrackingConflict)
      const retained = yield* Effect.forEach(Array.from({ length: Job.TRACKED_LIMIT - 1 }), (_, index) =>
        jobs.startTracked({ id: `tracked-capacity-${index}`, type: "test", run: Effect.succeed("done") }),
      )
      const completed = retained[0]
      if (!completed) return yield* Effect.die("No capacity fixture")
      yield* settled(jobs, completed.execution)
      const refuse = jobs
        .startTracked({
          id: "tracked-over-capacity",
          type: "shell",
          background: true,
          recovery: {
            kind: "shell",
            sessionID: SessionSchema.ID.make("ses_capacity"),
            shellID: "tracked-over-capacity",
            command: "fixture",
          },
          run: Effect.sync(() => {
            refusedRuns++
            return "unexpected"
          }),
        })
        .pipe(Effect.exit)
      const full = yield* refuse
      expect(Exit.isFailure(full) && Cause.squash(full.cause)).toBeInstanceOf(Job.TrackingConflict)
      expect(yield* jobs.get("tracked-over-capacity")).toBeUndefined()
      expect(yield* jobs.pendingBackground).toEqual([])
      expect(yield* jobs.retireExecution({ ...completed.execution, id: "wrong" })).toEqual({ state: "unknown" })
      expect(yield* jobs.retireExecution({ ...completed.execution, generation: "unknown" })).toEqual({
        state: "unknown",
      })
      expect(yield* jobs.retireExecution(first.execution)).toEqual({ state: "unsettled" })
      const stillFull = yield* refuse
      expect(Exit.isFailure(stillFull) && Cause.squash(stillFull.cause)).toBeInstanceOf(Job.TrackingConflict)
      expect(refusedRuns).toBe(0)
      yield* jobs.start({ id: "ordinary-at-capacity", type: "test", run: Effect.succeed("ordinary") })
      expect((yield* jobs.wait({ id: "ordinary-at-capacity" })).info?.output).toBe("ordinary")
      expect(yield* jobs.retireExecution(completed.execution)).toEqual({ state: "retired" })
      expect(yield* jobs.retireExecution(completed.execution)).toEqual({ state: "unknown" })
      const admitted = yield* jobs.startTracked({
        id: "tracked-after-ack",
        type: "test",
        run: Effect.succeed("admitted"),
      })
      expect(yield* admitted.completion).toMatchObject({ output: "admitted" })
      const fullAgain = yield* refuse
      expect(Exit.isFailure(fullAgain) && Cause.squash(fullAgain.cause)).toBeInstanceOf(Job.TrackingConflict)
      expect(refusedRuns).toBe(0)
    }),
  )

  it.live("keeps a failed native run's facts until its successful resource closure is acknowledged", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const tracked = yield* jobs.startTracked({
        id: "tracked-failed-run",
        type: "test",
        run: Effect.fail(new Error("native failure")),
      })
      expect(yield* tracked.completion).toMatchObject({ status: "error", error: "native failure" })
      expect(yield* settled(jobs, tracked.execution)).toMatchObject({
        state: "settled",
        info: { status: "error", error: "native failure" },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
    }),
  )

  it.live("keeps native cancellation owned when its observing caller is interrupted during closure", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const entered = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const tracked = yield* jobs.startTracked({
        id: "tracked-interrupted-cancel",
        type: "test",
        run: Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release)))),
        ),
      })
      yield* Effect.gen(function* () {
        yield* Deferred.await(entered)
        const cancellation = yield* jobs.cancel(tracked.info.id).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(closing)
        const interrupted = yield* Fiber.interrupt(cancellation).pipe(Effect.forkChild({ startImmediately: true }))
        expect(interrupted.pollUnsafe()).toBeUndefined()
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(interrupted)
        expect(yield* settled(jobs, tracked.execution)).toMatchObject({
          state: "settled",
          info: { status: "cancelled" },
        })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )
})
