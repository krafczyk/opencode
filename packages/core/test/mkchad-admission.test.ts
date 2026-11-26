import { expect } from "bun:test"
import { Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/schema/session"
import { SessionTable } from "@opencode/core/session/sql"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(Database.node))
const selected = Session.ID.make("ses_mkchad_selected")
const other = Session.ID.make("ses_mkchad_other")
const source = { directory: AbsolutePath.make("/mkchad/source") }
const destination = { directory: AbsolutePath.make("/mkchad/destination") }
const setup = Effect.gen(function* () {
  const database = yield* Database.Service
  yield* database.db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: source.directory, sandboxes: [] })
    .run()
    .pipe(Effect.orDie)
  yield* database.db
    .insert(SessionTable)
    .values([
      { id: selected, project_id: Project.ID.global, slug: "selected", directory: source.directory, version: "test" },
      { id: other, project_id: Project.ID.global, slug: "other", directory: destination.directory, version: "test" },
    ])
    .run()
    .pipe(Effect.orDie)
  return MkChadAdmission.make(database.db)
})

it.effect(
  "U19 closes admission before waiting for earlier work; overlapping controls refuse and another location proceeds",
  () =>
    Effect.gen(function* () {
      const admission = yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const fenced = yield* Deferred.make<void>()
      const controlEntered = yield* Deferred.make<void>()
      const work = yield* admission
        .work(
          { sessionID: selected },
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      const control = yield* admission
        .withSession(selected, Deferred.succeed(controlEntered, undefined).pipe(Effect.andThen(Deferred.await(fenced))))
        .pipe(Effect.forkScoped)
      // A fence is observable before the pre-existing claim has settled.
      while ((yield* admission.observe(selected, source)).control === "none") yield* Effect.yieldNow
      expect(yield* Deferred.isDone(controlEntered)).toBe(false)
      let effects = 0
      const refused = yield* admission
        .work(
          { sessionID: selected },
          Effect.sync(() => effects++),
        )
        .pipe(Effect.flip)
      expect(refused._tag).toBe("MkChadControls.InProgress")
      expect(effects).toBe(0)
      expect((yield* admission.withLocation(source, Effect.void).pipe(Effect.flip))._tag).toBe(
        "MkChadControls.InProgress",
      )
      yield* admission.work(
        { sessionID: other },
        Effect.sync(() => effects++),
      )
      expect(effects).toBe(1)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(work)
      yield* Deferred.await(controlEntered)
      yield* Deferred.succeed(fenced, undefined)
      yield* Fiber.join(control)
      yield* admission.work({ sessionID: selected }, Effect.void)
    }),
)

it.effect(
  "U19 exact-location fences refuse inbound placement before side effects and restore after failure/interruption",
  () =>
    Effect.gen(function* () {
      const admission = yield* setup
      let writes = 0
      const enter = yield* Deferred.make<void>()
      const inbound = yield* Deferred.await(enter).pipe(
        Effect.andThen(
          admission.work(
            { sessionID: selected, destination },
            Effect.sync(() => writes++),
          ),
        ),
        Effect.flip,
        Effect.forkScoped,
      )
      yield* admission.withLocation(
        destination,
        Effect.gen(function* () {
          yield* Deferred.succeed(enter, undefined)
          expect((yield* Fiber.join(inbound))._tag).toBe("MkChadControls.InProgress")
          yield* admission.work({ sessionID: selected }, Effect.void)
        }),
      )
      expect(writes).toBe(0)
      expect(yield* admission.withSession(selected, Effect.fail("reset failed")).pipe(Effect.flip)).toBe("reset failed")
      yield* admission.work({ sessionID: selected }, Effect.void)
      const entered = yield* Deferred.make<void>()
      const control = yield* admission
        .withSession(selected, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(control)
      yield* admission.work({ sessionID: selected }, Effect.void)
    }),
)

it.effect(
  "U19 cancellation while waiting for an earlier admission restores the fence, and owning controls can reserve placement",
  () =>
    Effect.gen(function* () {
      const admission = yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const work = yield* admission
        .work(
          { sessionID: selected },
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      const control = yield* admission
        .withSession(selected, Effect.die("control ran before admission settled"))
        .pipe(Effect.forkScoped)
      while ((yield* admission.observe(selected, source)).control === "none") yield* Effect.yieldNow
      yield* Fiber.interrupt(control)
      yield* admission.work({ sessionID: selected }, Effect.void)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(work)
      yield* admission.withSession(
        selected,
        admission.withLocation(
          source,
          admission.withLocation(destination, admission.work({ sessionID: selected, destination }, Effect.void)),
        ),
      )
    }),
)

it.effect("U19 preserves legacy bounded admission-drain refusal and restores the fence", () =>
  Effect.gen(function* () {
    const admission = yield* setup
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const refused = yield* Deferred.make<string>()
    const work = yield* admission
      .work({ sessionID: selected }, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))))
      .pipe(Effect.forkScoped)
    yield* Deferred.await(entered)
    yield* admission.withSession(selected, Effect.die("unsettled admission entered the control")).pipe(
      Effect.flip,
      Effect.flatMap((error) => Deferred.succeed(refused, error._tag)),
      Effect.forkScoped,
    )
    while ((yield* admission.observe(selected, source)).control === "none") yield* Effect.yieldNow
    yield* TestClock.adjust("5 seconds")
    expect(yield* Deferred.isDone(refused)).toBe(true)
    expect(yield* Deferred.await(refused)).toBe("MkChadControls.InProgress")
    expect((yield* admission.observe(selected, source)).control).toBe("none")
    yield* admission.work({ sessionID: selected }, Effect.void)
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(work)
  }),
)
