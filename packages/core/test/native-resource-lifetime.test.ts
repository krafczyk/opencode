import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SessionRunCoordinator } from "@opencode/core/session/run-coordinator"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Job.node, KV.node])))

describe("native attempt resource ownership", () => {
  it.live("joins an interrupted native descendant without an implicit successor drain", () =>
    Effect.gen(function* () {
      const owner = NativeResources.make("exact-parent-attempt")
      const entered = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let drains = 0
      const coordinator = yield* SessionRunCoordinator.make({
        drain: () =>
          Effect.sync(() => drains++).pipe(
            Effect.andThen(Deferred.succeed(entered, undefined)),
            Effect.andThen(Effect.never),
            Effect.ensuring(Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release)))),
          ),
      })
      yield* Effect.gen(function* () {
        const first = yield* coordinator
          .run("child")
          .pipe(Effect.provideService(NativeResources.Service, owner), Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(entered)
        expect(yield* coordinator.interrupt("child")).toBe(true)
        yield* Deferred.await(closing)
        const joiner = yield* coordinator
          .run("child")
          .pipe(Effect.provideService(NativeResources.Service, owner), Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.succeed(release, undefined)
        expect(Exit.isFailure(yield* Fiber.await(first).pipe(Effect.timeout("2 seconds")))).toBe(true)
        const joined = yield* Fiber.await(joiner).pipe(Effect.timeoutOption("100 millis"))
        expect(joined._tag).toBe("Some")
        if (joined._tag === "Some") expect(Exit.isFailure(joined.value)).toBe(true)
        expect(drains).toBe(1)
        yield* owner.await.pipe(Effect.timeout("2 seconds"))
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )

  for (const mode of ["complete", "cancel", "failure", "shutdown"] as const)
    it.live(`retains an ordinary native Job's actual shared closure gate (${mode})`, () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void).pipe(Effect.exit))
        const jobs = yield* Job.make.pipe(Scope.provide(scope))
        const owner = NativeResources.make("exact-native-attempt")
        const entered = yield* Deferred.make<void>()
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const defect = new Error("actual native Job finalizer failed")
        let finalized = 0
        yield* jobs
          .start({
            id: "native-owned-job",
            type: "shell",
            run: Effect.gen(function* () {
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Effect.sync(() => finalized++)),
                  Effect.andThen(mode === "failure" ? Effect.die(defect) : Effect.void),
                ),
              )
              yield* Deferred.succeed(entered, undefined)
              return yield* mode === "cancel" || mode === "shutdown" ? Effect.never : Effect.succeed("visible done")
            }),
          })
          .pipe(Effect.provideService(NativeResources.Service, owner))
        yield* Effect.gen(function* () {
          yield* Deferred.await(entered)
          const cancellation =
            mode === "cancel"
              ? yield* jobs.cancel("native-owned-job").pipe(Effect.forkScoped({ startImmediately: true }))
              : undefined
          const shutdown =
            mode === "shutdown"
              ? yield* Scope.close(scope, Exit.void).pipe(Effect.forkScoped({ startImmediately: true }))
              : undefined
          yield* Deferred.await(closing).pipe(Effect.timeout("2 seconds"))
          const receipt = yield* owner.await.pipe(Effect.forkScoped({ startImmediately: true }))
          expect((yield* Fiber.await(receipt).pipe(Effect.timeoutOption("20 millis")))._tag).toBe("None")
          expect(finalized).toBe(0)
          if (mode === "complete" || mode === "failure") {
            expect((yield* jobs.wait({ id: "native-owned-job" })).info?.status).toBe("completed")
            expect((yield* jobs.cancel("native-owned-job"))?.status).toBe("completed")
            // A same-ID successor cannot replace the first closure gate.
            yield* jobs.start({ id: "native-owned-job", type: "shell", run: Effect.succeed("successor") })
            yield* jobs.wait({ id: "native-owned-job" })
            expect((yield* Fiber.await(receipt).pipe(Effect.timeoutOption("20 millis")))._tag).toBe("None")
          }
          yield* Deferred.succeed(release, undefined)
          const result = yield* Fiber.await(receipt).pipe(Effect.timeout("2 seconds"))
          expect(Exit.isSuccess(result)).toBe(mode === "complete" || mode === "cancel")
          if (mode === "failure" && Exit.isFailure(result)) expect(Cause.squash(result.cause)).toBe(defect)
          if (cancellation) yield* Fiber.join(cancellation).pipe(Effect.timeout("2 seconds"))
          if (shutdown) yield* Fiber.join(shutdown).pipe(Effect.timeout("2 seconds"))
          expect(finalized).toBe(1)
          expect(Exit.isSuccess(yield* owner.await.pipe(Effect.exit))).toBe(mode === "complete" || mode === "cancel")
        }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      }),
    )
})
