import { expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { eq } from "drizzle-orm"
import { writeFile } from "node:fs/promises"
import { TestLLM } from "@opencode/ai/testing"
import { LanguageModel } from "@opencode/ai"
import { OpenAIChat } from "@opencode/ai/protocols"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { LocationLifecycle } from "@opencode/core/location-lifecycle"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionRunner } from "@opencode/core/session/runner/index"
import { SessionRunnerLLM } from "@opencode/core/session/runner/llm"
import { InstructionState } from "@opencode/core/session/instruction-state"
import { MkChadContextReload } from "@opencode/core/session/mkchad-context-reload"
import { MkChadDirectory } from "@opencode/core/session/mkchad-directory"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { SessionMessageTable, SessionTable } from "@opencode/core/session/sql"
import { SessionContext } from "@opencode/core/session/context"
import { SessionHistory } from "@opencode/core/session/history"
import { KVTable } from "@opencode/core/kv/sql"
import { EventTable } from "@opencode/core/event/sql"
import { Job } from "@opencode/core/job"
import { Form } from "@opencode/core/form"
import { Permission } from "@opencode/core/permission"
import { Shell } from "@opencode/core/shell"
import { Plugin } from "@opencode/core/plugin"
import { Tool } from "@opencode/core/tool"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { AbsolutePath } from "@opencode/schema/schema"
import { testEffect } from "./lib/effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { offlineModels } from "./fixture/models"
import { execFileSync } from "node:child_process"
import { executeTool, toolIdentity } from "./lib/tool"
import { Environment } from "@opencode/core/environment/index"
import { Config } from "@opencode/core/config"

const sentinel = TestLLM.testLayer({})
const nodes = LayerNode.group([
  MkChadContextReload.node,
  MkChadDirectory.node,
  Session.node,
  Database.node,
  Bus.node,
  LocationServiceMap.node,
  SessionExecution.node,
  Job.node,
])
const replacements = [
  offlineModels,
  Bus.node.replace(Bus.configured({ persist: true })),
  Watcher.node.replace(Watcher.configured({ enabled: false })),
  LayerNodePlatform.llmClient.replace(sentinel),
  SessionRunnerModel.node.replace(
    Layer.succeed(SessionRunnerModel.Service, {
      resolve: () =>
        Effect.succeed(
          SessionRunnerModel.resolved(LanguageModel.make({ id: "u21", provider: "fixture", route: OpenAIChat.route }), {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            cost: [],
            limit: { context: 200_000, output: 32_000 },
          }),
        ),
    }),
  ),
]
const it = testEffect(Layer.merge(sentinel, AppNodeBuilder.build(nodes, replacements)))
const noArchive = testEffect(
  Layer.merge(
    sentinel,
    AppNodeBuilder.build(nodes, [...replacements, Bus.node.replace(Bus.configured({ persist: false }))]),
  ),
)
const setup = Effect.gen(function* () {
  const tmp = yield* tmpdirScoped()
  const directory = AbsolutePath.make(tmp.path)
  yield* Effect.promise(() => writeFile(`${directory}/AGENTS.md`, "U21_INITIAL_POLICY"))
  const sessions = yield* Session.Service
  const reload = yield* MkChadContextReload.Service
  const db = (yield* Database.Service).db
  const bus = yield* Bus.Service
  const llm = yield* TestLLM.Test
  const locations = yield* LocationServiceMap.Service
  const selected = yield* sessions.create({
    location: { directory },
    title: "preserved",
    metadata: { u21: "preserved" },
    permissions: [{ action: "u21", resource: "*", effect: "ask" }],
  })
  const other = yield* sessions.create({ location: selected.location })
  const local = yield* locations.contextEffect(selected.location)
  const discovery = Context.get(local, InstructionDiscovery.Service)
  const edit = (content: string) =>
    Effect.promise(() => writeFile(`${directory}/AGENTS.md`, content)).pipe(
      Effect.andThen(
        discovery.transform((editor) =>
          editor.add(new InstructionDiscovery.File({ path: AbsolutePath.make(`${directory}/AGENTS.md`), content })),
        ),
      ),
    )
  const prompt = (id: Session.ID, text: string) =>
    llm
      .push(TestLLM.text("done", "u21"))
      .pipe(Effect.andThen(sessions.prompt({ sessionID: id, text })), Effect.andThen(sessions.wait(id)))
  return {
    sessions,
    reload,
    selected,
    other,
    db,
    bus,
    llm,
    local,
    locations,
    edit,
    prompt,
    admission: MkChadAdmission.make(db),
  }
})

for (const mode of ["idle", "active", "replay", "no-archive"] as const)
  (mode === "no-archive" ? noArchive : it).effect(
    `U21 ${mode} reload preserves history/Location and next explicit model request has a fresh baseline`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup
        yield* f.prompt(f.selected.id, "first")
        yield* f.prompt(f.other.id, "other")
        const otherBaseline = yield* InstructionState.current(f.db, f.other.id)
        yield* f.edit("U21_OLD_OPERATIVE_UPDATE")
        yield* f.prompt(f.selected.id, "chronological update")
        expect(JSON.stringify((yield* f.llm.requests()).at(-1))).toContain("U21_OLD_OPERATIVE_UPDATE")
        let releaseGate = Effect.void
        if (mode === "active") {
          const gate = yield* f.llm.gate()
          yield* f.llm.push(TestLLM.text("held", "u21"))
          yield* f.sessions.prompt({ sessionID: f.selected.id, text: "existing active work" })
          yield* gate.started
          releaseGate = gate.release
          yield* Effect.addFinalizer(() => gate.release)
        }
        yield* f.edit("U21_FRESH_BASELINE")
        const current = yield* f.sessions.get(f.selected.id)
        const before = yield* f.sessions.messages({ sessionID: f.selected.id })
        const count = (yield* f.llm.requests()).length
        expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
          type: mode === "active" ? "interrupted_complete" : "idle_complete",
        })
        yield* releaseGate
        expect((yield* f.llm.requests()).length).toBe(count)
        expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
        expect(yield* InstructionState.current(f.db, f.other.id)).toEqual(otherBaseline)
        if (mode === "no-archive") expect(yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)).toEqual([])
        const after = yield* f.sessions.messages({ sessionID: f.selected.id })
        if (mode !== "active") expect(after).toEqual(before)
        expect(yield* f.sessions.get(f.selected.id)).toMatchObject({
          id: current.id,
          title: current.title,
          metadata: current.metadata,
          location: current.location,
          projectID: current.projectID,
        })
        expect(Context.get(f.local, LocationLifecycle.Service).isClosed()).toBe(false)
        expect(Context.get(yield* f.locations.contextEffect(current.location), InstructionDiscovery.Service)).toBe(
          Context.get(f.local, InstructionDiscovery.Service),
        )
        if (mode === "replay") {
          const events = (yield* f.db
            .select()
            .from(EventTable)
            .where(eq(EventTable.aggregate_id, current.id))
            .all()
            .pipe(Effect.orDie)).toSorted((a, b) => a.seq - b.seq)
          yield* f.bus.remove(current.id)
          yield* f.db.delete(SessionTable).where(eq(SessionTable.id, current.id)).run().pipe(Effect.orDie)
          for (const row of events)
            yield* f.bus.replay({
              id: row.id,
              type: row.type,
              created: row.created,
              seq: row.seq,
              aggregateID: row.aggregate_id,
              data: row.data,
            })
          expect(yield* f.sessions.messages({ sessionID: current.id })).toEqual(after)
        }
        yield* f.admission.work({ sessionID: current.id }, Effect.void)
        yield* f.prompt(current.id, "explicit next input")
        const next = JSON.stringify((yield* f.llm.requests()).at(-1))
        expect(next).toContain("U21_FRESH_BASELINE")
        expect(next).not.toContain("U21_INITIAL_POLICY")
        expect(next).not.toContain("U21_OLD_OPERATIVE_UPDATE")
        const notices = after.filter((message) => message.type === "system")
        expect(
          (yield* f.sessions.messages({ sessionID: current.id })).filter((message) =>
            notices.some((notice) => notice.id === message.id),
          ),
        ).toEqual(notices)
        yield* f.edit("U21_LATER_CHRONOLOGICAL_UPDATE")
        yield* f.prompt(current.id, "ordinary refresh")
        const later = JSON.stringify((yield* f.llm.requests()).at(-1))
        expect(later).toContain("U21_FRESH_BASELINE")
        expect(later).toContain("U21_LATER_CHRONOLOGICAL_UPDATE")
      }),
  )

for (const boundary of ["after-reset", "before-reset", "empty-prefix"] as const)
  it.effect(`U21 fork ${boundary} retains explicit retirement in next request, preview and replay`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      yield* f.prompt(f.selected.id, "first")
      yield* f.edit("U21_FORK_OLD_POLICY")
      yield* f.prompt(f.selected.id, "old chronological input")
      const oldHistory = yield* f.sessions.messages({ sessionID: f.selected.id, order: "asc" })
      yield* f.edit("U21_FORK_RESET_BASELINE")
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "idle_complete" })
      yield* f.prompt(f.selected.id, "establish reset baseline")
      const parentCutoff = yield* InstructionState.controlCutoff(f.db, f.selected.id)
      yield* f.edit("U21_FORK_FRESH_POLICY")
      yield* f.prompt(f.selected.id, "post-reset chronological input")
      const adopted = yield* InstructionState.current(f.db, f.selected.id)
      const count = (yield* f.llm.requests()).length
      const before =
        boundary === "before-reset"
          ? oldHistory.at(-1)!.id
          : boundary === "empty-prefix"
            ? oldHistory[0]!.id
            : undefined
      const fork = yield* f.sessions.fork({ sessionID: f.selected.id, before })
      const visible = yield* f.sessions.messages({ sessionID: fork.id, order: "asc" })
      const parentHistory = yield* f.sessions.messages({ sessionID: f.selected.id, order: "asc" })
      const prefix = before
        ? parentHistory.slice(
            0,
            parentHistory.findIndex((message) => message.id === before),
          )
        : parentHistory
      expect(visible.map(({ id, ...message }) => message)).toEqual(prefix.map(({ id, ...message }) => message))
      expect(yield* InstructionState.current(f.db, fork.id)).toEqual(adopted)
      expect((yield* f.llm.requests()).length).toBe(count)
      if (boundary !== "empty-prefix") expect(JSON.stringify(visible)).toContain("U21_FORK_OLD_POLICY")
      const copied = yield* f.db
        .select()
        .from(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, fork.id))
        .all()
        .pipe(Effect.orDie)
      const expectedCutoff = Math.min(parentCutoff, Math.max(-1, ...copied.map((row) => row.seq)) + 1)
      if (boundary === "before-reset") expect(expectedCutoff).toBeLessThan(parentCutoff)
      const context = Context.get(f.local, SessionContext.Service)
      if (boundary !== "after-reset") yield* f.edit("U21_FORK_NEW_UPDATE")
      for (const phase of ["live", "replayed"] as const) {
        if (phase === "replayed") {
          const events = (yield* f.db
            .select()
            .from(EventTable)
            .where(eq(EventTable.aggregate_id, fork.id))
            .all()
            .pipe(Effect.orDie)).toSorted((a, b) => a.seq - b.seq)
          // A later parent reset must not change the frozen fork fact on replay.
          expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "idle_complete" })
          expect(yield* InstructionState.controlCutoff(f.db, f.selected.id)).toBeGreaterThan(parentCutoff)
          yield* f.bus.remove(fork.id)
          yield* f.db.delete(SessionTable).where(eq(SessionTable.id, fork.id)).run().pipe(Effect.orDie)
          yield* f.db
            .delete(KVTable)
            .where(eq(KVTable.key, `mkchad.instructions-reset:${fork.id}`))
            .run()
            .pipe(Effect.orDie)
          for (const row of events)
            yield* f.bus.replay({
              id: row.id,
              type: row.type,
              created: row.created,
              seq: row.seq,
              aggregateID: row.aggregate_id,
              data: row.data,
            })
        }
        yield* f.prompt(fork.id, `${phase} explicit next input`)
        const request = (yield* f.llm.requests()).at(-1)!
        const next = JSON.stringify(request)
        expect(next).toContain("U21_FORK_FRESH_POLICY")
        expect(next).not.toContain("U21_FORK_OLD_POLICY")
        expect(next).not.toContain("U21_INITIAL_POLICY")
        expect(
          JSON.stringify(request.messages.filter((message) => message.role === "system")).includes(
            "U21_FORK_FRESH_POLICY",
          ),
        ).toBe(boundary === "after-reset")
        if (boundary !== "after-reset") expect(next).toContain("U21_FORK_NEW_UPDATE")
        expect(yield* InstructionState.controlCutoff(f.db, fork.id)).toBe(expectedCutoff)
        const selection = yield* context.select(fork.id)
        const preview = yield* SessionHistory.preview(f.db, fork.id, selection.instructions, "local")
        expect(preview.initial).toContain("U21_FORK_FRESH_POLICY")
        expect(JSON.stringify(preview)).not.toContain("U21_FORK_OLD_POLICY")
        expect(JSON.stringify(preview.messages).includes("U21_FORK_FRESH_POLICY")).toBe(boundary === "after-reset")
        if (boundary !== "after-reset") expect(JSON.stringify(preview.messages)).toContain("U21_FORK_NEW_UPDATE")
        expect((yield* f.sessions.messages({ sessionID: fork.id, order: "asc" })).slice(0, visible.length)).toEqual(
          visible,
        )
      }
      const fact = yield* f.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, fork.id))
        .all()
        .pipe(Effect.orDie)
      expect(fact.find((row) => row.type === Bus.versionedType(SessionEvent.Forked.type, 2))?.data).toMatchObject({
        instructionControlCutoff: parentCutoff,
      })
      yield* f.edit("U21_FORK_NEW_UPDATE")
      yield* f.prompt(fork.id, "fork-authored chronological update")
      yield* f.prompt(fork.id, "subsequent request retains fork update")
      const later = JSON.stringify((yield* f.llm.requests()).at(-1))
      expect(later).toContain("U21_FORK_FRESH_POLICY")
      expect(later).toContain("U21_FORK_NEW_UPDATE")
      expect(later).not.toContain("U21_FORK_OLD_POLICY")
      const selection = yield* context.select(fork.id)
      expect(JSON.stringify(yield* SessionHistory.preview(f.db, fork.id, selection.instructions, "local"))).toContain(
        "U21_FORK_NEW_UPDATE",
      )
    }),
  )

for (const outcome of ["success", "defect", "timeout", "cancel"] as const)
  it.effect(`U21 awaits actual Job finalizer (${outcome}), fences controls and restores admission`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      yield* f.prompt(f.selected.id, "baseline")
      const baseline = yield* InstructionState.current(f.db, f.selected.id)
      const jobs = yield* Job.Service
      const started = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const job = yield* jobs.startTracked({
        id: "u21-job",
        type: "shell",
        metadata: { sessionID: f.selected.id },
        run: Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(closing, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(outcome === "defect" ? Effect.die("U21 real finalizer failure") : Effect.void),
            ),
          )
          yield* Deferred.succeed(started, undefined)
          return yield* Effect.never
        }),
      })
      yield* Deferred.await(started)
      const reloading = yield* f.reload.reload({ sessionID: f.selected.id }).pipe(Effect.forkScoped)
      yield* Deferred.await(closing)
      expect((yield* jobs.get(job.info.id))?.status).toBe("cancelled")
      expect((yield* jobs.observeExecution(job.execution)).state).toBe("unsettled")
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "refused",
        reason: "control_in_progress",
      })
      const directory = yield* MkChadDirectory.Service
      expect(
        yield* directory.change({
          sessionID: f.selected.id,
          expectedSource: f.selected.location.directory,
          destination: f.selected.location.directory,
        }),
      ).toEqual({ type: "refused", reason: "blocked" })
      expect((yield* f.sessions.prompt({ sessionID: f.selected.id, text: "fenced" }).pipe(Effect.flip))._tag).toBe(
        "MkChadControls.InProgress",
      )
      yield* f.sessions.synthetic({ sessionID: f.other.id, text: "unrelated progresses", resume: false })
      if (outcome === "timeout") yield* TestClock.adjust("5 seconds")
      if (outcome === "cancel") yield* Fiber.interrupt(reloading)
      else if (outcome !== "timeout") yield* Deferred.succeed(release, undefined)
      if (outcome !== "cancel")
        expect(yield* Fiber.join(reloading)).toMatchObject(
          outcome === "success" ? { type: "interrupted_complete" } : { type: "failed_before_reset", interrupted: true },
        )
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(outcome === "success" ? undefined : baseline)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      yield* Deferred.succeed(release, undefined)
    }),
  )

it.effect("U21 reset transaction failure preserves the baseline and history and restores admission", () =>
  Effect.gen(function* () {
    const f = yield* setup
    yield* f.prompt(f.selected.id, "baseline")
    const before = yield* InstructionState.current(f.db, f.selected.id)
    const history = yield* f.sessions.messages({ sessionID: f.selected.id })
    yield* f.db
      .run(
        "CREATE TRIGGER u21_reset_fail BEFORE DELETE ON instruction_state BEGIN SELECT RAISE(ABORT, 'u21 reset failure'); END",
      )
      .pipe(Effect.orDie)
    expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
      type: "failed_before_reset",
      interrupted: false,
      reason: "reset_failed",
    })
    expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(before)
    expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
    yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
  }),
)

testEffect(Layer.empty).effect(
  "U21 lost postcommit notification leaves one reset, unchanged visible history and open admission",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      yield* f.prompt(f.selected.id, "baseline")
      const history = yield* f.sessions.messages({ sessionID: f.selected.id })
      const count = (yield* f.llm.requests()).length
      const exit = yield* f.reload.reload({ sessionID: f.selected.id }).pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
      expect(yield* InstructionState.current(f.db, f.selected.id)).toBeUndefined()
      expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
      const events = yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)
      expect(
        events.filter((event) => event.type === Bus.versionedType(SessionEvent.InstructionsReset.type, 1)),
      ).toHaveLength(1)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      expect((yield* f.llm.requests()).length).toBe(count)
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
                          definition.type !== SessionEvent.InstructionsReset.type
                            ? options
                            : {
                                ...options,
                                deferNotification: () =>
                                  options?.deferNotification?.(Effect.die("U21 notification lost after commit")),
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
    ),
)

for (const failure of [false, true])
  it.effect(`U21 actual native execution finalizer must successfully close (${failure ? "failure" : "success"})`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      yield* f.prompt(f.selected.id, "baseline")
      const old = yield* InstructionState.current(f.db, f.selected.id)
      const execution = yield* SessionExecution.Service
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      const gate = yield* f.llm.gate()
      yield* f.llm.push(TestLLM.text("active", "u21"))
      yield* f.sessions.prompt({ sessionID: f.selected.id, text: "owned native input", resume: false })
      const owned = yield* execution.startOwned!(f.selected.id, (drain) =>
        Effect.addFinalizer(() =>
          Deferred.succeed(closing, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(failure ? Effect.die("U21 native execution closure failure") : Effect.void),
          ),
        ).pipe(Effect.andThen(drain)),
      )
      expect(owned).toBeDefined()
      yield* gate.started
      const reloading = yield* f.reload.reload({ sessionID: f.selected.id }).pipe(Effect.forkScoped)
      yield* Deferred.await(closing)
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(old)
      const settled = yield* owned!.resources.pipe(Effect.exit, Effect.forkScoped)
      expect(settled.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(reloading)
      expect(result).toMatchObject(
        failure
          ? { type: "failed_before_reset", interrupted: true, reason: "quiescence_failed" }
          : { type: "interrupted_complete" },
      )
      expect(Exit.isSuccess(yield* Fiber.join(settled))).toBe(!failure)
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(failure ? old : undefined)
      yield* gate.release
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
      if (failure) expect((yield* f.reload.reload({ sessionID: f.selected.id })).type).toBe("failed_before_reset")
    }),
  )

it.effect("U21 stops and settles an independent native Session shell without touching another Session", () =>
  Effect.gen(function* () {
    const f = yield* setup
    const shells = Context.get(f.local, Shell.Service)
    const fifo = `${f.selected.location.directory}/u21.fifo`
    yield* Effect.sync(() => execFileSync("mkfifo", [fifo]))
    const shell = yield* shells.create({ command: `read line < '${fifo}'`, metadata: { sessionID: f.selected.id } })
    expect(shell.status).toBe("running")
    const count = (yield* f.llm.requests()).length
    expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "interrupted_complete" })
    expect((yield* shells.get(shell.id)).status).not.toBe("running")
    expect(yield* shells.quiesceForControl!(f.selected.id)).toBe(false)
    expect((yield* f.llm.requests()).length).toBe(count)
  }),
)

for (const outcome of ["failure", "timeout"] as const)
  testEffect(Layer.empty).effect(
    `U21 independent Shell process finalizer ${outcome} reports interruption before reset`,
    () =>
      Effect.gen(function* () {
        const closing = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* Effect.gen(function* () {
          const f = yield* setup
          yield* f.prompt(f.selected.id, "initial baseline")
          expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "idle_complete" })
          yield* f.prompt(f.selected.id, "retained baseline")
          const baseline = yield* InstructionState.current(f.db, f.selected.id)
          const cutoff = yield* InstructionState.controlCutoff(f.db, f.selected.id)
          expect(baseline).toBeDefined()
          expect(cutoff).toBeGreaterThan(0)
          const history = yield* f.sessions.messages({ sessionID: f.selected.id })
          const events = yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)
          const count = (yield* f.llm.requests()).length
          yield* f.edit("U21_INDEPENDENT_SHELL_NEW_POLICY")
          const shells = Context.get(f.local, Shell.Service)
          const fifo = `${f.selected.location.directory}/independent-finalizer.fifo`
          yield* Effect.sync(() => execFileSync("mkfifo", [fifo]))
          const shell = yield* shells.create({
            command: `read line < '${fifo}'`,
            metadata: { sessionID: f.selected.id },
          })
          const execution = yield* SessionExecution.Service
          const jobs = yield* Job.Service
          expect(yield* execution.isActive(f.selected.id)).toBe(false)
          expect(yield* jobs.activeCount(f.selected.id)).toBe(0)
          expect(shell.status).toBe("running")
          const reloading = yield* f.reload.reload({ sessionID: f.selected.id }).pipe(Effect.forkScoped)
          yield* Deferred.await(closing)
          expect((yield* shells.get(shell.id)).status).toBe("killed")
          expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
          expect(yield* InstructionState.controlCutoff(f.db, f.selected.id)).toBe(cutoff)
          expect(reloading.pollUnsafe()).toBeUndefined()
          expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
            type: "refused",
            reason: "control_in_progress",
          })
          if (outcome === "timeout") yield* TestClock.adjust("5 seconds")
          else yield* Deferred.succeed(release, undefined)
          expect(yield* Fiber.join(reloading)).toEqual({
            type: "failed_before_reset",
            interrupted: true,
            reason: outcome === "timeout" ? "quiescence_timeout" : "quiescence_failed",
          })
          expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
          expect(yield* InstructionState.controlCutoff(f.db, f.selected.id)).toBe(cutoff)
          expect(yield* f.sessions.messages({ sessionID: f.selected.id })).toEqual(history)
          expect(yield* f.db.select().from(EventTable).all().pipe(Effect.orDie)).toEqual(events)
          yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
          expect((yield* f.admission.observe(f.selected.id, f.selected.location)).control).toBe("none")
          expect((yield* f.llm.requests()).length).toBe(count)
          yield* Deferred.succeed(release, undefined)
          const closed = yield* shells.quiesceForControl!(f.selected.id).pipe(Effect.exit)
          expect(Exit.isFailure(closed)).toBe(outcome === "failure")
          if (Exit.isFailure(closed))
            expect(Cause.pretty(closed.cause)).toContain("U21 independent Shell closure failure")
        }).pipe(
          Effect.ensuring(Deferred.succeed(release, undefined)),
          Effect.provide(
            Layer.merge(
              sentinel,
              AppNodeBuilder.build(nodes, [
                ...replacements,
                Environment.node.replace(
                  Environment.node.mapLayer((layer) =>
                    Layer.effect(
                      Environment.Service,
                      Effect.gen(function* () {
                        const environment = yield* Environment.Service
                        return {
                          ...environment,
                          spawner: {
                            ...environment.spawner,
                            spawn: (command) =>
                              environment.spawner
                                .spawn(command)
                                .pipe(
                                  Effect.tap(() =>
                                    Effect.addFinalizer(() =>
                                      Deferred.succeed(closing, undefined).pipe(
                                        Effect.andThen(Deferred.await(release)),
                                        Effect.andThen(
                                          outcome === "failure"
                                            ? Effect.die("U21 independent Shell closure failure")
                                            : Effect.void,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                          },
                        } satisfies Environment.Interface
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

for (const kind of ["permission", "form"] as const)
  it.effect(`U21 awaits native ${kind} interruption cleanup and leaves unrelated interactions replyable`, () =>
    Effect.gen(function* () {
      const f = yield* setup
      const permissions = Context.get(f.local, Permission.Service)
      const forms = Context.get(f.local, Form.Service)
      const unrelated = yield* forms.create({
        sessionID: f.other.id,
        title: "unrelated",
        fields: [{ type: "string", key: "answer", title: "Answer" }],
      })
      const execution = yield* SessionExecution.Service
      const owned = yield* execution.startOwned!(f.selected.id, () =>
        kind === "permission"
          ? permissions.assert({ sessionID: f.selected.id, action: "u21", resources: ["*"] }).pipe(Effect.orDie)
          : forms
              .ask({
                sessionID: f.selected.id,
                title: "held",
                fields: [{ type: "string", key: "answer", title: "Answer" }],
              })
              .pipe(Effect.orDie, Effect.asVoid),
      )
      expect(owned).toBeDefined()
      while (
        (kind === "permission"
          ? yield* permissions.pendingCount!(f.selected.id)
          : yield* forms.pendingCount(f.selected.id)) === 0
      )
        yield* Effect.yieldNow
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({ type: "interrupted_complete" })
      expect(yield* permissions.pendingCount!(f.selected.id)).toBe(0)
      expect(yield* forms.pendingCount(f.selected.id)).toBe(0)
      expect(yield* forms.state(unrelated.id)).toEqual({ status: "pending" })
      yield* forms.cancel(unrelated.id)
      expect(yield* f.llm.requests()).toEqual([])
    }),
  )

it.effect(
  "U21 native missing Session, unresolved durable execution, and standalone interactions never claim reset",
  () =>
    Effect.gen(function* () {
      const f = yield* setup
      expect((yield* f.reload.reload({ sessionID: Session.ID.make("ses_missing") }).pipe(Effect.flip))._tag).toBe(
        "Session.NotFoundError",
      )
      yield* f.prompt(f.selected.id, "baseline")
      const old = yield* InstructionState.current(f.db, f.selected.id)
      const forms = Context.get(f.local, Form.Service)
      const pending = yield* forms.create({
        sessionID: f.selected.id,
        title: "standalone",
        fields: [{ type: "string", key: "answer", title: "Answer" }],
      })
      expect(yield* f.reload.reload({ sessionID: f.selected.id })).toEqual({
        type: "failed_before_reset",
        interrupted: false,
        reason: "quiescence_failed",
      })
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(old)
      yield* forms.cancel(pending.id)
      yield* f.db
        .update(SessionTable)
        .set({ time_suspended: 1 })
        .where(eq(SessionTable.id, f.selected.id))
        .run()
        .pipe(Effect.orDie)
      expect((yield* f.reload.reload({ sessionID: f.selected.id })).type).toBe("failed_before_reset")
      expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(old)
      yield* f.admission.work({ sessionID: f.selected.id }, Effect.void)
    }),
)

for (const kind of ["shell", "subagent"] as const)
  it.live(
    `U21 real background ${kind} notification hands off outside the fence without an automatic provider wake`,
    () =>
      Effect.gen(function* () {
        const f = yield* setup
        const selected = yield* f.sessions.create({
          location: f.selected.location,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        const fifo = `${selected.location.directory}/background.fifo`
        if (kind === "shell") yield* Effect.sync(() => execFileSync("mkfifo", [fifo]))
        yield* Context.get(f.local, Plugin.Service).awaitActivation
        const tools = Context.get(f.local, Tool.Service)
        yield* f.llm.always(TestLLM.text("unexpected automatic request", "u21"))
        const gate = kind === "subagent" ? yield* f.llm.gate() : undefined
        const result = yield* executeTool(tools, {
          sessionID: selected.id,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "u21-background",
            name: kind,
            input:
              kind === "shell"
                ? { command: `cat '${fifo}'`, background: true }
                : { agent: "general", prompt: "existing child work", description: "U21 child", background: true },
          },
        })
        expect(result.status).toBe("completed")
        if (gate) yield* gate.started
        const jobs = yield* Job.Service
        const pending = yield* jobs.pendingBackground
        expect(pending).toHaveLength(1)
        expect(yield* f.reload.reload({ sessionID: selected.id })).toEqual({ type: "interrupted_complete" })
        const execution = yield* SessionExecution.Service
        if (pending[0]!.recovery.kind === "subagent") {
          expect(yield* execution.isActive(pending[0]!.recovery.childSessionID)).toBe(false)
          yield* execution.awaitIdle(pending[0]!.recovery.childSessionID)
        }
        if (gate) yield* gate.release
        yield* jobs.pendingBackground.pipe(
          Effect.repeat({ until: (items) => items.length === 0 }),
          Effect.timeout("2 seconds"),
        )
        yield* execution.awaitIdle(selected.id)
        expect((yield* f.llm.requests()).length).toBe(kind === "shell" ? 0 : 1)
        expect(yield* f.sessions.inbox(selected.id)).toMatchObject([
          { id: pending[0]!.notificationID, type: "synthetic" },
        ])
      }),
  )

for (const outcome of ["success", "defect", "timeout", "settled-bridge"] as const)
  testEffect(Layer.empty).effect(`U21 ordinary background child resource and lifecycle settlement (${outcome})`, () =>
    Effect.gen(function* () {
      const providerStarted = yield* Deferred.make<void>()
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const lifecycle = yield* Deferred.make<void>()
      const releaseLifecycle = yield* Deferred.make<void>()
      let childID: Session.ID | undefined
      let holding = false
      yield* Effect.gen(function* () {
        const f = yield* setup
        yield* f.prompt(f.selected.id, "parent baseline")
        const baseline = yield* InstructionState.current(f.db, f.selected.id)
        const parent = yield* f.sessions.create({
          location: f.selected.location,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: parent.id, delta: {} })
        const old = yield* InstructionState.current(f.db, parent.id)
        const bridge = outcome === "settled-bridge" ? yield* f.sessions.create({ parentID: parent.id }) : parent
        yield* Context.get(f.local, Plugin.Service).awaitActivation
        yield* f.llm.push(Stream.unwrap(Deferred.succeed(providerStarted, undefined).pipe(Effect.as(Stream.never))))
        holding = true
        const result = yield* executeTool(Context.get(f.local, Tool.Service), {
          sessionID: bridge.id,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "u21-ordinary-child",
            name: "subagent",
            input: {
              agent: "general",
              prompt: "held provider stream",
              description: "ordinary child",
              background: true,
            },
          },
        })
        expect(result.status).toBe("completed")
        yield* Deferred.await(providerStarted)
        const jobs = yield* Job.Service
        if (outcome === "settled-bridge") {
          yield* jobs.start({
            id: bridge.id,
            type: "subagent",
            recovery: {
              kind: "subagent",
              parentSessionID: parent.id,
              childSessionID: bridge.id,
              agent: "general",
              description: "settled foreground bridge",
            },
            run: Effect.succeed("bridge completed"),
          })
          while ((yield* jobs.activeCount(parent.id)) !== 1) yield* Effect.yieldNow
          expect((yield* jobs.get(bridge.id))?.status).toBe("completed")
        }
        const pending = yield* jobs.pendingBackground
        expect(pending).toHaveLength(1)
        expect(pending[0]!.recovery).toMatchObject({ kind: "subagent", childSessionID: childID })
        const execution = yield* SessionExecution.Service
        const reloading = yield* f.reload.reload({ sessionID: parent.id }).pipe(Effect.forkScoped)
        const observed = yield* Effect.raceFirst(
          Deferred.await(closing).pipe(Effect.as("resource-closing")),
          Fiber.join(reloading).pipe(Effect.as("returned-before-child-closure")),
        )
        expect(observed).toBe("resource-closing")
        yield* TestClock.adjust("1 second")
        expect(reloading.pollUnsafe()).toBeUndefined()
        expect(yield* execution.isActive(childID!)).toBe(true)
        expect(yield* InstructionState.current(f.db, parent.id)).toEqual(old)
        if (outcome === "timeout") {
          yield* TestClock.adjust("5 seconds")
          expect(yield* Fiber.join(reloading)).toEqual({
            type: "failed_before_reset",
            interrupted: true,
            reason: "quiescence_timeout",
          })
          expect(yield* InstructionState.current(f.db, parent.id)).toEqual(old)
          yield* f.admission.work({ sessionID: parent.id }, Effect.void)
          while ((yield* jobs.activeCount(parent.id)) !== 0) yield* Effect.yieldNow
          const retry = yield* f.reload.reload({ sessionID: parent.id }).pipe(Effect.forkScoped)
          while ((yield* f.admission.observe(parent.id, parent.location)).control === "none") yield* Effect.yieldNow
          yield* TestClock.adjust("5 seconds")
          expect(yield* Fiber.join(retry)).toEqual({
            type: "failed_before_reset",
            interrupted: true,
            reason: "quiescence_timeout",
          })
        }
        yield* Deferred.succeed(release, undefined)
        yield* Deferred.await(lifecycle)
        if (outcome === "success" || outcome === "settled-bridge") {
          yield* TestClock.adjust("1 second")
          expect(reloading.pollUnsafe()).toBeUndefined()
        }
        expect(yield* execution.isActive(childID!)).toBe(true)
        expect(yield* InstructionState.current(f.db, parent.id)).toEqual(old)
        yield* Deferred.succeed(releaseLifecycle, undefined)
        if (outcome !== "timeout")
          expect(yield* Fiber.join(reloading)).toEqual(
            outcome === "defect"
              ? { type: "failed_before_reset", interrupted: true, reason: "quiescence_failed" }
              : { type: "interrupted_complete" },
          )
        yield* execution.awaitIdle(childID!)
        yield* jobs.pendingBackground.pipe(Effect.repeat({ until: (items) => items.length === 0 }))
        yield* execution.awaitIdle(parent.id)
        yield* execution.awaitIdle(bridge.id)
        expect(yield* jobs.activeCount(parent.id)).toBe(0)
        expect(
          (yield* f.db
            .select({ suspended: SessionTable.time_suspended })
            .from(SessionTable)
            .where(eq(SessionTable.id, childID!))
            .get()
            .pipe(Effect.orDie))?.suspended,
        ).toBeNull()
        expect(yield* InstructionState.current(f.db, parent.id)).toEqual(
          outcome === "success" || outcome === "settled-bridge" ? undefined : old,
        )
        expect(
          (yield* f.db
            .select()
            .from(EventTable)
            .where(eq(EventTable.aggregate_id, parent.id))
            .all()
            .pipe(Effect.orDie)).filter(
            (event) => event.type === Bus.versionedType(SessionEvent.InstructionsReset.type, 1),
          ),
        ).toHaveLength(outcome === "success" || outcome === "settled-bridge" ? 1 : 0)
        expect(yield* InstructionState.current(f.db, f.selected.id)).toEqual(baseline)
        expect((yield* f.llm.requests()).length).toBe(2)
        expect(yield* f.sessions.inbox(bridge.id)).toMatchObject([
          { id: pending[0]!.notificationID, type: "synthetic" },
        ])
        yield* f.admission.work({ sessionID: parent.id }, Effect.void)
        if (outcome === "defect")
          expect((yield* f.reload.reload({ sessionID: parent.id })).type).toBe("failed_before_reset")
      }).pipe(
        Effect.ensuring(
          Deferred.succeed(release, undefined).pipe(Effect.andThen(Deferred.succeed(releaseLifecycle, undefined))),
        ),
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              Config.node.replace(
                Config.configured({ content: JSON.stringify({ experimental: { subagent_depth: 2 } }) }),
              ),
              SessionRunnerLLM.node.replace(
                SessionRunnerLLM.node.mapLayer((layer) =>
                  Layer.effect(
                    SessionRunner.Service,
                    Effect.gen(function* () {
                      const runner = yield* SessionRunner.Service
                      return {
                        ...runner,
                        drain: (input) =>
                          Effect.gen(function* () {
                            if (holding) {
                              childID = input.sessionID
                              const scope = yield* Effect.serviceOption(Scope.Scope)
                              if (scope._tag === "None")
                                return yield* Effect.die("Missing actual execution resource Scope")
                              yield* Scope.addFinalizer(
                                scope.value,
                                Deferred.succeed(closing, undefined).pipe(
                                  Effect.andThen(Deferred.await(release)),
                                  Effect.andThen(
                                    outcome === "defect"
                                      ? Effect.die("U21 ordinary child resource failure")
                                      : Effect.void,
                                  ),
                                ),
                              )
                            }
                            return yield* runner.drain(input)
                          }),
                      } satisfies SessionRunner.Interface
                    }),
                  ).pipe(Layer.provide(layer)),
                ),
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
                                definition.type === SessionEvent.Execution.Interrupted.type &&
                                typeof data === "object" &&
                                data !== null &&
                                "sessionID" in data &&
                                data.sessionID === childID
                                  ? Deferred.succeed(lifecycle, undefined).pipe(
                                      Effect.andThen(Deferred.await(releaseLifecycle)),
                                    )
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

testEffect(Layer.empty).live(
  "U21 awaits descendant actual process closure after its intermediate native Job has settled",
  () =>
    Effect.gen(function* () {
      const closing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let holding = false
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* Effect.gen(function* () {
        const f = yield* setup
        const parent = yield* f.sessions.create({
          location: f.selected.location,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        const child = yield* f.sessions.create({ parentID: parent.id })
        yield* Context.get(f.local, Plugin.Service).awaitActivation
        const tools = Context.get(f.local, Tool.Service)
        const shells = Context.get(f.local, Shell.Service)
        const fifo = `${parent.location.directory}/descendant.fifo`
        yield* Effect.sync(() => execFileSync("mkfifo", [fifo]))
        const unrelatedFifo = `${parent.location.directory}/unrelated.fifo`
        yield* Effect.sync(() => execFileSync("mkfifo", [unrelatedFifo]))
        yield* f.llm.always(TestLLM.text("unexpected descendant notification wake", "u21"))
        const unrelated = yield* f.sessions.create({
          location: parent.location,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        expect(
          (yield* executeTool(tools, {
            sessionID: unrelated.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "u21-unrelated-shell",
              name: "shell",
              input: { command: `cat '${unrelatedFifo}'`, background: true },
            },
          })).status,
        ).toBe("completed")
        holding = true
        const result = yield* executeTool(tools, {
          sessionID: child.id,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "u21-descendant-shell",
            name: "shell",
            input: { command: `cat '${fifo}'`, background: true },
          },
        })
        expect(result.status).toBe("completed")
        yield* Effect.addFinalizer(() => shells.quiesceForControl!(child.id))
        const jobs = yield* Job.Service
        yield* jobs.start({
          id: child.id,
          type: "subagent",
          recovery: {
            kind: "subagent",
            parentSessionID: parent.id,
            childSessionID: child.id,
            agent: "general",
            description: "completed bridge",
          },
          run: Effect.succeed("intermediate completed"),
        })
        while ((yield* jobs.activeCount(parent.id)) !== 1) yield* Effect.yieldNow
        expect((yield* jobs.get(child.id))?.status).toBe("completed")
        const pending = yield* jobs.pendingBackground
        expect(pending).toHaveLength(2)
        const descendant = pending.find(
          (item) => item.recovery.kind === "shell" && item.recovery.sessionID === child.id,
        )!
        const independent = pending.find(
          (item) => item.recovery.kind === "shell" && item.recovery.sessionID === unrelated.id,
        )!
        expect(yield* jobs.activeCount(parent.id)).toBeGreaterThan(0)
        yield* f.bus.publish(SessionEvent.InstructionsUpdated, { sessionID: parent.id, delta: {} })
        const reloading = yield* f.reload.reload({ sessionID: parent.id }).pipe(Effect.forkScoped)
        yield* Deferred.await(closing)
        expect(yield* InstructionState.current(f.db, parent.id)).toBeDefined()
        expect(reloading.pollUnsafe()).toBeUndefined()
        expect(jobs.completionMayResume!(independent.notificationID)).toBe(true)
        expect((yield* jobs.get(independent.id))?.status).toBe("running")
        yield* Deferred.succeed(release, undefined)
        expect(yield* Fiber.join(reloading)).toEqual({ type: "interrupted_complete" })
        yield* jobs.pendingBackground.pipe(
          Effect.repeat({ until: (items) => !items.some((item) => item.notificationID === descendant.notificationID) }),
          Effect.timeout("2 seconds"),
        )
        const execution = yield* SessionExecution.Service
        yield* execution.awaitIdle(child.id)
        yield* execution.awaitIdle(parent.id)
        expect((yield* shells.list()).filter((shell) => shell.metadata?.sessionID === child.id)).toEqual([])
        expect(yield* f.llm.requests()).toEqual([])
        expect(yield* f.sessions.inbox(child.id)).toMatchObject([{ id: descendant.notificationID, type: "synthetic" }])
        expect(jobs.completionMayResume!(descendant.notificationID)).toBe(true)
        yield* jobs.cancel(independent.id)
        yield* jobs.pendingBackground.pipe(
          Effect.repeat({ until: (items) => items.length === 0 }),
          Effect.timeout("2 seconds"),
        )
        yield* execution.awaitIdle(unrelated.id)
        expect((yield* f.llm.requests()).length).toBe(1)
      }).pipe(
        Effect.ensuring(Deferred.succeed(release, undefined)),
        Effect.provide(
          Layer.merge(
            sentinel,
            AppNodeBuilder.build(nodes, [
              ...replacements,
              Environment.node.replace(
                Environment.node.mapLayer((layer) =>
                  Layer.effect(
                    Environment.Service,
                    Effect.gen(function* () {
                      const environment = yield* Environment.Service
                      return {
                        ...environment,
                        spawner: {
                          ...environment.spawner,
                          spawn: (command) => {
                            const held = holding
                            return environment.spawner
                              .spawn(command)
                              .pipe(
                                Effect.tap(() =>
                                  held
                                    ? Effect.addFinalizer(() =>
                                        Deferred.succeed(closing, undefined).pipe(
                                          Effect.andThen(Deferred.await(release)),
                                        ),
                                      )
                                    : Effect.void,
                                ),
                              )
                          },
                        },
                      } satisfies Environment.Interface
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
