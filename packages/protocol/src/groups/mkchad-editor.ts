/** Authenticated, Location-scoped editor-to-TUI relay. The server admits/claims
 * actions but never runs UI or provider work. Poll outcomes after response loss;
 * never resend mutations or infer TUI completion from HTTP admission.
 */
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const MkchadEditorGroup = HttpApiGroup.make("server.mkchadEditor")
  .add(
    HttpApiEndpoint.post("mkchadEditor.register", "/api/mkchad/editor/register", {
      query: LocationQuery,
      payload: Schema.Struct({ registration: MkchadEditor.Registration }),
      success: MkchadEditor.Resolution,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.register",
          summary: "Register one mounted TUI composer",
          description:
            "Requires a native Session at this Location. Fresh client/tab lifetime identities, optional owning launch correlation. Bounded leases; duplicate/conflicting registration refuses. No action or provider work.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("mkchadEditor.resolve", "/api/mkchad/editor/resolve", {
      query: LocationQuery,
      payload: MkchadEditor.Resolve,
      success: MkchadEditor.Resolution,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.resolve",
          summary: "Resolve an exact editor target",
          description:
            "Observational launch correlation or explicit registration ID only. No selection returns target-required, even with one TUI. Caller bounds startup polling; never recapture a target to retry uncertain work.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("mkchadEditor.action", "/api/mkchad/editor/action", {
      query: LocationQuery,
      payload: MkchadEditor.Invocation,
      success: MkchadEditor.Outcome,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.action",
          summary: "Admit one exact-target UI invocation",
          description:
            "Closed append/submit/command/selection set. Admission is not TUI acknowledgment. Invocation and target bind once, queue/TTL/capacity bounded. No broadcast, direct prompt fallback or automatic retry. Append never submits.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("mkchadEditor.claim", "/api/mkchad/editor/claim", {
      query: LocationQuery,
      payload: Schema.Struct({ target: MkchadEditor.Target }),
      success: MkchadEditor.Claimed,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.claim",
          summary: "Claim queued actions once and renew the composer lease",
          description:
            "Owning TUI only. Exact target is revalidated against native Session placement. Claimed actions are never redelivered after response loss. TUI must validate again at actual execution and acknowledge separately.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("mkchadEditor.ack", "/api/mkchad/editor/ack", {
      query: LocationQuery,
      payload: MkchadEditor.Acknowledgment,
      success: MkchadEditor.Outcome,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.ack",
          summary: "Record the exact TUI execution outcome",
          description:
            "Only a claimed invocation can settle. completed means native UI operation, not provider completion; acknowledged means command dispatch only. Lost responses are reconciled through status without repeating UI work.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("mkchadEditor.status", "/api/mkchad/editor/status", {
      query: LocationQuery,
      payload: MkchadEditor.Receipt,
      success: MkchadEditor.Outcome,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.status",
          summary: "Observe a retained invocation outcome",
          description:
            "Read-only recovery after missed connection/events/acknowledgments. Unknown/restarted history is uncertain, never permission to resend. No action or provider work.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("mkchadEditor.close", "/api/mkchad/editor/close", {
      query: LocationQuery,
      payload: Schema.Struct({ target: MkchadEditor.Target }),
      success: MkchadEditor.Outcome,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "mkchadEditor.close",
          summary: "Invalidate one composer generation",
          description:
            "Scoped idempotent cleanup. Pending actions become stale, claimed unfinished actions uncertain. Never closes other clients, tabs, Sessions or services.",
        }),
      ),
  )
  .annotateMerge(OpenApi.annotations({ title: "mkchadEditor", description: "Bounded exact TUI target bridge." }))
