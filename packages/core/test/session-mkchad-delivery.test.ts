import { describe, expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect"
import type { CommandInvocation } from "@opencode/plugin/effect/command"
import type { CommandDefinition } from "@opencode/plugin/promise/command"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { aiClient } from "@opencode/core/effect/app-node-platform"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionEvent } from "@opencode/core/session/event"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Plugin } from "@opencode/core/plugin"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionSubmission } from "@opencode/core/session/submission"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { AbsolutePath } from "@opencode/core/schema"
import { Config } from "@opencode/core/config"
import { CommandPlugin } from "@opencode/core/plugin/command"
import { ConfigCommandPlugin } from "@opencode/core/config/plugin/command"
import { Command } from "@opencode/core/command"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { SessionExecution } from "@opencode/core/session/execution"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Document, Info } from "@opencode/schema/config"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { FSUtil } from "@opencode/util/fs-util"
import { AppProcess } from "@opencode/util/process"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("served once", "answer") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(
      LayerNode.group([Session.node, SessionInbox.node, LocationServiceMap.node, Database.node, Bus.node]),
      [
        Global.node.replace(tempGlobalLayer),
        offlineModels,
        aiClient.replace(llmLayer),
        SessionRunnerModel.node.replace(
          Layer.succeed(SessionRunnerModel.Service, {
            select: () =>
              Effect.succeed({
                info: Model.Info.default(Provider.ID.make("fixture"), Model.ID.make("served")),
                variant: undefined,
              }),
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(
                  LanguageModel.make({
                    id: "served",
                    provider: "fixture",
                    api: OpenAIChat.api.with({ baseURL: "https://fixture.invalid/v1", metadataKey: "fixture" }),
                  }),
                  {
                    capabilities: { tools: true, input: ["text"], output: ["text"] },
                    cost: [],
                    limit: { context: 200_000, output: 32_000 },
                  },
                ),
              ),
          }),
        ),
      ],
    ),
  ),
)

const commandIt = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Session.node,
      SessionInbox.node,
      LocationServiceMap.node,
      Database.node,
      Bus.node,
      FSUtil.node,
      AppProcess.node,
      SubagentJob.node,
    ]),
    [Global.node.replace(tempGlobalLayer), offlineModels, SessionExecution.node.replace(SessionExecution.noopLayer)],
  ),
)

const setup = Effect.gen(function* () {
  const dir = yield* tmpdirScoped()
  const sessions = yield* Session.Service
  const database = yield* Database.Service
  const bus = yield* Bus.Service
  const parent = yield* sessions.create({ location: Location.Ref.make({ directory: AbsolutePath.make(dir.path) }) })
  const locations = yield* LocationServiceMap.Service
  const plugins = Context.get(yield* locations.contextEffect(parent.location), Plugin.Service)
  yield* plugins.awaitActivation
  const started: string[] = []
  yield* Effect.acquireRelease(
    bus.listen((event) =>
      Effect.sync(() => {
        if (event.type === SessionEvent.Execution.Started.type) started.push(event.id)
      }),
    ),
    (unlisten) => unlisten,
  )
  return { sessions, database, bus, parent, plugins, started }
})

describe("MkChad host-owned strict submission and delivery", () => {
  for (const aborted of [false, true]) {
    it.live(`refuses prepared unowned input after a later strict reservation (aborted=${aborted})`, () =>
      Effect.gen(function* () {
        const { sessions, parent, database, bus, started } = yield* setup
        const boundary = yield* sessions.prompt({ sessionID: parent.id, text: "revert boundary", resume: false })
        yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
        yield* bus.publish(SessionEvent.RevertEvent.Staged, {
          sessionID: parent.id,
          revert: { messageID: boundary.id, files: [] },
        })
        const before = yield* sessions.delivery(parent.id)
        const messages = yield* sessions.messages({ sessionID: parent.id })
        const locations = yield* LocationServiceMap.Service
        const hooks = Context.get(yield* locations.contextEffect(parent.location), PluginHooks.Service)
        const unownedEntered = yield* Deferred.make<void>()
        const unownedRelease = yield* Deferred.make<void>()
        const strictEntered = yield* Deferred.make<void>()
        const strictRelease = yield* Deferred.make<void>()
        const prepared: string[] = []
        const events: string[] = []
        yield* Effect.acquireRelease(
          bus.listen((event) =>
            Effect.sync(() => {
              if (
                event.type === SessionEvent.InboxEnqueued.type ||
                event.type === SessionEvent.RevertEvent.Committed.type
              )
                events.push(event.type)
            }),
          ),
          (unlisten) => unlisten,
        )
        yield* hooks.register("session", "prompt", (event) =>
          Effect.gen(function* () {
            prepared.push(event.prompt.text)
            yield* Deferred.succeed(event.prompt.text === "unowned first" ? unownedEntered : strictEntered, undefined)
            yield* Deferred.await(event.prompt.text === "unowned first" ? unownedRelease : strictRelease)
          }),
        )
        const id = SessionMessage.ID.create()
        const input = {
          sessionID: parent.id,
          id,
          text: "strict original",
          metadata: { carrier: "original" },
          delivery: "queue" as const,
          resume: false,
          request: { id: "later-strict-reservation" },
        }
        const unowned = yield* sessions
          .prompt({ sessionID: parent.id, id, text: "unowned first" })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Effect.gen(function* () {
          yield* Deferred.await(unownedEntered)
          const strict = yield* sessions.userPrompt(input).pipe(Effect.forkScoped({ startImmediately: true }))
          yield* Deferred.await(strictEntered)
          expect(prepared).toEqual(["unowned first", "strict original"])
          const llm = yield* TestLLM.Test
          if (aborted) {
            yield* Fiber.interrupt(strict)
            const interrupted = yield* Fiber.await(strict)
            expect(Exit.isFailure(interrupted)).toBe(true)
            if (Exit.isFailure(interrupted)) expect(Cause.hasInterruptsOnly(interrupted.cause)).toBe(true)
            const retry = yield* sessions.userPrompt(input).pipe(Effect.exit)
            expect(retry).toEqual(interrupted)
          }
          yield* Deferred.succeed(unownedRelease, undefined)
          const refused = yield* Fiber.join(unowned).pipe(Effect.exit)
          expect(Exit.isFailure(refused)).toBe(true)
          if (Exit.isFailure(refused)) expect(Cause.squash(refused.cause)).toBeInstanceOf(SessionSubmission.Conflict)
          expect(events).toEqual([])
          expect(yield* sessions.inbox(parent.id)).toEqual([])
          expect((yield* sessions.get(parent.id)).revert?.messageID).toBe(boundary.id)
          expect(yield* sessions.messages({ sessionID: parent.id })).toEqual(messages)
          expect(yield* sessions.delivery(parent.id)).toEqual(before)
          expect(started).toEqual([])
          expect(yield* llm.requests()).toEqual([])
          yield* Deferred.succeed(strictRelease, undefined)
          if (!aborted) {
            const admitted = yield* Fiber.join(strict)
            expect(admitted).toMatchObject({
              id,
              payload: { text: input.text, metadata: input.metadata },
              delivery: "queue",
            })
            expect(yield* sessions.userPrompt({ ...input, request: { ...input.request, retry: true } })).toEqual(
              admitted,
            )
            const conflict = yield* sessions.userPrompt({ ...input, text: "changed strict payload" }).pipe(Effect.exit)
            expect(Exit.isFailure(conflict)).toBe(true)
            if (Exit.isFailure(conflict))
              expect(Cause.squash(conflict.cause)).toBeInstanceOf(SessionSubmission.Conflict)
            expect(events).toEqual([SessionEvent.RevertEvent.Committed.type, SessionEvent.InboxEnqueued.type])
            expect((yield* sessions.get(parent.id)).revert).toBeUndefined()
            expect(yield* sessions.inbox(parent.id)).toEqual([admitted])
            expect(yield* SessionInbox.promote(database.db, bus, parent.id, "input")).toBe(1)
            expect(yield* SessionInbox.promote(database.db, bus, parent.id, "input")).toBe(0)
            expect((yield* sessions.delivery(parent.id)).batch).toMatchObject([
              {
                messageID: id,
                origin: "direct",
                requestID: input.request.id,
                original: { text: input.text, metadata: input.metadata, delivery: "queue" },
              },
            ])
            expect(yield* sessions.messages({ sessionID: parent.id })).toMatchObject([{ id, text: input.text }])
          }
          const reuse = yield* sessions.prompt({ sessionID: parent.id, id, text: "unowned reuse" }).pipe(Effect.exit)
          expect(Exit.isFailure(reuse)).toBe(true)
          if (Exit.isFailure(reuse)) expect(Cause.squash(reuse.cause)).toBeInstanceOf(SessionSubmission.Conflict)
          expect(prepared).toEqual(["unowned first", "strict original"])
          expect(started).toEqual([])
          expect(yield* llm.requests()).toEqual([])
        }).pipe(
          Effect.ensuring(Deferred.succeed(unownedRelease, undefined)),
          Effect.ensuring(Deferred.succeed(strictRelease, undefined)),
        )
      }),
    )
  }

  for (const child of [false, true]) {
    it.live(`fences unowned held prompt preparation across recreation (child=${child})`, () =>
      Effect.gen(function* () {
        const { sessions, parent, database, bus, started } = yield* setup
        const other = yield* sessions.create({ location: parent.location })
        const locations = yield* LocationServiceMap.Service
        const hooks = Context.get(yield* locations.contextEffect(parent.location), PluginHooks.Service)
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* hooks.register("session", "prompt", (event) =>
          event.prompt.text === "old held prompt"
            ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void,
        )
        const running = yield* sessions
          .userPrompt({ sessionID: parent.id, text: "old held prompt", resume: false })
          .pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Effect.gen(function* () {
          yield* Deferred.await(entered)
          const epoch = (yield* sessions.delivery(parent.id)).epoch
          yield* sessions.remove(parent.id)
          yield* sessions.create(
            child ? { id: parent.id, parentID: other.id } : { id: parent.id, location: other.location },
          )
          yield* Deferred.succeed(release, undefined)
          const result = yield* Fiber.join(running).pipe(Effect.exit)
          expect(Exit.isFailure(result)).toBe(true)
          if (Exit.isFailure(result)) expect(Cause.squash(result.cause)).toBeInstanceOf(SessionSubmission.Conflict)
          expect(yield* sessions.inbox(parent.id)).toEqual([])
          expect(yield* SessionInbox.promote(database.db, bus, parent.id, "steer")).toBe(0)
          expect((yield* sessions.delivery(parent.id)).epoch).not.toBe(epoch)
          expect((yield* sessions.delivery(parent.id)).direct.batch).toEqual([])
          expect(yield* sessions.messages({ sessionID: parent.id })).toEqual([])
          const llm = yield* TestLLM.Test
          expect(yield* llm.requests()).toEqual([])
          expect(started).toEqual([])
          yield* sessions.userPrompt({ sessionID: parent.id, text: "fresh", resume: false })
          yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
          expect((yield* sessions.delivery(parent.id)).batch[0]?.origin).toBe(child ? "internal" : "direct")
        }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      }),
    )

    for (const preparing of [false, true]) {
      it.live(`fences unowned held command across recreation (child=${child}, preparing=${preparing})`, () =>
        Effect.gen(function* () {
          const { sessions, parent, plugins, database, bus, started } = yield* setup
          const other = yield* sessions.create({ location: parent.location })
          const locations = yield* LocationServiceMap.Service
          const hooks = Context.get(yield* locations.contextEffect(parent.location), PluginHooks.Service)
          const entered = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          let expansion: Exit.Exit<void, unknown> | undefined
          if (preparing)
            yield* hooks.register("session", "prompt", () =>
              Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
            )
          yield* plugins.activate([
            {
              id: "test.unowned-held-command",
              revision: "1",
              effect: (ctx) =>
                ctx.command
                  .transform((editor) =>
                    editor.add({
                      name: "held-unowned",
                      execute: (input) =>
                        Effect.gen(function* () {
                          if (!input.submission) return yield* Effect.die("Missing continuation")
                          if (!preparing) {
                            yield* Deferred.succeed(entered, undefined)
                            yield* Deferred.await(release)
                          }
                          expansion = yield* input.submission
                            .prompt({ sessionID: input.sessionID, text: "old expansion" })
                            .pipe(Effect.exit)
                        }),
                    }),
                  )
                  .pipe(Effect.asVoid),
            },
          ])
          const running = yield* sessions
            .userCommand({ sessionID: parent.id, command: "held-unowned", text: "old" })
            .pipe(Effect.forkScoped({ startImmediately: true }))
          yield* Effect.gen(function* () {
            yield* Deferred.await(entered)
            yield* sessions.remove(parent.id)
            yield* sessions.create(
              child ? { id: parent.id, parentID: other.id } : { id: parent.id, location: other.location },
            )
            yield* Deferred.succeed(release, undefined)
            yield* Fiber.join(running)
            expect(expansion && Exit.isFailure(expansion)).toBe(true)
            if (expansion && Exit.isFailure(expansion))
              expect(Cause.squash(expansion.cause)).toBeInstanceOf(SessionSubmission.Conflict)
            expect(yield* sessions.inbox(parent.id)).toEqual([])
            expect(yield* SessionInbox.promote(database.db, bus, parent.id, "steer")).toBe(0)
            expect((yield* sessions.delivery(parent.id)).direct.batch).toEqual([])
            expect(yield* sessions.messages({ sessionID: parent.id })).toEqual([])
            const llm = yield* TestLLM.Test
            expect(yield* llm.requests()).toEqual([])
            expect(started).toEqual([])
          }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
        }),
      )
    }
  }

  it.live("invalidates committed deletion before an interruptible held notification returns", () =>
    Effect.gen(function* () {
      const { sessions, parent, database, bus } = yield* setup
      const input = { sessionID: parent.id, text: "old direct", resume: false, request: { id: "deleted-notification" } }
      yield* sessions.userPrompt(input)
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      const old = yield* sessions.delivery(parent.id)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const unlisten = yield* bus.listen((event) =>
        event.type === "session.deleted"
          ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.void,
      )
      const running = yield* sessions.remove(parent.id).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Effect.gen(function* () {
        yield* Deferred.await(entered)
        expect(Exit.isFailure(yield* sessions.get(parent.id).pipe(Effect.exit))).toBe(true)
        yield* sessions.create({ id: parent.id, location: parent.location }).pipe(Effect.timeout("2 seconds"))
        const current = yield* sessions.delivery(parent.id)
        expect(current.epoch).not.toBe(old.epoch)
        expect(current.generation).toBe(0)
        expect(current.direct.batch).toEqual([])
        const retry = yield* sessions.userPrompt(input).pipe(Effect.exit)
        expect(Exit.isFailure(retry)).toBe(true)
        if (Exit.isFailure(retry)) expect(Cause.squash(retry.cause)).toBeInstanceOf(SessionSubmission.Conflict)
        expect(yield* sessions.inbox(parent.id)).toEqual([])
        yield* Fiber.interrupt(running).pipe(Effect.timeout("2 seconds"))
        const removed = yield* Fiber.await(running)
        expect(Exit.isFailure(removed)).toBe(true)
        if (Exit.isFailure(removed)) expect(Cause.hasInterruptsOnly(removed.cause)).toBe(true)
        expect((yield* sessions.delivery(parent.id)).epoch).toBe(current.epoch)
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)), Effect.ensuring(unlisten))
    }),
  )

  for (const cancelled of [true, false]) {
    it.live(`refuses actual Promise expansion after callback lifetime ends (cancelled=${cancelled})`, () =>
      Effect.gen(function* () {
        const { sessions, parent, plugins, database, bus, started } = yield* setup
        const locations = yield* LocationServiceMap.Service
        const hooks = Context.get(yield* locations.contextEffect(parent.location), PluginHooks.Service)
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const prepared = yield* Deferred.make<void>()
        yield* hooks.register("session", "prompt", (event) =>
          event.prompt.text === "held Promise expansion"
            ? Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.ensuring(Deferred.succeed(prepared, undefined)),
              )
            : Effect.void,
        )
        let expansions = 0
        let pending: Promise<unknown> | undefined
        let saved: Parameters<CommandDefinition["execute"]>[0]["submission"]
        const callbackRelease = yield* Deferred.make<void>()
        const current = yield* Effect.context<never>()
        yield* plugins.activate([
          {
            ...fromPromise({
              id: "test.promise-expansion-lifetime",
              async setup(ctx) {
                await ctx.command.transform((editor) =>
                  editor.add({
                    name: "promise-lifetime",
                    async execute(input) {
                      expansions++
                      saved = input.submission
                      if (!input.submission) throw new Error("Missing continuation")
                      pending = input.submission
                        .prompt({ sessionID: input.sessionID, text: "held Promise expansion" })
                        .then(
                          () => ({ ok: true }),
                          (error: unknown) => ({ ok: false, error }),
                        )
                      if (cancelled) await pending
                      else await Effect.runPromiseWith(current)(Deferred.await(callbackRelease))
                    },
                  }),
                )
              },
            }),
            revision: "1",
          },
        ])
        const input = {
          sessionID: parent.id,
          command: "promise-lifetime",
          text: "original",
          request: { id: `promise-lifetime-${cancelled}` },
        }
        const running = yield* sessions.userCommand(input).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Effect.gen(function* () {
          yield* Deferred.await(entered)
          let interruption: Cause.Cause<unknown> | undefined
          if (cancelled) {
            yield* Fiber.interrupt(running).pipe(Effect.timeout("2 seconds"))
            const interrupted = yield* Fiber.await(running)
            expect(Exit.isFailure(interrupted)).toBe(true)
            if (Exit.isFailure(interrupted)) {
              expect(Cause.hasInterruptsOnly(interrupted.cause)).toBe(true)
              interruption = interrupted.cause
            }
          } else {
            yield* Deferred.succeed(callbackRelease, undefined)
            yield* Fiber.join(running)
          }
          const retry = yield* sessions
            .userCommand({ ...input, request: { ...input.request, retry: true } })
            .pipe(Effect.exit)
          expect(Exit.isFailure(retry)).toBe(cancelled)
          if (Exit.isFailure(retry)) {
            expect(Cause.hasInterruptsOnly(retry.cause)).toBe(true)
            expect<unknown>(retry.cause).toEqual(interruption)
          }
          yield* Deferred.succeed(release, undefined)
          yield* Deferred.await(prepared)
          if (!pending || !saved) return yield* Effect.die("Missing Promise expansion")
          const expansion = pending
          const continuation = saved
          expect(yield* Effect.promise(() => expansion)).toMatchObject({ ok: false })
          const late = yield* Effect.tryPromise(() =>
            continuation.prompt({ sessionID: parent.id, text: "escaped late", resume: false }),
          ).pipe(Effect.exit)
          expect(Exit.isFailure(late)).toBe(true)
          expect(expansions).toBe(1)
          expect(yield* sessions.inbox(parent.id)).toEqual([])
          expect(yield* SessionInbox.promote(database.db, bus, parent.id, "steer")).toBe(0)
          expect((yield* sessions.delivery(parent.id)).direct.batch).toEqual([])
          expect(yield* sessions.messages({ sessionID: parent.id })).toEqual([])
          const llm = yield* TestLLM.Test
          expect(yield* llm.requests()).toEqual([])
          expect(started).toEqual([])
        }).pipe(
          Effect.ensuring(Deferred.succeed(release, undefined)),
          Effect.ensuring(Deferred.succeed(callbackRelease, undefined)),
        )
      }),
    )
  }

  it.live("allows deletion observers to reenter recreated Session admission without deadlock", () =>
    Effect.gen(function* () {
      const { sessions, parent, bus, database } = yield* setup
      const unlisten = yield* bus.listen((event) =>
        event.type === "session.deleted"
          ? Effect.gen(function* () {
              yield* sessions.create({ id: parent.id, location: parent.location })
              yield* sessions.userPrompt({ sessionID: parent.id, text: "observer input", resume: false })
            }).pipe(Effect.orDie)
          : Effect.void,
      )
      yield* sessions.remove(parent.id).pipe(Effect.timeout("2 seconds"), Effect.ensuring(unlisten))
      expect((yield* sessions.inbox(parent.id)).map((item) => item.payload)).toEqual([{ text: "observer input" }])
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      expect((yield* sessions.delivery(parent.id)).batch[0]?.origin).toBe("direct")
    }),
  )

  it.live("preserves owner epoch and cached strict reply when Deleted projection rolls back", () =>
    Effect.gen(function* () {
      const { sessions, parent, bus, database } = yield* setup
      const input = { sessionID: parent.id, text: "surviving input", resume: false, request: { id: "failed-delete" } }
      const admitted = yield* sessions.userPrompt(input)
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      const before = yield* sessions.delivery(parent.id)
      yield* bus.project(SessionEvent.Deleted, () => Effect.die("Held fixture deletion fails projection"))
      expect(Exit.isFailure(yield* sessions.remove(parent.id).pipe(Effect.exit))).toBe(true)
      expect((yield* sessions.get(parent.id)).id).toBe(parent.id)
      expect(yield* sessions.delivery(parent.id)).toEqual(before)
      expect((yield* sessions.userPrompt(input)).id).toBe(admitted.id)
    }),
  )

  it.live("preserves native Promise invocation context and expands successful strict retries once", () =>
    Effect.gen(function* () {
      const { sessions, parent, plugins } = yield* setup
      class InvocationContext extends Context.Service<InvocationContext, string>()("test/CommandInvocationContext") {}
      const locations = yield* LocationServiceMap.Service
      const hooks = Context.get(yield* locations.contextEffect(parent.location), PluginHooks.Service)
      let preparations = 0
      const agents = Context.get(yield* locations.contextEffect(parent.location), Agent.Service)
      yield* agents.transform((editor) =>
        editor.update(Agent.ID.make("build"), (agent) => {
          agent.mode = "primary"
        }),
      )
      yield* sessions.switchAgent({ sessionID: parent.id, agent: Agent.ID.make("build") })
      yield* hooks.register("session", "prompt", () =>
        Effect.gen(function* () {
          expect(yield* Effect.serviceOption(InvocationContext)).toEqual(Option.some("native invocation"))
          preparations++
        }),
      )
      let callbacks = 0
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.promise-success",
            async setup(ctx) {
              await ctx.command.transform((editor) =>
                editor.add({
                  name: "promise-success",
                  async execute(input) {
                    callbacks++
                    if (!input.submission) throw new Error("Missing continuation")
                    await input.submission.prompt({ sessionID: input.sessionID, text: "successful expansion" })
                  },
                }),
              )
            },
          }),
          revision: "1",
        },
      ])
      const input = {
        sessionID: parent.id,
        command: "promise-success",
        text: "original",
        request: { id: "promise-success" },
      }
      yield* sessions.userCommand(input).pipe(Effect.provideService(InvocationContext, "native invocation"))
      yield* sessions.wait(parent.id)
      yield* sessions.userCommand({ ...input, request: { ...input.request, retry: true } })
      expect(callbacks).toBe(1)
      expect(preparations).toBe(1)
      expect((yield* sessions.delivery(parent.id)).direct.batch[0]?.origin).toBe("direct")
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toHaveLength(1)
    }),
  )

  it.live("does not transfer removed Session authority to a reused native Session ID", () =>
    Effect.gen(function* () {
      const { sessions, parent, database, bus, plugins } = yield* setup
      const input = { sessionID: parent.id, text: "old scope", resume: false, request: { id: "removed-scope" } }
      yield* sessions.userPrompt(input)
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      const oldEpoch = (yield* sessions.delivery(parent.id)).epoch
      yield* sessions.remove(parent.id)
      yield* sessions.create({ id: parent.id, location: parent.location })
      expect((yield* sessions.delivery(parent.id)).generation).toBe(0)
      expect((yield* sessions.delivery(parent.id)).epoch).not.toBe(oldEpoch)
      const retry = yield* sessions.userPrompt(input).pipe(Effect.exit)
      expect(Exit.isFailure(retry)).toBe(true)
      if (Exit.isFailure(retry)) expect(Cause.squash(retry.cause)).toBeInstanceOf(SessionSubmission.Conflict)
      expect(yield* sessions.inbox(parent.id)).toEqual([])
      yield* sessions.userPrompt({ ...input, text: "new scope", request: { id: "new-scope" } })
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      expect((yield* sessions.delivery(parent.id)).generation).toBe(1)
      expect((yield* sessions.delivery(parent.id)).epoch).not.toBe(oldEpoch)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let saved: CommandInvocation["submission"]
      yield* plugins.activate([
        {
          id: "test.removed-command",
          revision: "1",
          effect: (ctx) =>
            ctx.command
              .transform((editor) =>
                editor.add({
                  name: "removed",
                  execute: (invocation) =>
                    Effect.gen(function* () {
                      saved = invocation.submission
                      yield* Deferred.succeed(entered, undefined)
                      yield* Deferred.await(release)
                    }),
                }),
              )
              .pipe(Effect.asVoid),
        },
      ])
      const command = { sessionID: parent.id, command: "removed", text: "held", request: { id: "removed-command" } }
      const running = yield* sessions.userCommand(command).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      yield* sessions.remove(parent.id)
      yield* sessions.create({ id: parent.id, location: parent.location })
      if (!saved) return yield* Effect.die("Missing old scope continuation")
      const stale = yield* saved.prompt({ sessionID: parent.id, text: "stale", resume: false }).pipe(Effect.exit)
      expect(Exit.isFailure(stale)).toBe(true)
      if (Exit.isFailure(stale)) expect(Cause.squash(stale.cause)).toBeInstanceOf(SessionSubmission.Conflict)
      yield* Deferred.succeed(release, undefined)
      const settled = yield* Fiber.join(running).pipe(Effect.exit)
      expect(Exit.isFailure(settled)).toBe(true)
      if (Exit.isFailure(settled)) expect(Cause.squash(settled.cause)).toBeInstanceOf(SessionSubmission.Conflict)
      expect(yield* sessions.inbox(parent.id)).toEqual([])
    }),
  )
  it.live("preserves nested same-session native hook submissions", () =>
    Effect.gen(function* () {
      const { sessions, parent, database, bus } = yield* setup
      const locations = yield* LocationServiceMap.Service
      const hooks = Context.get(yield* locations.contextEffect(parent.location), PluginHooks.Service)
      yield* hooks.register("session", "prompt", (event) =>
        event.prompt.text === "outer"
          ? sessions.prompt({ sessionID: parent.id, text: "inner", resume: false }).pipe(Effect.asVoid, Effect.orDie)
          : Effect.void,
      )
      yield* sessions.userPrompt({ sessionID: parent.id, text: "outer", resume: false, request: { id: "nested" } })
      expect((yield* sessions.inbox(parent.id)).map((item) => item.payload)).toEqual([
        { text: "inner" },
        { text: "outer" },
      ])
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      expect((yield* sessions.delivery(parent.id)).batch.map((fact) => fact.origin)).toEqual(["internal", "direct"])
    }),
  )
  commandIt.live("builtins/config propagate expansions without child authority", () =>
    Effect.gen(function* () {
      const { sessions, parent, plugins, database, bus } = yield* setup
      const locations = yield* LocationServiceMap.Service
      const config = yield* Layer.build(
        Config.testLayer([
          new Document({
            type: "document",
            info: Schema.decodeUnknownSync(Info)({
              commands: {
                configured: { template: "Expanded $ARGUMENTS" },
                child: { template: "Child $ARGUMENTS", subagent: true },
              },
            }),
          }),
        ]),
      )
      const globals = Context.pick(
        FSUtil.Service,
        AppProcess.Service,
        Session.Service,
        SubagentJob.Service,
        Bus.Service,
      )(
        yield* Effect.context<
          FSUtil.Service | AppProcess.Service | Session.Service | SubagentJob.Service | Bus.Service
        >(),
      )
      const native = Context.merge(Context.merge(globals, yield* locations.contextEffect(parent.location)), config)
      yield* plugins.activate([
        {
          id: CommandPlugin.Plugin.id,
          revision: "u8",
          effect: (ctx) => CommandPlugin.Plugin.effect(ctx).pipe(Effect.provide(native)),
        },
        {
          id: ConfigCommandPlugin.Plugin.id,
          revision: "u8",
          effect: (ctx) => ConfigCommandPlugin.Plugin.effect(ctx).pipe(Effect.provide(native)),
        },
      ])
      expect((yield* plugins.list()).map((plugin) => plugin.state)).toEqual([
        { status: "active" },
        { status: "active" },
      ])
      const registry = Context.get(yield* locations.contextEffect(parent.location), Command.Service)
      expect((yield* registry.list()).map((command) => command.name)).toContain("configured")
      for (const command of ["init", "review", "configured"]) {
        const input = {
          sessionID: parent.id,
          command,
          text: "original",
          delivery: "queue" as const,
          request: { id: `callback-${command}` },
        }
        yield* sessions.userCommand(input)
        yield* sessions.userCommand({ ...input, request: { ...input.request, retry: true } })
        expect(yield* sessions.inbox(parent.id)).toHaveLength(1)
        yield* SessionInbox.promote(database.db, bus, parent.id, "input")
        expect((yield* sessions.delivery(parent.id)).batch[0]).toMatchObject({
          origin: "direct",
          original: { command, text: "original" },
          requestID: `callback-${command}`,
        })
      }
      const childInput = {
        sessionID: parent.id,
        command: "child",
        text: "original",
        request: { id: "callback-child" },
      }
      yield* sessions.userCommand(childInput)
      yield* sessions.userCommand(childInput)
      const children = (yield* sessions.list({ parentID: parent.id })).data
      expect(children).toHaveLength(1)
      const child = children[0]
      if (!child) return yield* Effect.die("Missing configured child")
      yield* SessionInbox.promote(database.db, bus, child.id, "steer")
      expect((yield* sessions.delivery(child.id)).batch[0]?.origin).toBe("internal")
    }),
  )
  it.live("refuses conflicting retries before and after delivery, cancellation and unload", () =>
    Effect.gen(function* () {
      const { sessions, database, bus, parent, plugins } = yield* setup
      const input = { sessionID: parent.id, text: "original", resume: false, request: { id: "strict-prompt" } }
      const first = yield* sessions.userPrompt(input)
      expect((yield* sessions.userPrompt({ ...input, request: { ...input.request, retry: true } })).id).toBe(first.id)
      for (const text of ["different", "original"]) {
        const conflict = yield* sessions.userPrompt({ ...input, text, delivery: "queue" }).pipe(Effect.exit)
        expect(Exit.isFailure(conflict)).toBe(true)
      }
      expect((yield* sessions.delivery(parent.id)).generation).toBe(0)
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      expect((yield* sessions.delivery(parent.id)).batch.map((fact) => fact.origin)).toEqual(["direct"])
      expect((yield* sessions.userPrompt(input)).id).toBe(first.id)
      expect(
        Exit.isFailure(
          yield* sessions
            .prompt({ sessionID: parent.id, id: first.id, text: "unowned", resume: false })
            .pipe(Effect.exit),
        ),
      ).toBe(true)
      expect(Exit.isFailure(yield* sessions.prompt(input).pipe(Effect.exit))).toBe(true)
      expect(Exit.isFailure(yield* sessions.userPrompt({ ...input, text: "after" }).pipe(Effect.exit))).toBe(true)
      const cancelled = { ...input, request: { id: "cancelled-prompt" } }
      const pending = yield* sessions.userPrompt(cancelled)
      yield* sessions.cancelInbox({ sessionID: parent.id, inboxID: pending.id })
      yield* plugins.activate([])
      expect((yield* sessions.userPrompt(cancelled)).id).toBe(pending.id)
      expect(yield* sessions.inbox(parent.id)).toEqual([])
      expect(Exit.isFailure(yield* sessions.userPrompt({ ...cancelled, text: "reuse" }).pipe(Effect.exit))).toBe(true)
      expect(
        Exit.isFailure(
          yield* sessions.userPrompt({ ...input, request: { id: "unknown", retry: true } }).pipe(Effect.exit),
        ),
      ).toBe(true)
      expect((yield* sessions.delivery(parent.id)).generation).toBe(1)
      for (const request of [{ id: "" }, { id: "x".repeat(129) }])
        expect(Exit.isFailure(yield* sessions.userPrompt({ ...input, request }).pipe(Effect.exit))).toBe(true)
    }),
  )

  it.live("serializes concurrent response-loss command retries and invalidates settled continuations", () =>
    Effect.gen(function* () {
      const { sessions, parent, plugins } = yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let saved: CommandInvocation["submission"]
      let expansions = 0
      yield* plugins.activate([
        {
          id: "test.concurrent-command",
          revision: "1",
          effect: (ctx) =>
            ctx.command
              .transform((editor) =>
                editor.add({
                  name: "concurrent",
                  execute: (input) =>
                    Effect.gen(function* () {
                      expansions++
                      saved = input.submission
                      yield* Deferred.succeed(entered, undefined)
                      yield* Deferred.await(release)
                      if (!input.submission) return yield* Effect.die("Missing continuation")
                      yield* input.submission.prompt({
                        sessionID: input.sessionID,
                        text: "expanded once",
                        resume: false,
                      })
                    }),
                }),
              )
              .pipe(Effect.asVoid),
        },
      ])
      const input = {
        sessionID: parent.id,
        command: "concurrent",
        text: "original",
        request: { id: "concurrent-command" },
      }
      const first = yield* sessions.userCommand(input).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      const conflict = yield* sessions
        .userCommand({ ...input, text: "conflict while callback held" })
        .pipe(Effect.timeout("500 millis"), Effect.exit)
      expect(Exit.isFailure(conflict)).toBe(true)
      if (Exit.isFailure(conflict)) expect(Cause.squash(conflict.cause)).toBeInstanceOf(SessionSubmission.Conflict)
      const retry = yield* sessions
        .userCommand({ ...input, request: { ...input.request, retry: true } })
        .pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(retry)
      expect(expansions).toBe(1)
      expect(yield* sessions.inbox(parent.id)).toHaveLength(1)
      if (!saved) return yield* Effect.die("Continuation not retained")
      expect(
        Exit.isFailure(yield* saved.prompt({ sessionID: parent.id, text: "late", resume: false }).pipe(Effect.exit)),
      ).toBe(true)
    }),
  )

  it.live("keeps complete ordered batches and ignores forged metadata, internal, child and synthetic origin", () =>
    Effect.gen(function* () {
      const { sessions, database, bus, parent } = yield* setup
      const forged = { origin: "direct", generation: 100 }
      const first = yield* sessions.userPrompt({ sessionID: parent.id, text: "one", resume: false })
      const internal = yield* sessions.prompt({
        sessionID: parent.id,
        text: "internal",
        metadata: forged,
        resume: false,
      })
      const synthetic = yield* sessions.synthetic({
        sessionID: parent.id,
        text: "synthetic",
        metadata: forged,
        resume: false,
      })
      const last = yield* sessions.userPrompt({ sessionID: parent.id, text: "two", resume: false })
      const queued = yield* sessions.userPrompt({
        sessionID: parent.id,
        text: "queued",
        delivery: "queue",
        resume: false,
      })
      expect((yield* sessions.delivery(parent.id)).generation).toBe(0)
      expect(yield* SessionInbox.promote(database.db, bus, parent.id, "steer")).toBe(4)
      const delivered = yield* sessions.delivery(parent.id)
      expect(delivered.batch.map((fact) => fact.messageID)).toEqual([first.id, internal.id, synthetic.id, last.id])
      expect(delivered.batch.map((fact) => fact.origin)).toEqual(["direct", "internal", "internal", "direct"])
      expect((yield* sessions.inbox(parent.id)).map((item) => item.id)).toEqual([queued.id])
      delivered.batch.length = 0
      expect((yield* sessions.delivery(parent.id)).batch).toHaveLength(4)
      yield* SessionInbox.promote(database.db, bus, parent.id, "input")
      expect((yield* sessions.delivery(parent.id)).generation).toBe(2)
      const child = yield* sessions.create({ parentID: parent.id })
      yield* sessions.userPrompt({ sessionID: child.id, text: "child", resume: false })
      yield* SessionInbox.promote(database.db, bus, child.id, "steer")
      expect((yield* sessions.delivery(child.id)).batch.map((fact) => fact.origin)).toEqual(["internal"])
    }),
  )

  it.live("retains interrupted strict commands without repeating partial callback effects", () =>
    Effect.gen(function* () {
      const { sessions, parent, plugins } = yield* setup
      const entered = yield* Deferred.make<void>()
      const held = yield* Deferred.make<void>()
      let expansions = 0
      let saved: CommandInvocation["submission"]
      yield* plugins.activate([
        {
          id: "test.interrupted-command",
          revision: "1",
          effect: (ctx) =>
            ctx.command
              .transform((editor) =>
                editor.add({
                  name: "interrupt",
                  execute: (input) =>
                    Effect.gen(function* () {
                      expansions++
                      saved = input.submission
                      yield* Deferred.succeed(entered, undefined)
                      yield* Deferred.await(held)
                    }),
                }),
              )
              .pipe(Effect.asVoid),
        },
      ])
      const input = { sessionID: parent.id, command: "interrupt", text: "original", request: { id: "interrupted" } }
      const running = yield* sessions.userCommand(input).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(running)
      const retry = yield* sessions.userCommand(input).pipe(Effect.exit)
      expect(Exit.isFailure(retry)).toBe(true)
      if (Exit.isFailure(retry)) expect(Cause.hasInterruptsOnly(retry.cause)).toBe(true)
      expect(expansions).toBe(1)
      expect(yield* sessions.inbox(parent.id)).toEqual([])
      expect((yield* sessions.delivery(parent.id)).generation).toBe(0)
      if (!saved) return yield* Effect.die("Missing interrupted continuation")
      const late = yield* saved.prompt({ sessionID: parent.id, text: "late", resume: false }).pipe(Effect.exit)
      expect(Exit.isFailure(late)).toBe(true)
      if (Exit.isFailure(late)) expect(Cause.squash(late.cause)).toBeInstanceOf(SessionSubmission.Conflict)
    }),
  )

  it.live("expands strict commands once with an explicit one-use same-session continuation", () =>
    Effect.gen(function* () {
      const { sessions, database, bus, parent, plugins } = yield* setup
      const other = yield* sessions.create({ parentID: parent.id })
      let expansions = 0
      yield* plugins.activate([
        {
          id: "test.strict-command",
          revision: "1",
          effect: (ctx) =>
            ctx.command
              .transform((editor) =>
                editor.add({
                  name: "strict",
                  execute: (input) =>
                    Effect.gen(function* () {
                      expansions++
                      if (!input.submission) return yield* Effect.die("missing continuation")
                      expect(
                        Exit.isFailure(
                          yield* input.submission.prompt({ sessionID: other.id, text: "wrong" }).pipe(Effect.exit),
                        ),
                      ).toBe(true)
                      yield* input.submission.prompt({ sessionID: input.sessionID, text: "expanded", resume: false })
                      expect(
                        Exit.isFailure(
                          yield* input.submission
                            .prompt({ sessionID: input.sessionID, text: "again" })
                            .pipe(Effect.exit),
                        ),
                      ).toBe(true)
                    }),
                }),
              )
              .pipe(Effect.asVoid),
        },
      ])
      const request = { sessionID: parent.id, command: "strict", text: "original", request: { id: "strict-command" } }
      yield* sessions.userCommand(request)
      yield* sessions.userCommand({ ...request, request: { ...request.request, retry: true } })
      expect(expansions).toBe(1)
      expect(Exit.isFailure(yield* sessions.userCommand({ ...request, text: "conflict" }).pipe(Effect.exit))).toBe(true)
      expect(expansions).toBe(1)
      expect(yield* sessions.inbox(other.id)).toEqual([])
      yield* SessionInbox.promote(database.db, bus, parent.id, "steer")
      const facts = (yield* sessions.delivery(parent.id)).batch
      expect(facts).toHaveLength(1)
      expect(facts[0]).toMatchObject({
        origin: "direct",
        requestID: "strict-command",
        original: { command: "strict", text: "original" },
      })
      yield* plugins.activate([])
      yield* sessions.userCommand(request)
      expect(expansions).toBe(1)
    }),
  )
})
