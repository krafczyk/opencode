/** Application-lifetime exact-target relay. No prompt/provider executor lives here.
 * State is intentionally non-durable: after restart unknown outcomes are uncertain,
 * and clients must not reconstruct authority or replay mutations from Session history.
 */
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Location } from "@opencode/core/location"
import { Session } from "@opencode/core/session"
import type { ProjectID } from "@opencode/schema/project-id"
import { Hash } from "@opencode/util/hash"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

type Registered = MkchadEditor.Registration & {
  readonly location: MkchadEditor.Target["location"]
  readonly projectID: ProjectID
}
type Entry = { target: MkchadEditor.Target; until: number; closed: boolean }
type Pending = {
  delivery: MkchadEditor.Delivery
  fingerprint: string
  state: MkchadEditor.Outcome["state"]
}

/** Create one isolated relay owner. now supplies Unix milliseconds (injectable for
 * deterministic expiry tests). Returns synchronous atomic admission/claim/ack APIs.
 * Inputs are decoded canonical contracts. Limits: 128 live / 1024 lifetime targets,
 * 4096 retained invocations, 16 outstanding actions per target. Capacity refuses;
 * no eviction permits replay. Closing drops payloads, never Session/user state.
 */
export function createEditorBridge(options: { readonly now?: () => number } = {}) {
  const now = options.now ?? Date.now
  const targets = new Map<string, Entry>()
  const launches = new Map<string, { clientID: string; targetID: string }>()
  const receipts = new Map<string, Pending>()
  const same = (left: MkchadEditor.Target, right: MkchadEditor.Target) =>
    left.id === right.id &&
    left.clientID === right.clientID &&
    left.tabID === right.tabID &&
    left.generation === right.generation &&
    left.sessionID === right.sessionID &&
    left.projectID === right.projectID &&
    left.location.directory === right.location.directory
  const settle = (pending: Pending, state: MkchadEditor.Outcome["state"]) => {
    pending.state = state
    // Keep only a digest and exact receipt identity after terminality, never draft text.
    pending.delivery = { ...pending.delivery, action: { type: "submit" } }
  }
  const close = (target: MkchadEditor.Target): MkchadEditor.Outcome => {
    const entry = targets.get(target.id)
    if (!entry || entry.closed || !same(entry.target, target)) return { state: "stale" }
    entry.closed = true
    for (const pending of receipts.values()) {
      if (!same(pending.delivery.target, target)) continue
      if (pending.state === "accepted") settle(pending, "stale")
      if (pending.state === "executing") settle(pending, "uncertain")
    }
    return { state: "stale" }
  }
  const sweep = () => {
    for (const entry of targets.values()) if (!entry.closed && entry.until <= now()) close(entry.target)
    for (const pending of receipts.values()) {
      if (pending.delivery.expiresAt > now()) continue
      if (pending.state === "accepted") settle(pending, "expired")
      if (pending.state === "executing") settle(pending, "uncertain")
    }
  }
  const active = (target: MkchadEditor.Target) => {
    sweep()
    const entry = targets.get(target.id)
    return entry && !entry.closed && same(entry.target, target) ? entry : undefined
  }
  return {
    /** Expire idle leases and undelivered payloads without executing any action. */
    sweep,
    /** Bind decoded native placement to a fresh composer generation; return ready
     * or bounded refusal on conflicting ownership, old generation or capacity.
     */
    register(input: Registered): MkchadEditor.Resolution {
      sweep()
      const launch = input.launchID ? launches.get(input.launchID) : undefined
      if (launch && launch.clientID !== input.clientID) return { state: "refused" }
      if (
        Array.from(targets.values()).some(
          (entry) => entry.target.clientID === input.clientID && entry.target.generation >= input.generation,
        )
      )
        return { state: "refused" }
      if (
        Array.from(targets.values()).some(
          (entry) => entry.target.clientID === input.clientID && entry.target.tabID === input.tabID,
        )
      )
        return { state: "refused" }
      if (targets.size >= 1024 || Array.from(targets.values()).filter((entry) => !entry.closed).length >= 128)
        return { state: "refused" }
      const target = structuredClone({
        id: crypto.randomUUID(),
        clientID: input.clientID,
        tabID: input.tabID,
        generation: input.generation,
        sessionID: input.sessionID,
        location: input.location,
        projectID: input.projectID,
      })
      // Only one active composer per client. A later generation invalidates, never
      // transfers, previously captured targets or queued actions.
      for (const entry of targets.values()) if (entry.target.clientID === input.clientID) close(entry.target)
      targets.set(target.id, { target, until: now() + 5000, closed: false })
      if (input.launchID) launches.set(input.launchID, { clientID: input.clientID, targetID: target.id })
      return { state: "ready", target: structuredClone(target) }
    },
    /** Observe only an explicit registration or launch at location. Missing,
     * conflicting and closed selectors return fixed failures, never a fallback.
     */
    resolve(input: MkchadEditor.Resolve, location: MkchadEditor.Target["location"]): MkchadEditor.Resolution {
      sweep()
      if (input.targetID && input.launchID) return { state: "refused" }
      const id = input.targetID ?? (input.launchID ? launches.get(input.launchID)?.targetID : undefined)
      const entry = id ? targets.get(id) : undefined
      if (!entry || entry.target.location.directory !== location.directory) return { state: "target-required" }
      if (entry.closed) return { state: "stale" }
      return { state: "ready", target: structuredClone(entry.target) }
    },
    /** Reserve a decoded invocation once. Equal repeats observe its retained
     * outcome; stale, conflicting and capacity-limited work never enters a queue.
     */
    admit(input: MkchadEditor.Invocation): MkchadEditor.Outcome {
      sweep()
      const fingerprint = Hash.sha256(
        JSON.stringify([
          input.target.id,
          input.target.clientID,
          input.target.tabID,
          input.target.generation,
          input.target.sessionID,
          input.target.location.directory,
          input.target.projectID,
          input.action.type,
          input.action.type === "append"
            ? input.action.text
            : input.action.type === "command"
              ? input.action.command
              : input.action.type === "selection"
                ? input.action.sessionID
                : null,
          input.ttlMs,
        ]),
      )
      const previous = receipts.get(input.id)
      if (previous) return { state: previous.fingerprint === fingerprint ? previous.state : "refused" }
      if (!active(input.target)) return { state: "stale" }
      if (
        receipts.size >= 4096 ||
        Array.from(receipts.values()).filter(
          (pending) =>
            pending.delivery.target.id === input.target.id &&
            (pending.state === "accepted" || pending.state === "executing"),
        ).length >= 16
      )
        return { state: "refused" }
      receipts.set(input.id, {
        fingerprint,
        state: "accepted",
        delivery: structuredClone({
          id: input.id,
          target: input.target,
          action: input.action,
          expiresAt: now() + input.ttlMs,
        }),
      })
      return { state: "accepted" }
    },
    /** Renew the exact target lease and consume at most one live queued action.
     * A repeated/lost claim never redelivers a previously consumed invocation.
     */
    claim(target: MkchadEditor.Target): MkchadEditor.Claimed {
      const entry = active(target)
      if (!entry) return { state: "stale", actions: [] }
      entry.until = now() + 5000
      for (const pending of receipts.values()) {
        if (pending.state !== "accepted" || !same(pending.delivery.target, target)) continue
        pending.state = "executing"
        const delivery = structuredClone(pending.delivery)
        pending.delivery = { ...pending.delivery, action: { type: "submit" } }
        return { state: "ready", actions: [delivery] }
      }
      return { state: "ready", actions: [] }
    },
    /** Settle only a matching claimed receipt. Unknown returns uncertain; already
     * settled or expired results are observational and cannot be overwritten.
     */
    ack(input: MkchadEditor.Acknowledgment): MkchadEditor.Outcome {
      sweep()
      const pending = receipts.get(input.id)
      if (!pending || !same(pending.delivery.target, input.target)) return { state: "uncertain" }
      if (pending.state !== "executing") return { state: pending.state }
      settle(pending, input.state)
      return { state: pending.state }
    },
    /** Observe the exact retained receipt; unknown/restarted ownership is uncertain. */
    status(input: MkchadEditor.Receipt): MkchadEditor.Outcome {
      sweep()
      const pending = receipts.get(input.id)
      return { state: pending && same(pending.delivery.target, input.target) ? pending.state : "uncertain" }
    },
    /** Invalidate only this exact composer, discarding queued payloads. Pending
     * work becomes stale and claimed unfinished work uncertain; no Session closes.
     */
    close,
  }
}

/** Native HttpApi registration. Relay state belongs to this handler Layer's lifetime;
 * native Location middleware/authentication applies to every operation. Session
 * placement is freshly checked before registration, admission and claim.
 */
export const MkchadEditorHandler = HttpApiBuilder.group(Api, "server.mkchadEditor", (handlers) =>
  Effect.gen(function* () {
    const bridge = createEditorBridge()
    const sessions = yield* Session.Service
    const timer = setInterval(bridge.sweep, 250)
    yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(timer)))
    const placement = (target: Pick<MkchadEditor.Target, "sessionID" | "projectID" | "location">) =>
      Effect.gen(function* () {
        const location = yield* Location.Service
        const session = yield* sessions.get(target.sessionID).pipe(Effect.option)
        return (
          session._tag === "Some" &&
          session.value.location.workspaceID === undefined &&
          session.value.location.directory === location.directory &&
          target.location.directory === location.directory &&
          session.value.projectID === location.project.id &&
          target.projectID === location.project.id
        )
      })
    return handlers
      .handle("mkchadEditor.register", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          const input = {
            ...payload.registration,
            location: { directory: location.directory },
            projectID: location.project.id,
          }
          if (!(yield* placement(input))) return { state: "refused" } as const
          return bridge.register(input)
        }),
      )
      .handle("mkchadEditor.resolve", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          const result = bridge.resolve(payload, { directory: location.directory })
          if (result.state !== "ready") return result
          if (yield* placement(result.target)) return result
          bridge.close(result.target)
          return { state: "stale" } as const
        }),
      )
      .handle("mkchadEditor.action", ({ payload }) =>
        Effect.gen(function* () {
          if (!(yield* placement(payload.target))) return { state: "stale" } as const
          if (
            payload.action.type === "selection" &&
            !(yield* placement({ ...payload.target, sessionID: payload.action.sessionID }))
          )
            return { state: "refused" } as const
          return bridge.admit(payload)
        }),
      )
      .handle("mkchadEditor.claim", ({ payload }) =>
        Effect.gen(function* () {
          if (yield* placement(payload.target)) return bridge.claim(payload.target)
          bridge.close(payload.target)
          return { state: "stale", actions: [] } as const
        }),
      )
      .handle("mkchadEditor.ack", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          return payload.target.location.directory === location.directory
            ? bridge.ack(payload)
            : ({ state: "uncertain" } as const)
        }),
      )
      .handle("mkchadEditor.status", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          return payload.target.location.directory === location.directory
            ? bridge.status(payload)
            : ({ state: "uncertain" } as const)
        }),
      )
      .handle("mkchadEditor.close", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          return payload.target.location.directory === location.directory
            ? bridge.close(payload.target)
            : ({ state: "stale" } as const)
        }),
      )
  }),
)
