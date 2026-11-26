import { expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, RcMap, Schema, Stream } from "effect"
import { asc, eq, sql } from "drizzle-orm"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { TestLLM } from "@opencode/ai/testing"
import { AIError, LanguageModel, RateLimitError } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Location } from "@opencode/core/location"
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { Git } from "@opencode/core/git"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionStore } from "@opencode/core/session/store"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionInbox } from "@opencode/core/session/inbox"
import { InstructionState } from "@opencode/core/session/instruction-state"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { MkChadDirectory } from "@opencode/core/session/mkchad-directory"
import { MkChadInspect } from "@opencode/core/session/mkchad-inspect"
import { Agent } from "@opencode/core/agent"
import { InstructionStateTable, SessionTable } from "@opencode/core/session/sql"
import { WorktreeTable } from "@opencode/core/worktree/sql"
import { EventTable } from "@opencode/core/event/sql"
import { KVTable } from "@opencode/core/kv/sql"
import { directoryBindingKey } from "@opencode/core/session/mkchad-directory-state"
import { AbsolutePath } from "@opencode/schema/schema"
import { Job } from "@opencode/core/job"
import { Permission } from "@opencode/core/permission"
import { Form } from "@opencode/core/form"
import { Plugin } from "@opencode/core/plugin"
import { Tool } from "@opencode/core/tool"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { testEffect } from "./lib/effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { initRepo, git } from "./fixture/git"
import { offlineModels } from "./fixture/models"
import { executeTool, toolIdentity } from "./lib/tool"

const sentinel = TestLLM.testLayer({})
const nodes = LayerNode.group([
  MkChadDirectory.node,
  Session.node,
  SessionStore.node,
  Database.node,
  Bus.node,
  LocationServiceMap.node,
  Job.node,
  Git.node,
  Project.node,
  SessionTransfer.node,
  MkChadInspect.node,
])
const replacements = [
  offlineModels,
  Bus.node.replace(Bus.configured({ persist: true })),
  Watcher.node.replace(Watcher.configured({ enabled: false })),
  LayerNodePlatform.llmClient.replace(sentinel),
]
const it = testEffect(Layer.merge(sentinel, AppNodeBuilder.build(nodes, replacements)))

const instructionIt = testEffect(
  Layer.merge(
    sentinel,
    AppNodeBuilder.build(nodes, [
      ...replacements,
      SessionRunnerModel.node.replace(
        Layer.succeed(SessionRunnerModel.Service, {
          resolve: () =>
            Effect.succeed(
              SessionRunnerModel.resolved(
                LanguageModel.make({ id: "u20", provider: "fixture", route: OpenAIChat.route }),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                },
              ),
            ),
        }),
      ),
    ]),
  ),
)

const setup = Effect.gen(function* () {
  const tmp = yield* tmpdirScoped()
  const source = AbsolutePath.make(`${tmp.path}/source`)
  const root = AbsolutePath.make(`${tmp.path}/destination`)
  const destination = AbsolutePath.make(`${root}/nested`)
  yield* Effect.promise(async () => {
    await mkdir(source)
    await mkdir(destination, { recursive: true })
    await initRepo(source)
    await git(source, "remote", "add", "origin", "git@GitHub.com:owner/project.git")
    await initRepo(root)
    await git(root, "remote", "add", "origin", "https://github.com/owner/project.git/")
  })
  const sessions = yield* Session.Service
  const directory = yield* MkChadDirectory.Service
  const bus = yield* Bus.Service
  const db = (yield* Database.Service).db
  const selected = yield* sessions.create({
    location: { directory: source },
    title: "preserve",
    metadata: { u20: "preserved" },
    permissions: [{ action: "u20", resource: "*", effect: "ask" }],
  })
  const other = yield* sessions.create({ location: selected.location, title: "unrelated" })
  const request = { sessionID: selected.id, expectedSource: source, destination }
  for (const id of [selected.id, other.id])
    yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: id, delta: {} })
  const snapshot = Effect.gen(function* () {
    return {
      sessions: yield* db.select().from(SessionTable).all().pipe(Effect.orDie),
      registered: yield* db.select().from(WorktreeTable).all().pipe(Effect.orDie),
      instructions: yield* db.select().from(InstructionStateTable).all().pipe(Effect.orDie),
      events: yield* db.select().from(EventTable).all().pipe(Effect.orDie),
      bindings: yield* db.select().from(KVTable).all().pipe(Effect.orDie),
    }
  })
  return { source, root, destination, selected, other, sessions, directory, bus, db, request, snapshot }
})

it.effect(
  "U20 commits independent same-origin nested placement and only selected context, with replay parity and no provider",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "retained history", resume: false })
      yield* SessionInbox.promote(f.db, f.bus, f.selected.id, "input")
      const history = yield* f.sessions.context(f.selected.id)
      const before = yield* f.snapshot
      const result = yield* f.directory.change(f.request)
      expect(result).toMatchObject({
        type: "completed",
        session: { ...f.selected, location: { directory: f.destination }, subpath: "nested", time: expect.anything() },
      })
      expect(yield* f.sessions.context(f.selected.id)).toEqual([
        ...history,
        expect.objectContaining({ type: "location-switched" }),
      ])
      expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
      expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
      expect(yield* InstructionState.current(f.db, f.other.id)).toBeDefined()
      expect((yield* f.snapshot).registered).toContainEqual(
        expect.objectContaining({ directory: f.root, project_id: f.selected.projectID }),
      )
      const committed = yield* f.snapshot
      expect(committed.sessions.find((row) => row.id === f.other.id)).toEqual(
        before.sessions.find((row) => row.id === f.other.id),
      )
      const moved = committed.events.filter((row) => row.type === Bus.versionedType(SessionEvent.Moved.type, 1))
      expect(moved).toHaveLength(1)
      const event = moved[0]!
      // Replay the actual serialized aggregate into a clean selected projection.
      yield* f.db.delete(WorktreeTable).where(eq(WorktreeTable.directory, f.root)).run().pipe(Effect.orDie)
      yield* f.bus.remove(f.selected.id)
      const events = committed.events.filter((row) => row.aggregate_id === f.selected.id)
      yield* f.db.delete(SessionTable).where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie)
      for (const row of events)
        yield* f.bus.replay({
          id: row.id,
          type: row.type,
          created: row.created,
          seq: row.seq,
          aggregateID: row.aggregate_id,
          data: row.data,
        })
      if (result.type !== "completed") return yield* Effect.die("Expected confirmed commit")
      expect(yield* f.sessions.get(f.selected.id)).toEqual(result.session)
      expect(yield* f.sessions.context(f.selected.id)).toEqual([
        ...history,
        expect.objectContaining({ type: "location-switched" }),
      ])
      expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
      expect((yield* f.snapshot).registered).toEqual(committed.registered)
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
      expect(event.data).toMatchObject({ directoryControl: { root: f.root } })
    }),
)

it.effect("U20 replays a directory move after native markerless/unborn/remote Project adoption", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const source = AbsolutePath.make(`${tmp.path}/source`)
    const root = AbsolutePath.make(`${tmp.path}/destination`)
    const destination = AbsolutePath.make(`${root}/nested`)
    yield* Effect.promise(async () => {
      await mkdir(source)
      await mkdir(destination, { recursive: true })
      await initRepo(root)
      await git(root, "remote", "add", "origin", "https://github.com/owner/adopted.git")
    })
    const sessions = yield* Session.Service
    const projects = yield* Project.Service
    const directory = yield* MkChadDirectory.Service
    const bus = yield* Bus.Service
    const db = (yield* Database.Service).db
    const created = yield* sessions.create({ location: { directory: source }, title: "Before Git" })
    yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: created.id, delta: {} })
    yield* sessions.synthetic({ sessionID: created.id, text: "adopted history", resume: false })
    yield* SessionInbox.promote(db, bus, created.id, "input")
    yield* Effect.promise(() => git(source, "init", "-q"))
    expect((yield* projects.resolve(source)).id).toBe(Project.ID.global)
    yield* Effect.promise(async () => {
      await initRepo(source)
      await git(source, "remote", "add", "origin", "git@github.com:owner/adopted.git")
    })
    const adopted = yield* projects.resolve(source)
    expect(adopted.id).not.toBe(created.projectID)
    expect((yield* sessions.get(created.id)).projectID).toBe(adopted.id)
    const result = yield* directory.change({ sessionID: created.id, expectedSource: source, destination })
    expect(result.type).toBe("completed")
    if (result.type !== "completed") return yield* Effect.die("Expected directory commit")
    const history = yield* sessions.messages({ sessionID: created.id })
    const registration = yield* db
      .select()
      .from(WorktreeTable)
      .where(eq(WorktreeTable.directory, root))
      .get()
      .pipe(Effect.orDie)
    const binding = yield* db
      .select()
      .from(KVTable)
      .where(eq(KVTable.key, directoryBindingKey({ directory: destination })))
      .get()
      .pipe(Effect.orDie)
    const events = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, created.id))
      .orderBy(asc(EventTable.seq))
      .all()
      .pipe(Effect.orDie)
    expect(events[0]?.data.projectID).toBe(created.projectID)
    expect(events.some((row) => row.type.startsWith("worktree."))).toBe(false)
    yield* bus.remove(created.id)
    yield* db.delete(SessionTable).where(eq(SessionTable.id, created.id)).run().pipe(Effect.orDie)
    yield* db.delete(WorktreeTable).where(eq(WorktreeTable.directory, root)).run().pipe(Effect.orDie)
    yield* db
      .delete(KVTable)
      .where(eq(KVTable.key, directoryBindingKey({ directory: destination })))
      .run()
      .pipe(Effect.orDie)
    const replayed = yield* Effect.forEach(events, (row) =>
      bus.replay({
        id: row.id,
        type: row.type,
        created: row.created,
        seq: row.seq,
        aggregateID: row.aggregate_id,
        data: row.data,
      }),
    ).pipe(Effect.exit)
    console.log("U20 adopted aggregate replay", {
      originalProject: created.projectID,
      adoptedProject: adopted.id,
      replayed: Exit.isFailure(replayed) ? Cause.pretty(replayed.cause) : "success",
    })
    expect(Exit.isSuccess(replayed)).toBe(true)
    expect(yield* sessions.get(created.id)).toEqual(result.session)
    expect(yield* sessions.messages({ sessionID: created.id })).toEqual(history)
    expect(yield* InstructionState.current(db, created.id)).toBeUndefined()
    expect(
      yield* db.select().from(WorktreeTable).where(eq(WorktreeTable.directory, root)).get().pipe(Effect.orDie),
    ).toEqual(registration)
    expect(
      yield* db
        .select()
        .from(KVTable)
        .where(eq(KVTable.key, directoryBindingKey({ directory: destination })))
        .get()
        .pipe(Effect.orDie),
    ).toEqual(binding)
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

for (const mode of ["direct", "replay", "native-queued"] as const)
  instructionIt.effect(`U20 next destination model request handles source instruction updates (${mode})`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const llm = yield* TestLLM.Test
      const locations = yield* LocationServiceMap.Service
      const refresh = (directory: AbsolutePath, content: string) =>
        Effect.gen(function* () {
          const file = AbsolutePath.make(`${directory}/AGENTS.md`)
          yield* Effect.promise(() => writeFile(file, content))
          const loaded = yield* Effect.promise(() => readFile(file, "utf8"))
          const context = yield* locations.contextEffect({ directory })
          const discovery = Context.get(context, InstructionDiscovery.Service)
          yield* discovery.transform((editor) =>
            editor.add(new InstructionDiscovery.File({ path: file, content: loaded })),
          )
        })
      // setup's empty baseline is deliberate for control tests; let the native runner
      // establish a real discovery baseline for this model-boundary regression.
      yield* InstructionState.reset(f.db, f.selected.id)
      const prompt = (text: string) =>
        Effect.gen(function* () {
          yield* llm.push(TestLLM.text("done", "u20"))
          yield* f.sessions.prompt({ sessionID: f.selected.id, text })
          yield* f.sessions.wait(f.selected.id)
        })
      yield* Effect.promise(() => writeFile(`${f.source}/AGENTS.md`, "SOURCE_INITIAL_POLICY"))
      yield* prompt("source initial")
      expect(JSON.stringify((yield* llm.requests())[0])).toContain("SOURCE_INITIAL_POLICY")
      yield* refresh(f.source, "SOURCE_OPERATIVE_UPDATED_POLICY")
      yield* prompt("source updated")
      const before = yield* f.sessions.messages({ sessionID: f.selected.id })
      const updates = before.filter(
        (message) => message.type === "system" && message.metadata?.notice === "instructions",
      )
      expect(
        updates.some(
          (message) => message.type === "system" && message.text.includes("SOURCE_OPERATIVE_UPDATED_POLICY"),
        ),
      ).toBe(true)
      expect(JSON.stringify((yield* llm.requests())[1])).toContain("SOURCE_OPERATIVE_UPDATED_POLICY")
      yield* Effect.promise(() => writeFile(`${f.destination}/AGENTS.md`, "DESTINATION_INITIAL_POLICY"))
      if (mode === "native-queued") {
        yield* f.sessions.move({ sessionID: f.selected.id, directory: f.destination, delivery: "queue" })
        yield* f.sessions.wait(f.selected.id)
        expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.destination)
      } else {
        expect((yield* f.directory.change(f.request)).type).toBe("completed")
        expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
      }
      expect((yield* llm.requests()).length).toBe(2)
      const movedHistory = yield* f.sessions.messages({ sessionID: f.selected.id })
      if (mode === "replay") {
        const events = (yield* f.snapshot).events
          .filter((row) => row.aggregate_id === f.selected.id)
          .toSorted((a, b) => a.seq - b.seq)
        yield* f.bus.remove(f.selected.id)
        yield* f.db.delete(SessionTable).where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie)
        for (const row of events)
          yield* f.bus.replay({
            id: row.id,
            type: row.type,
            created: row.created,
            seq: row.seq,
            aggregateID: row.aggregate_id,
            data: row.data,
          })
        expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(movedHistory)
      }
      yield* prompt("destination request")
      const requests = yield* llm.requests()
      expect(requests).toHaveLength(3)
      const destination = JSON.stringify(requests[2])
      console.log("U20 destination request witness", {
        mode,
        destinationPolicy: destination.includes("DESTINATION_INITIAL_POLICY"),
        sourceUpdate: destination.includes("SOURCE_OPERATIVE_UPDATED_POLICY"),
        persistedUpdateCount: updates.length,
      })
      expect(destination).toContain("DESTINATION_INITIAL_POLICY")
      if (mode === "native-queued") {
        expect(destination).toContain("SOURCE_OPERATIVE_UPDATED_POLICY")
        expect(destination).toContain("SOURCE_INITIAL_POLICY")
        expect(
          movedHistory.find((message) => message.type === "location-switched")?.metadata?.instructionReset,
        ).toBeUndefined()
      } else {
        expect(destination).not.toContain("SOURCE_OPERATIVE_UPDATED_POLICY")
        expect(destination).not.toContain("SOURCE_INITIAL_POLICY")
      }
      const visible = yield* f.sessions.messages({ sessionID: f.selected.id })
      expect(visible.filter((message) => updates.some((update) => update.id === message.id))).toEqual(updates)
      expect(
        (yield* f.sessions.context(f.selected.id)).filter((message) =>
          updates.some((update) => update.id === message.id),
        ),
      ).toEqual(updates)
      yield* refresh(f.destination, "DESTINATION_CHRONOLOGICAL_UPDATE")
      yield* prompt("destination refresh")
      const refreshed = JSON.stringify((yield* llm.requests())[3])
      expect(refreshed).toContain("DESTINATION_INITIAL_POLICY")
      expect(refreshed).toContain("DESTINATION_CHRONOLOGICAL_UPDATE")
      if (mode !== "native-queued") expect(refreshed).not.toContain("SOURCE_OPERATIVE_UPDATED_POLICY")
    }),
  )

it.effect("U20 typed missing Session and missing-source canonical noop require no idle/Git discovery", () =>
  Effect.gen(function* () {
    const f = yield* setup
    expect(
      (yield* f.directory.change({ ...f.request, sessionID: Session.ID.make("ses_missing") }).pipe(Effect.flip))._tag,
    ).toBe("Session.NotFoundError")
    const missing = AbsolutePath.make(`${f.source}/missing`)
    yield* f.db
      .update(SessionTable)
      .set({ directory: missing, time_suspended: 1 })
      .where(eq(SessionTable.id, f.selected.id))
      .run()
      .pipe(Effect.orDie)
    const before = yield* f.snapshot
    expect(
      (yield* f.directory.change({
        ...f.request,
        expectedSource: missing,
        destination: AbsolutePath.make(`${missing}/../missing`),
      })).type,
    ).toBe("noop")
    expect(yield* f.snapshot).toEqual(before)
  }),
)

testEffect(Layer.empty).effect(
  "U20 holds exact source/destination against inbound work, then restores admission before lost notification",
  () =>
    Effect.gen(function* () {
      const publishing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const notifying = yield* Deferred.make<void>()
      const notification = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        const f = yield* setup
        const admission = MkChadAdmission.make(f.db)
        const changing = yield* f.directory.change(f.request).pipe(Effect.forkScoped)
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
        yield* Deferred.await(publishing)
        expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.source)
        expect((yield* admission.withLocation({ directory: f.destination }, Effect.void).pipe(Effect.flip))._tag).toBe(
          "MkChadControls.InProgress",
        )
        expect((yield* admission.withLocation(f.selected.location, Effect.void).pipe(Effect.flip))._tag).toBe(
          "MkChadControls.InProgress",
        )
        expect(
          (yield* f.sessions.move({ sessionID: f.other.id, directory: f.destination }).pipe(Effect.flip))._tag,
        ).toBe("MkChadControls.InProgress")
        expect(
          (yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "refused", resume: false }).pipe(Effect.flip))
            ._tag,
        ).toBe("MkChadControls.InProgress")
        yield* admission.withLocation({ directory: f.root }, Effect.void)
        yield* Deferred.succeed(release, undefined)
        yield* Deferred.await(notifying)
        expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.destination)
        expect((yield* admission.observe(f.selected.id, { directory: f.destination })).control).toBe("none")
        yield* admission.withLocation({ directory: f.destination }, Effect.void)
        // Caller cancellation at notification/response loss cannot roll back or retry commit.
        yield* Fiber.interrupt(changing)
        expect(Exit.isFailure(yield* Fiber.await(changing))).toBe(true)
        const before = yield* f.snapshot
        expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.destination)
        expect(yield* f.directory.change({ ...f.request, destination: f.source })).toEqual({
          type: "refused",
          reason: "stale_source",
        })
        expect(yield* f.snapshot).toEqual(before)
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }).pipe(
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              Bus.node.replace(
                Bus.configured({ persist: true }).mapLayer((layer) =>
                  Layer.effect(
                    Bus.Service,
                    Effect.gen(function* () {
                      const bus = yield* Bus.Service
                      return {
                        ...bus,
                        publish: (definition, data, options) =>
                          definition.type !== SessionEvent.Moved.type
                            ? bus.publish(definition, data, options)
                            : Deferred.succeed(publishing, undefined).pipe(
                                Effect.andThen(Deferred.await(release)),
                                Effect.andThen(
                                  bus.publish(definition, data, {
                                    ...options,
                                    deferNotification: () =>
                                      options?.deferNotification?.(
                                        Deferred.succeed(notifying, undefined).pipe(
                                          Effect.andThen(Deferred.await(notification)),
                                        ),
                                      ),
                                  }),
                                ),
                              ),
                      } satisfies Bus.Interface
                    }),
                  ).pipe(Layer.provide(layer)),
                ),
              ),
            ]),
          ),
        ),
      )
    }),
)

for (const changed of ["source", "project", "deleted"] as const)
  testEffect(Layer.empty).effect(
    `U20 transaction asserts expected Session/project/source when ${changed} changed after preflight`,
    () =>
      Effect.gen(function* () {
        let invalidate = Effect.void
        yield* Effect.gen(function* () {
          const f = yield* setup
          if (changed === "project")
            yield* f.db
              .insert(ProjectTable)
              .values({ id: Project.ID.global, worktree: f.root, sandboxes: [] })
              .run()
              .pipe(Effect.orDie)
          invalidate =
            changed === "deleted"
              ? f.db
                  .delete(SessionTable)
                  .where(eq(SessionTable.id, f.selected.id))
                  .run()
                  .pipe(Effect.orDie, Effect.asVoid)
              : f.db
                  .update(SessionTable)
                  .set(changed === "source" ? { directory: f.root } : { project_id: Project.ID.global })
                  .where(eq(SessionTable.id, f.selected.id))
                  .run()
                  .pipe(Effect.orDie, Effect.asVoid)
          const registered = (yield* f.snapshot).registered
          expect(yield* f.directory.change(f.request)).toEqual({ type: "precommit_failed" })
          expect((yield* f.snapshot).registered).toEqual(registered)
          expect(
            (yield* f.snapshot).events.some((row) => row.type === Bus.versionedType(SessionEvent.Moved.type, 1)),
          ).toBe(false)
        }).pipe(
          Effect.provide(
            Layer.merge(
              sentinel,
              AppNodeBuilder.build(nodes, [
                ...replacements,
                Bus.node.replace(
                  Bus.configured({ persist: true }).mapLayer((layer) =>
                    Layer.effect(
                      Bus.Service,
                      Effect.gen(function* () {
                        const bus = yield* Bus.Service
                        return {
                          ...bus,
                          publish: (definition, data, options) =>
                            (definition.type === SessionEvent.Moved.type ? invalidate : Effect.void).pipe(
                              Effect.andThen(bus.publish(definition, data, options)),
                            ),
                        } satisfies Bus.Interface
                      }),
                    ).pipe(Layer.provide(layer)),
                  ),
                ),
              ]),
            ),
          ),
        )
      }),
  )

testEffect(Layer.empty).effect("U20 live predecessor assertion shares the immediate publication transaction", () =>
  Effect.gen(function* () {
    let invalidate = Effect.void
    yield* Effect.gen(function* () {
      const f = yield* setup
      const before = yield* f.snapshot
      invalidate = f.db
        .update(SessionTable)
        .set({ directory: f.root })
        .where(eq(SessionTable.id, f.selected.id))
        .run()
        .pipe(Effect.orDie, Effect.asVoid)
      expect(yield* f.directory.change(f.request)).toEqual({ type: "precommit_failed" })
      // Even the deliberate predecessor mutation rolls back with the failed assertion.
      expect(yield* f.snapshot).toEqual(before)
    }).pipe(
      Effect.provide(
        Layer.merge(
          sentinel,
          AppNodeBuilder.build(nodes, [
            ...replacements,
            Bus.node.replace(
              Bus.configured({ persist: true }).mapLayer((layer) =>
                Layer.effect(
                  Bus.Service,
                  Effect.gen(function* () {
                    const bus = yield* Bus.Service
                    return {
                      ...bus,
                      publish: (definition, data, options) =>
                        bus.publish(
                          definition,
                          data,
                          definition.type !== SessionEvent.Moved.type
                            ? options
                            : {
                                ...options,
                                beforeProject: invalidate.pipe(Effect.andThen(options?.beforeProject ?? Effect.void)),
                              },
                        ),
                    } satisfies Bus.Interface
                  }),
                ).pipe(Layer.provide(layer)),
              ),
            ),
          ]),
        ),
      ),
    )
  }),
)

for (const state of ["active", "retrying"] as const)
  testEffect(Layer.empty).effect(`U20 refuses actual native ${state} execution without another provider request`, () =>
    Effect.gen(function* () {
      const retrying = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        const f = yield* setup
        const llm = yield* TestLLM.Test
        const gate = yield* llm.gate()
        yield* llm.push(
          state === "active"
            ? TestLLM.text("held", "u20")
            : Stream.fail(AIError.make({ reason: new RateLimitError({ message: "retry fixture" }) })),
        )
        const running = yield* f.sessions
          .prompt({ sessionID: f.selected.id, text: "existing work" })
          .pipe(Effect.forkScoped)
        yield* gate.started
        if (state === "retrying") {
          yield* gate.release
          yield* Deferred.await(retrying)
        }
        const before = yield* f.snapshot
        expect((yield* f.directory.change({ ...f.request, destination: f.source })).type).toBe("noop")
        expect(yield* f.directory.change(f.request)).toEqual({ type: "refused", reason: "blocked" })
        expect(yield* f.snapshot).toEqual(before)
        expect((yield* llm.requests()).length).toBe(1)
        yield* f.sessions.interrupt(f.selected.id)
        yield* f.sessions.wait(f.selected.id)
        yield* Fiber.await(running)
        yield* gate.release
      }).pipe(
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              SessionRunnerModel.node.replace(
                Layer.succeed(SessionRunnerModel.Service, {
                  resolve: () =>
                    Effect.succeed(
                      SessionRunnerModel.resolved(
                        LanguageModel.make({ id: "u20", provider: "fixture", route: OpenAIChat.route }),
                        {
                          capabilities: { tools: true, input: ["text"], output: ["text"] },
                          cost: [],
                          limit: { context: 200_000, output: 32_000 },
                        },
                      ),
                    ),
                }),
              ),
              Bus.node.replace(
                Bus.configured({ persist: true }).mapLayer((layer) =>
                  Layer.effect(
                    Bus.Service,
                    Effect.gen(function* () {
                      const bus = yield* Bus.Service
                      return {
                        ...bus,
                        publish: (definition, data, options) =>
                          bus
                            .publish(definition, data, options)
                            .pipe(
                              Effect.tap(() =>
                                definition.type === SessionEvent.RetryScheduled.type
                                  ? Deferred.succeed(retrying, undefined)
                                  : Effect.void,
                              ),
                            ),
                      } satisfies Bus.Interface
                    }),
                  ).pipe(Layer.provide(layer)),
                ),
              ),
            ]),
          ),
        ),
      )
    }),
  )

for (const kind of ["independent", "worktree"] as const)
  it.effect(`U20 leaves dirty ${kind} source/destination bytes, indexes, branches and worktree lists unchanged`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      if (kind === "worktree") {
        const linked = AbsolutePath.make(`${f.root}-linked`)
        yield* Effect.promise(() => git(f.source, "worktree", "add", "--detach", linked, "HEAD"))
        f.request.destination = linked
      }
      const roots = [f.source, kind === "worktree" ? f.request.destination : f.root]
      const snapshots = () =>
        roots.map((root) => ({
          status: execFileSync("git", ["--no-optional-locks", "status", "--porcelain=v1", "--ignored"], {
            cwd: root,
          }).toString(),
          index: execFileSync("git", ["ls-files", "--stage"], { cwd: root }).toString(),
          head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root }).toString(),
          branch: execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root }).toString(),
          indexBytes: execFileSync("git", ["rev-parse", "--git-path", "index"], { cwd: root }).toString().trim(),
          worktrees: execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: root }).toString(),
        }))
      yield* Effect.promise(async () => {
        for (const root of roots) {
          await writeFile(`${root}/tracked`, "staged")
          await git(root, "add", "tracked")
          await writeFile(`${root}/tracked`, "unstaged")
          await writeFile(`${root}/untracked`, "private dirty bytes")
          await writeFile(`${root}/.gitignore`, "ignored\n")
          await writeFile(`${root}/ignored`, "ignored bytes")
        }
      })
      const before = snapshots()
      const indexes = yield* Effect.promise(() =>
        Promise.all(
          before.map((entry, i) =>
            readFile(entry.indexBytes.startsWith("/") ? entry.indexBytes : `${roots[i]}/${entry.indexBytes}`),
          ),
        ),
      )
      const bytes = yield* Effect.promise(() =>
        Promise.all(
          roots.flatMap((root) =>
            ["tracked", "untracked", ".gitignore", "ignored"].map((name) => readFile(`${root}/${name}`)),
          ),
        ),
      )
      expect((yield* f.directory.change(f.request)).type).toBe("completed")
      expect(snapshots()).toEqual(before)
      expect(
        yield* Effect.promise(() =>
          Promise.all(
            before.map((entry, i) =>
              readFile(entry.indexBytes.startsWith("/") ? entry.indexBytes : `${roots[i]}/${entry.indexBytes}`),
            ),
          ),
        ),
      ).toEqual(indexes)
      expect(
        yield* Effect.promise(() =>
          Promise.all(
            roots.flatMap((root) =>
              ["tracked", "untracked", ".gitignore", "ignored"].map((name) => readFile(`${root}/${name}`)),
            ),
          ),
        ),
      ).toEqual(bytes)
    }),
  )

for (const cached of [false, true])
  it.effect(
    `U20 accepts registered non-Git roots with runtime owner agreement (${cached ? "cached" : "cold"}) and canonical noop`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup
        const registered = AbsolutePath.make(`${f.source}-registered`)
        const destination = AbsolutePath.make(`${registered}/nested`)
        yield* Effect.promise(() => mkdir(`${registered}/nested`, { recursive: true }))
        const git = yield* Git.Service
        expect(yield* git.repo.discover(destination)).toBeUndefined()
        yield* f.db
          .insert(WorktreeTable)
          .values({ project_id: f.selected.projectID, directory: registered })
          .run()
          .pipe(Effect.orDie)
        const locations = yield* LocationServiceMap.Service
        if (cached) {
          const native = yield* locations.contextEffect({ directory: destination })
          expect(Context.get(native, Location.Service).project.id).not.toBe(f.selected.projectID)
        }
        const projects = f.db
          .select({ id: ProjectTable.id, directory: ProjectTable.worktree, vcs: ProjectTable.vcs })
          .from(ProjectTable)
          .all()
          .pipe(Effect.orDie)
        const beforeProjects = yield* projects
        const result = yield* f.directory.change({ ...f.request, destination })
        expect(result).toMatchObject({
          type: "completed",
          session: { projectID: f.selected.projectID, location: { directory: destination }, subpath: "nested" },
        })
        if (!cached)
          expect(Array.from(yield* RcMap.keys(locations.rcMap)).some((ref) => ref.directory === destination)).toBe(
            false,
          )
        expect(yield* projects).toEqual(beforeProjects)
        // A committed binding can already have same-Project residents before its first graph acquisition.
        expect((yield* f.directory.change({ ...f.request, sessionID: f.other.id, destination })).type).toBe("completed")
        const current = yield* f.sessions.get(f.selected.id)
        const local = yield* locations.contextEffect(current.location)
        yield* Context.get(local, Plugin.Service).awaitActivation
        const runtime = Context.get(local, Location.Service)
        const listed = yield* executeTool(Context.get(local, Tool.Service), {
          sessionID: current.id,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "u20-registered-worktree-list",
            name: "execute",
            input: { code: "return await tools.opencode.worktree_list({})" },
          },
        })
        console.log(
          "U20 registered runtime witness",
          JSON.stringify({
            cached,
            registered,
            destination,
            completedProject: current.projectID,
            runtimeProject: runtime.project,
            worktreeList: listed,
          }),
        )
        expect(runtime.project).toEqual({ id: current.projectID, directory: registered, canonical: f.source })
        expect(listed.status).toBe("completed")
        expect(JSON.parse(listed.content?.[0]?.type === "text" ? listed.content[0].text : "").worktrees).toContainEqual(
          {
            directory: registered,
          },
        )
        expect(yield* projects).toEqual(beforeProjects)
        const committed = yield* f.snapshot
        yield* f.db
          .delete(KVTable)
          .where(eq(KVTable.key, directoryBindingKey(current.location)))
          .run()
          .pipe(Effect.orDie)
        yield* f.bus.remove(current.id)
        yield* f.db.delete(SessionTable).where(eq(SessionTable.id, current.id)).run().pipe(Effect.orDie)
        for (const row of committed.events.filter((row) => row.aggregate_id === current.id))
          yield* f.bus.replay({
            id: row.id,
            type: row.type,
            created: row.created,
            seq: row.seq,
            aggregateID: row.aggregate_id,
            data: row.data,
          })
        expect((yield* f.snapshot).bindings).toEqual(committed.bindings)
        yield* locations.invalidate(current.location)
        const replayed = yield* locations.contextEffect(current.location)
        expect(Context.get(replayed, Location.Service).project).toEqual(runtime.project)
        yield* f.sessions.synthetic({ sessionID: current.id, text: "pending", resume: false })
        const before = yield* f.snapshot
        expect(
          (yield* f.directory.change({
            sessionID: current.id,
            expectedSource: current.location.directory,
            destination: AbsolutePath.make(`${current.location.directory}/../nested`),
          })).type,
        ).toBe("noop")
        expect(yield* f.snapshot).toEqual(before)
        const llm = yield* TestLLM.Test
        expect(yield* llm.requests()).toEqual([])
      }),
  )

const boundAdmission = Effect.gen(function* () {
  const f = yield* setup
  const root = AbsolutePath.make(`${f.source}-admissions`)
  const destination = AbsolutePath.make(`${root}/nested`)
  yield* Effect.promise(() => mkdir(destination, { recursive: true }))
  const git = yield* Git.Service
  expect(yield* git.repo.discover(destination)).toBeUndefined()
  yield* f.db
    .insert(WorktreeTable)
    .values({ project_id: f.selected.projectID, directory: root })
    .run()
    .pipe(Effect.orDie)
  expect((yield* f.directory.change({ ...f.request, destination })).type).toBe("completed")
  return { ...f, root, destination }
})

const admissionAgreement = (f: Effect.Success<typeof boundAdmission>, sessionID: Session.ID, caller: string) =>
  Effect.gen(function* () {
    const current = yield* f.sessions.get(sessionID)
    const locations = yield* LocationServiceMap.Service
    const local = yield* locations.contextEffect(current.location)
    yield* Context.get(local, Plugin.Service).awaitActivation
    const runtime = Context.get(local, Location.Service)
    const inspect = yield* MkChadInspect.Service
    const inspection = yield* inspect.inspect(sessionID)
    const listed = yield* f.sessions.list({ project: f.selected.projectID })
    const row = yield* f.db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).get().pipe(Effect.orDie)
    const worktrees = yield* executeTool(Context.get(local, Tool.Service), {
      sessionID,
      ...toolIdentity,
      call: {
        type: "tool-call",
        id: `u20-admissions-worktrees-${caller}`,
        name: "execute",
        input: { code: "return await tools.opencode.worktree_list({})" },
      },
    })
    console.log(
      "U20 binding admission witness",
      JSON.stringify({
        caller,
        sessionID,
        destination: f.destination,
        selectedProject: f.selected.projectID,
        durableProject: row?.project_id,
        subpath: current.subpath,
        runtimeProject: runtime.project,
        inspectedProject: inspection.project,
        inspectedLocation: inspection.location,
        projectListed: listed.data.some((session) => session.id === sessionID),
        worktrees,
      }),
    )
    expect(current).toMatchObject({
      projectID: f.selected.projectID,
      location: { directory: f.destination },
      subpath: "nested",
    })
    expect(row).toMatchObject({ project_id: f.selected.projectID, directory: f.destination, path: "nested" })
    expect(runtime.project).toEqual({ id: f.selected.projectID, directory: f.root, canonical: f.source })
    expect(inspection.project).toEqual({ id: f.selected.projectID, primaryDirectory: f.source })
    expect(inspection.location).toEqual({ classification: "registered_directory", root: f.root })
    expect(listed.data.some((session) => session.id === sessionID)).toBe(true)
    expect(worktrees.status).toBe("completed")
    expect(
      JSON.parse(worktrees.content?.[0]?.type === "text" ? worktrees.content[0].text : "").worktrees,
    ).toContainEqual({ directory: f.root })
  })

for (const caller of ["child", "top-level", "native-queued", "native-import"] as const)
  it.effect(`U20 committed binding admits ${caller} with durable/runtime owner agreement`, () =>
    Effect.gen(function* () {
      const f = yield* boundAdmission
      const projects = f.db
        .select({ id: ProjectTable.id, directory: ProjectTable.worktree, vcs: ProjectTable.vcs })
        .from(ProjectTable)
        .all()
        .pipe(Effect.orDie)
      const beforeProjects = yield* projects
      const admitted =
        caller === "child"
          ? yield* f.sessions.create({ parentID: f.selected.id, title: "ordinary child" })
          : caller === "top-level"
            ? yield* f.sessions.create({ location: { directory: f.destination }, title: "ordinary top-level" })
            : caller === "native-queued"
              ? yield* Effect.gen(function* () {
                  yield* f.sessions.move({ sessionID: f.other.id, directory: f.destination, delivery: "queue" })
                  yield* f.sessions.wait(f.other.id)
                  expect(yield* f.sessions.inbox(f.other.id)).toEqual([])
                  return yield* f.sessions.get(f.other.id)
                })
              : yield* Effect.gen(function* () {
                  const transfer = yield* SessionTransfer.Service
                  const data = yield* transfer.export({ sessionID: f.other.id })
                  return yield* transfer.import({
                    data: { ...data, info: { ...data.info, id: Session.ID.create() } },
                    location: { directory: f.destination },
                  })
                })
      yield* admissionAgreement(f, admitted.id, caller)
      expect(yield* projects).toEqual(beforeProjects)
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

it.effect("U20 committed markerless binding yields to native marked placement resolution", () =>
  Effect.gen(function* () {
    const f = yield* boundAdmission
    yield* Effect.promise(async () => {
      await initRepo(f.root)
      await git(f.root, "remote", "add", "origin", "https://github.com/owner/newly-marked.git")
    })
    const projects = yield* Project.Service
    const native = yield* projects.resolve(f.destination)
    expect(native.id).not.toBe(f.selected.projectID)
    const admitted = yield* f.sessions.create({ location: { directory: f.destination } })
    expect(admitted).toMatchObject({ projectID: native.id, subpath: "nested" })
    const locations = yield* LocationServiceMap.Service
    const local = yield* locations.contextEffect(admitted.location)
    expect(Context.get(local, Location.Service)).toMatchObject({
      project: { id: native.id, directory: native.directory, canonical: native.canonical },
      vcs: native.vcs,
    })
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

instructionIt.effect("U20 committed binding admits the actual native subagent child", () =>
  Effect.gen(function* () {
    const f = yield* boundAdmission
    const locations = yield* LocationServiceMap.Service
    const local = yield* locations.contextEffect({ directory: f.destination })
    yield* Context.get(local, Plugin.Service).awaitActivation
    yield* Context.get(local, Agent.Service).transform((editor) => {
      editor.update(toolIdentity.agent, (agent) => {
        agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
      })
      editor.update(Agent.ID.make("reviewer"), (agent) => {
        agent.mode = "subagent"
      })
    })
    yield* f.sessions.setPermissions({
      sessionID: f.selected.id,
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    const created = yield* Deferred.make<Session.ID>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
    yield* llm.push(TestLLM.text("native child completed", "u20"))
    const running = yield* executeTool(Context.get(local, Tool.Service), {
      sessionID: f.selected.id,
      ...toolIdentity,
      progress: (update) =>
        Deferred.succeed(
          created,
          Schema.decodeUnknownSync(Schema.Struct({ sessionID: Session.ID }))(update).sessionID,
        ).pipe(Effect.andThen(Deferred.await(release))),
      call: {
        type: "tool-call",
        id: "u20-admissions-subagent",
        name: "subagent",
        input: { agent: "reviewer", description: "native child", prompt: "finish" },
      },
    }).pipe(Effect.forkScoped)
    const childID = yield* Deferred.await(created)
    expect((yield* f.sessions.get(childID)).parentID).toBe(f.selected.id)
    expect(yield* f.sessions.inbox(childID)).toEqual([])
    yield* admissionAgreement(f, childID, "native-subagent")
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(running)).toMatchObject({
      status: "completed",
      metadata: { sessionID: childID, status: "completed" },
    })
    expect(yield* llm.requests()).toHaveLength(1)
  }),
)

for (const occupied of ["resident Session", "pending Form"] as const)
  it.effect(`U20 refuses an incompatible markerless owner occupied by a ${occupied} before any commit`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const root = AbsolutePath.make(`${f.source}-occupied`)
      const destination = AbsolutePath.make(`${root}/nested`)
      yield* Effect.promise(() => mkdir(destination, { recursive: true }))
      const locations = yield* LocationServiceMap.Service
      const unrelated =
        occupied === "resident Session"
          ? yield* f.sessions.create({ location: { directory: destination }, title: "native unrelated" })
          : undefined
      const local = yield* locations.contextEffect({ directory: destination }).pipe(Effect.scoped)
      const forms = Context.get(local, Form.Service)
      const lifecycle = Context.get(local, LocationLifecycle.Service)
      const nativeProject = Context.get(local, Location.Service).project
      expect(nativeProject.id).not.toBe(f.selected.projectID)
      const form =
        occupied === "pending Form"
          ? yield* forms.create({
              sessionID: "global",
              title: "native global Form",
              fields: [{ type: "string", key: "answer", title: "Answer" }],
            })
          : undefined
      yield* f.db
        .insert(WorktreeTable)
        .values({ project_id: f.selected.projectID, directory: root })
        .run()
        .pipe(Effect.orDie)
      const before = yield* f.snapshot
      expect(yield* f.directory.change({ ...f.request, destination })).toEqual({ type: "refused", reason: "blocked" })
      expect(yield* f.snapshot).toEqual(before)
      expect(lifecycle.isClosed()).toBe(false)
      const next = yield* locations.contextEffect({ directory: destination }).pipe(Effect.scoped)
      expect(Context.get(next, Form.Service)).toBe(forms)
      expect(Context.get(next, Location.Service).project).toEqual(nativeProject)
      if (unrelated) expect(yield* f.sessions.get(unrelated.id)).toEqual(unrelated)
      if (form) {
        expect(yield* forms.state(form.id)).toEqual({ status: "pending" })
        yield* Context.get(next, Form.Service).reply({ id: form.id, answer: { answer: "retained" } })
        expect(yield* forms.state(form.id)).toEqual({ status: "answered", answer: { answer: "retained" } })
      }
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

it.effect(
  "U20 reuses an already matching explicit directory binding without closing another Session's Form owner",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const root = AbsolutePath.make(`${f.source}-plain`)
      const destination = AbsolutePath.make(`${root}/nested`)
      yield* Effect.promise(() => mkdir(destination, { recursive: true }))
      yield* f.db
        .insert(WorktreeTable)
        .values({ project_id: f.selected.projectID, directory: root })
        .run()
        .pipe(Effect.orDie)
      expect((yield* f.directory.change({ ...f.request, destination })).type).toBe("completed")
      const locations = yield* LocationServiceMap.Service
      const local = yield* locations.contextEffect({ directory: destination })
      const forms = Context.get(local, Form.Service)
      const form = yield* forms.create({
        sessionID: f.selected.id,
        title: "retained",
        fields: [{ type: "string", key: "answer", title: "retained" }],
      })
      expect((yield* f.directory.change({ ...f.request, sessionID: f.other.id, destination })).type).toBe("completed")
      const next = yield* locations.contextEffect({ directory: destination })
      expect(Context.get(next, Form.Service)).toBe(forms)
      expect(yield* forms.get(form.id)).toMatchObject({ id: form.id })
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
)

for (const reason of [
  "missing_directory",
  "not_directory",
  "not_git",
  "origin_missing",
  "origin_mismatch",
  "file_origin",
  "stale_source",
] as const)
  it.effect(`U20 refuses ${reason} without persistence`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const destination = AbsolutePath.make(`${f.root}-invalid`)
      yield* Effect.promise(async () => {
        if (reason === "missing_directory" || reason === "stale_source") return
        if (reason === "not_directory") return void (await writeFile(destination, "file"))
        await mkdir(destination)
        if (reason === "not_git") return
        await initRepo(destination)
        if (reason === "origin_mismatch")
          await git(destination, "remote", "add", "origin", "https://github.com/another/project.git")
        if (reason === "file_origin") await git(destination, "remote", "add", "origin", "file:///fixture/project.git")
      })
      const before = yield* f.snapshot
      expect(
        yield* f.directory.change({
          ...f.request,
          destination,
          ...(reason === "stale_source" ? { expectedSource: f.root } : {}),
        }),
      ).toEqual({ type: "refused", reason: reason === "file_origin" ? "origin_missing" : reason })
      expect(yield* f.snapshot).toEqual(before)
    }),
  )

for (const category of ["queue", "steer", "job", "permission", "form", "unknown"] as const)
  it.effect(`U20 refuses native ${category} blockers before destination validation and restores admission`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const locations = yield* LocationServiceMap.Service
      const local = yield* locations.contextEffect(f.selected.location)
      yield* Context.get(local, Plugin.Service).awaitActivation
      const jobs = yield* Job.Service
      if (category === "queue" || category === "steer")
        yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "pending", delivery: category, resume: false })
      if (category === "job")
        yield* jobs.start({
          id: "u20-held",
          type: "fixture",
          metadata: { sessionID: f.selected.id },
          run: Effect.never,
        })
      if (category === "permission")
        yield* Context.get(local, Permission.Service).ask({
          sessionID: f.selected.id,
          action: "u20",
          resources: ["fixture"],
        })
      if (category === "form")
        yield* Context.get(local, Form.Service).create({
          sessionID: f.selected.id,
          title: "fixture",
          fields: [{ type: "string", key: "answer", title: "fixture" }],
        })
      if (category === "unknown") {
        const store = yield* SessionStore.Service
        yield* store.claim(f.selected.id)
      }
      const before = yield* f.snapshot
      expect(yield* f.directory.change({ ...f.request, destination: AbsolutePath.make(`${f.root}/missing`) })).toEqual({
        type: "refused",
        reason: "blocked",
      })
      expect(yield* f.snapshot).toEqual(before)
      expect((yield* MkChadAdmission.make(f.db).observe(f.selected.id, f.selected.location)).control).toBe("none")
      if (category === "job") yield* jobs.cancel("u20-held")
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

for (const failure of ["registration", "binding", "reset"] as const)
  it.effect(`U20 rolls back registration, placement, event and baseline on ${failure} projector failure`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const before = yield* f.snapshot
      yield* f.db
        .run(
          sql.raw(
            failure === "registration"
              ? "CREATE TRIGGER u20_fail BEFORE INSERT ON worktree BEGIN SELECT RAISE(ABORT, 'registration failed'); END"
              : failure === "binding"
                ? "CREATE TRIGGER u20_fail BEFORE INSERT ON kv BEGIN SELECT RAISE(ABORT, 'binding failed'); END"
                : "CREATE TRIGGER u20_fail BEFORE DELETE ON instruction_state BEGIN SELECT RAISE(ABORT, 'reset failed'); END",
          ),
        )
        .pipe(Effect.orDie)
      expect(yield* f.directory.change(f.request)).toEqual({ type: "precommit_failed" })
      expect(yield* f.snapshot).toEqual(before)
      yield* f.db.run(sql`DROP TRIGGER u20_fail`).pipe(Effect.orDie)
      expect((yield* f.directory.change(f.request)).type).toBe("completed")
    }),
  )

it.effect(
  "U20 destination control orders inbound placement; lost response is repaired by exact read, stale delayed dispatch refuses",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      const admission = MkChadAdmission.make(f.db)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const held = yield* admission
        .withLocation(
          { directory: f.destination },
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      expect(yield* f.directory.change(f.request)).toEqual({ type: "refused", reason: "blocked" })
      expect(
        (yield* f.sessions.move({ sessionID: f.selected.id, directory: f.destination }).pipe(Effect.flip))._tag,
      ).toBe("MkChadControls.InProgress")
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(held)
      // Deliberately discard the response: exact reads reconcile, never mutation retry.
      yield* f.directory.change(f.request).pipe(Effect.asVoid)
      expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.destination)
      const before = yield* f.snapshot
      expect(yield* f.directory.change({ ...f.request, destination: f.source })).toEqual({
        type: "refused",
        reason: "stale_source",
      })
      expect(yield* f.snapshot).toEqual(before)
    }),
)
