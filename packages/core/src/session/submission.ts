/** Host-local submission ownership and post-projection delivery facts. No transcript replay grants authority. */
export * as SessionSubmission from "./submission.js"

import type { DeliverySnapshot, DeliveryFact } from "@opencode/plugin/effect/mkchad"
import { Effect, Exit, Schema } from "effect"
import { createHash, randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import type { Database } from "../database/database.js"
import { KVTable } from "../kv/sql.js"
import { KeyedMutex } from "../effect/keyed-mutex.js"
import { SessionAdmission } from "./admission.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import type { MkChadControls } from "@opencode/schema/mkchad-controls"
import type { SessionMessage } from "./message.js"
import type { SessionSchema } from "./schema.js"
import type { Session } from "@opencode/schema/session"

/** Optional 1–128 character request identity. `retry=true` refuses unknown/lost ownership instead of admitting new work. */
export const Request = Schema.Struct({
  id: Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  retry: Schema.optionalKey(Schema.Boolean),
})
export type Request = typeof Request.Type

/** Fixed diagnostic for identity conflict, unknown retry, restart, capacity or invalid continuation. No payload disclosure. */
export class Conflict extends Schema.TaggedError<Conflict>()("Session.SubmissionConflict", {
  message: Schema.String,
}) {}

/** Explicit host call context; never decoded from wire input or inherited by a plugin/child call. Optional epoch and active predicate fence command expansions before and after preparation, independently of strict retry identity. */
export interface Admission {
  readonly origin: "direct" | "internal"
  readonly original: Readonly<Record<string, unknown>>
  readonly requestID?: string
  readonly strict?: boolean
  readonly epoch?: string
  readonly active?: () => boolean
}

type Entry = {
  fingerprint: string
  sessionID: SessionSchema.ID
  removed?: boolean
  result?: Exit.Exit<unknown, unknown>
}
const states = new WeakMap<Database.Interface["db"], ReturnType<typeof create>>()

function create() {
  return {
    epoch: randomUUID(),
    locks: KeyedMutex.makeUnsafe<string>(),
    requests: new Map<string, Entry>(),
    pending: new Map<SessionMessage.ID, { sessionID: SessionSchema.ID; admission: Admission }>(),
    delivered: new Map<SessionSchema.ID, DeliverySnapshot>(),
  }
}

/**
 * Bind ownership to the native database instance. Facts are process-local; only
 * non-replayable request tombstones persist in native KV. A restart refuses them.
 * Returns strict execution, admission recording and detached read operations.
 * No model work, plugin callbacks or execution recovery is scheduled here.
 * Strict reservation also participates in MkChad admission, so an active fence
 * fails with InProgress before writing a durable request tombstone. The short
 * reservation claim does not span callback or execution completion waits.
 */
export function make(db: Database.Interface["db"]) {
  const state = states.get(db) ?? create()
  states.set(db, state)
  return {
    /** Refuse reuse of an owned message ID even by an unowned/internal call, including after restart/cancellation. */
    checkMessage: Effect.fn("SessionSubmission.checkMessage")(function* (id: SessionMessage.ID) {
      const retained = yield* db
        .select({ key: KVTable.key })
        .from(KVTable)
        .where(eq(KVTable.key, `mkchad.submission.message.v1:${digest(id)}`))
        .get()
        .pipe(Effect.orDie)
      if (retained) return yield* conflict()
    }),
    /** Reserve a strict expansion/admission ID before publication; marker survives cancellation and process loss. */
    reserveMessage: Effect.fn("SessionSubmission.reserveMessage")(function* (
      id: SessionMessage.ID,
      host: Admission | undefined,
    ) {
      if (!host?.strict) return
      const reserved = yield* db
        .insert(KVTable)
        .values({ key: `mkchad.submission.message.v1:${digest(id)}`, value: digest(host) })
        .onConflictDoNothing()
        .returning({ key: KVTable.key })
        .get()
        .pipe(Effect.orDie)
      if (!reserved) return yield* conflict()
    }),
    /**
     * Run one identified operation under a per-ID lock. Binds exact session,
     * payload, mode, kind and host entry before callbacks/reconciliation. Identical
     * repeats return the original Exit, including failures/cancellation. Cache
     * reads/reservation/settlement share admission ordering with committed deletion;
     * callbacks run outside that lock. Durable
     * tombstones precede side effects; unknown retries, conflicts and >4096 owned
     * requests with live owner Sessions per host fail closed. Removed owners free
     * cached result slots; durable refusal tombstones are never erased. Unidentified
     * operations retain native behavior.
     */
    run: <A, E, R>(
      request: Request | undefined,
      original: Readonly<Record<string, unknown>> & { readonly sessionID: SessionSchema.ID },
      entry: "server" | "internal",
      kind: "prompt" | "command",
      effect: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | Conflict | MkChadControls.InProgress, R> => {
      if (request === undefined) return effect
      return Schema.decodeUnknownEffect(Request)(request).pipe(
        Effect.mapError(() => conflict()),
        Effect.flatMap((request) =>
          Effect.suspend(() => {
            const fingerprint = digest({ original, entry, kind })
            const observed = state.requests.get(request.id)
            if (observed && observed.fingerprint !== fingerprint) return conflict()
            return state.locks.withLock(request.id)(
              Effect.uninterruptibleMask((restore) =>
                Effect.gen(function* () {
                  const ownership = yield* MkChadAdmission.make(db).work(
                    { sessionID: original.sessionID },
                    SessionAdmission.serialized(
                      original.sessionID,
                      Effect.gen(function* () {
                        const existing = state.requests.get(request.id)
                        if (existing) {
                          if (existing.fingerprint !== fingerprint || !existing.result) return yield* conflict()
                          // The fingerprint binds the native operation kind as well as its original input.
                          const result = existing.result as Exit.Exit<A, E | Conflict>
                          return { type: "result" as const, result }
                        }
                        if (request.retry || state.requests.size >= 4096) return yield* conflict()
                        const owned: Entry = { fingerprint, sessionID: original.sessionID }
                        state.requests.set(request.id, owned)
                        const key = `mkchad.submission.v1:${digest(request.id)}`
                        const retained = yield* db
                          .select({ key: KVTable.key })
                          .from(KVTable)
                          .where(eq(KVTable.key, key))
                          .get()
                          .pipe(Effect.orDie)
                        if (retained) {
                          state.requests.delete(request.id)
                          return yield* conflict()
                        }
                        const reserved = yield* db
                          .insert(KVTable)
                          .values({ key, value: fingerprint })
                          .onConflictDoNothing()
                          .returning({ key: KVTable.key })
                          .get()
                          .pipe(Effect.orDie)
                        if (!reserved) return yield* conflict()
                        return { type: "owned" as const, owned }
                      }),
                    ),
                  )
                  if (ownership.type === "result") return yield* ownership.result
                  const result = yield* restore(effect).pipe(Effect.exit)
                  return yield* SessionAdmission.serialized(
                    original.sessionID,
                    Effect.gen(function* () {
                      if (ownership.owned.removed) return yield* conflict()
                      ownership.owned.result = result
                      return yield* result
                    }),
                  )
                }),
              ),
            )
          }),
        ),
      )
    },
    /** Record only a newly accepted native user admission, while its inbox lock is held. */
    admitted: (sessionID: SessionSchema.ID, id: SessionMessage.ID, admission: Admission) => {
      const { active: _, ...fact } = admission
      state.pending.set(id, { sessionID, admission: structuredClone(fact) })
    },
    /** True only while an identified native operation's Session scope has not been removed. Unowned calls retain native behavior. */
    available: (id: string | undefined) => {
      if (id === undefined) return true
      const owned = state.requests.get(id)
      return owned !== undefined && !owned.removed
    },
    /**
     * Invalidate removed Session delivery/pending facts and cached replies while
     * retaining durable refusal tombstones and freeing bounded result slots.
     * Reusing a deleted native Session ID
     * cannot revive the old scope, including a callback that settles afterwards.
     * Call only after committed deletion while admission serialization is held,
     * before notifying observers. No native events, cleanup of tool resources,
     * authority replay or I/O occurs.
     */
    removed: (sessionID: SessionSchema.ID) => {
      state.delivered.set(sessionID, {
        epoch: randomUUID(),
        generation: 0,
        batch: [],
        direct: { generation: 0, deliveryGeneration: 0, batch: [] },
      })
      for (const [id, pending] of state.pending) {
        if (pending.sessionID === sessionID) state.pending.delete(id)
      }
      for (const [id, owned] of state.requests) {
        if (owned.sessionID !== sessionID) continue
        owned.removed = true
        owned.result = undefined
        state.requests.delete(id)
      }
    },
    /** Forget cancelled pending provenance without deleting strict request results/tombstones. */
    cancelled: (id: SessionMessage.ID) => {
      state.pending.delete(id)
    },
    /**
     * Publish a complete ordered accepted batch after projection, before promote
     * returns. Empty batches do not advance generation. Synthetic/unknown/child
     * entries are internal; callers cannot confer origin using metadata. Retain
     * the complete latest direct-bearing batch independently of native batches;
     * no carrier parsing or transcript reconstruction occurs.
     */
    delivered: (
      sessionID: SessionSchema.ID,
      items: ReadonlyArray<{ id: SessionMessage.ID; type: "user" | "synthetic" }>,
    ) => {
      if (items.length === 0) return
      const batch: DeliveryFact[] = items.map((item) => {
        const admission = item.type === "user" ? state.pending.get(item.id)?.admission : undefined
        state.pending.delete(item.id)
        return {
          messageID: item.id,
          type: item.type,
          origin: admission?.origin ?? "internal",
          requestID: admission?.requestID,
          original: admission?.original,
        }
      })
      const previous = state.delivered.get(sessionID)
      const generation = (previous?.generation ?? 0) + 1
      state.delivered.set(sessionID, {
        epoch: previous?.epoch ?? state.epoch,
        generation,
        batch,
        direct: batch.some((item) => item.origin === "direct")
          ? { generation: (previous?.direct.generation ?? 0) + 1, deliveryGeneration: generation, batch }
          : (previous?.direct ?? { generation: 0, deliveryGeneration: 0, batch: [] }),
      })
    },
    /** Detached read; no history scan, mutation, authority recovery or wakeup. */
    read: (sessionID: SessionSchema.ID): DeliverySnapshot =>
      structuredClone(
        state.delivered.get(sessionID) ?? {
          epoch: state.epoch,
          generation: 0,
          batch: [],
          direct: { generation: 0, deliveryGeneration: 0, batch: [] },
        },
      ),
  }
}

/** Create a bounded payload-free refusal for a failed host ownership check. */
export function conflict() {
  return new Conflict({ message: "Submission ownership conflict or unavailable" })
}

/** Check a caller's optional captured placement against a freshly loaded Session.
 * Call under native admission serialization, including after awaited preparation.
 * Returns void or a payload-free Conflict; grants no origin/authorization and has
 * no side effects. An absent precondition retains ordinary native semantics.
 */
export function checkPlacement(
  session: Session.Info,
  expected?: Session.ExpectedPlacement,
): Effect.Effect<void, Conflict> {
  return expected &&
    (session.projectID !== expected.projectID ||
      session.location.directory !== expected.directory ||
      session.location.workspaceID !== undefined)
    ? Effect.fail(conflict())
    : Effect.void
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_, item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? Object.fromEntries(
              Object.keys(item)
                .sort()
                .map((key) => [key, item[key]]),
            )
          : item,
      ),
    )
    .digest("hex")
}
