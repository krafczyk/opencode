import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { NativeResources } from "@opencode/core/session/native-resources"
import { SessionRunCoordinator } from "@opencode/core/session/run-coordinator"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

describe("owned native coordinator", () => {
  it.effect("refuses an active key and never interrupts its successor through an old handle", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const coordinator = yield* SessionRunCoordinator.make({
        drain: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
      })
      const first = yield* coordinator.startOwned("child")
      if (!first) throw new Error("expected exclusive ownership")
      yield* Deferred.await(entered)
      expect(yield* coordinator.startOwned("child")).toBeUndefined()
      expect(yield* first.interrupt).toBe(true)
      expect(Exit.isFailure(yield* first.completion.pipe(Effect.exit))).toBe(true)
      yield* first.resources
      const successor = yield* coordinator.startOwned("child")
      if (!successor) throw new Error("expected successor ownership")
      expect(successor.generation).not.toBe(first.generation)
      expect(yield* first.interrupt).toBe(false)
      expect(yield* coordinator.isActive("child")).toBe(true)
      yield* successor.interrupt
      yield* successor.completion.pipe(Effect.exit)
    }),
  )

  it.effect("closes drain resources before terminal settlement and completion", () =>
    Effect.gen(function* () {
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const events: string[] = []
      const coordinator = yield* SessionRunCoordinator.make({
        drain: () =>
          Effect.addFinalizer(() =>
            Deferred.succeed(closing, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(Effect.sync(() => events.push("closed"))),
            ),
          ),
        settled: () => Effect.sync(() => void events.push("settled")),
      })
      const owned = yield* coordinator.startOwned("child")
      if (!owned) throw new Error("expected exclusive ownership")
      yield* Deferred.await(closing)
      const completion = yield* owned.completion.pipe(Effect.forkChild({ startImmediately: true }))
      const resources = yield* owned.resources.pipe(Effect.forkChild({ startImmediately: true }))
      expect(completion.pollUnsafe()).toBeUndefined()
      expect(resources.pollUnsafe()).toBeUndefined()
      expect(events).toEqual([])
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(resources)
      yield* Fiber.join(completion)
      expect(events).toEqual(["closed", "settled"])
    }),
  )

  it.effect("keeps exact shutdown distinct from explicit cancellation and cannot stop a successor", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const reasons: Array<string | undefined> = []
      const coordinator = yield* SessionRunCoordinator.make({
        ownedInterruptionReason: "user",
        drain: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
        settled: (_key, _exit, reason) => Effect.sync(() => void reasons.push(reason)),
      })
      const first = yield* coordinator.startOwned("child")
      if (!first) return yield* Effect.die("Missing exact native owner")
      yield* Deferred.await(entered)
      expect(yield* first.shutdown).toBe(true)
      expect(Exit.isFailure(yield* first.completion.pipe(Effect.exit))).toBe(true)
      yield* first.resources
      expect(reasons).toEqual([undefined])
      const successor = yield* coordinator.startOwned("child")
      if (!successor) return yield* Effect.die("Missing successor native owner")
      expect(yield* first.shutdown).toBe(false)
      expect(yield* coordinator.isActive("child")).toBe(true)
      yield* successor.interrupt
      yield* successor.completion.pipe(Effect.exit)
      expect(reasons).toEqual([undefined, "user"])
    }),
  )

  it.effect("retains a failed closure instead of granting a resource receipt", () =>
    Effect.gen(function* () {
      const defect = new Error("native resource closure failed")
      const coordinator = yield* SessionRunCoordinator.make({
        drain: () => Effect.addFinalizer(() => Effect.die(defect)),
      })
      const owned = yield* coordinator.startOwned("child")
      if (!owned) throw new Error("expected exclusive ownership")
      const completed = yield* owned.completion.pipe(Effect.exit)
      const closed = yield* owned.resources.pipe(Effect.exit)
      expect(Exit.isFailure(completed)).toBe(true)
      expect(Exit.isFailure(closed)).toBe(true)
      if (Exit.isFailure(closed)) expect(Cause.squash(closed.cause)).toBe(defect)
      expect(yield* coordinator.isActive("child")).toBe(false)
      expect(Exit.isFailure(yield* owned.resources.pipe(Effect.exit))).toBe(true)
    }),
  )

  it.effect("preserves a drain failure separately from successful resource closure", () =>
    Effect.gen(function* () {
      const failure = new Error("drain failed")
      const coordinator = yield* SessionRunCoordinator.make({ drain: () => Effect.fail(failure) })
      const owned = yield* coordinator.startOwned("child")
      if (!owned) throw new Error("expected exclusive ownership")
      expect(yield* owned.completion.pipe(Effect.flip)).toBe(failure)
      yield* owned.resources
    }),
  )

  it.effect("waits for inherited descendant resources and lifecycle before completing the root", () =>
    Effect.gen(function* () {
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const events: string[] = []
      const descendants = yield* SessionRunCoordinator.make({
        drain: () =>
          Effect.addFinalizer(() =>
            Deferred.succeed(closing, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(Effect.sync(() => events.push("descendant closed"))),
            ),
          ),
        settled: () => Effect.sync(() => void events.push("descendant settled")),
      })
      const roots = yield* SessionRunCoordinator.make({ drain: () => descendants.wake("descendant") })
      const root = yield* roots.startOwned("root", (drain, generation) =>
        drain.pipe(Effect.provideService(NativeResources.Service, NativeResources.make(generation))),
      )
      if (!root) throw new Error("expected root ownership")
      yield* Deferred.await(closing)
      const completion = yield* root.completion.pipe(Effect.forkChild({ startImmediately: true }))
      expect(completion.pollUnsafe()).toBeUndefined()
      expect(events).toEqual([])
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(completion)
      yield* root.resources
      expect(events).toEqual(["descendant closed", "descendant settled"])
    }),
  )

  it.effect("does not grant an inherited receipt when an existing drain has another owner", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const coordinator = yield* SessionRunCoordinator.make({
        drain: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      })
      const running = yield* coordinator.run("child").pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      const owner = NativeResources.make("different-attempt")
      const joined = yield* coordinator
        .run("child")
        .pipe(Effect.provideService(NativeResources.Service, owner), Effect.forkChild({ startImmediately: true }))
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(running)
      yield* Fiber.join(joined)
      expect(Exit.isFailure(yield* owner.await.pipe(Effect.exit))).toBe(true)
    }),
  )

  it.effect("attaches the explicit owned interruption reason even before the first drain", () =>
    Effect.gen(function* () {
      const reasons: Array<string | undefined> = []
      let drains = 0
      const coordinator = yield* SessionRunCoordinator.make({
        ownedInterruptionReason: "user",
        drain: () => Effect.sync(() => void drains++),
        settled: (_key, _exit, reason) => Effect.sync(() => void reasons.push(reason)),
      })
      const owned = yield* coordinator.startOwned("child")
      if (!owned) throw new Error("expected exclusive ownership")
      expect(yield* owned.interrupt).toBe(true)
      expect(Exit.isFailure(yield* owned.completion.pipe(Effect.exit))).toBe(true)
      yield* owned.resources
      expect(drains).toBe(0)
      expect(reasons).toEqual(["user"])
    }),
  )

  it.effect("preserves continued recovery only for the initial drain", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const positions: boolean[] = []
      const coordinator = yield* SessionRunCoordinator.make({
        drain: (_key, _force, _scope, continued) =>
          Effect.gen(function* () {
            positions.push(continued)
            if (positions.length !== 1) return
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
          }),
      })
      const resumed = yield* coordinator.run("child", { continued: true }).pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      yield* coordinator.wake("child")
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(resumed)
      expect(positions).toEqual([true, false])
    }),
  )

  it.effect("joins an interrupted inherited descendant without starting a successor", () =>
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
      const first = yield* coordinator
        .run("child")
        .pipe(Effect.provideService(NativeResources.Service, owner), Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      yield* coordinator.interrupt("child")
      yield* Deferred.await(closing)
      const joiner = yield* coordinator
        .run("child")
        .pipe(Effect.provideService(NativeResources.Service, owner), Effect.forkChild({ startImmediately: true }))
      yield* Deferred.succeed(release, undefined)
      expect(Exit.isFailure(yield* Fiber.await(first))).toBe(true)
      expect(Exit.isFailure(yield* Fiber.await(joiner))).toBe(true)
      yield* owner.await
      expect(drains).toBe(1)
    }),
  )

  it.effect("refuses work inherited from a stopped attempt but permits an external wake", () =>
    Effect.gen(function* () {
      const owner = NativeResources.make("stopped-attempt")
      let drains = 0
      const coordinator = yield* SessionRunCoordinator.make({ drain: () => Effect.sync(() => void drains++) })
      owner.stop()
      yield* coordinator.wake("child").pipe(Effect.provideService(NativeResources.Service, owner))
      const resumed = yield* coordinator
        .run("child")
        .pipe(Effect.provideService(NativeResources.Service, owner), Effect.exit)
      expect(Exit.isFailure(resumed) && Cause.hasInterruptsOnly(resumed.cause)).toBe(true)
      expect(drains).toBe(0)
      yield* coordinator.wake("child")
      yield* coordinator.awaitIdle("child")
      expect(drains).toBe(1)
    }),
  )

  it.effect("retains gates added while waiting and preserves failed closure evidence", () =>
    Effect.gen(function* () {
      const owner = NativeResources.make("exact-attempt")
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const defect = new Error("descendant closure failed")
      owner.retain(Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))))
      const waiter = yield* owner.await.pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      owner.retain(Effect.die(defect))
      yield* Deferred.succeed(release, undefined)
      const closed = yield* Fiber.await(waiter)
      expect(Exit.isFailure(closed)).toBe(true)
      if (Exit.isFailure(closed)) expect(Cause.squash(closed.cause)).toBe(defect)
      expect(Exit.isFailure(yield* owner.await.pipe(Effect.exit))).toBe(true)
    }),
  )
})
