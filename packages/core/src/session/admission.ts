/** Shared process-local Session admission ordering; no execution or durable state is owned here. */
export * as SessionAdmission from "./admission.js"

import type { Effect } from "effect"
import { KeyedMutex } from "../effect/keyed-mutex.js"
import type { SessionSchema } from "./schema.js"

const locks = KeyedMutex.makeUnsafe<SessionSchema.ID>()

/** Serialize a native admission/owner transition for the exact Session ID. Returns its result/errors; waiting is interruptible. Never hold this lock across preparation or deferred observers. */
export const serialized = <A, E, R>(sessionID: SessionSchema.ID, effect: Effect.Effect<A, E, R>) =>
  locks.withLock(sessionID)(effect)
