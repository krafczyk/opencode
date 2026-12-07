import type { FileSystem } from "@opencode/core/filesystem"
import { describe, expect } from "bun:test"
import { Context, Deferred, Duration, Effect, Fiber, Layer, LayerMap, RcMap, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { makeGlobalNode, makeLocationNode } from "@opencode/util/effect/app-node"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Form } from "@opencode/core/form"
import { Location } from "@opencode/core/location"
import { LocationActivity } from "@opencode/core/location-activity"
import { LocationServiceMap, type LocationServices } from "@opencode/core/location-services"
import { Permission } from "@opencode/core/permission"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionRunner } from "@opencode/core/session/runner/index"
import { SessionTable } from "@opencode/core/session/sql"
import { SessionStore } from "@opencode/core/session/store"
import { Workspace } from "@opencode/core/workspace"
import { testEffect } from "./lib/effect"

// Keep real execution ownership, location caching, interactions, and eviction. Only
// the runner is replaced: it asks for input, then stalls until explicitly interrupted.
const runner = makeLocationNode({
  service: SessionRunner.Service,
  deps: [Form.node, Permission.node],
  layer: Layer.effect(
    SessionRunner.Service,
    Effect.gen(function* () {
      const forms = yield* Form.Service
      const permission = yield* Permission.Service
      return SessionRunner.Service.of({
        drain: ({ sessionID }) =>
          (sessionID.startsWith("ses_permission_")
            ? permission.assert({ sessionID, action: "read", resources: ["/external/file"] }).pipe(Effect.orDie)
            : forms
                .ask({
                  sessionID,
                  title: "Questions",
                  fields: [{ key: "runtime", type: "string" }],
                })
                .pipe(Effect.orDie, Effect.asVoid)
          ).pipe(
            Effect.andThen(Effect.never),
            Effect.as(SessionRunner.DrainResult.Complete()),
            Effect.onInterrupt(() => Effect.sleep("5 minutes")),
          ),
      })
    }),
  ),
})

const locations = Layer.effect(
  LocationServiceMap.Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const database = yield* Database.Service
    const sessions = yield* SessionStore.Service
    const map = yield* LayerMap.make(
      (ref: Location.Ref) =>
        // The fixture only exercises this subset of native Location services.
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        AppNodeBuilder.build(LayerNode.group([runner, Form.node, Permission.node, Location.node]), [
          Database.node.replace(Layer.succeed(Database.Service, database)),
          Bus.node.replace(Layer.succeed(Bus.Service, bus)),
          SessionStore.node.replace(Layer.succeed(SessionStore.Service, sessions)),
          Location.node.replace(
            Layer.succeed(Location.Service, {
              directory: ref.directory,
              workspaceID: ref.workspaceID,
              project: { id: Project.ID.global, directory: ref.directory, canonical: ref.directory },
            }),
          ),
        ]).pipe(Layer.fresh) as unknown as Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError>,
      { idleTimeToLive: Duration.infinity },
    )
    return {
      ...map,
      get: (ref: Location.Ref) => map.get(LocationServiceMap.canonical(ref)),
      contextEffect: (ref: Location.Ref) => map.contextEffect(LocationServiceMap.canonical(ref)),
      contextEffectOption: (ref: Location.Ref) => map.contextEffectOption(LocationServiceMap.canonical(ref)),
      invalidate: (ref: Location.Ref) => map.invalidate(LocationServiceMap.canonical(ref)),
    }
  }),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      SessionStore.node,
      LocationServiceMap.node,
      SessionExecution.node,
      LocationActivity.node,
    ]),
    [
      LocationServiceMap.node.replace(
        makeGlobalNode({
          service: LocationServiceMap.Service,
          layer: locations,
          deps: [Bus.node, Database.node, SessionStore.node],
        }),
      ),
    ],
  ),
)

describe("LocationActivity eviction", () => {
  for (const sessionID of ["global", "mcp-client"])
    it.effect(`preserves a Location-scoped ${sessionID} Form without a Session owner`, () =>
      Effect.gen(function* () {
        const map = yield* LocationServiceMap.Service
        const ref = Location.Ref.make({
          directory: AbsolutePath.make("/forms"),
          workspaceID: Workspace.ID.make("wrk_forms"),
        })
        const context = yield* map.contextEffect(ref).pipe(Effect.scoped)
        const forms = Context.get(context, Form.Service)
        const form = yield* forms.create({
          sessionID,
          title: "Approval",
          fields: [{ key: "approve", type: "boolean" }],
        })
        const idle = Location.Ref.make({ directory: ref.directory })
        yield* Location.Service.pipe(Effect.provide(map.get(idle)), Effect.scoped)
        yield* TestClock.adjust("149 minutes")
        expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual([ref])
        expect(yield* forms.state(form.id)).toEqual({ status: "pending" })
        yield* forms.cancel(form.id)
        yield* TestClock.adjust("62 minutes")
        expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual([])
      }),
    )

  for (const [count, admission] of [
    [1, "none"],
    [2, "none"],
    [1, "other"],
    [1, "same"],
  ] as const) {
    const newWork = admission !== "none"
    it.effect(
      `interrupts ${count} executions without pending interactions before eviction (${admission} session admitted during cleanup)`,
      () =>
        Effect.gen(function* () {
          const db = (yield* Database.Service).db
          const bus = yield* Bus.Service
          const map = yield* LocationServiceMap.Service
          const execution = yield* SessionExecution.Service
          const store = yield* SessionStore.Service
          const sessionIDs = Array.from({ length: count }, (_, index) =>
            Session.ID.make(`ses_waiting_question_${index}`),
          )
          const newcomer = admission === "same" ? sessionIDs[0] : Session.ID.make("ses_new_question")
          const ref = LocationServiceMap.canonical({ directory: AbsolutePath.make("/project") })
          const idle = Location.Ref.make({ directory: ref.directory, workspaceID: Workspace.ID.make("wrk_idle") })
          yield* db
            .insert(ProjectTable)
            .values({ id: Project.ID.global, worktree: ref.directory, sandboxes: [] })
            .run()
            .pipe(Effect.orDie)
          yield* db
            .insert(SessionTable)
            .values(
              Array.from(new Set([...sessionIDs, newcomer]), (sessionID) => ({
                id: sessionID,
                project_id: Project.ID.global,
                slug: "question",
                directory: ref.directory,
                title: "Waiting question",
                version: "test",
              })),
            )
            .run()
            .pipe(Effect.orDie)

          const created = yield* Deferred.make<void>()
          const newCreated = yield* Deferred.make<void>()
          const pending: Form.Info[] = []
          const interrupted: SessionEvent.Execution.Interrupted["data"][] = []
          const unsubscribe = yield* bus.listen((event) =>
            Effect.gen(function* () {
              if (event.type === SessionEvent.Execution.Interrupted.type) {
                interrupted.push(Schema.decodeUnknownSync(SessionEvent.Execution.Interrupted.data)(event.data))
              }
              if (event.type !== Form.Event.Created.type) return
              pending.push(Schema.decodeUnknownSync(Form.Event.Created.data)(event.data).form)
              if (pending.length === count) yield* Deferred.succeed(created, undefined)
              if (pending.length > count) yield* Deferred.succeed(newCreated, undefined)
            }),
          )
          yield* Effect.addFinalizer(() => unsubscribe)
          const running = yield* Effect.forEach(sessionIDs, (sessionID) =>
            execution.resume(sessionID).pipe(Effect.exit, Effect.forkScoped),
          )
          yield* Effect.addFinalizer(() =>
            Effect.forEach([...sessionIDs, newcomer], (sessionID) => execution.interrupt(sessionID)).pipe(
              Effect.andThen(TestClock.adjust("5 minutes")),
            ),
          )
          yield* Effect.raceFirst(
            Deferred.await(created),
            Fiber.join(running[0]).pipe(Effect.flatMap((exit) => Effect.die(exit))),
          )
          const context = yield* map.contextEffect(ref).pipe(Effect.scoped)
          const forms = Context.get(context, Form.Service)
          expect((yield* store.listSuspended()).toSorted()).toEqual(sessionIDs.toSorted())
          yield* Location.Service.pipe(Effect.provide(map.get(idle)), Effect.scoped)

          yield* TestClock.adjust("1 minute")
          // Keep execution stalled after its interaction is settled.
          yield* Effect.forEach(pending, (form) => forms.cancel(form.id).pipe(Effect.orDie)).pipe(
            Effect.provide(map.get(ref)),
          )
          for (const form of pending) expect(yield* forms.state(form.id)).toEqual({ status: "cancelled" })
          yield* TestClock.adjust("62 minutes")
          // No questions remain, but slow interruption cleanup still owns the graph.
          expect(Array.from(yield* execution.active).toSorted()).toEqual(sessionIDs.toSorted())
          expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual([ref])
          expect(yield* forms.list()).toEqual([])

          if (newWork) {
            yield* execution.wake(newcomer)
            if (admission === "other") yield* Deferred.await(newCreated)
          }
          yield* TestClock.adjust("5 minutes")
          if (newWork) yield* Deferred.await(newCreated)
          const results = yield* Effect.forEach(running, Fiber.join)
          expect(results.every((exit) => exit._tag === "Failure")).toBe(true)
          expect(Array.from(yield* execution.active)).toEqual(newWork ? [newcomer] : [])
          expect(yield* store.listSuspended()).toEqual(newWork ? [newcomer] : [])
          expect(interrupted.toSorted((a, b) => a.sessionID.localeCompare(b.sessionID))).toEqual(
            sessionIDs.map((sessionID) => ({ sessionID, reason: "inactivity" })),
          )
          expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual(newWork ? [ref] : [])
          if (newWork) {
            expect(yield* forms.list({ sessionID: newcomer })).toEqual([pending[count]])
            if (admission === "same") {
              const later = LocationServiceMap.canonical({ directory: AbsolutePath.make("/later") })
              yield* Location.Service.pipe(Effect.provide(map.get(later)), Effect.scoped)
              yield* TestClock.adjust("30 minutes")
              // Keep fresh work active while a different graph reaches its own deadline.
              yield* bus.publish(SessionEvent.Execution.Started, { sessionID: newcomer }, { location: ref })
              yield* TestClock.adjust("32 minutes")
              expect(Array.from(yield* execution.active)).toEqual([newcomer])
              expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual([ref])
            }
            yield* execution.interrupt(newcomer)
            yield* TestClock.adjust("5 minutes")
            yield* execution.awaitIdle(newcomer)
            yield* TestClock.adjust("62 minutes")
            expect(yield* store.listSuspended()).toEqual([])
            expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual([])
          }
        }),
    )
  }

  for (const interaction of ["question", "permission"] as const)
    for (const settlement of ["answer", "cancel", "interrupt"] as const)
      it.effect(`preserves a pending ${interaction} and its cross-Location ancestors until ${settlement}`, () =>
        Effect.gen(function* () {
          const db = (yield* Database.Service).db
          const bus = yield* Bus.Service
          const map = yield* LocationServiceMap.Service
          const execution = yield* SessionExecution.Service
          const chain = ["root", "parent", "child"].map((name) => ({
            id: Session.ID.make(`ses_${interaction}_${name}`),
            ref: Location.Ref.make({ directory: AbsolutePath.make(`/question-${name}`) }),
          }))
          yield* db
            .insert(ProjectTable)
            .values({ id: Project.ID.global, worktree: AbsolutePath.make("/question-root"), sandboxes: [] })
            .run()
            .pipe(Effect.orDie)
          yield* db
            .insert(SessionTable)
            .values(
              chain.map((item, index) => ({
                id: item.id,
                parent_id: chain[index - 1]?.id,
                project_id: Project.ID.global,
                slug: "question",
                directory: item.ref.directory,
                title: "Waiting question",
                version: "test",
                permission: [{ action: "read", resource: "*", effect: "ask" as const }],
              })),
            )
            .run()
            .pipe(Effect.orDie)
          const created = yield* Deferred.make<void>()
          const pending: Form.Info[] = []
          const requests: Permission.Request[] = []
          const interrupted: SessionEvent.Execution.Interrupted["data"][] = []
          yield* bus.subscribe([SessionEvent.Execution.Interrupted, Form.Event.Created, Permission.Event.Asked]).pipe(
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                if (event.type === SessionEvent.Execution.Interrupted.type) interrupted.push(event.data)
                if (event.type === Form.Event.Created.type) pending.push(event.data.form)
                if (event.type === Permission.Event.Asked.type) requests.push(event.data)
                if (pending.length + requests.length === chain.length) yield* Deferred.succeed(created, undefined)
              }),
            ),
            Effect.forkScoped({ startImmediately: true }),
          )
          const running = yield* Effect.forEach(chain, (item) =>
            execution.resume(item.id).pipe(Effect.exit, Effect.forkScoped),
          )
          yield* Effect.addFinalizer(() =>
            Effect.forEach(chain, (item) => execution.interrupt(item.id)).pipe(
              Effect.andThen(TestClock.adjust("5 minutes")),
            ),
          )
          yield* Effect.raceFirst(
            Deferred.await(created),
            Fiber.join(running[0]).pipe(Effect.flatMap((exit) => Effect.die(exit))),
          )
          const owners = yield* Effect.forEach(chain, (item) => map.contextEffect(item.ref).pipe(Effect.scoped))
          const forms = owners.map((owner) => Context.get(owner, Form.Service))
          const permissions = owners.map((owner) => Context.get(owner, Permission.Service))
          for (const index of [0, 1]) {
            if (interaction === "question") {
              const question = pending.find((form) => form.sessionID === chain[index].id)
              if (!question) return yield* Effect.die("Missing ancestor question")
              yield* forms[index].cancel(question.id).pipe(Effect.orDie)
            }
            if (interaction === "permission") {
              const request = requests.find((request) => request.sessionID === chain[index].id)
              if (!request) return yield* Effect.die("Missing ancestor permission")
              yield* permissions[index].reply({ requestID: request.id, reply: "once" }).pipe(Effect.orDie)
            }
          }
          const idle = Location.Ref.make({ directory: AbsolutePath.make("/question-idle") })
          yield* Location.Service.pipe(Effect.provide(map.get(idle)), Effect.scoped)

          yield* TestClock.adjust("149 minutes")
          expect(Array.from(yield* execution.active).toSorted()).toEqual(chain.map((item) => item.id).toSorted())
          expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual(chain.map((item) => item.ref))
          expect(interrupted).toEqual([])
          if (interaction === "question") {
            const question = pending.find((form) => form.sessionID === chain[2].id)
            if (!question) return yield* Effect.die("Missing child question")
            expect(yield* forms[2].state(question.id)).toEqual({ status: "pending" })
            if (settlement === "answer")
              yield* forms[2].reply({ id: question.id, answer: { runtime: "continue" } }).pipe(Effect.orDie)
            if (settlement === "cancel") yield* forms[2].cancel(question.id).pipe(Effect.orDie)
          }
          if (interaction === "permission") {
            const request = requests.find((request) => request.sessionID === chain[2].id)
            if (!request) return yield* Effect.die("Missing child permission")
            expect(yield* permissions[2].list()).toEqual([request])
            if (settlement !== "interrupt")
              yield* permissions[2]
                .reply({
                  requestID: request.id,
                  reply: settlement === "answer" ? "once" : "reject",
                })
                .pipe(Effect.orDie)
          }
          if (settlement === "interrupt") {
            yield* execution.interrupt(chain[2].id)
            yield* TestClock.adjust("5 minutes")
            yield* execution.awaitIdle(chain[2].id)
            expect(yield* forms[2].list()).toEqual([])
            expect(yield* permissions[2].list()).toEqual([])
            expect(interrupted).toContainEqual({ sessionID: chain[2].id, reason: "user" })
          }
          const naturallyStopped =
            settlement === "interrupt" || (interaction === "permission" && settlement === "cancel")
          yield* TestClock.adjust("54 minutes")
          expect(Array.from(yield* execution.active).toSorted()).toEqual(
            chain
              .filter((_, index) => !naturallyStopped || index !== 2)
              .map((item) => item.id)
              .toSorted(),
          )
          yield* TestClock.adjust("62 minutes")
          yield* TestClock.adjust("5 minutes")
          expect((yield* Effect.forEach(running, Fiber.join)).every((exit) => exit._tag === "Failure")).toBe(true)
          expect(Array.from(yield* execution.active)).toEqual([])
          expect(Array.from(yield* RcMap.keys(map.rcMap))).toEqual([])
          expect(
            interrupted
              .filter((item) => item.reason === "inactivity")
              .map((item) => item.sessionID)
              .toSorted(),
          ).toEqual(
            chain
              .filter((_, index) => !naturallyStopped || index !== 2)
              .map((item) => item.id)
              .toSorted(),
          )
        }),
      )
})
