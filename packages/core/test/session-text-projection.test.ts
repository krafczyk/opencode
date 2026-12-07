import { expect } from "bun:test"
import { Message } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { SessionMessage } from "@opencode/core/session/message"
import { Session } from "@opencode/core/session"
import { SessionContext } from "@opencode/core/session/context"
import { SessionTitle } from "@opencode/core/session/title"
import { PluginHost } from "@opencode/core/plugin/host"
import { PluginPromise } from "@opencode/core/plugin/promise"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import type { Registration } from "@opencode/plugin/promise/registration"
import { Context, DateTime, Deferred, Effect, Exit, Fiber } from "effect"
import { trackedFixture, trackedIt, trackedSettled } from "./fixture/subagent"
import { testEffect } from "./lib/effect"
import { PluginTestLayer } from "./plugin/fixture"

trackedIt.live("projects native primary input transiently before lowering it to model messages", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    yield* fixture.hooks.register("session", "text.project", (event) =>
      Effect.sync(() => {
        event.sources.forEach((entry) => {
          entry.text = entry.text.replace("child input", "projected input")
        })
      }),
    )
    yield* fixture.install(fixture.binding("attempt-1"))
    expect((yield* fixture.call()).status).toBe("completed")
    const observation = yield* fixture.subagents.reconcile(fixture.correlation())
    if (observation.state === "unknown") return yield* Effect.die("Missing native reservation")
    yield* trackedSettled(fixture.subagents, observation.reference)
    const llm = yield* TestLLM.Test
    const text = (yield* llm.requests()).flatMap((request) => request.messages.map(Message.text)).join("\n")
    expect(text).toContain("projected input")
    expect(text).not.toContain("child input")
    expect(
      yield* fixture.sessions.message({
        sessionID: observation.reference.childSessionID,
        messageID: observation.reference.inputMessageID,
      }),
    ).toMatchObject({ text: "You are a subagent spawned by another session.\nchild input" })
  }),
)

trackedIt.live("preserves durable text and attachments when a consumed span is projected out of real generation", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    yield* fixture.sessions.prompt({
      sessionID: fixture.parent.id,
      text: "keep <consumed> after",
      resume: false,
      files: [
        {
          uri: `data:text/plain;base64,${Buffer.from("attachment <consumed>").toString("base64")}`,
        },
      ],
    })
    yield* fixture.promote()
    const before = yield* fixture.sessions.context(fixture.parent.id)
    yield* fixture.hooks.register("session", "text.project", (event) =>
      Effect.sync(() =>
        event.sources.forEach((entry) => {
          entry.text = entry.text.replace("<consumed>", "")
        }),
      ),
    )
    yield* fixture.sessions.generate({ sessionID: fixture.parent.id, prompt: "auxiliary" })
    const llm = yield* TestLLM.Test
    const messages = (yield* llm.requests()).flatMap((request) => request.messages)
    expect(
      messages.some((message) => message.content.some((part) => part.type === "text" && part.text === "keep  after")),
    ).toBe(true)
    expect(
      messages.some((message) =>
        message.content.some((part) => part.type === "text" && part.text.includes("attachment <consumed>")),
      ),
    ).toBe(true)
    expect(
      messages.some((message) =>
        message.content.some((part) => part.type === "text" && part.text === "keep <consumed> after"),
      ),
    ).toBe(false)
    expect(yield* fixture.sessions.context(fixture.parent.id)).toEqual(before)
  }),
)

for (const kind of ["generate", "title"] as const)
  trackedIt.live(`projects complete source text before native ${kind} derivation`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const text = `keep this ${"x".repeat(10_000)} consumed command`
      yield* fixture.sessions.prompt({ sessionID: fixture.parent.id, text, resume: false })
      yield* fixture.promote()
      if (kind === "title") yield* fixture.sessions.rename({ sessionID: fixture.parent.id, title: "Existing title" })
      const seen: string[] = []
      yield* fixture.hooks.register("session", "text.project", (event) =>
        Effect.sync(() => {
          expect(event.kind).toBe(kind)
          event.sources.forEach((entry) => {
            seen.push(entry.source.text)
            entry.text = entry.text === text ? "projected operator words" : entry.text
          })
        }),
      )
      if (kind === "generate")
        yield* fixture.sessions.generate({ sessionID: fixture.parent.id, prompt: "generate an answer" })
      if (kind === "title") {
        const native = yield* fixture.locations.contextEffect(fixture.parent.location)
        yield* Context.get(native, SessionTitle.Service).generate(fixture.parent.id)
      }
      expect(seen).toContain(text)
      const llm = yield* TestLLM.Test
      const requests = yield* llm.requests()
      expect(requests).toHaveLength(1)
      const sent = requests.flatMap((request) => request.messages.map(Message.text)).join("\n")
      expect(sent).toContain("projected operator words")
      expect(sent).not.toContain("consumed command")
      expect(
        (yield* fixture.sessions.context(fixture.parent.id)).some((item) => item.type === "user" && item.text === text),
      ).toBe(true)
    }),
  )

testEffect(PluginTestLayer).live(
  "forwards Promise projection hooks, rejection and disposal through the existing adapter",
  () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const hooks = yield* PluginHooks.Service
      let reject = false
      const registrations: Registration[] = []
      const host = yield* PluginHost.make(plugins, "projection-promise")
      yield* PluginPromise.fromPromise({
        id: "projection-promise",
        async setup(context) {
          registrations.push(
            await context.session.hook("text.project", async (event) => {
              if (reject) throw new Error("Promise projection rejected")
              event.sources.forEach((entry) => {
                entry.text = "Promise projected"
              })
            }),
          )
        },
      }).effect(host)
      const event = {
        sessionID: Session.ID.make("ses_promise_projection"),
        kind: "generate" as const,
        sources: [{ source: { messageID: SessionMessage.ID.create(), text: "original" }, text: "original" }],
      }
      expect((yield* hooks.trigger("session", "text.project", event)).sources).toMatchObject([
        { text: "Promise projected" },
      ])
      reject = true
      expect(Exit.isFailure(yield* hooks.trigger("session", "text.project", event).pipe(Effect.exit))).toBe(true)
      yield* Effect.promise(() => registrations[0].dispose())
      event.sources[0].text = "original"
      expect((yield* hooks.trigger("session", "text.project", event)).sources[0].text).toBe("original")
    }),
)

trackedIt.live(
  "keeps attachments and unmatched text intact, applying captured correspondence rather than mutable public IDs",
  () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const id = SessionMessage.ID.create()
      const user = SessionMessage.User.make({
        id,
        type: "user",
        text: "before <consumed> after",
        files: [
          {
            data: Buffer.from("attachment <consumed>").toString("base64"),
            mime: "text/plain",
            source: { type: "inline" },
          },
        ],
        time: { created: DateTime.makeUnsafe(0) },
      })
      const altered = { ...user, id: SessionMessage.ID.create(), text: "before <altered> after" }
      const ambiguous = { ...user, id: SessionMessage.ID.create(), text: "<consumed> <consumed>" }
      const synthetic = SessionMessage.Synthetic.make({
        id: SessionMessage.ID.create(),
        type: "synthetic",
        text: "<consumed>",
        time: user.time,
      })
      const original = [user, altered, ambiguous, synthetic]
      const durable = structuredClone(original)
      yield* fixture.hooks.register("session", "text.project", (event) =>
        Effect.sync(() => {
          expect(event.sources.map((entry) => entry.source.text)).toEqual(
            original.slice(0, 3).map((message) => message.text),
          )
          event.sources.forEach((entry) => {
            expect(Object.keys(entry)).toEqual(["source", "text"])
            if (entry.source.messageID !== id || entry.source.text !== user.text) return
            entry.text = "before  after"
            Object.assign(entry.source, { messageID: ambiguous.id, text: ambiguous.text })
          })
          Object.assign(event, { sources: [...event.sources].reverse() })
        }),
      )
      const native = yield* fixture.locations.contextEffect(fixture.parent.location)
      const requests = Context.get(native, SessionContext.Service).request
      for (const kind of ["primary", "title", "generate", "compaction"] as const) {
        const projected = yield* requests.projectText({ sessionID: fixture.parent.id, kind, messages: original })
        expect(projected[0]).toMatchObject({ id, text: "before  after", files: user.files })
        expect(projected.slice(1)).toEqual(original.slice(1))
        expect(projected[3]).toBe(synthetic)
        expect(original).toEqual(durable)
      }
    }),
)

for (const failure of ["defect", "invalid-output", "interrupt", "dispose"] as const)
  trackedIt.live(`aborts transient projection on ${failure} without stale completion or original mutation`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const native = yield* fixture.locations.contextEffect(fixture.parent.location)
      const requests = Context.get(native, SessionContext.Service).request
      const messages = yield* fixture.sessions.context(fixture.parent.id)
      const original = structuredClone(messages)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const first = yield* fixture.hooks.register("session", "text.project", (event) =>
        Effect.sync(() =>
          event.sources.forEach((entry) => {
            entry.text = "projected"
          }),
        ),
      )
      const blocked = yield* fixture.hooks.register("session", "text.project", (event) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(release)
          if (failure === "defect") return yield* Effect.die("projection failed")
          if (failure === "invalid-output") Object.assign(event.sources[0], { text: undefined })
        }),
      )
      const fiber = yield* requests
        .projectText({ sessionID: fixture.parent.id, kind: "primary", messages })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered)
      if (failure === "dispose") yield* first.dispose
      if (failure === "interrupt") yield* Fiber.interrupt(fiber)
      yield* Deferred.succeed(release, undefined)
      expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true)
      expect(messages).toEqual(original)
      expect(yield* fixture.sessions.context(fixture.parent.id)).toEqual(original)
      yield* first.dispose
      yield* blocked.dispose
      expect(yield* requests.projectText({ sessionID: fixture.parent.id, kind: "primary", messages })).toEqual(original)
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
  )

trackedIt.live("leaves a source altered while the hook waits unchanged instead of applying stale text", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const native = yield* fixture.locations.contextEffect(fixture.parent.location)
    const request = Context.get(native, SessionContext.Service).request
    const source = SessionMessage.User.make({
      id: SessionMessage.ID.create(),
      type: "user",
      text: "original",
      time: { created: DateTime.makeUnsafe(0) },
    })
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* fixture.hooks.register("session", "text.project", (event) =>
      Effect.sync(() => {
        event.sources[0].text = "stale projected"
      }).pipe(Effect.andThen(Deferred.succeed(entered, undefined)), Effect.andThen(Deferred.await(release))),
    )
    const fiber = yield* request
      .projectText({ sessionID: fixture.parent.id, kind: "primary", messages: [source] })
      .pipe(Effect.forkChild({ startImmediately: true }))
    yield* Deferred.await(entered)
    Object.assign(source, { text: "altered source" })
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(fiber)).toEqual([source])
    expect(source.text).toBe("altered source")
  }),
)

for (const kind of ["primary", "title", "generate"] as const)
  trackedIt.live(`native ${kind} stops derivation rather than sending raw text after projection failure`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.hooks.register("session", "text.project", () => Effect.die("projection failed"))
      if (kind === "generate")
        expect(
          Exit.isFailure(
            yield* fixture.sessions.generate({ sessionID: fixture.parent.id, prompt: "auxiliary" }).pipe(Effect.exit),
          ),
        ).toBe(true)
      if (kind === "title") {
        const native = yield* fixture.locations.contextEffect(fixture.parent.location)
        expect(
          Exit.isFailure(
            yield* Context.get(native, SessionTitle.Service).generate(fixture.parent.id).pipe(Effect.exit),
          ),
        ).toBe(true)
      }
      if (kind === "primary") {
        yield* fixture.install(fixture.binding("attempt-1"))
        expect((yield* fixture.call()).status).toBe("completed")
        const observation = yield* fixture.subagents.reconcile(fixture.correlation())
        if (observation.state === "unknown") return yield* Effect.die("Missing native reservation")
        expect(yield* trackedSettled(fixture.subagents, observation.reference)).toMatchObject({ serving: [] })
        expect(
          yield* fixture.sessions.message({
            sessionID: observation.reference.childSessionID,
            messageID: observation.reference.inputMessageID,
          }),
        ).toMatchObject({ text: "You are a subagent spawned by another session.\nchild input" })
      }
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
      expect(
        (yield* fixture.sessions.context(fixture.parent.id)).find((message) => message.type === "user"),
      ).toMatchObject({ text: "direct fixture input" })
    }),
  )
