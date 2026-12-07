import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { Job } from "@opencode/core/job"
import { Database } from "@opencode/core/database/database"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SessionEnvironment } from "@opencode/core/session/environment"
import { Session } from "@opencode/core/session"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Job.node, Database.node, SessionEnvironment.node])))

describe("native scratch snapshot ownership", () => {
  for (const mode of ["updated", "cleared", "aliased", "absent"] as const)
    it.effect(`restores only exact temporary keys without replacing persistent state (${mode})`, () =>
      Effect.gen(function* () {
        const environments = yield* SessionEnvironment.Service
        const parent = Session.ID.make("ses_scratch_parent")
        const child = Session.ID.make("ses_scratch_child")
        const scope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
        const baseline: SessionEnvironment.Variables =
          mode === "absent"
            ? { BASE: "child" }
            : { BASE: "child", TMPDIR: mode === "aliased" ? "/fixture/owned" : "/fixture/base" }
        yield* environments.set(child, baseline)
        const lease = yield* environments
          .scratch({
            sessionID: child,
            parentID: parent,
            newChild: false,
            directory: "/fixture/owned",
            generation: "exact",
            closed: Effect.void,
          })
          .pipe(Scope.provide(scope))
        expect(yield* lease.state).toBe("active")
        if (mode === "cleared") yield* environments.clear(child)
        if (mode === "updated")
          yield* environments.set(child, {
            ...(yield* environments.get(child)),
            LATER: "preserved",
            TMPDIR: "/fixture/new-choice",
          })
        const unscoped =
          mode === "cleared"
            ? undefined
            : mode === "updated"
              ? { ...baseline, LATER: "preserved", TMPDIR: "/fixture/new-choice" }
              : baseline
        expect(yield* environments.getForExecution(child)).toEqual(unscoped)
        expect(
          yield* environments
            .getForExecution(child)
            .pipe(Effect.provideService(NativeResources.Service, NativeResources.make("wrong"))),
        ).toEqual(unscoped)
        expect(
          yield* environments
            .getForExecution(child)
            .pipe(Effect.provideService(NativeResources.Service, NativeResources.make("exact"))),
        ).toEqual(
          mode === "cleared"
            ? undefined
            : {
                ...baseline,
                TMPDIR: mode === "updated" ? "/fixture/new-choice" : "/fixture/owned",
                TMP: "/fixture/owned",
                TEMP: "/fixture/owned",
                ...(mode === "updated" ? { LATER: "preserved" } : {}),
              },
        )
        expect(yield* lease.state).toBe("active")
        yield* Scope.close(scope, Exit.void)
        expect(yield* lease.state).toBe(mode === "aliased" ? "retained" : "released")
        expect(yield* environments.get(child)).toEqual(
          mode === "cleared"
            ? undefined
            : mode === "updated"
              ? {
                  ...baseline,
                  LATER: "preserved",
                  TMPDIR: "/fixture/new-choice",
                }
              : baseline,
        )
      }),
    )

  it.effect("nested explicit scratch restores unscoped ancestor values and refuses wrong-generation inheritance", () =>
    Effect.gen(function* () {
      const environments = yield* SessionEnvironment.Service
      const parent = Session.ID.make("ses_nested_parent")
      const child = Session.ID.make("ses_nested_child")
      const unrelated = Session.ID.make("ses_nested_unrelated")
      const baseline = { BASE: "parent", TMPDIR: "/fixture/base" }
      yield* environments.set(parent, baseline)
      const parentScope = yield* Scope.make()
      const childScope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(parentScope, Exit.void))
      yield* Effect.addFinalizer(() => Scope.close(childScope, Exit.void))
      const ancestor = yield* environments
        .scratch({
          sessionID: parent,
          parentID: parent,
          newChild: false,
          directory: "/fixture/ancestor",
          generation: "ancestor",
          closed: Effect.void,
        })
        .pipe(Scope.provide(parentScope))
      const updated = { ...baseline, TMP: "/fixture/explicit-parent", LATER: "preserved" }
      yield* environments.set(parent, {
        ...(yield* environments.get(parent)),
        TMP: updated.TMP,
        LATER: updated.LATER,
      })
      yield* environments.inheritScratch({ sessionID: unrelated, parentID: parent, generation: "wrong" })
      expect(yield* environments.get(unrelated)).toBeUndefined()
      const descendant = yield* environments
        .scratch({
          sessionID: child,
          parentID: parent,
          newChild: true,
          directory: "/fixture/descendant",
          generation: "descendant",
          closed: Effect.void,
        })
        .pipe(Scope.provide(childScope))
      expect(yield* environments.getForExecution(child)).toEqual(updated)
      expect(yield* environments.getForExecution(parent)).toEqual(updated)
      expect(
        yield* environments
          .getForExecution(child)
          .pipe(Effect.provideService(NativeResources.Service, NativeResources.make("ancestor"))),
      ).toEqual(updated)
      expect(
        yield* environments
          .getForExecution(child)
          .pipe(Effect.provideService(NativeResources.Service, NativeResources.make("descendant"))),
      ).toEqual({ ...updated, TMPDIR: "/fixture/descendant", TMP: "/fixture/descendant", TEMP: "/fixture/descendant" })
      yield* Scope.close(childScope, Exit.void)
      expect(yield* descendant.state).toBe("released")
      expect(yield* ancestor.state).toBe("active")
      expect(yield* environments.get(child)).toEqual(updated)
      yield* Scope.close(parentScope, Exit.void)
      expect(yield* ancestor.state).toBe("released")
      expect(yield* environments.get(parent)).toEqual(updated)
    }),
  )

  for (const mode of ["failure", "interrupted"] as const)
    it.effect(`unscoped execution does not release a failed scratch lease (${mode})`, () =>
      Effect.gen(function* () {
        const environments = yield* SessionEnvironment.Service
        const child = Session.ID.make("ses_retained_view")
        const scope = yield* Scope.make()
        const baseline = { PERSISTENT: "before", TMPDIR: "/fixture/base", TEMP: "/fixture/retained" }
        yield* environments.set(child, baseline)
        const lease = yield* environments
          .scratch({
            sessionID: child,
            parentID: child,
            newChild: false,
            directory: "/fixture/retained",
            generation: "retained",
            closed: mode === "failure" ? Effect.die("closure failed") : Effect.interrupt,
          })
          .pipe(Scope.provide(scope))
        expect(Exit.isFailure(yield* Scope.close(scope, Exit.void).pipe(Effect.exit))).toBe(true)
        expect(yield* lease.state).toBe("retained")
        expect(yield* environments.getForExecution(child)).toEqual(baseline)
        expect(yield* environments.scratchGeneration(child)).toBe("retained")
        expect(yield* environments.get(child)).toEqual({
          PERSISTENT: "before",
          TMPDIR: "/fixture/retained",
          TMP: "/fixture/retained",
          TEMP: "/fixture/retained",
        })
        yield* environments.set(child, { LATER: "replacement", TMPDIR: "/fixture/explicit" })
        expect(yield* environments.getForExecution(child)).toEqual({
          LATER: "replacement",
          TMPDIR: "/fixture/explicit",
        })
        yield* environments.clear(child)
        expect(yield* environments.getForExecution(child)).toBeUndefined()
        expect(yield* lease.state).toBe("retained")
      }),
    )

  it.effect("execution views preserve absent snapshots and ambient temporary baselines", () =>
    Effect.gen(function* () {
      const environments = yield* SessionEnvironment.Service
      const child = Session.ID.make("ses_absent_view")
      expect(yield* environments.getForExecution(child)).toBeUndefined()
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
      yield* environments
        .scratch({
          sessionID: child,
          parentID: child,
          newChild: false,
          directory: "/fixture/temporary",
          generation: "ambient",
          closed: Effect.void,
        })
        .pipe(Scope.provide(scope))
      const view = yield* environments.getForExecution(child)
      expect(view?.TMPDIR).toBe(process.env.TMPDIR)
      expect(view?.TMP).toBe(process.env.TMP)
      expect(view?.TEMP).toBe(process.env.TEMP)
      yield* environments.clear(child)
      expect(yield* environments.getForExecution(child)).toBeUndefined()
    }),
  )
})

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
