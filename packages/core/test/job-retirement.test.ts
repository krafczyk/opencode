import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { SessionSchema } from "@opencode/core/session/schema"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Job.node, KV.node])))

const settled = (jobs: Job.Interface, execution: Job.Execution) =>
  Effect.gen(function* () {
    for (;;) {
      const observation = yield* jobs.observeExecution(execution)
      if (observation.state !== "unsettled") return observation
      yield* Effect.yieldNow
    }
  }).pipe(Effect.timeout("2 seconds"))

describe("Job exact execution retirement", () => {
  for (const fails of [false, true]) {
    it.live(
      `refuses settlement when exact cancellation races owner shutdown with both finalizers held (${fails ? "defect" : "success"})`,
      () =>
        Effect.gen(function* () {
          const owner = yield* Scope.make()
          yield* Effect.addFinalizer(() => Scope.close(owner, Exit.void).pipe(Effect.exit))
          const jobs = yield* Job.make.pipe(Scope.provide(owner))
          const entered = yield* Deferred.make<void>()
          const resourceClosing = yield* Deferred.make<void>()
          const runClosing = yield* Deferred.make<void>()
          const releaseResource = yield* Deferred.make<void>()
          const releaseRun = yield* Deferred.make<void>()
          const resourceClosed = yield* Deferred.make<void>()
          const runClosed = yield* Deferred.make<void>()
          const defect = new Error("shutdown-owned resource close failed")
          const tracked = yield* jobs.startTracked({
            id: "tracked-shutdown-cancel-race",
            type: "test",
            run: Effect.gen(function* () {
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(resourceClosing, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseResource)),
                  Effect.andThen(Deferred.succeed(resourceClosed, undefined)),
                  Effect.andThen(fails ? Effect.die(defect) : Effect.void),
                ),
              )
              yield* Deferred.succeed(entered, undefined)
              return yield* Effect.never
            }).pipe(
              Effect.ensuring(
                Deferred.succeed(runClosing, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseRun)),
                  Effect.andThen(Deferred.succeed(runClosed, undefined)),
                ),
              ),
            ),
          })
          yield* Effect.gen(function* () {
            yield* Deferred.await(entered).pipe(Effect.timeout("2 seconds"))
            const shutdown = yield* Scope.close(owner, Exit.void).pipe(Effect.forkScoped({ startImmediately: true }))
            yield* Deferred.await(resourceClosing).pipe(Effect.timeout("2 seconds"))
            yield* Deferred.await(runClosing).pipe(Effect.timeout("2 seconds"))
            expect((yield* jobs.get(tracked.info.id))?.status).toBe("running")
            const cancelling = yield* jobs
              .cancel(tracked.info.id, tracked.execution.generation)
              .pipe(Effect.forkScoped({ startImmediately: true }))
            expect((yield* jobs.wait({ id: tracked.info.id })).info?.status).toBe("cancelled")
            expect(yield* Deferred.isDone(resourceClosed)).toBe(false)
            expect(yield* Deferred.isDone(runClosed)).toBe(false)
            const observation = yield* jobs.observeExecution(tracked.execution)
            const retirement = yield* jobs.retireExecution(tracked.execution)
            expect({ observation: observation.state, retirement: retirement.state }).toEqual({
              observation: "unsettled",
              retirement: "unsettled",
            })
            expect((yield* Fiber.await(cancelling).pipe(Effect.timeoutOption("20 millis")))._tag).toBe("None")
            yield* Deferred.succeed(releaseResource, undefined)
            yield* Deferred.await(resourceClosed).pipe(Effect.timeout("2 seconds"))
            expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
            expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
            yield* Deferred.succeed(releaseRun, undefined)
            const cancellation = yield* Fiber.await(cancelling).pipe(Effect.timeout("2 seconds"))
            const closure = yield* Fiber.await(shutdown).pipe(Effect.timeout("2 seconds"))
            expect(Exit.isFailure(cancellation)).toBe(fails)
            expect(Exit.isFailure(closure)).toBe(fails)
            if (Exit.isFailure(cancellation)) expect(Cause.squash(cancellation.cause)).toBe(defect)
            if (Exit.isFailure(closure)) expect(Cause.squash(closure.cause)).toBe(defect)
            if (Exit.isFailure(cancellation) && Exit.isFailure(closure)) {
              expect(cancellation.cause.reasons).toHaveLength(1)
              expect(closure.cause.reasons).toHaveLength(1)
              expect(cancellation.cause.reasons[0]?._tag).toBe("Die")
              expect(closure.cause.reasons[0]?._tag).toBe("Die")
            }
            if (Exit.isSuccess(cancellation)) expect(cancellation.value?.status).toBe("cancelled")
            expect(yield* Deferred.isDone(runClosed)).toBe(true)
            expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
            expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
            expect((yield* jobs.cancel(tracked.info.id, tracked.execution.generation))?.status).toBe("cancelled")
            expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
          }).pipe(
            Effect.ensuring(
              Deferred.succeed(releaseResource, undefined).pipe(
                Effect.andThen(Deferred.succeed(releaseRun, undefined)),
              ),
            ),
          )
          yield* Scope.close(owner, Exit.void)
        }),
    )
  }

  it.live("preserves shutdown non-receipt before the parent reaches the Job closure finalizer", () =>
    Effect.gen(function* () {
      const owner = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(owner, Exit.void))
      const jobs = yield* Job.make.pipe(Scope.provide(owner))
      const entered = yield* Deferred.make<void>()
      const shuttingDown = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const finalized = yield* Deferred.make<void>()
      const tracked = yield* jobs.startTracked({
        id: "tracked-shutdown-before-job-finalizer",
        type: "test",
        run: Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Deferred.succeed(finalized, undefined))
          yield* Deferred.succeed(entered, undefined)
          return yield* Effect.never
        }),
      })
      yield* Scope.addFinalizer(
        owner,
        Deferred.succeed(shuttingDown, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      yield* Effect.gen(function* () {
        yield* Deferred.await(entered).pipe(Effect.timeout("2 seconds"))
        const shutdown = yield* Scope.close(owner, Exit.void).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(shuttingDown).pipe(Effect.timeout("2 seconds"))
        expect((yield* jobs.cancel(tracked.info.id, tracked.execution.generation))?.status).toBe("cancelled")
        expect(yield* Deferred.isDone(finalized)).toBe(true)
        expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(shutdown).pipe(Effect.timeout("2 seconds"))
        expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )

  it.live(
    "retains failed resource closure without replacing its native defect or minting settlement on repeated close",
    () =>
      Effect.gen(function* () {
        const owner = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(owner, Exit.void).pipe(Effect.exit))
        const jobs = yield* Job.make.pipe(Scope.provide(owner))
        const entered = yield* Deferred.make<void>()
        const defect = new Error("actual Job resource close failed")
        let finalizers = 0
        const tracked = yield* jobs.startTracked({
          id: "tracked-resource-close-defect",
          type: "test",
          run: Effect.gen(function* () {
            yield* Effect.addFinalizer(() => Effect.sync(() => finalizers++).pipe(Effect.andThen(Effect.die(defect))))
            yield* Deferred.succeed(entered, undefined)
            return yield* Effect.never
          }),
        })
        yield* Deferred.await(entered).pipe(Effect.timeout("2 seconds"))
        const cancelled = yield* jobs.cancel(tracked.info.id, tracked.execution.generation).pipe(Effect.exit)
        expect(Exit.isFailure(cancelled)).toBe(true)
        if (Exit.isFailure(cancelled)) expect(Cause.squash(cancelled.cause)).toBe(defect)
        expect(finalizers).toBe(1)
        expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
        expect((yield* jobs.cancel(tracked.info.id, tracked.execution.generation))?.status).toBe("cancelled")
        yield* Scope.close(owner, Exit.void).pipe(Effect.exit)
        expect(finalizers).toBe(1)
        expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
        expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      }),
  )

  for (const cancel of [false, true]) {
    it.live(
      `keeps successful ${cancel ? "cancellation" : "normal completion"} settled through overlapping and repeated owner closure`,
      () =>
        Effect.gen(function* () {
          const owner = yield* Scope.make()
          yield* Effect.addFinalizer(() => Scope.close(owner, Exit.void))
          const jobs = yield* Job.make.pipe(Scope.provide(owner))
          const entered = yield* Deferred.make<void>()
          const finalizing = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          let finalizers = 0
          const tracked = yield* jobs.startTracked({
            id: `tracked-repeat-close-${cancel}`,
            type: "test",
            run: Effect.gen(function* () {
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(finalizing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Effect.sync(() => finalizers++)),
                ),
              )
              yield* Deferred.succeed(entered, undefined)
              return yield* cancel ? Effect.never : Effect.succeed("done")
            }),
          })
          yield* Effect.gen(function* () {
            yield* Deferred.await(entered).pipe(Effect.timeout("2 seconds"))
            const cancelling = cancel
              ? yield* jobs
                  .cancel(tracked.info.id, tracked.execution.generation)
                  .pipe(Effect.forkScoped({ startImmediately: true }))
              : undefined
            yield* Deferred.await(finalizing).pipe(Effect.timeout("2 seconds"))
            const shutdown = yield* Scope.close(owner, Exit.void).pipe(Effect.forkScoped({ startImmediately: true }))
            expect((yield* Fiber.await(shutdown).pipe(Effect.timeoutOption("20 millis")))._tag).toBe("None")
            expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
            expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
            // Terminal cancellation is acknowledgement even while the first close is held.
            expect((yield* jobs.cancel(tracked.info.id, tracked.execution.generation))?.status).toBe(
              cancel ? "cancelled" : "completed",
            )
            yield* Deferred.succeed(release, undefined)
            if (cancelling) yield* Fiber.join(cancelling).pipe(Effect.timeout("2 seconds"))
            yield* Fiber.join(shutdown).pipe(Effect.timeout("2 seconds"))
          }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
          yield* settled(jobs, tracked.execution)
          expect((yield* jobs.cancel(tracked.info.id, tracked.execution.generation))?.status).toBe(
            cancel ? "cancelled" : "completed",
          )
          yield* Scope.close(owner, Exit.void)
          yield* Scope.close(owner, Exit.void)
          expect(finalizers).toBe(1)
          expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "settled" })
          expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
        }),
    )
  }

  it.live("acknowledges native history consumption without accumulating retired opt-in Jobs", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      yield* Effect.forEach(Array.from({ length: Job.TRACKED_LIMIT + 10 }), (_, index) =>
        Effect.gen(function* () {
          const tracked = yield* jobs.startTracked({
            id: `tracked-history-ack-${index}`,
            type: "test",
            run: Effect.succeed("done"),
          })
          yield* settled(jobs, tracked.execution)
          expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
        }),
      )
      expect(yield* jobs.get("tracked-history-ack-0")).toBeUndefined()
      expect(yield* jobs.get(`tracked-history-ack-${Job.TRACKED_LIMIT + 9}`)).toMatchObject({ status: "completed" })
    }),
  )

  it.live("reconciles native settlement after a cancellation caller is interrupted during finalization", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const entered = yield* Deferred.make<void>()
      const finalizing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const tracked = yield* jobs.startTracked({
        id: "tracked-abandoned-cancel",
        type: "test",
        run: Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release)))),
        ),
      })
      yield* Deferred.await(entered)
      const cancelling = yield* jobs.cancel(tracked.info.id).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(finalizing)
      const abandoning = yield* Fiber.interrupt(cancelling).pipe(Effect.forkScoped({ startImmediately: true }))
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
        state: "unsettled",
        info: { status: "cancelled" },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(abandoning)
      const cancelled = yield* Fiber.join(cancelling).pipe(Effect.exit)
      expect(Exit.isFailure(cancelled)).toBe(true)
      if (Exit.isFailure(cancelled)) expect(Cause.hasInterruptsOnly(cancelled.cause)).toBe(true)
      expect(yield* settled(jobs, tracked.execution)).toMatchObject({ state: "settled", info: { status: "cancelled" } })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
    }),
  )

  it.effect("does not identify executions by Job ID or colliding native start timestamps", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const first = yield* jobs.startTracked({
        id: "tracked-clock-collision",
        type: "test",
        run: Effect.succeed("first"),
      })
      yield* jobs.wait({ id: first.info.id })
      const second = yield* jobs.startTracked({ id: first.info.id, type: "test", run: Effect.succeed("second") })
      yield* jobs.wait({ id: second.info.id })
      expect(first.info.started_at).toBe(second.info.started_at)
      expect(first.execution.generation).not.toBe(second.execution.generation)
      expect(yield* settled(jobs, first.execution)).toMatchObject({ state: "settled", info: { output: "first" } })
      expect(yield* settled(jobs, second.execution)).toMatchObject({ state: "settled", info: { output: "second" } })
      expect(yield* jobs.retireExecution(first.execution)).toEqual({ state: "retired" })
      expect(yield* jobs.observeExecution(second.execution)).toMatchObject({ info: { output: "second" } })
    }),
  )

  it.live("retains native ownership after background notification acknowledgement deletes visible history", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const finalizing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const tracked = yield* jobs.startTracked({
        id: "tracked-notification",
        type: "subagent",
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
      const background = yield* jobs.background(tracked.info.id)
      yield* Deferred.await(finalizing)
      expect((yield* jobs.wait({ id: tracked.info.id })).info?.status).toBe("completed")
      if (!background?.notificationID) return yield* Effect.die("Missing native notification identity")
      yield* jobs.completeBackground(background.notificationID)
      expect(yield* jobs.get(tracked.info.id)).toBeUndefined()
      expect(yield* jobs.pendingBackground).toEqual([])
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      yield* Deferred.succeed(release, undefined)
      expect(yield* settled(jobs, tracked.execution)).toMatchObject({
        state: "settled",
        info: { output: "background output" },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
    }),
  )

  it.live("never turns owner shutdown into a durable or inferred cleanup receipt", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const jobs = yield* Job.make.pipe(Scope.provide(scope))
      const finalized = yield* Deferred.make<void>()
      const tracked = yield* jobs.startTracked({
        id: "tracked-abandoned",
        type: "test",
        run: Effect.never.pipe(Effect.ensuring(Deferred.succeed(finalized, undefined))),
      })
      yield* Scope.close(scope, Exit.void)
      expect(yield* Deferred.isDone(finalized)).toBe(true)
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ state: "unsettled" })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      const current = yield* Job.make
      expect(yield* current.observeExecution(tracked.execution)).toEqual({ state: "unknown" })
    }),
  )

  it.live("retains completed ownership until its native resource Scope finalizers finish", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const finalizing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const finalized = yield* Deferred.make<void>()
      const tracked = yield* jobs.startTracked({
        id: "tracked-completed",
        type: "subagent",
        run: Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(finalizing, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(Deferred.succeed(finalized, undefined)),
            ),
          )
          return "completed output"
        }),
      })
      yield* Deferred.await(finalizing)
      expect((yield* jobs.wait({ id: tracked.info.id })).info?.status).toBe("completed")
      expect((yield* jobs.cancel(tracked.info.id))?.status).toBe("completed")
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
        state: "unsettled",
        info: { status: "completed" },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      expect(yield* Deferred.isDone(finalized)).toBe(false)
      yield* Deferred.succeed(release, undefined)
      expect(yield* settled(jobs, tracked.execution)).toMatchObject({
        state: "settled",
        info: { output: "completed output" },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
      expect(yield* jobs.observeExecution(tracked.execution)).toEqual({ state: "unknown" })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unknown" })
    }),
  )

  it.live("keeps cancellation and same-ID replacement generations independent after late finalization", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const entered = yield* Deferred.make<void>()
      const finalizing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const first = yield* jobs.startTracked({
        id: "tracked-reused",
        type: "subagent",
        run: Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release)))),
        ),
      })
      yield* Deferred.await(entered)
      const cancelling = yield* jobs.cancel(first.info.id).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(finalizing)
      expect((yield* jobs.wait({ id: first.info.id })).info?.status).toBe("cancelled")
      expect(yield* jobs.retireExecution(first.execution)).toEqual({ state: "unsettled" })
      const second = yield* jobs.startTracked({ id: first.info.id, type: "subagent", run: Effect.succeed("new") })
      expect(second.execution.generation).not.toBe(first.execution.generation)
      expect(yield* settled(jobs, second.execution)).toMatchObject({ state: "settled", info: { output: "new" } })
      expect(yield* jobs.observeExecution(first.execution)).toMatchObject({
        state: "unsettled",
        info: { status: "cancelled" },
      })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(cancelling)
      expect(yield* settled(jobs, first.execution)).toMatchObject({ state: "settled", info: { status: "cancelled" } })
      expect(yield* jobs.retireExecution(first.execution)).toEqual({ state: "retired" })
      expect(yield* jobs.observeExecution(second.execution)).toMatchObject({
        state: "settled",
        info: { output: "new" },
      })
    }),
  )

  it.live("outlives a launching Scope and consumed-history eviction without observing or retiring other work", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const plugin = yield* Scope.make()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      let runs = 0
      const tracked = yield* jobs
        .startTracked({
          id: "tracked-unloaded",
          type: "subagent",
          metadata: { detached: true },
          run: Effect.sync(() => runs++).pipe(Effect.andThen(Deferred.await(release)), Effect.as("retained")),
        })
        .pipe(Scope.provide(plugin))
      yield* Scope.close(plugin, Exit.void)
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({
        state: "unsettled",
        info: { status: "running" },
      })
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "unsettled" })
      expect(yield* jobs.observeExecution({ ...tracked.execution, id: "wrong" })).toEqual({ state: "unknown" })
      expect(yield* jobs.retireExecution({ ...tracked.execution, generation: "wrong" })).toEqual({ state: "unknown" })
      yield* jobs.background(tracked.info.id)
      yield* Deferred.succeed(release, undefined)
      yield* jobs.wait({ id: tracked.info.id })
      yield* Effect.forEach(Array.from({ length: 30 }), (_, index) =>
        jobs
          .start({ id: `ordinary-history-${index}`, type: "test", run: Effect.succeed("ordinary") })
          .pipe(Effect.andThen(jobs.wait({ id: `ordinary-history-${index}` }))),
      )
      expect(yield* jobs.get(tracked.info.id)).toBeUndefined()
      const observation = yield* settled(jobs, tracked.execution)
      expect(observation).toMatchObject({ state: "settled", info: { output: "retained" } })
      if (observation.state !== "unknown" && observation.info.metadata) observation.info.metadata.detached = false
      expect(yield* jobs.observeExecution(tracked.execution)).toMatchObject({ info: { metadata: { detached: true } } })
      expect(runs).toBe(1)
      expect(yield* jobs.retireExecution(tracked.execution)).toEqual({ state: "retired" })
      expect(runs).toBe(1)
    }),
  )

  it.live("refuses duplicate running claims and bounds only opt-in retention until acknowledgement", () =>
    Effect.gen(function* () {
      const jobs = yield* Job.Service
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const first = yield* jobs.startTracked({
        id: "tracked-claim",
        type: "test",
        run: Deferred.await(release).pipe(Effect.as("done")),
      })
      const duplicate = yield* jobs
        .startTracked({ id: first.info.id, type: "test", run: Effect.die("duplicate ran") })
        .pipe(Effect.exit)
      expect(Exit.isFailure(duplicate)).toBe(true)
      if (Exit.isFailure(duplicate)) expect(Cause.squash(duplicate.cause)).toBeInstanceOf(Job.TrackingConflict)
      const retained = yield* Effect.forEach(Array.from({ length: Job.TRACKED_LIMIT - 1 }), (_, index) =>
        jobs.startTracked({ id: `tracked-capacity-${index}`, type: "test", run: Effect.succeed("done") }),
      )
      const full = yield* jobs
        .startTracked({ id: "tracked-over-capacity", type: "test", run: Effect.die("over-capacity ran") })
        .pipe(Effect.exit)
      expect(Exit.isFailure(full)).toBe(true)
      if (Exit.isFailure(full)) expect(Cause.squash(full.cause)).toBeInstanceOf(Job.TrackingConflict)
      expect(yield* jobs.get("tracked-over-capacity")).toBeUndefined()
      const ordinary = yield* jobs.start({ id: "ordinary-at-capacity", type: "test", run: Effect.succeed("ordinary") })
      expect((yield* jobs.wait({ id: ordinary.id })).info?.output).toBe("ordinary")
      yield* settled(jobs, retained[0]!.execution)
      yield* jobs.retireExecution(retained[0]!.execution)
      const admitted = yield* jobs.startTracked({
        id: "tracked-after-retirement",
        type: "test",
        run: Effect.succeed("done"),
      })
      expect(yield* settled(jobs, admitted.execution)).toMatchObject({ state: "settled" })
      yield* Deferred.succeed(release, undefined)
      yield* settled(jobs, first.execution)
    }),
  )
})
