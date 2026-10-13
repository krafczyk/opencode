/** Host-local assistant publication observer for a single native child drain; no wire metadata conveys this context. */
export * as AssistantObservation from "./assistant-observation.js"
import { Context, type Effect } from "effect"
import type { SessionMessage } from "./message.js"
import type { Model } from "../model.js"

/** Called after exact Step.Started projection; native owner captures delivery and later checks completion by this ID. Failure propagates rather than inventing serving evidence. */
export class Service extends Context.Service<
  Service,
  { readonly started: (id: SessionMessage.ID, model: Model.Ref) => Effect.Effect<void> }
>()("@opencode/AssistantObservation") {}
