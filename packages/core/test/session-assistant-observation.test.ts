import { expect } from "bun:test"
import { TestLLM } from "@opencode/ai/testing"
import { AIError, InvalidRequestError, Message, StreamEvent } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Job } from "@opencode/core/job"
import { SessionExecution } from "@opencode/core/session/execution"
import { Deferred, Effect, Stream } from "effect"
import { trackedFixture, trackedIt, trackedSettled } from "./fixture/subagent"

trackedIt.live("reports only native completed assistants from the exact tracked child drain", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    yield* fixture.install({ ...fixture.binding("attempt-1"), request: { model: "fabricated-model" } })
    const llm = yield* TestLLM.Test
    yield* llm.push(TestLLM.text("I served fabricated-model", "claim"))
    expect((yield* fixture.call()).status).toBe("completed")
    const observation = yield* fixture.subagents.reconcile(fixture.correlation())
    if (observation.state === "unknown") return yield* Effect.die("Missing native reservation")
    const settled = yield* trackedSettled(fixture.subagents, observation.reference)
    expect(settled).toMatchObject({
      state: "settled",
      serving: [
        { model: { id: "child", providerID: "test" }, physicalProvider: "unverified", evidence: "native-assistant" },
      ],
    })
    if (settled.state === "unknown") return yield* Effect.die("Lost native observation")
    expect(settled.serving).toHaveLength(1)
    const evidence = settled.serving[0]
    expect(evidence.variant).toBe("unverified")
    expect(evidence.delivery.generation).toBeGreaterThan(0)
    expect(
      yield* fixture.sessions.message({
        sessionID: observation.reference.childSessionID,
        messageID: evidence.assistantMessageID,
      }),
    ).toMatchObject({
      type: "assistant",
      model: evidence.model,
      content: [{ type: "text", text: "I served fabricated-model" }],
    })
    Object.assign(evidence.model, { id: "mutated snapshot" })
    expect(yield* fixture.subagents.observe(observation.reference)).toMatchObject({
      serving: [{ model: { id: "child" } }],
    })
  }),
)

trackedIt.live("ignores earlier and later assistants in the same child's history", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const child = yield* fixture.sessions.create({
      parentID: fixture.parent.id,
      agent: Agent.ID.make("reviewer"),
      model: fixture.parent.model,
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    yield* fixture.sessions.prompt({ sessionID: child.id, text: "earlier input", resume: false })
    yield* fixture.sessions.resume(child.id)
    const before = (yield* fixture.sessions.context(child.id)).filter((item) => item.type === "assistant")
    expect(before).toHaveLength(1)
    yield* fixture.install(fixture.binding("attempt-1"))
    expect((yield* fixture.call("call-tracked", { sessionID: child.id })).status).toBe("completed")
    const observation = yield* fixture.subagents.reconcile(fixture.correlation())
    if (observation.state === "unknown") return yield* Effect.die("Missing native reservation")
    const settled = yield* trackedSettled(fixture.subagents, observation.reference)
    if (settled.state === "unknown") return yield* Effect.die("Lost native observation")
    expect(settled.serving).toHaveLength(1)
    expect(settled.serving[0].assistantMessageID).not.toBe(before[0].id)
    yield* fixture.sessions.prompt({ sessionID: child.id, text: "later input", resume: false })
    yield* fixture.sessions.resume(child.id)
    expect((yield* fixture.sessions.context(child.id)).filter((item) => item.type === "assistant")).toHaveLength(3)
    expect(yield* fixture.subagents.observe(observation.reference)).toMatchObject({ serving: settled.serving })
  }),
)

trackedIt.live("keeps descendant closure separate from serving evidence for the exact child", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    yield* fixture.install(fixture.binding("attempt-1"))
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    const llm = yield* TestLLM.Test
    yield* llm.serve((request) => {
      if (
        request.messages.some(
          (message) => message.role === "user" && Message.text(message).includes("grandchild marker"),
        )
      )
        return Stream.fromEffect(
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
        ).pipe(Stream.drain, Stream.concat(Stream.fromIterable(TestLLM.text("grandchild completed", "grandchild"))))
      if (request.messages.some((message) => message.content.some((part) => part.type === "tool-call")))
        return TestLLM.text("child completed", "child")
      return TestLLM.toolCall("nested-child", "subagent", {
        agent: "reviewer",
        description: "native descendant",
        prompt: "grandchild marker",
      })
    })
    expect((yield* fixture.call()).status).toBe("completed")
    const observation = yield* fixture.subagents.reconcile(fixture.correlation())
    if (observation.state === "unknown") return yield* Effect.die("Missing native reservation")
    yield* Deferred.await(entered)
    expect(yield* fixture.subagents.observe(observation.reference)).toMatchObject({ state: "unsettled" })
    yield* Deferred.succeed(release, undefined)
    const settled = yield* trackedSettled(fixture.subagents, observation.reference)
    if (settled.state === "unknown") return yield* Effect.die("Lost native observation")
    expect(settled.serving.length).toBeGreaterThan(0)
    const descendants = (yield* fixture.sessions.list({ parentID: observation.reference.childSessionID })).data
    expect(descendants).toHaveLength(1)
    const descendantIDs = (yield* fixture.sessions.context(descendants[0].id))
      .filter((message) => message.type === "assistant")
      .map((message) => message.id)
    expect(descendantIDs.length).toBeGreaterThan(0)
    for (const item of settled.serving) {
      expect(descendantIDs).not.toContain(item.assistantMessageID)
      expect(
        yield* fixture.sessions.message({
          sessionID: observation.reference.childSessionID,
          messageID: item.assistantMessageID,
        }),
      ).toMatchObject({ type: "assistant", model: item.model })
    }
  }),
)

for (const outcome of ["provider-error", "incomplete", "aborted"] as const)
  trackedIt.live(`does not treat ${outcome} output as successful serving`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      yield* fixture.install(fixture.binding("attempt-1"))
      const llm = yield* TestLLM.Test
      const emitted = yield* Deferred.make<void>()
      const events = [
        StreamEvent.textStart({ id: "partial" }),
        StreamEvent.textDelta({ id: "partial", text: "I served a claimed model" }),
        StreamEvent.textEnd({ id: "partial" }),
      ]
      yield* llm.push(
        outcome === "provider-error"
          ? TestLLM.failAfter(
              new AIError({ reason: new InvalidRequestError({ message: "provider rejected" }) }),
              ...events,
            )
          : outcome === "incomplete"
            ? events
            : Stream.fromIterable(events).pipe(
                Stream.concat(Stream.fromEffect(Deferred.succeed(emitted, undefined)).pipe(Stream.drain)),
                Stream.concat(Stream.never),
              ),
      )
      expect((yield* fixture.call()).status).toBe("completed")
      const observation = yield* fixture.subagents.reconcile(fixture.correlation())
      if (observation.state === "unknown") return yield* Effect.die("Missing native reservation")
      if (outcome === "aborted") {
        yield* Deferred.await(emitted)
        const jobs = yield* Job.Service
        yield* jobs.cancel(observation.reference.childSessionID)
      }
      const execution = yield* SessionExecution.Service
      yield* execution.awaitIdle(observation.reference.childSessionID)
      expect(yield* trackedSettled(fixture.subagents, observation.reference)).toMatchObject({ serving: [] })
      const messages = (yield* fixture.sessions.context(observation.reference.childSessionID)).filter(
        (item) => item.type === "assistant",
      )
      expect(messages).toHaveLength(1)
      expect(messages.every((message) => message.error !== undefined || message.time.completed === undefined)).toBe(
        true,
      )
    }),
  )
