import { describe, expect } from "bun:test"
import { Effect, Exit, Scope } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Session } from "@opencode/core/session"
import { SessionEnvironment } from "@opencode/core/session/environment"
import { SessionRunCoordinator } from "@opencode/core/session/run-coordinator"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(SessionEnvironment.node))
const parent = Session.ID.make("ses_scratch_parent")
const child = Session.ID.make("ses_scratch_child")
const base = { BASE: "canary", TMPDIR: "/fixture/base", TMP: "/fixture/base", TEMP: "/fixture/base" }

describe("native execution-scoped scratch environment", () => {
  it.effect("exact cancellation before the initial drain leaves no lease or environment mutation", () =>
    Effect.scoped(Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      yield* environment.set(child, base)
      let entered = false
      const coordinator = yield* SessionRunCoordinator.make<Session.ID, never>({
        drain: () => Effect.sync(() => { entered = true }),
      })
      const owned = yield* coordinator.startOwned(child, (drain) =>
        environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/early", newChild: false }).pipe(Effect.andThen(drain)),
      )
      if (!owned) return yield* Effect.die("Missing exact initial drain")
      expect(yield* owned.interrupt).toBe(true)
      yield* owned.resources
      expect(Exit.isFailure(yield* Effect.exit(owned.completion))).toBe(true)
      expect(entered).toBe(false)
      expect(yield* environment.get(child)).toEqual(base)
      const freshScope = yield* Scope.make()
      const fresh = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/fresh", newChild: false }).pipe(Effect.provideService(Scope.Scope, freshScope))
      yield* Scope.close(freshScope, Exit.void)
      expect(yield* fresh.state).toBe("released")
      expect(yield* environment.get(child)).toEqual(base)
    })),
  )

  it.effect("restores temp values while retaining ordinary inherited variables", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      yield* environment.set(parent, base)
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: true }).pipe(Effect.provideService(Scope.Scope, scope))
      expect(yield* environment.get(child)).toEqual({ ...base, TMPDIR: "/fixture/owned", TMP: "/fixture/owned", TEMP: "/fixture/owned" })
      expect(yield* scratch.state).toBe("active")
      yield* Scope.close(scope, Exit.void)
      expect(yield* environment.get(child)).toEqual(base)
      expect(yield* scratch.state).toBe("released")
      expect(yield* environment.get(parent)).toEqual(base)
    }),
  )

  it.effect("restores existing child values and removes originally absent temp keys", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      yield* environment.set(parent, base)
      yield* environment.set(child, { EXISTING: "child", TMPDIR: "/fixture/child-base" })
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: false }).pipe(Effect.provideService(Scope.Scope, scope))
      yield* Scope.close(scope, Exit.void)
      expect(yield* environment.get(child)).toEqual({ EXISTING: "child", TMPDIR: "/fixture/child-base" })
      expect(yield* scratch.state).toBe("released")
    }),
  )

  it.effect("preserves unrelated concurrent changes and newer explicit temp choices", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      yield* environment.set(child, base)
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: false }).pipe(Effect.provideService(Scope.Scope, scope))
      yield* environment.set(child, { ...(yield* environment.get(child)), LATER: "preserved", TMPDIR: "/fixture/cooperative" })
      yield* Scope.close(scope, Exit.void)
      expect(yield* environment.get(child)).toEqual({ ...base, LATER: "preserved", TMPDIR: "/fixture/cooperative" })
      expect(yield* scratch.state).toBe("released")
    }),
  )

  it.effect("reports retained when the persistent baseline still aliases the scratch directory", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      yield* environment.set(child, { BASE: "canary", TMPDIR: "/fixture/owned" })
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: false }).pipe(Effect.provideService(Scope.Scope, scope))
      yield* Scope.close(scope, Exit.void)
      expect(yield* environment.get(child)).toEqual({ BASE: "canary", TMPDIR: "/fixture/owned" })
      expect(yield* scratch.state).toBe("retained")
    }),
  )

  it.effect("nested scratch restores unscoped parent temp values rather than disposable ancestor paths", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const parentScope = yield* Scope.make()
      const childScope = yield* Scope.make()
      yield* environment.set(parent, base)
      const first = yield* environment.scratch({ sessionID: parent, parentID: parent, directory: "/fixture/ancestor", newChild: false }).pipe(Effect.provideService(Scope.Scope, parentScope))
      const second = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/child", newChild: true }).pipe(Effect.provideService(Scope.Scope, childScope))
      yield* Scope.close(childScope, Exit.void)
      expect(yield* environment.get(child)).toEqual(base)
      expect(yield* second.state).toBe("released")
      expect(yield* first.state).toBe("active")
      yield* Scope.close(parentScope, Exit.void)
      expect(yield* environment.get(parent)).toEqual(base)
    }),
  )

  it.effect("new-child explicit persistent overrides take precedence over unscoped inheritance", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const parentScope = yield* Scope.make()
      const childScope = yield* Scope.make()
      yield* environment.set(parent, base)
      yield* environment.scratch({ sessionID: parent, parentID: parent, directory: "/fixture/ancestor", newChild: false }).pipe(Effect.provideService(Scope.Scope, parentScope))
      yield* environment.set(child, { ...(yield* environment.get(parent)), EXTRA: "child", TMPDIR: "/fixture/explicit" })
      yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/child", newChild: true, persistent: { EXTRA: "child", TMPDIR: "/fixture/explicit" } }).pipe(Effect.provideService(Scope.Scope, childScope))
      yield* Scope.close(childScope, Exit.void)
      expect(yield* environment.get(child)).toEqual({ ...base, EXTRA: "child", TMPDIR: "/fixture/explicit" })
      yield* Scope.close(parentScope, Exit.void)
    }),
  )

  it.effect("failure closes the same scoped overlay without changing the exit", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      yield* environment.set(child, base)
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: false }).pipe(Effect.provideService(Scope.Scope, scope))
      const failure = Exit.fail(new Error("native failure"))
      yield* Scope.close(scope, failure)
      expect(yield* scratch.state).toBe("released")
      expect(yield* environment.get(child)).toEqual(base)
    }),
  )

  it.effect("competing same-child lease refuses without replacing the first owner", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      const competing = yield* Scope.make()
      yield* environment.set(child, base)
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: false }).pipe(Effect.provideService(Scope.Scope, scope))
      const rejected = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/foreign", newChild: false }).pipe(Effect.provideService(Scope.Scope, competing), Effect.exit)
      expect(Exit.isFailure(rejected)).toBe(true)
      expect(yield* environment.get(child)).toEqual({ ...base, TMPDIR: "/fixture/owned", TMP: "/fixture/owned", TEMP: "/fixture/owned" })
      expect(yield* scratch.state).toBe("active")
      yield* Scope.close(competing, Exit.void)
      yield* Scope.close(scope, Exit.void)
    }),
  )

  it.effect("explicit snapshot clear is preserved through scratch release", () =>
    Effect.gen(function* () {
      const environment = yield* SessionEnvironment.Service
      const scope = yield* Scope.make()
      yield* environment.set(child, base)
      const scratch = yield* environment.scratch({ sessionID: child, parentID: parent, directory: "/fixture/owned", newChild: false }).pipe(Effect.provideService(Scope.Scope, scope))
      yield* environment.clear(child)
      yield* Scope.close(scope, Exit.void)
      expect(yield* environment.get(child)).toBeUndefined()
      expect(yield* scratch.state).toBe("released")
    }),
  )
})
