/** Direct U35 transport adapter using native authentication and request-selected Location targeting. */
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { MkChadLocationReload } from "@opencode/core/mkchad-location-reload"
import { Session } from "@opencode/schema/session"
import { requestRef } from "../location"
import { missingSession } from "./session-error"

/** Capture the native Core control and forward each decoded Session ID once with the existing request ref, without booting that context first. Missing Session becomes the native 404; outcomes/defects propagate. No retry, new auth transport or policy is introduced. */
export const mkchadLocationReload = Effect.gen(function* () {
  const control = yield* MkChadLocationReload.Service
  return (sessionID: Session.ID) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      return {
        data: yield* control
          .reload({ sessionID, expectedLocation: requestRef(request) })
          .pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
      }
    })
})
