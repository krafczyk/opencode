/** Host-local callbacks carried only by an owned native drain, never by message metadata. */
export * as AssistantObservation from "./assistant-observation.js"

import { Context, type Effect } from "effect"
import type { SessionMessage } from "./message.js"
import type { SessionSchema } from "./schema.js"

/** Native publication callbacks. `started` follows Step.Started projection; `completed` follows successful Step.Ended projection, not provider finish. Implementations fence Session/input identity and read exact projected records. Failures abort execution; callbacks never authorize, wake or mutate history. */
export interface Interface {
  readonly started: (sessionID: SessionSchema.ID, id: SessionMessage.ID) => Effect.Effect<void>
  readonly completed: (sessionID: SessionSchema.ID, id: SessionMessage.ID) => Effect.Effect<void>
}

/** Optional process-local observer for the caller's execution lifetime. Constructing the tag performs no I/O. */
export class Service extends Context.Service<Service, Interface>()("@opencode/AssistantObservation") {}
