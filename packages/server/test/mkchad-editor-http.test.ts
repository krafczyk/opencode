import { expect, test } from "bun:test"
import { OpenCode } from "@opencode/client"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Session } from "@opencode/schema/session"
import { AbsolutePath } from "@opencode/schema/schema"
import { Clock, Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

test("editor contracts retain canonical public identity, stable identifiers and omitted optional fields", async () => {
  const schema = await import("@opencode/schema")
  const client = await import("@opencode/client/effect")
  expect(schema.MkchadEditor).toBe(MkchadEditor)
  expect(client.MkchadEditor).toBe(MkchadEditor)
  const contracts = [
    MkchadEditor.Correlation,
    MkchadEditor.Registration,
    MkchadEditor.Target,
    MkchadEditor.Action,
    MkchadEditor.Invocation,
    MkchadEditor.Delivery,
    MkchadEditor.Completion,
    MkchadEditor.Outcome,
    MkchadEditor.Resolve,
    MkchadEditor.Resolution,
    MkchadEditor.Receipt,
    MkchadEditor.Acknowledgment,
    MkchadEditor.Claimed,
  ]
  expect(contracts.map((contract) => contract.ast.annotations?.identifier)).toEqual([
    "MkchadEditor.Correlation",
    "MkchadEditor.Registration",
    "MkchadEditor.Target",
    "MkchadEditor.Action",
    "MkchadEditor.Invocation",
    "MkchadEditor.Delivery",
    "MkchadEditor.Completion",
    "MkchadEditor.Outcome",
    "MkchadEditor.Resolve",
    "MkchadEditor.Resolution",
    "MkchadEditor.Receipt",
    "MkchadEditor.Acknowledgment",
    "MkchadEditor.Claimed",
  ])
  expect(Schema.encodeSync(MkchadEditor.Resolve)({ targetID: undefined, launchID: undefined })).toEqual({})
  expect(
    Schema.encodeSync(MkchadEditor.Registration)({
      clientID: "client",
      tabID: "tab",
      generation: 1,
      sessionID: Session.ID.make("ses_fixture"),
      launchID: undefined,
    }),
  ).not.toHaveProperty("launchID")
})

const fixture = Effect.fnUntraced(function* (input: { directory?: AbsolutePath; sessionID?: Session.ID } = {}) {
  const directory = input.directory ?? AbsolutePath.make((yield* tmpdirScoped()).path)
  const clock = yield* Clock.Clock
  let now = clock.currentTimeMillisUnsafe()
  // Keep real HTTP/timer I/O live while controlling the relay's deadline reads.
  const server = yield* startServer(directory).pipe(
    Effect.provideService(Clock.Clock, {
      currentTimeMillisUnsafe: () => now,
      currentTimeMillis: Effect.sync(() => now),
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
      currentTimeNanos: clock.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(duration),
    }),
  )
  const api = OpenCode.make({ baseUrl: server.base, headers: server.headers })
  const client = yield* Effect.gen(function* () {
    const { OpenCode } = yield* Effect.promise(() => import("@opencode/client/effect"))
    const http = yield* HttpClient.HttpClient
    return yield* OpenCode.make({ baseUrl: server.base }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.mapRequest(http, (request) => HttpClientRequest.setHeaders(request, server.headers)),
      ),
    )
  }).pipe(Effect.provide(FetchHttpClient.layer))
  const location = { directory }
  const session = yield* client.session.create({ id: input.sessionID, title: "Relay fixture", location })
  const register = Effect.fnUntraced(function* (clientID: string, input: Partial<MkchadEditor.Registration> = {}) {
    const result = yield* client.mkchadEditor.register({
      location,
      registration: { clientID, tabID: `${clientID}-tab`, generation: 1, sessionID: session.id, ...input },
    })
    expect(result.state).toBe("ready")
    if (result.state !== "ready") return yield* Effect.die("Missing exact editor target")
    return result.target
  })
  const request = (
    operation: string,
    body: unknown,
    authorization: string | undefined = server.headers.authorization,
  ) =>
    Effect.promise(() =>
      fetch(`${server.base}/api/mkchad/editor/${operation}?location[directory]=${encodeURIComponent(directory)}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
        body: JSON.stringify(body),
      }),
    )
  return {
    api,
    client,
    location,
    session,
    register,
    request,
    advance: (ms: number) => {
      now += ms
    },
  }
})

it.live("authenticated HTTP registers an exact editor surface without admitting a prompt", () =>
  Effect.gen(function* () {
    const directory = yield* tmpdirScoped()
    const server = yield* startServer(directory.path)
    const session = yield* Effect.promise(async () => {
      const response = await fetch(`${server.base}/api/session`, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ title: "Editor fixture", location: { directory: directory.path } }),
      })
      expect(response.status).toBe(200)
      return Schema.decodeUnknownSync(Schema.Struct({ data: Schema.toEncoded(Session.Info) }))(await response.json())
    })
    const response = yield* Effect.promise(() =>
      fetch(`${server.base}/api/mkchad/editor/register?location[directory]=${encodeURIComponent(directory.path)}`, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          registration: { clientID: "editor-client", tabID: "editor-tab", generation: 1, sessionID: session.data.id },
        }),
      }),
    )
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toMatchObject({ state: "ready" })
  }),
)

it.live("both generated clients correlate exact-target edits and single claims without native submission", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const target = yield* f.register("selected", { launchID: "selected-launch" })
    const other = yield* f.register("other", { launchID: "other-launch" })
    expect(
      yield* Effect.promise(() => f.api.mkchadEditor.resolve({ launchID: "selected-launch", location: f.location })),
    ).toEqual({ state: "ready", target })
    const invocation = {
      id: "one-edit",
      target,
      action: { type: "append" as const, text: "editable, not submitted" },
      ttlMs: 5000,
      location: f.location,
    }
    expect(yield* f.client.mkchadEditor.action(invocation)).toEqual({ state: "accepted" })
    expect(yield* Effect.promise(() => f.api.mkchadEditor.action(invocation))).toEqual({ state: "accepted" })
    expect(yield* f.client.mkchadEditor.ack({ ...invocation, state: "completed" })).toEqual({ state: "accepted" })
    expect(yield* f.client.mkchadEditor.claim({ target: other, location: f.location })).toEqual({
      state: "ready",
      actions: [],
    })
    const claimed = Schema.decodeUnknownSync(MkchadEditor.Claimed)(
      yield* Effect.promise(() => f.api.mkchadEditor.claim({ target, location: f.location })),
    )
    expect(claimed.actions).toHaveLength(1)
    expect(claimed.actions[0]).toMatchObject({ id: invocation.id, target, action: invocation.action })
    expect(claimed.actions[0]?.expiresAt).toBeNumber()
    expect(yield* f.client.mkchadEditor.claim({ target, location: f.location })).toEqual({
      state: "ready",
      actions: [],
    })
    expect(yield* f.client.mkchadEditor.action(invocation)).toEqual({ state: "executing" })
    expect(yield* f.client.mkchadEditor.action({ ...invocation, action: { type: "submit" } })).toEqual({
      state: "refused",
    })
    expect(yield* f.client.mkchadEditor.ack({ ...invocation, target: other, state: "completed" })).toEqual({
      state: "uncertain",
    })
    expect(yield* Effect.promise(() => f.api.mkchadEditor.ack({ ...invocation, state: "completed" }))).toEqual({
      state: "completed",
    })
    expect(yield* f.client.mkchadEditor.status(invocation)).toEqual({ state: "completed" })
    expect(yield* f.client.mkchadEditor.ack({ ...invocation, state: "refused" })).toEqual({ state: "completed" })
    expect(yield* f.client.mkchadEditor.action(invocation)).toEqual({ state: "completed" })
    expect(yield* f.client.mkchadEditor.claim({ target, location: f.location })).toEqual({
      state: "ready",
      actions: [],
    })
    expect(yield* f.client.session.inbox.list({ sessionID: f.session.id })).toEqual([])
    expect(yield* f.client.session.context({ sessionID: f.session.id })).toEqual([])
    expect(yield* f.client.session.active()).toEqual({})
  }),
)

it.live("resolution requires explicit selection even with one or multiple eligible surfaces", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const first = yield* f.register("first", { launchID: "first-launch" })
    expect(yield* f.client.mkchadEditor.resolve({ location: f.location })).toEqual({ state: "target-required" })
    const second = yield* f.register("second", { launchID: "second-launch" })
    expect(yield* Effect.promise(() => f.api.mkchadEditor.resolve({ location: f.location }))).toEqual({
      state: "target-required",
    })
    expect(yield* f.client.mkchadEditor.resolve({ targetID: first.id, location: f.location })).toEqual({
      state: "ready",
      target: first,
    })
    expect(yield* f.client.mkchadEditor.resolve({ launchID: "second-launch", location: f.location })).toEqual({
      state: "ready",
      target: second,
    })
    expect(
      yield* f.client.mkchadEditor.resolve({ targetID: first.id, launchID: "second-launch", location: f.location }),
    ).toEqual({ state: "refused" })
    expect(yield* f.client.mkchadEditor.resolve({ targetID: "unknown", location: f.location })).toEqual({
      state: "target-required",
    })
    expect(
      yield* f.client.mkchadEditor.register({
        location: f.location,
        registration: {
          clientID: "hijack",
          tabID: "hijack-tab",
          generation: 1,
          launchID: "first-launch",
          sessionID: f.session.id,
        },
      }),
    ).toEqual({ state: "refused" })
    const foreign = yield* tmpdirScoped()
    expect(
      yield* f.client.mkchadEditor.resolve({ launchID: "first-launch", location: { directory: foreign.path } }),
    ).toEqual({ state: "target-required" })
    const session = yield* f.client.session.create({ location: { directory: AbsolutePath.make(foreign.path) } })
    expect(
      yield* f.client.mkchadEditor.register({
        location: f.location,
        registration: { clientID: "foreign", tabID: "foreign-tab", generation: 1, sessionID: session.id },
      }),
    ).toEqual({ state: "refused" })
    expect(
      yield* f.client.mkchadEditor.action({
        location: f.location,
        id: "foreign-selection",
        target: first,
        action: { type: "selection", sessionID: session.id },
        ttlMs: 5000,
      }),
    ).toEqual({ state: "refused" })
  }),
)

it.live("replacement, unmount and stale generations cannot redirect pending or claimed work", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const old = yield* f.register("replace", { launchID: "replace-launch" })
    const other = yield* f.register("other")
    const invocation = { location: f.location, target: old, action: { type: "submit" as const }, ttlMs: 5000 }
    expect(yield* f.client.mkchadEditor.action({ ...invocation, id: "claimed" })).toEqual({ state: "accepted" })
    expect((yield* f.client.mkchadEditor.claim({ target: old, location: f.location })).actions).toHaveLength(1)
    expect(yield* f.client.mkchadEditor.action({ ...invocation, id: "queued" })).toEqual({ state: "accepted" })
    const replacement = yield* f.register("replace", {
      tabID: "replacement-tab",
      generation: 2,
      launchID: "replace-launch",
    })
    expect(replacement.id).not.toBe(old.id)
    expect(yield* f.client.mkchadEditor.resolve({ targetID: old.id, location: f.location })).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.resolve({ launchID: "replace-launch", location: f.location })).toEqual({
      state: "ready",
      target: replacement,
    })
    expect(
      yield* f.client.mkchadEditor.register({
        location: f.location,
        registration: { clientID: old.clientID, tabID: "delayed-tab", generation: 1, sessionID: f.session.id },
      }),
    ).toEqual({ state: "refused" })
    expect(
      yield* f.client.mkchadEditor.register({
        location: f.location,
        registration: { clientID: old.clientID, tabID: replacement.tabID, generation: 3, sessionID: f.session.id },
      }),
    ).toEqual({ state: "refused" })
    expect(yield* f.client.mkchadEditor.action({ ...invocation, id: "late" })).toEqual({ state: "stale" })
    expect(
      yield* f.client.mkchadEditor.action({ ...invocation, id: "forged", target: { ...replacement, generation: 1 } }),
    ).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.claim({ target: old, location: f.location })).toEqual({
      state: "stale",
      actions: [],
    })
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "queued" })).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "claimed" })).toEqual({ state: "uncertain" })
    expect(yield* f.client.mkchadEditor.ack({ ...invocation, id: "claimed", state: "completed" })).toEqual({
      state: "uncertain",
    })
    expect((yield* f.client.mkchadEditor.claim({ target: replacement, location: f.location })).actions).toEqual([])
    expect((yield* f.client.mkchadEditor.claim({ target: other, location: f.location })).actions).toEqual([])
    expect(yield* f.client.mkchadEditor.close({ target: old, location: f.location })).toEqual({ state: "stale" })
    expect((yield* f.client.mkchadEditor.claim({ target: replacement, location: f.location })).state).toBe("ready")
    expect(yield* f.client.mkchadEditor.close({ target: replacement, location: f.location })).toEqual({
      state: "stale",
    })
    expect(yield* f.client.mkchadEditor.close({ target: replacement, location: f.location })).toEqual({
      state: "stale",
    })
    expect(yield* f.client.mkchadEditor.action({ ...invocation, target: replacement, id: "unmounted" })).toEqual({
      state: "stale",
    })
    expect((yield* f.client.mkchadEditor.claim({ target: other, location: f.location })).state).toBe("ready")
  }),
)

it.live("disconnect and invocation deadlines expire without sleeps, redelivery or late settlement", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const target = yield* f.register("deadline")
    const invocation = {
      location: f.location,
      target,
      action: { type: "append" as const, text: "deadline draft" },
      ttlMs: 100,
    }
    yield* f.client.mkchadEditor.action({ ...invocation, id: "claimed" })
    yield* f.client.mkchadEditor.action({ ...invocation, id: "unclaimed" })
    expect((yield* f.client.mkchadEditor.claim({ target, location: f.location })).actions[0]?.id).toBe("claimed")
    // The first action is claimed; the second remains queued when their TTL elapses.
    f.advance(100)
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "claimed" })).toEqual({ state: "uncertain" })
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "unclaimed" })).toEqual({ state: "expired" })
    expect((yield* f.client.mkchadEditor.claim({ target, location: f.location })).actions).toEqual([])
    expect(yield* f.client.mkchadEditor.ack({ ...invocation, id: "claimed", state: "completed" })).toEqual({
      state: "uncertain",
    })
    yield* f.client.mkchadEditor.action({ ...invocation, id: "disconnect", ttlMs: 5000 })
    f.advance(5000)
    expect(yield* f.client.mkchadEditor.claim({ target, location: f.location })).toEqual({
      state: "stale",
      actions: [],
    })
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "disconnect" })).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.action({ ...invocation, id: "after-disconnect" })).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "unknown-or-restarted" })).toEqual({
      state: "uncertain",
    })
    expect(yield* f.client.session.inbox.list({ sessionID: f.session.id })).toEqual([])
  }),
)

it.live("append, explicit submit, selected native command and selection retain distinct relay results", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const target = yield* f.register("actions")
    const selected = yield* f.client.session.create({ location: f.location })
    for (const [index, action] of [
      { type: "append", text: "draft only" },
      { type: "submit" },
      { type: "command", command: "explicit-native-command" },
      { type: "selection", sessionID: selected.id },
    ].entries()) {
      const input = Schema.decodeUnknownSync(MkchadEditor.Invocation)({
        id: `action-${index}`,
        target,
        action,
        ttlMs: 5000,
      })
      expect(yield* Effect.promise(() => f.api.mkchadEditor.action({ ...input, location: f.location }))).toEqual({
        state: "accepted",
      })
      const claimed = yield* f.client.mkchadEditor.claim({ target, location: f.location })
      expect(claimed.actions.map((item) => item.action)).toEqual([input.action])
      const state = input.action.type === "command" ? "acknowledged" : "completed"
      expect(yield* f.client.mkchadEditor.ack({ id: input.id, target, state, location: f.location })).toEqual({ state })
      expect(
        yield* Effect.promise(() => f.api.mkchadEditor.status({ id: input.id, target, location: f.location })),
      ).toEqual({ state })
      // These are relay outcomes supplied by the claimant, not UI/provider execution.
      expect(yield* f.client.session.inbox.list({ sessionID: f.session.id })).toEqual([])
      expect(yield* f.client.session.context({ sessionID: f.session.id })).toEqual([])
    }
  }),
)

it.live("native authentication and schema boundaries reject missing credentials and malformed relay input", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const target = yield* f.register("validation")
    const invocation = { id: "validate", target, action: { type: "submit" }, ttlMs: 5000 }
    for (const operation of ["register", "resolve", "action", "claim", "ack", "status", "close"]) {
      expect((yield* f.request(operation, {}, "")).status).toBe(401)
      expect((yield* f.request(operation, {}, `Basic ${btoa("opencode:wrong-synthetic")}`)).status).toBe(401)
    }
    for (const input of [
      { ...invocation, action: { type: "broadcast" } },
      { ...invocation, action: { type: "append", text: "" } },
      { ...invocation, action: { type: "append", text: "x".repeat(65_537) } },
      { ...invocation, action: { type: "command", command: "" } },
      { ...invocation, id: "" },
      { ...invocation, ttlMs: 0 },
      { ...invocation, ttlMs: 5001 },
      { ...invocation, target: { ...target, generation: 0 } },
      { id: "missing-target", action: { type: "submit" }, ttlMs: 5000 },
    ])
      expect((yield* f.request("action", input)).status).toBe(400)
    expect(
      (yield* f.request("register", {
        registration: { clientID: "", tabID: "tab", generation: 1, sessionID: f.session.id },
      })).status,
    ).toBe(400)
    expect((yield* f.request("ack", { id: "validate", target, state: "accepted" })).status).toBe(400)
    expect((yield* f.client.mkchadEditor.claim({ target, location: f.location })).actions).toEqual([])
  }),
)

it.live("a deleted native Session invalidates captured targeting without affecting another surface", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const target = yield* f.register("deleted")
    const sibling = yield* f.client.session.create({ location: f.location })
    const other = yield* f.register("surviving", { sessionID: sibling.id })
    yield* f.client.mkchadEditor.action({
      id: "before-delete",
      target,
      action: { type: "submit" },
      ttlMs: 5000,
      location: f.location,
    })
    yield* f.client.session.remove({ sessionID: f.session.id })
    expect(yield* f.client.mkchadEditor.resolve({ targetID: target.id, location: f.location })).toEqual({
      state: "stale",
    })
    expect(
      yield* f.client.mkchadEditor.action({
        id: "after-delete",
        target,
        action: { type: "submit" },
        ttlMs: 5000,
        location: f.location,
      }),
    ).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.claim({ target, location: f.location })).toEqual({
      state: "stale",
      actions: [],
    })
    expect((yield* f.client.mkchadEditor.claim({ target: other, location: f.location })).state).toBe("ready")
    expect(yield* f.client.session.inbox.list({ sessionID: sibling.id })).toEqual([])
  }),
)

it.live("concurrent HTTP retries and claims consume only once and bounded queues refuse without eviction", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const target = yield* f.register("concurrent")
    const invocation = {
      location: f.location,
      id: "concurrent",
      target,
      action: { type: "submit" as const },
      ttlMs: 5000,
    }
    expect(
      yield* Effect.all(
        [f.client.mkchadEditor.action(invocation), Effect.promise(() => f.api.mkchadEditor.action(invocation))],
        { concurrency: 2 },
      ),
    ).toEqual([{ state: "accepted" }, { state: "accepted" }])
    const claims = yield* Effect.all(
      [
        f.client.mkchadEditor.claim({ target, location: f.location }),
        Effect.promise(() => f.api.mkchadEditor.claim({ target, location: f.location })),
      ],
      { concurrency: 2 },
    )
    expect(claims.flatMap((claim) => claim.actions.map((action) => action.id))).toEqual([invocation.id])
    for (const index of Array.from({ length: 15 }, (_, index) => index))
      expect(yield* f.client.mkchadEditor.action({ ...invocation, id: `queue-${index}` })).toEqual({
        state: "accepted",
      })
    expect(yield* f.client.mkchadEditor.action({ ...invocation, id: "overflow" })).toEqual({ state: "refused" })
    expect(yield* f.client.mkchadEditor.status(invocation)).toEqual({ state: "executing" })
    expect(yield* f.client.mkchadEditor.ack({ ...invocation, state: "completed" })).toEqual({ state: "completed" })
    expect(yield* f.client.mkchadEditor.action({ ...invocation, id: "after-settlement" })).toEqual({
      state: "accepted",
    })
    expect(yield* f.client.mkchadEditor.action(invocation)).toEqual({ state: "completed" })
    expect(yield* f.client.mkchadEditor.close({ target, location: f.location })).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.status({ ...invocation, id: "queue-0" })).toEqual({ state: "stale" })
    expect(yield* f.client.mkchadEditor.status(invocation)).toEqual({ state: "completed" })
  }),
)

it.live("a fresh server has no reconstructed target or receipt authority", () =>
  Effect.gen(function* () {
    const directory = AbsolutePath.make((yield* tmpdirScoped()).path)
    const sessionID = Session.ID.create()
    const captured = yield* Effect.gen(function* () {
      const f = yield* fixture({ directory, sessionID })
      const target = yield* f.register("prior-host")
      const invocation = { id: "prior-invocation", target, action: { type: "submit" as const }, ttlMs: 5000 }
      yield* f.client.mkchadEditor.action({ ...invocation, location: f.location })
      yield* f.client.mkchadEditor.claim({ target, location: f.location })
      return invocation
    }).pipe(Effect.scoped)
    // Recreate the same native facts; only the old relay's volatile authority is absent.
    const f = yield* fixture({ directory, sessionID })
    expect(yield* f.client.mkchadEditor.status({ ...captured, location: f.location })).toEqual({ state: "uncertain" })
    expect(yield* f.client.mkchadEditor.resolve({ targetID: captured.target.id, location: f.location })).toEqual({
      state: "target-required",
    })
    expect(yield* f.client.mkchadEditor.action({ ...captured, location: f.location })).toEqual({ state: "stale" })
    expect(yield* f.client.session.inbox.list({ sessionID: f.session.id })).toEqual([])
  }),
)
