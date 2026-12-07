import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { Job } from "@opencode/core/job"
import { Database } from "@opencode/core/database/database"
import { NativeResources } from "@opencode/core/session/native-resources"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Job.node, Database.node])))

describe("native Job resource ownership", () => {
  it.live("joins owner-initiated closure when cancellation arrives during shutdown", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void).pipe(Effect.exit))
      const jobs = yield* Job.make.pipe(Scope.provide(scope))
      const owner = NativeResources.make("shutdown-attempt")
      const entered = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let finalized = 0
      yield* Effect.gen(function* () {
        yield* jobs
          .start({
            id: "shutdown-job",
            type: "shell",
            run: Effect.gen(function* () {
              yield* Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Effect.sync(() => finalized++)),
                ),
              )
              yield* Deferred.succeed(entered, undefined)
              return yield* Effect.never
            }),
          })
          .pipe(Effect.provideService(NativeResources.Service, owner))
        yield* Deferred.await(entered)
        const shutdown = yield* Scope.close(scope, Exit.void).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(closing)
        const cancellation = yield* jobs.cancel("shutdown-job").pipe(Effect.forkChild({ startImmediately: true }))
        expect(cancellation.pollUnsafe()).toBeUndefined()
        expect(finalized).toBe(0)
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(shutdown)
        yield* Fiber.join(cancellation)
        expect(finalized).toBe(1)
        expect(Exit.isFailure(yield* owner.await.pipe(Effect.exit))).toBe(true)
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )

  for (const mode of ["complete", "cancel", "failure", "shutdown"] as const)
    it.live(`retains the actual generation's shared closure gate (${mode})`, () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void).pipe(Effect.exit))
        const jobs = yield* Job.make.pipe(Scope.provide(scope))
        const owner = NativeResources.make("exact-native-attempt")
        const entered = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const defect = new Error("actual native Job finalizer failed")
        let finalized = 0
        yield* Effect.gen(function* () {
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
                yield* Deferred.await(finish)
                return "visible done"
              }),
            })
            .pipe(Effect.provideService(NativeResources.Service, owner))
          yield* Deferred.await(entered)
          const receipt = yield* owner.await.pipe(Effect.forkChild({ startImmediately: true }))
          expect(receipt.pollUnsafe()).toBeUndefined()
          const cancellation =
            mode === "cancel"
              ? yield* jobs.cancel("native-owned-job").pipe(Effect.forkChild({ startImmediately: true }))
              : undefined
          const shutdown =
            mode === "shutdown"
              ? yield* Scope.close(scope, Exit.void).pipe(Effect.forkChild({ startImmediately: true }))
              : undefined
          if (mode === "complete" || mode === "failure") yield* Deferred.succeed(finish, undefined)
          yield* Deferred.await(closing)
          expect(receipt.pollUnsafe()).toBeUndefined()
          expect(finalized).toBe(0)
          if (mode === "complete" || mode === "failure") {
            expect((yield* jobs.wait({ id: "native-owned-job" })).info?.status).toBe("completed")
            expect((yield* jobs.cancel("native-owned-job"))?.status).toBe("completed")
            yield* jobs.start({ id: "native-owned-job", type: "shell", run: Effect.succeed("successor") })
            yield* jobs.wait({ id: "native-owned-job" })
            expect(receipt.pollUnsafe()).toBeUndefined()
          }
          yield* Deferred.succeed(release, undefined)
          const result = yield* Fiber.await(receipt)
          expect(Exit.isSuccess(result)).toBe(mode === "complete" || mode === "cancel")
          if (mode === "failure" && Exit.isFailure(result)) expect(Cause.squash(result.cause)).toBe(defect)
          if (cancellation) yield* Fiber.join(cancellation)
          if (shutdown) yield* Fiber.join(shutdown)
          expect(finalized).toBe(1)
          expect(Exit.isSuccess(yield* owner.await.pipe(Effect.exit))).toBe(mode === "complete" || mode === "cancel")
        }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      }),
    )
})
