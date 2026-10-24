import { describe, expect } from "bun:test"
import { Cause, DateTime, Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect"
import type { Context } from "@opencode/plugin/promise/plugin"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { Plugin } from "@opencode/core/plugin"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { Permission } from "@opencode/core/permission"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { PluginMkChad } from "@opencode/core/plugin/mkchad"
import { SessionModelRequest } from "@opencode/core/session/model-request"
import { SessionModelTransport } from "@opencode/core/session/model-transport"
import { Tool } from "@opencode/core/tool"
import { PluginTestLayer } from "./fixture"
import { testEffect } from "../lib/effect"
import { executeTool, toolIdentity } from "../lib/tool"

const it = testEffect(PluginTestLayer)

describe("MkChad host environment", () => {
  it.live("does not advertise native child permissions without the Subagent owner", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const host = PluginMkChad.make(sessions)
      expect(host.subagentPermissions).toBeUndefined()
      expect((yield* PluginMkChad.scoped(host)).subagentPermissions).toBeUndefined()
      expect(host.subagentScratch).toBeUndefined()
      expect((yield* PluginMkChad.scoped(host)).subagentScratch).toBeUndefined()
    }),
  )

  it.live("Effect projection independent caller Scope cannot outlive plugin unload", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      const scope = yield* Scope.Scope
      const independent = yield* Scope.fork(scope)
      let closed = false
      yield* Scope.addFinalizer(
        independent,
        Effect.sync(() => {
          closed = true
        }),
      )
      const install = (revision: string) =>
        plugins.activate([
          {
            id: "test.effect-projection-lifetime",
            revision,
            effect: (ctx) =>
              ctx.mkchad.projectText!((event) =>
                Effect.sync(() => {
                  event.sources[0]!.text = `projected ${revision}`
                }),
              ).pipe(Scope.provide(independent), Effect.orDie, Effect.asVoid),
          },
        ])
      yield* install("1")
      expect((yield* plugins.list())[0]?.state).toEqual({ status: "active" })
      expect(yield* hooks.has("session", "text.project")).toBe(true)
      const event = {
        sessionID: Session.ID.make("ses_effect_projection_lifetime"),
        kind: "primary" as const,
        sources: [
          { source: { messageID: SessionMessage.ID.make("msg_effect_original"), text: "original" }, text: "original" },
        ],
      }
      yield* hooks.trigger("session", "text.project", event)
      expect(event.sources[0]!.text).toBe("projected 1")
      yield* plugins.activate([])
      expect(closed).toBe(false)
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      for (const kind of ["primary", "generate", "compaction", "title"] as const) {
        const fresh = { ...event, kind, sources: [{ source: event.sources[0]!.source, text: "original" }] }
        yield* hooks.trigger("session", "text.project", fresh)
        expect(fresh.sources[0]!.text).toBe("original")
      }
      yield* install("2")
      yield* hooks.trigger("session", "text.project", event)
      expect(event.sources[0]!.text).toBe("projected 2")
      expect(closed).toBe(false)
      yield* plugins.activate([])
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      yield* Scope.close(independent, Exit.void)
      expect(closed).toBe(true)
    }),
  )

  it.live("Effect projection preserves shorter caller Scope and idempotent explicit disposal", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      const scope = yield* Scope.Scope
      const caller = yield* Scope.fork(scope)
      const disposedCaller = yield* Scope.fork(scope)
      let projectText: ReturnType<typeof PluginMkChad.make>["projectText"]
      yield* plugins.activate([
        {
          id: "test.effect-projection-disposal",
          revision: "1",
          effect: (ctx) =>
            Effect.sync(() => {
              projectText = ctx.mkchad.projectText
            }),
        },
      ])
      yield* projectText!(() => Effect.die("short-lived callback must not run")).pipe(Scope.provide(caller))
      expect(yield* hooks.has("session", "text.project")).toBe(true)
      yield* Scope.close(caller, Exit.void)
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      const registration = yield* projectText!(() => Effect.die("disposed callback must not run")).pipe(
        Scope.provide(disposedCaller),
      )
      yield* registration.dispose
      yield* registration.dispose
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      let calls = 0
      yield* projectText!(() =>
        Effect.sync(() => {
          calls++
        }),
      )
      yield* Scope.close(disposedCaller, Exit.void)
      yield* registration.dispose
      expect(yield* hooks.has("session", "text.project")).toBe(true)
      yield* hooks.trigger("session", "text.project", {
        sessionID: Session.ID.make("ses_effect_projection_disposal"),
        kind: "title",
        sources: [],
      })
      expect(calls).toBe(1)
      yield* plugins.activate([])
      expect(yield* hooks.has("session", "text.project")).toBe(false)
    }),
  )

  it.live("Effect projection registration racing activation close disposes before returning failure", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      const host = yield* PluginHost.make(plugins)
      const scope = yield* Scope.Scope
      const activation = yield* Scope.fork(scope)
      const caller = yield* Scope.fork(scope)
      const registered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const mkchad = yield* PluginMkChad.scoped({
        ...host.mkchad,
        projectText: (callback) =>
          host.mkchad.projectText!(callback).pipe(
            Effect.tap(() => Deferred.succeed(registered, undefined)),
            Effect.tap(() => Deferred.await(release)),
          ),
      }).pipe(Scope.provide(activation))
      const fiber = yield* mkchad.projectText!(() => Effect.die("raced callback must not run")).pipe(
        Scope.provide(caller),
        Effect.forkScoped,
      )
      yield* Deferred.await(registered)
      expect(yield* hooks.has("session", "text.project")).toBe(true)
      yield* Scope.close(activation, Exit.void)
      yield* Deferred.succeed(release, undefined)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.pretty(exit.cause)).toContain("MkChad plugin host is unloaded")
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      yield* hooks.trigger("session", "text.project", {
        sessionID: Session.ID.make("ses_effect_projection_close_race"),
        kind: "primary",
        sources: [],
      })
      yield* Scope.close(caller, Exit.void)
    }),
  )

  it.live("Effect projection stale snapshot refuses callback entry after unload", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const preceding = yield* hooks.register("session", "text.project", () =>
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      let calls = 0
      yield* plugins.activate([
        {
          id: "test.effect-projection-entry",
          revision: "1",
          effect: (ctx) =>
            ctx.mkchad.projectText!((event) =>
              Effect.sync(() => {
                calls++
                event.sources[0]!.text = "stale"
              }),
            ).pipe(Effect.orDie, Effect.asVoid),
        },
      ])
      const event = {
        sessionID: Session.ID.make("ses_effect_projection_entry"),
        kind: "primary" as const,
        sources: [{ source: { messageID: SessionMessage.ID.create(), text: "original" }, text: "original" }],
      }
      const fiber = yield* hooks.trigger("session", "text.project", event).pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      yield* plugins.activate([])
      yield* preceding.dispose
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      yield* Deferred.succeed(release, undefined)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.pretty(exit.cause)).toContain("MkChad plugin host is unloaded")
      expect(calls).toBe(0)
      expect(event.sources[0]!.text).toBe("original")
      yield* hooks.trigger("session", "text.project", event)
      expect(calls).toBe(0)
    }),
  )

  it.live("Effect projection typed callback failure becomes a defect without applying its draft", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      const failure = { tag: "typed-projection-failure" }
      yield* plugins.activate([
        {
          id: "test.effect-projection-failure",
          revision: "1",
          effect: (ctx) =>
            ctx.mkchad.projectText!((event) =>
              Effect.gen(function* () {
                event.sources[0]!.text = "partial"
                return yield* Effect.fail(failure)
              }),
            ).pipe(Effect.orDie, Effect.asVoid),
        },
      ])
      let following = false
      yield* hooks.register("session", "text.project", () =>
        Effect.sync(() => {
          following = true
        }),
      )
      const event = {
        sessionID: Session.ID.make("ses_effect_projection_failure"),
        kind: "generate" as const,
        sources: [{ source: { messageID: SessionMessage.ID.create(), text: "original" }, text: "original" }],
      }
      const exit = yield* hooks.trigger("session", "text.project", event).pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        expect(Cause.hasDies(exit.cause)).toBe(true)
        expect(Cause.squash(exit.cause)).toBe(failure)
      }
      expect(following).toBe(false)
      expect(event.sources[0]!.text).toBe("original")
    }),
  )

  it.live(
    "Effect projection composes multi-user drafts by captured correspondence despite reordered or replaced sources",
    () =>
      Effect.gen(function* () {
        const plugins = yield* Plugin.Service
        const requests = yield* SessionModelRequest.Service.pipe(Effect.provide(SessionModelRequest.layer))
        const first = SessionMessage.User.make({
          id: SessionMessage.ID.make("msg_projection_first"),
          type: "user",
          text: `first ${"x".repeat(10_000)}`,
          time: { created: DateTime.makeUnsafe(0) },
        })
        const second = SessionMessage.User.make({
          id: SessionMessage.ID.make("msg_projection_second"),
          type: "user",
          text: "second original",
          time: { created: DateTime.makeUnsafe(1) },
        })
        const synthetic = SessionMessage.Synthetic.make({
          id: SessionMessage.ID.make("msg_projection_excluded"),
          type: "synthetic",
          text: "excluded",
          time: { created: DateTime.makeUnsafe(0) },
        })
        for (const replace of [false, true]) {
          const calls: string[] = []
          yield* plugins.activate([
            {
              id: "test.effect-projection-compose-first",
              revision: String(replace),
              effect: (ctx) =>
                ctx.mkchad.projectText!((event) =>
                  Effect.sync(() => {
                    calls.push("first")
                    expect(event.sources.map((entry) => entry.source)).toEqual([
                      { messageID: first.id, text: first.text },
                      { messageID: second.id, text: second.text },
                    ])
                    const entries = [...event.sources]
                    entries[0]!.text = "first projected"
                    entries[1]!.text = "second projected"
                    Object.assign(entries[0]!.source, { messageID: second.id, text: "forged" })
                    Object.assign(entries[1]!.source, { messageID: first.id, text: "forged" })
                    Object.assign(event, {
                      sources: replace
                        ? entries.map((entry) => ({ source: entry.source, text: "replacement must not apply" }))
                        : entries.toReversed(),
                    })
                  }),
                ).pipe(Effect.orDie, Effect.asVoid),
            },
            {
              id: "test.effect-projection-compose-second",
              revision: String(replace),
              effect: (ctx) =>
                ctx.mkchad.projectText!((event) =>
                  Effect.sync(() => {
                    calls.push("second")
                    expect(event.sources.map((entry) => entry.source)).toEqual([
                      { messageID: first.id, text: first.text },
                      { messageID: second.id, text: second.text },
                    ])
                    expect(event.sources.map((entry) => entry.text)).toEqual(["first projected", "second projected"])
                    event.sources.forEach((entry) => {
                      entry.text += " composed"
                    })
                  }),
                ).pipe(Effect.orDie, Effect.asVoid),
            },
          ])
          const projected = yield* requests.projectText({
            sessionID: Session.ID.make("ses_effect_projection_compose"),
            kind: "primary",
            messages: [first, synthetic, second],
          })
          expect(calls).toEqual(["first", "second"])
          expect(projected[0]).toMatchObject({ id: first.id, text: "first projected composed" })
          expect(projected[2]).toMatchObject({ id: second.id, text: "second projected composed" })
          expect(projected[1]).toBe(synthetic)
          expect(first.text).toBe(`first ${"x".repeat(10_000)}`)
          expect(second.text).toBe("second original")
          yield* plugins.activate([])
        }
      }).pipe(
        Effect.provideService(
          SessionModelTransport.Service,
          SessionModelTransport.Service.of({
            bind: () => ({ execute: () => Effect.die("unused WebSocket execution") }),
            close: () => Effect.void,
            closeAll: Effect.void,
          }),
        ),
      ),
  )

  it.live("projection registration disposes, replays, rejects unloaded access and held completion", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      let accessor: Context["mkchad"]["projectText"] | undefined
      const entered = yield* Deferred.make<void>()
      const release = Promise.withResolvers<void>()
      const install = (revision: string) =>
        plugins.activate([
          {
            ...fromPromise({
              id: "test.projection",
              async setup(ctx) {
                accessor = ctx.mkchad.projectText
                const disposed = await ctx.mkchad.projectText!(() => {
                  throw new Error("disposed callback must not run")
                })
                await disposed.dispose()
                await ctx.mkchad.projectText!(async (event) => {
                  Effect.runSync(Deferred.succeed(entered, undefined))
                  await release.promise
                  event.sources[0]!.text = "projected"
                })
              },
            }),
            revision,
          },
        ])
      yield* install("1")
      expect(yield* hooks.has("session", "text.project")).toBe(true)
      const event = {
        sessionID: Session.ID.make("ses_projection_lifetime"),
        kind: "primary" as const,
        sources: [
          { source: { messageID: SessionMessage.ID.make("msg_original"), text: "original" }, text: "original" },
        ],
      }
      const fiber = yield* hooks.trigger("session", "text.project", event).pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      yield* plugins.activate([])
      expect(yield* hooks.has("session", "text.project")).toBe(false)
      release.resolve()
      expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true)
      expect(event.sources[0]!.text).toBe("original")
      const closed = accessor!
      yield* Effect.promise(async () => {
        await expect(closed(async () => {})).rejects.toBeDefined()
      })
      yield* install("2")
      expect(yield* hooks.has("session", "text.project")).toBe(true)
      yield* hooks.trigger("session", "text.project", event)
      expect(event.sources[0]!.text).toBe("projected")
      yield* plugins.activate([])
    }),
  )

  it.live("Promise projection cancellation reaches its invocation AbortSignal", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      const entered = yield* Deferred.make<AbortSignal>()
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.projection-cancel",
            async setup(ctx) {
              await ctx.mkchad.projectText!(
                (_event, { signal }) =>
                  new Promise<void>((_resolve, reject) => {
                    signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true })
                    Effect.runSync(Deferred.succeed(entered, signal))
                  }),
              )
            },
          }),
          revision: "1",
        },
      ])
      const fiber = yield* hooks
        .trigger("session", "text.project", {
          sessionID: Session.ID.make("ses_projection_cancel"),
          kind: "generate",
          sources: [],
        })
        .pipe(Effect.forkScoped)
      const signal = yield* Deferred.await(entered)
      yield* Fiber.interrupt(fiber)
      expect(signal.aborted).toBe(true)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
    }),
  )

  it.live("Promise adapter does not fabricate projection capability on an old host", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const host = yield* PluginHost.make(plugins)
      const { projectText, ...oldMkChad } = host.mkchad
      expect(projectText).toBeDefined()
      let capability: unknown = "not run"
      yield* fromPromise({
        id: "test.old-projection-host",
        setup(ctx) {
          capability = ctx.mkchad.projectText
        },
      }).effect({ ...host, mkchad: oldMkChad })
      expect(capability).toBeUndefined()
    }),
  )

  it.live("Promise projection rejection aborts the hook chain without applying its draft", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.projection-rejection",
            async setup(ctx) {
              await ctx.mkchad.projectText!((event) => {
                event.sources[0]!.text = "partial"
                throw new Error("projection rejected")
              })
            },
          }),
          revision: "1",
        },
      ])
      let following = false
      yield* hooks.register("session", "text.project", () =>
        Effect.sync(() => {
          following = true
        }),
      )
      const event = {
        sessionID: Session.ID.make("ses_projection_rejection"),
        kind: "primary" as const,
        sources: [{ source: { messageID: SessionMessage.ID.create(), text: "original" }, text: "original" }],
      }
      const exit = yield* hooks.trigger("session", "text.project", event).pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
      expect(following).toBe(false)
      expect(event.sources[0]!.text).toBe("original")
    }),
  )

  it.live("reads effective session snapshots and replaces without losing inherited values", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const sessions = yield* Session.Service
      const parents: Session.ID[] = []
      const reads: Readonly<Record<string, string>>[] = []
      let environment: Context["mkchad"]["environment"] | undefined
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.mkchad-environment",
            async setup(ctx) {
              environment = ctx.mkchad.environment
              const parent = await ctx.session.create({ title: "Environment parent" })
              const child = await ctx.session.create({ parentID: parent.id })
              parents.push(Session.ID.make(parent.id), Session.ID.make(child.id))
              const inherited = await environment({ sessionID: parent.id })
              expect(inherited.PATH).toBeDefined()
              const updated = await environment({
                sessionID: parent.id,
                variables: { ...inherited, MKCHAD_SCRATCH: "/synthetic-parent" },
              })
              expect(updated.PATH).toBe(inherited.PATH)
              reads.push(await environment({ sessionID: child.id }))
              reads.push(await environment({ sessionID: parent.id }))
              await environment({ sessionID: child.id, variables: { ONLY_CHILD: "yes" } })
              reads.push(await environment({ sessionID: child.id }))
              await expect(environment({ sessionID: Session.ID.make("ses_missing") })).rejects.toBeDefined()
              // Native plugin JavaScript can supply malformed values despite its TypeScript declaration.
              // @ts-expect-error exercise the unknown-value host boundary
              await expect(environment({ sessionID: parent.id, variables: { BAD: 42 } })).rejects.toBeDefined()
              expect(await environment({ sessionID: parent.id })).toEqual(updated)
              Object.assign(updated, { MKCHAD_SCRATCH: "mutated-result" })
              expect((await environment({ sessionID: parent.id })).MKCHAD_SCRATCH).toBe("/synthetic-parent")
              await expect(environment({ sessionID: "invalid-id" })).rejects.toBeDefined()
            },
          }),
          revision: "1",
        },
      ])
      yield* plugins.awaitActivation
      expect((yield* plugins.list())[0]?.state).toEqual({ status: "active" })
      expect(reads[0]?.MKCHAD_SCRATCH).toBeUndefined()
      expect(reads[1]?.MKCHAD_SCRATCH).toBe("/synthetic-parent")
      expect(reads[2]).toEqual({ ONLY_CHILD: "yes" })
      expect(yield* sessions.environment({ sessionID: parents[1]! })).toEqual({ ONLY_CHILD: "yes" })
      yield* plugins.activate([])
      if (!environment) return yield* Effect.die("Environment accessor not captured")
      const closed = environment
      yield* Effect.promise(async () => {
        await expect(closed({ sessionID: parents[0]! })).rejects.toBeDefined()
      })
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.mkchad-environment",
            async setup(ctx) {
              const inherited = await ctx.mkchad.environment({ sessionID: parents[0]! })
              expect(inherited.MKCHAD_SCRATCH).toBe("/synthetic-parent")
              await Promise.all([
                ctx.mkchad.environment({ sessionID: parents[0]!, variables: { ...inherited, RELOADED: "yes" } }),
                ctx.mkchad.environment({ sessionID: parents[1]!, variables: { ONLY_CHILD: "concurrent" } }),
              ])
            },
          }),
          revision: "2",
        },
      ])
      expect((yield* plugins.list())[0]?.state).toEqual({ status: "active" })
      expect((yield* sessions.environment({ sessionID: parents[0]! }))?.RELOADED).toBe("yes")
      expect(yield* sessions.environment({ sessionID: parents[1]! })).toEqual({ ONLY_CHILD: "concurrent" })
    }),
  )

  it.live("preserves captured native typed failure, decline defects and interruption through Promise wrappers", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const registry = yield* Tool.Service
      const decline = new Permission.DeclinedError()
      yield* plugins.activate([
        {
          id: "test.native-failures",
          revision: "1",
          effect: (ctx) =>
            ctx.tool
              .transform((editor) => {
                for (const name of ["typed", "decline", "interrupt"])
                  editor.add({
                    name,
                    options: { codemode: false },
                    description: "Synthetic native failure",
                    input: Schema.Struct({}),
                    execute: () =>
                      name === "typed"
                        ? Effect.fail(new Tool.Error({ message: "native typed failure" }))
                        : name === "decline"
                          ? Effect.die(decline)
                          : Effect.interrupt,
                  })
              })
              .pipe(Effect.asVoid),
        },
        {
          ...fromPromise({
            id: "test.promise-failures",
            async setup(ctx) {
              await ctx.tool.transform((editor) => {
                for (const name of ["typed", "decline", "interrupt"])
                  editor.update(name, (tool) => {
                    const execute = tool.execute
                    tool.execute = async (input, context) => execute(input, context)
                  })
                editor.add({
                  name: "rejection",
                  options: { codemode: false },
                  description: "Synthetic Promise failure",
                  input: Schema.Struct({}),
                  execute: async () => {
                    throw new Error("ordinary Promise rejection")
                  },
                })
              })
            },
          }),
          revision: "1",
        },
      ])
      const execute = (name: string) =>
        executeTool(registry, {
          sessionID: Session.ID.make("ses_native_failures"),
          ...toolIdentity,
          call: { type: "tool-call", id: `call-${name}`, name, input: {} },
        })
      expect(yield* execute("typed")).toMatchObject({
        status: "error",
        error: { type: "tool.execution", message: "native typed failure" },
      })
      const declined = yield* execute("decline").pipe(Effect.exit)
      expect(Exit.isFailure(declined)).toBe(true)
      if (Exit.isFailure(declined)) {
        expect(Cause.hasDies(declined.cause)).toBe(true)
        expect(Cause.squash(declined.cause)).toBe(decline)
      }
      const interrupted = yield* execute("interrupt").pipe(Effect.exit)
      expect(Exit.isFailure(interrupted)).toBe(true)
      if (Exit.isFailure(interrupted)) expect(Cause.hasInterruptsOnly(interrupted.cause)).toBe(true)
      const rejected = yield* execute("rejection").pipe(Effect.exit)
      expect(Exit.isFailure(rejected)).toBe(true)
      if (Exit.isFailure(rejected)) {
        expect(Cause.hasDies(rejected.cause)).toBe(true)
        expect(Cause.pretty(rejected.cause)).toContain("ordinary Promise rejection")
      }
    }),
  )
})
