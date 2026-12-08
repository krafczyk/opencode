import { expect } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { eq, sql } from "drizzle-orm"
import { TestLLM } from "@opencode/ai/testing"
import { LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { LayerNodePlatform } from "../src/effect/app-node-platform"
import { Database } from "../src/database/database"
import { Bus } from "../src/bus"
import { EventSequenceTable, EventTable } from "../src/event/sql"
import { Project } from "../src/project"
import { ProjectTable } from "../src/project/sql"
import { Location } from "../src/location"
import { LocationServiceMap } from "../src/location-service-map"
import { Environment } from "../src/environment/index"
import { Shell } from "../src/shell"
import { Plugin } from "../src/plugin"
import { PersistentPty } from "../src/persistent-pty"
import { Watcher } from "../src/filesystem/watcher"
import { Job } from "../src/job"
import { Form } from "../src/form"
import { Permission } from "../src/permission"
import { AbsolutePath } from "../src/schema"
import { Session } from "../src/session"
import { SessionEvent } from "../src/session/event"
import { SessionTable, InstructionStateTable } from "../src/session/sql"
import { InstructionState } from "../src/session/instruction-state"
import { Instructions } from "../src/instructions/index"
import { MkChadAdmission } from "../src/session/mkchad-admission"
import { MkChadDirectory } from "../src/session/mkchad-directory"
import { MkChadInspect } from "../src/session/mkchad-inspect"
import { SessionRunnerModel } from "../src/session/runner/model"
import { SessionStore } from "../src/session/store"
import { SessionModelTransport } from "../src/session/model-transport"
import { WorktreeTable } from "../src/worktree/sql"
import { testEffect } from "./lib/effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { initRepo, git } from "./fixture/git"
import { disabledPersistentPtyLayer } from "./fixture/persistent-pty"

const sentinel = TestLLM.testLayer({ fallback: TestLLM.text("done", "u12") })
const nodes = LayerNode.group([Session.node, MkChadDirectory.node, MkChadInspect.node, SessionStore.node, Database.node, Bus.node, Job.node, LocationServiceMap.node])
const replacements = [
  Global.node.replace(tempGlobalLayer), offlineModels,
  Watcher.node.replace(Watcher.configured({ enabled: false })),
  PersistentPty.node.replace(disabledPersistentPtyLayer),
  Bus.node.replace(Bus.configured({ persist: true })),
  LayerNodePlatform.aiClient.replace(sentinel),
  SessionRunnerModel.node.replace(Layer.succeed(SessionRunnerModel.Service, {
    select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
    resolve: () => Effect.succeed(SessionRunnerModel.resolved(LanguageModel.make({
      id: "u12", provider: "fixture", api: OpenAIChat.api.with({ baseURL: "https://example.test", metadataKey: "openai" }),
    }), { capabilities: { tools: true, input: ["text"], output: ["text"] }, cost: [], limit: { context: 200_000, output: 32_000 } })),
  })),
]
const it = testEffect(Layer.merge(sentinel, AppNodeBuilder.build(nodes, replacements)))
const setup = Effect.gen(function* () {
  const tmp = yield* tmpdirScoped()
  const source = AbsolutePath.make(`${tmp.path}/source`)
  const root = AbsolutePath.make(`${tmp.path}/destination`)
  const destination = AbsolutePath.make(`${root}/nested`)
  yield* Effect.promise(async () => {
    await mkdir(destination, { recursive: true })
    await initRepo(source)
    await initRepo(root)
    await git(source, "remote", "add", "origin", "https://example.test/u12/project.git")
    await git(root, "remote", "add", "origin", "git@example.test:u12/project.git")
  })
  const sessions = yield* Session.Service
  const db = (yield* Database.Service).db
  const bus = yield* Bus.Service
  const selected = yield* sessions.create({ location: { directory: source }, title: "U12 selected", metadata: { fixture: "u12" }, permissions: [{ action: "read", resource: "*", effect: "ask" }] })
  const other = yield* sessions.create({ location: selected.location })
  yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: selected.id, delta: {} })
  yield* bus.publish(SessionEvent.InstructionsUpdated, { sessionID: other.id, delta: {} })
  const directory = yield* MkChadDirectory.Service
  const locations = yield* LocationServiceMap.Service
  const local = yield* locations.contextEffect(selected.location)
  yield* Context.get(local, Plugin.Service).awaitActivation
  const snapshot = Effect.gen(function* () {
    return {
      sessions: yield* db.select().from(SessionTable).all().pipe(Effect.orDie),
      projects: yield* db.select().from(ProjectTable).all().pipe(Effect.orDie),
      registered: yield* db.select().from(WorktreeTable).all().pipe(Effect.orDie),
      instructions: yield* db.select().from(InstructionStateTable).all().pipe(Effect.orDie),
      events: yield* db.select().from(EventTable).all().pipe(Effect.orDie),
      sequences: yield* db.select().from(EventSequenceTable).all().pipe(Effect.orDie),
    }
  })
  return { sessions, db, bus, selected, other, directory, locations, local, source, root, destination, snapshot,
    request: { sessionID: selected.id, expectedSource: source, destination }, admission: MkChadAdmission.make(db) }
})

it.live("valid existing clone commits one native fact with coherent registration, reset, exact read and replay; noop writes nothing", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const before = yield* f.snapshot
    let notices = 0
    yield* f.bus.listen((event) => event.type !== SessionEvent.Moved.type ? Effect.void : Effect.gen(function* () {
      expect(yield* f.admission.observe(f.selected.id, { directory: f.destination })).toEqual({ control: "none", claims: 0 })
      notices++
    }))
    const result = yield* f.directory.change(f.request)
    expect(result).toMatchObject({ type: "completed", session: { id: f.selected.id, projectID: f.selected.projectID, location: { directory: f.destination }, subpath: "nested", metadata: f.selected.metadata } })
    if (result.type !== "completed") return yield* Effect.die("Expected confirmed directory commit")
    expect(notices).toBe(1)
    expect(yield* f.sessions.get(f.selected.id)).toEqual(result.session)
    expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
    expect(yield* f.sessions.get(f.other.id)).toEqual(f.other)
    expect(yield* InstructionState.current(f.db, f.other.id)).toEqual({})
    const committed = yield* f.snapshot
    expect(committed.projects).toEqual(before.projects)
    expect(committed.registered).toContainEqual(expect.objectContaining({ project_id: f.selected.projectID, directory: f.root }))
    expect(committed.events.filter((row) => row.type === Bus.versionedType(SessionEvent.Moved.type, 1))).toHaveLength(1)
    expect(yield* f.directory.change({ ...f.request, expectedSource: f.destination, destination: AbsolutePath.make(`${f.destination}/../nested`) })).toMatchObject({ type: "noop" })
    expect(yield* f.snapshot).toEqual(committed)
    yield* f.bus.remove(f.selected.id)
    yield* f.db.delete(SessionTable).where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie)
    yield* f.db.delete(WorktreeTable).where(eq(WorktreeTable.directory, f.root)).run().pipe(Effect.orDie)
    for (const row of committed.events.filter((row) => row.aggregate_id === f.selected.id))
      yield* f.bus.replay({ id: row.id, type: row.type, created: row.created, seq: row.seq, aggregateID: row.aggregate_id, data: row.data })
    expect(yield* f.sessions.get(f.selected.id)).toEqual(result.session)
    expect((yield* f.snapshot).registered).toEqual(committed.registered)
    expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
    expect(yield* f.sessions.inbox(f.selected.id)).toEqual([])
    const llm = yield* TestLLM.Test
    expect(yield* llm.requests()).toEqual([])
  }),
)

for (const reason of ["missing_directory", "not_directory", "not_git", "origin_missing", "origin_missing_source", "file_origin", "origin_mismatch", "stale_source"] as const)
  it.live(`released ${reason} refusal creates no Project, placement, registration or execution`, () => Effect.gen(function* () {
    const f = yield* setup
    const destination = AbsolutePath.make(`${f.root}-invalid`)
    yield* Effect.promise(async () => {
      if (reason === "missing_directory" || reason === "stale_source") return
      if (reason === "not_directory") return void await writeFile(destination, "file")
      await mkdir(destination)
      if (reason === "not_git") return
      await initRepo(destination)
      if (reason === "origin_mismatch") await git(destination, "remote", "add", "origin", "https://example.test/other/project.git")
      if (reason === "file_origin") await git(destination, "remote", "add", "origin", "file:///fixture/project.git")
      if (reason === "origin_missing_source") {
        await git(f.source, "remote", "remove", "origin")
        await git(destination, "remote", "add", "origin", "https://example.test/u12/project.git")
      }
    })
    const before = yield* f.snapshot
    expect(yield* f.directory.change({ ...f.request, destination, ...(reason === "stale_source" ? { expectedSource: f.root } : {}) })).toEqual({ type: "refused", reason: reason === "file_origin" || reason === "origin_missing_source" ? "origin_missing" : reason })
    expect(yield* f.snapshot).toEqual(before)
    expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
  }))

for (const failure of ["registration", "reset", "placement"] as const)
  it.live(`native ${failure} failure atomically rolls back event, registration, placement and baseline`, () => Effect.gen(function* () {
    const f = yield* setup
    const before = yield* f.snapshot
    yield* f.db.run(sql.raw(failure === "registration"
      ? "CREATE TRIGGER u12_fail BEFORE INSERT ON worktree BEGIN SELECT RAISE(ABORT, 'registration'); END"
      : failure === "reset"
        ? "CREATE TRIGGER u12_fail BEFORE DELETE ON instruction_state BEGIN SELECT RAISE(ABORT, 'reset'); END"
        : "CREATE TRIGGER u12_fail BEFORE UPDATE OF directory ON session_v2 BEGIN SELECT RAISE(ABORT, 'placement'); END")).pipe(Effect.orDie)
    expect(yield* f.directory.change(f.request)).toEqual({ type: "precommit_failed" })
    expect(yield* f.snapshot).toEqual(before)
    expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
    yield* f.db.run(sql`DROP TRIGGER u12_fail`).pipe(Effect.orDie)
    expect((yield* f.directory.change(f.request)).type).toBe("completed")
  }))

for (const category of ["queue", "steer", "job", "permission", "form", "unknown"] as const)
  it.live(`native ${category} blocks without cancellation or destination discovery`, () => Effect.gen(function* () {
    const f = yield* setup
    const jobs = yield* Job.Service
    if (category === "queue" || category === "steer") yield* f.sessions.synthetic({ sessionID: f.selected.id, text: "pending", delivery: category, resume: false })
    if (category === "job") yield* jobs.start({ id: "u12-held", type: "fixture", metadata: { sessionID: f.selected.id }, run: Effect.never })
    if (category === "permission") yield* Context.get(f.local, Permission.Service).ask({ sessionID: f.selected.id, action: "read", resources: ["fixture"] })
    if (category === "form") yield* Context.get(f.local, Form.Service).create({ sessionID: f.selected.id, title: "fixture", fields: [{ type: "string", key: "answer", title: "answer" }] })
    if (category === "unknown") {
      const store = yield* SessionStore.Service
      yield* store.claim(f.selected.id)
    }
    const before = yield* f.snapshot
    expect(yield* f.directory.change({ ...f.request, destination: AbsolutePath.make(`${f.root}/missing`) })).toEqual({ type: "refused", reason: "blocked" })
    expect(yield* f.snapshot).toEqual(before)
    if (category === "job") yield* jobs.cancel("u12-held")
  }))

for (const target of ["source", "destination"] as const)
  it.effect(`earlier ${target} placement claim blocks; timeout and interruption restore all fences`, () => Effect.gen(function* () {
    const f = yield* setup
    const entered = yield* Deferred.make<void>()
    const held = yield* f.admission.work({ location: { directory: target === "source" ? f.source : f.destination } }, Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))).pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.await(entered)
    const before = yield* f.snapshot
    const changing = yield* f.directory.change(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Effect.yieldNow
    yield* TestClock.adjust("5 seconds")
    expect(yield* Fiber.join(changing)).toEqual({ type: "refused", reason: "blocked" })
    expect(yield* f.snapshot).toEqual(before)
    yield* Fiber.interrupt(held)
    yield* f.admission.withLocation({ directory: f.source }, Effect.void)
    yield* f.admission.withLocation({ directory: f.destination }, Effect.void)
    expect((yield* f.directory.change(f.request)).type).toBe("completed")
  }))

it.live("postcommit notification loss restores admission; exact read reconciles once, stale dispatch never retries", () => Effect.gen(function* () {
  const f = yield* setup
  const notifying = yield* Deferred.make<void>()
  yield* f.bus.listen((event) => event.type !== SessionEvent.Moved.type ? Effect.void : Deferred.succeed(notifying, undefined).pipe(Effect.andThen(Effect.never)))
  const changing = yield* f.directory.change(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
  yield* Deferred.await(notifying)
  expect(yield* f.admission.observe(f.selected.id, { directory: f.destination })).toEqual({ control: "none", claims: 0 })
  yield* f.admission.withLocation({ directory: f.destination }, Effect.void)
  yield* Fiber.interrupt(changing)
  expect(Exit.isFailure(yield* Fiber.await(changing))).toBe(true)
  expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.destination)
  const committed = yield* f.snapshot
  expect(committed.events.filter((row) => row.type === Bus.versionedType(SessionEvent.Moved.type, 1))).toHaveLength(1)
  expect(committed.registered).toContainEqual(expect.objectContaining({ directory: f.root, project_id: f.selected.projectID }))
  expect(yield* f.directory.change({ ...f.request, destination: f.source })).toEqual({ type: "refused", reason: "stale_source" })
  expect(yield* f.snapshot).toEqual(committed)
}))

for (const cached of [false, true])
  it.live(`registered markerless root reuses native ownership with ${cached ? "empty cached" : "cold"} destination; child admission agrees`, () => Effect.gen(function* () {
    const f = yield* setup
    const root = AbsolutePath.make(`${f.root}-plain`)
    const destination = AbsolutePath.make(`${root}/nested`)
    yield* Effect.promise(() => mkdir(destination, { recursive: true }))
    if (cached) {
      const local = yield* f.locations.contextEffect({ directory: destination }).pipe(Effect.scoped)
      yield* Context.get(local, Plugin.Service).awaitActivation
      expect(Context.get(local, Location.Service).project.id).not.toBe(f.selected.projectID)
    }
    yield* f.db.insert(WorktreeTable).values({ project_id: f.selected.projectID, directory: root }).run().pipe(Effect.orDie)
    const before = yield* f.snapshot
    expect((yield* f.directory.change({ ...f.request, destination })).type).toBe("completed")
    expect((yield* f.snapshot).projects).toEqual(before.projects)
    const local = yield* f.locations.contextEffect({ directory: destination })
    yield* Context.get(local, Plugin.Service).awaitActivation
    expect(Context.get(local, Location.Service).project).toEqual({ id: f.selected.projectID, directory: root, canonical: f.source })
    const child = yield* f.sessions.create({ parentID: f.selected.id })
    expect(child).toMatchObject({ projectID: f.selected.projectID, subpath: "nested", location: { directory: destination } })
    expect((yield* f.snapshot).projects).toEqual(before.projects)
    const inspect = yield* MkChadInspect.Service
    expect((yield* inspect.inspect(child.id)).location).toEqual({ classification: "registered_directory", root })
  }))

it.live("missing identity is native not-found; canonical noop needs no extant source or idle state", () => Effect.gen(function* () {
  const f = yield* setup
  expect((yield* f.directory.change({ ...f.request, sessionID: Session.ID.make("ses_missing") }).pipe(Effect.flip))._tag).toBe("Session.NotFoundError")
  const missing = AbsolutePath.make(`${f.source}/missing`)
  yield* f.db.update(SessionTable).set({ directory: missing, time_suspended: 1 }).where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie)
  const before = yield* f.snapshot
  expect((yield* f.directory.change({ ...f.request, expectedSource: missing, destination: AbsolutePath.make(`${missing}/../missing`) })).type).toBe("noop")
  expect(yield* f.snapshot).toEqual(before)
}))

it.live("next explicit request establishes the destination baseline; source instruction notices and siblings remain durable", () => Effect.gen(function* () {
  const f = yield* setup
  const source = Instructions.make({ key: Instructions.Key.make("u12/baseline"), codec: Schema.toCodecJson(Schema.String), read: Effect.succeed("SOURCE_POLICY"), render: { initial: String, changed: (_old, value) => value, removed: String } })
  yield* InstructionState.prepare(f.db, f.bus, source, f.selected.id)
  const history = yield* f.sessions.messages({ sessionID: f.selected.id })
  expect(history.some((message) => message.type === "system" && message.text.includes("SOURCE_POLICY"))).toBe(true)
  yield* Effect.promise(() => writeFile(`${f.destination}/AGENTS.md`, "DESTINATION_POLICY"))
  const llm = yield* TestLLM.Test
  expect((yield* f.directory.change(f.request)).type).toBe("completed")
  expect(yield* llm.requests()).toEqual([])
  yield* f.sessions.prompt({ sessionID: f.selected.id, text: "explicit next input" })
  yield* f.sessions.wait(f.selected.id)
  const requests = JSON.stringify(yield* llm.requests())
  expect(requests).toContain("DESTINATION_POLICY")
  expect(requests).not.toContain("SOURCE_POLICY")
  const visible = yield* f.sessions.messages({ sessionID: f.selected.id })
  expect(visible.filter((message) => history.some((old) => old.id === message.id))).toEqual(history)
  expect(yield* InstructionState.current(f.db, f.other.id)).toEqual({})
}))

for (const changed of ["directory", "project", "deleted"] as const)
  testEffect(Layer.empty).live(`live ${changed} predecessor assertion shares the immediate native publication transaction`, () => Effect.gen(function* () {
    let invalidate = Effect.void
    yield* Effect.gen(function* () {
      const f = yield* setup
      if (changed === "project") yield* f.db.insert(ProjectTable).values({ id: Project.ID.global, worktree: f.root, sandboxes: [] }).run().pipe(Effect.orDie)
      const before = yield* f.snapshot
      invalidate = changed === "deleted"
        ? f.db.delete(SessionTable).where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie, Effect.asVoid)
        : f.db.update(SessionTable).set(changed === "directory" ? { directory: f.root } : { project_id: Project.ID.global })
          .where(eq(SessionTable.id, f.selected.id)).run().pipe(Effect.orDie, Effect.asVoid)
      expect(yield* f.directory.change(f.request)).toEqual({ type: "precommit_failed" })
      expect(yield* f.snapshot).toEqual(before)
      expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
    }).pipe(Effect.provide(Layer.merge(sentinel, AppNodeBuilder.build(nodes, [
      ...replacements,
      Bus.node.replace(Bus.configured({ persist: true }).mapLayer((layer) => Layer.effect(Bus.Service, Effect.gen(function* () {
        const bus = yield* Bus.Service
        return { ...bus, publish: (definition, data, options) => bus.publish(definition, data,
          definition.type !== SessionEvent.Moved.type ? options : { ...options, beforeProject: invalidate.pipe(Effect.andThen(options?.beforeProject ?? Effect.void)) }),
        } satisfies Bus.Interface
      })).pipe(Layer.provide(layer)))),
    ]))))
  }))

for (const direction of ["outbound", "inbound"] as const)
  testEffect(Layer.empty).effect(`an actual native ${direction} move in flight prevents directory mutation before commit`, () => Effect.gen(function* () {
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    yield* Effect.gen(function* () {
      const f = yield* setup
      const moving = yield* f.sessions.move({ sessionID: direction === "outbound" ? f.selected.id : f.other.id, directory: f.destination })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      const before = yield* f.snapshot
      const changing = yield* f.directory.change(f.request).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Effect.yieldNow
      yield* TestClock.adjust("5 seconds")
      expect(yield* Fiber.join(changing)).toEqual({ type: "refused", reason: "blocked" })
      expect(yield* f.snapshot).toEqual(before)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(moving)
      yield* f.admission.withLocation({ directory: f.destination }, Effect.void)
      yield* f.admission.withLocation({ directory: f.source }, Effect.void)
    }).pipe(Effect.provide(Layer.merge(sentinel, AppNodeBuilder.build(nodes, [
      ...replacements,
      Bus.node.replace(Bus.configured({ persist: true }).mapLayer((layer) => Layer.effect(Bus.Service, Effect.gen(function* () {
        const bus = yield* Bus.Service
        return { ...bus, publish: (definition, data, options) => (definition.type !== SessionEvent.Moved.type ? Effect.void :
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))).pipe(Effect.andThen(bus.publish(definition, data, options))),
        } satisfies Bus.Interface
      })).pipe(Layer.provide(layer)))),
    ]))))
  }))

it.live("dirty existing repositories retain bytes, indexes, branches and worktree lists unchanged", () => Effect.gen(function* () {
  const f = yield* setup
  yield* Effect.promise(async () => {
    for (const root of [f.source, f.root]) {
      await writeFile(`${root}/tracked`, "staged")
      await git(root, "add", "tracked")
      await writeFile(`${root}/tracked`, "unstaged")
      await writeFile(`${root}/untracked`, "retained bytes")
    }
  })
  const snapshot = () => [f.source, f.root].map((root) => ({
    status: execFileSync("git", ["--no-optional-locks", "status", "--porcelain=v1"], { cwd: root }).toString(),
    index: execFileSync("git", ["ls-files", "--stage"], { cwd: root }).toString(),
    branch: execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root }).toString(),
    worktrees: execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: root }).toString(),
  }))
  const before = snapshot()
  const bytes = yield* Effect.promise(() => Promise.all([f.source, f.root].flatMap((root) => ["tracked", "untracked", ".git/index"].map((name) => readFile(`${root}/${name}`)))))
  expect((yield* f.directory.change(f.request)).type).toBe("completed")
  expect(snapshot()).toEqual(before)
  expect(yield* Effect.promise(() => Promise.all([f.source, f.root].flatMap((root) => ["tracked", "untracked", ".git/index"].map((name) => readFile(`${root}/${name}`)))))).toEqual(bytes)
}))

it.live("active native execution and a terminal Job's unclosed finalizer refuse without interrupting either owner", () => Effect.gen(function* () {
  const f = yield* setup
  const llm = yield* TestLLM.Test
  const gate = yield* llm.gate()
  yield* f.sessions.prompt({ sessionID: f.selected.id, text: "existing explicit work" })
  yield* gate.started
  const before = yield* f.snapshot
  expect(yield* f.directory.change(f.request)).toEqual({ type: "refused", reason: "blocked" })
  expect(yield* f.snapshot).toEqual(before)
  expect(yield* llm.requests()).toHaveLength(1)
  yield* gate.release
  yield* f.sessions.wait(f.selected.id)
  const jobs = yield* Job.Service
  const closing = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
  yield* jobs.start({ id: "u12-closing", type: "fixture", metadata: { sessionID: f.selected.id }, run:
    Effect.addFinalizer(() => Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(release)))).pipe(Effect.as("done")),
  })
  yield* Deferred.await(closing)
  expect(yield* f.directory.change(f.request)).toEqual({ type: "refused", reason: "blocked" })
  expect((yield* f.sessions.get(f.selected.id)).location.directory).toBe(f.source)
  yield* Deferred.succeed(release, undefined)
}))

for (const occupied of ["session", "global Form"] as const)
  it.live(`registered markerless root refuses an incompatible cached ${occupied} owner without disposal`, () => Effect.gen(function* () {
    const f = yield* setup
    const root = AbsolutePath.make(`${f.root}-occupied`)
    const destination = AbsolutePath.make(`${root}/nested`)
    yield* Effect.promise(() => mkdir(destination, { recursive: true }))
    if (occupied === "session") yield* f.sessions.create({ location: { directory: destination } })
    const local = yield* f.locations.contextEffect({ directory: destination })
    yield* Context.get(local, Plugin.Service).awaitActivation
    const forms = Context.get(local, Form.Service)
    const form = occupied === "global Form" ? yield* forms.create({ sessionID: "global", title: "retained", fields: [{ type: "string", key: "answer", title: "answer" }] }) : undefined
    yield* f.db.insert(WorktreeTable).values({ project_id: f.selected.projectID, directory: root }).run().pipe(Effect.orDie)
    const before = yield* f.snapshot
    expect(yield* f.directory.change({ ...f.request, destination })).toEqual({ type: "refused", reason: "blocked" })
    expect(yield* f.snapshot).toEqual(before)
    const next = yield* f.locations.contextEffect({ directory: destination })
    expect(Context.get(next, Form.Service)).toBe(forms)
    if (form) {
      yield* forms.reply({ id: form.id, answer: { answer: "still usable" } })
      expect(yield* forms.state(form.id)).toEqual({ status: "answered", answer: { answer: "still usable" } })
    }
  }))

for (const outcome of ["held", "failed", "compatible"] as const)
  it.live(`markerless cache with an unassociated native Shell process finalizer: ${outcome}`, () => Effect.gen(function* () {
    const f = yield* setup
    const root = AbsolutePath.make(`${f.root}-closing`)
    const destination = AbsolutePath.make(`${root}/nested`)
    yield* Effect.promise(() => mkdir(destination, { recursive: true }))
    if (outcome === "compatible") yield* f.db.insert(WorktreeTable).values({ project_id: f.selected.projectID, directory: root }).run().pipe(Effect.orDie)
    const local = yield* f.locations.contextEffect({ directory: destination })
    yield* Context.get(local, Plugin.Service).awaitActivation
    expect(Context.get(local, Location.Service).project.id === f.selected.projectID).toBe(outcome === "compatible")
    const shell = Context.get(local, Shell.Service)
    const observeActivity = shell.observeActivity
    if (!observeActivity) return yield* Effect.die("Missing native Shell closure observation")
    const environment = Context.get(local, Environment.Service)
    const closing = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      const info = yield* shell.create({
        shell: process.platform === "win32" ? "cmd.exe" : "sh",
        command: "exit 0",
        timeout: 0,
        environment: {
          ...environment,
          spawner: {
            ...environment.spawner,
            spawn: (command) => environment.spawner.spawn(command).pipe(Effect.tap(() =>
              Effect.addFinalizer(() => Deferred.succeed(closing, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(outcome === "failed" ? Effect.die("real U12 Shell closure failure") : Effect.void),
              )),
            )),
          },
        },
      })
      yield* Deferred.await(closing)
      expect((yield* shell.wait(info.id)).status).toBe("exited")
      expect(yield* shell.list()).toEqual([])
      expect(yield* observeActivity()).toEqual({ active: true, known: true })
      if (outcome === "failed") {
        yield* Deferred.succeed(release, undefined)
        yield* observeActivity().pipe(
          Effect.tap(() => Effect.yieldNow),
          Effect.repeat({ until: (state) => !state.known }),
          Effect.timeout("2 seconds"),
        )
      }
      if (outcome !== "compatible") yield* f.db.insert(WorktreeTable).values({ project_id: f.selected.projectID, directory: root }).run().pipe(Effect.orDie)
      const before = yield* f.snapshot
      const changing = yield* f.directory.change({ ...f.request, destination }).pipe(Effect.forkScoped({ startImmediately: true }))
      const result = yield* (outcome === "compatible" ? Fiber.join(changing) : Effect.raceFirst(
        Fiber.join(changing),
        f.sessions.get(f.selected.id).pipe(
          Effect.tap(() => Effect.yieldNow),
          Effect.repeat({ until: (session) => session.location.directory === destination }),
          Effect.as({ type: "committed_before_closure" as const }),
        ),
      )).pipe(Effect.timeout("2 seconds"))
      if (outcome === "compatible") expect(result.type).toBe("completed")
      if (outcome !== "compatible") {
        expect(result).toEqual({ type: "refused", reason: "blocked" })
        expect(yield* f.snapshot).toEqual(before)
      }
      expect(Context.get(yield* f.locations.contextEffect({ directory: destination }), Shell.Service)).toBe(shell)
      expect(yield* observeActivity()).toEqual(outcome === "failed" ? { active: false, known: false } : { active: true, known: true })
      expect(yield* f.admission.observe(f.selected.id, f.selected.location)).toEqual({ control: "none", claims: 0 })
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
  }))

it.live("most-specific registered root agrees with runtime subpath; new marked native ownership supersedes markerless registration", () => Effect.gen(function* () {
  const f = yield* setup
  const root = AbsolutePath.make(`${f.source}/registered`)
  const destination = AbsolutePath.make(`${root}/nested`)
  yield* Effect.promise(() => mkdir(destination, { recursive: true }))
  yield* f.db.insert(WorktreeTable).values({ project_id: f.selected.projectID, directory: root }).run().pipe(Effect.orDie)
  expect(yield* f.directory.change({ ...f.request, destination })).toMatchObject({ type: "completed", session: { subpath: "nested" } })
  const local = yield* f.locations.contextEffect({ directory: destination })
  expect(Context.get(local, Location.Service).project.directory).toBe(root)
  expect(yield* f.sessions.create({ parentID: f.selected.id })).toMatchObject({ subpath: "nested" })
  const plain = AbsolutePath.make(`${f.root}-new-marked`)
  yield* Effect.promise(() => mkdir(plain))
  yield* f.db.insert(WorktreeTable).values({ project_id: f.selected.projectID, directory: plain }).run().pipe(Effect.orDie)
  yield* Effect.promise(async () => {
    await initRepo(plain)
    await git(plain, "remote", "add", "origin", "https://example.test/new/native.git")
  })
  const native = yield* f.sessions.create({ location: { directory: plain } })
  expect(native.projectID).not.toBe(f.selected.projectID)
}))

it.live("an existing markerless primary root accepts its nested directory and atomically establishes native registration", () => Effect.gen(function* () {
  const f = yield* setup
  const root = AbsolutePath.make(`${f.root}-primary`)
  const destination = AbsolutePath.make(`${root}/nested`)
  yield* Effect.promise(() => mkdir(destination, { recursive: true }))
  const selected = yield* f.sessions.create({ location: { directory: root } })
  const before = yield* f.snapshot
  expect(yield* f.directory.change({ sessionID: selected.id, expectedSource: root, destination })).toMatchObject({ type: "completed", session: { projectID: selected.projectID, subpath: "nested" } })
  expect((yield* f.snapshot).projects).toEqual(before.projects)
  const local = yield* f.locations.contextEffect({ directory: destination })
  expect(Context.get(local, Location.Service).project).toEqual({ id: selected.projectID, directory: root, canonical: root })
  expect(yield* f.sessions.create({ parentID: selected.id })).toMatchObject({ projectID: selected.projectID, subpath: "nested" })
}))

testEffect(Layer.empty).live("native warm connection closes only after committed placement, never on refusal, failure or noop", () => Effect.gen(function* () {
  const closed: Session.ID[] = []
  let assertPlacement = Effect.void
  yield* Effect.gen(function* () {
    const f = yield* setup
    assertPlacement = f.sessions.get(f.selected.id).pipe(Effect.map((selected) => {
      expect(selected.location.directory).toBe(f.destination)
    }), Effect.orDie)
    expect(yield* f.directory.change({ ...f.request, expectedSource: f.root })).toEqual({ type: "refused", reason: "stale_source" })
    yield* f.db.run("CREATE TRIGGER u12_transport_fail BEFORE INSERT ON worktree BEGIN SELECT RAISE(ABORT, 'rollback'); END").pipe(Effect.orDie)
    expect(yield* f.directory.change(f.request)).toEqual({ type: "precommit_failed" })
    expect(closed).toEqual([])
    yield* f.db.run("DROP TRIGGER u12_transport_fail").pipe(Effect.orDie)
    expect((yield* f.directory.change(f.request)).type).toBe("completed")
    expect(closed).toEqual([f.selected.id])
    expect((yield* f.directory.change({ ...f.request, expectedSource: f.destination })).type).toBe("noop")
    expect(closed).toEqual([f.selected.id])
  }).pipe(Effect.provide(Layer.merge(sentinel, AppNodeBuilder.build(nodes, [
    ...replacements,
    SessionModelTransport.node.replace(SessionModelTransport.node.mapLayer((layer) => Layer.effect(SessionModelTransport.Service, Effect.gen(function* () {
      const transport = yield* SessionModelTransport.Service
      return { ...transport, close: (id) => Effect.gen(function* () {
        yield* assertPlacement
        closed.push(id)
        yield* transport.close(id)
      }) } satisfies SessionModelTransport.Interface
    })).pipe(Layer.provide(layer)))),
  ]))))
}))
