/** Selected-Session controls; authentication remains owned by native server middleware. */
import { Effect } from "effect"
import { MkChadInspect } from "@opencode/core/session/mkchad-inspect"
import { MkChadContextReload } from "@opencode/core/session/mkchad-context-reload"
import { MkChadDirectory } from "@opencode/core/session/mkchad-directory"
import { MkChadLocationReload } from "@opencode/core/mkchad-location-reload"
import { HttpServerRequest } from "effect/http"
import { requestRef } from "../location"
import type { Session } from "@opencode/schema/session"
import { missingSession } from "./session-error"
import { InvalidRequestError } from "@opencode/protocol/errors"
import type { MkChadControls } from "@opencode/schema/mkchad-controls"

/** Map cooperative admission refusal to released HTTP 400/control_in_progress; reveal scope only, never a local ownership token. Genuine identity/submission conflicts remain HTTP 409. */
export const controlInProgress = (error: MkChadControls.InProgress) =>
  new InvalidRequestError({ kind: "control_in_progress", message: `MkChad ${error.scope} control in progress` })

/** Forward decoded exact Session targets once. Inspection observes; context reload settles owned activity; idle directory change atomically commits placement/registration/baseline. Map missing identity to HTTP not-found and propagate postcommit uncertainty; never retry, boot a replacement Location, request a provider or serialize ownership. */
export const mkchadControls = Effect.gen(function* () {
  const inspect = yield* MkChadInspect.Service
  const reload = yield* MkChadContextReload.Service
  const directory = yield* MkChadDirectory.Service
  return {
    inspect: (sessionID: Session.ID) =>
      inspect.inspect(sessionID).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
    reloadContext: (input: MkChadControls.ReloadContextInput) =>
      reload.reload(input).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
    changeDirectory: (input: MkChadControls.ChangeDirectoryInput) =>
      directory.change(input).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
  }
})

/** Forward the released selected-Location control once with the native request ref, without booting it. Missing identity becomes 404; native lifecycle outcomes propagate. No local ownership token, provider call or retry. */
export const mkchadLocationReload = Effect.gen(function* () {
  const reload = yield* MkChadLocationReload.Service
  return (sessionID: Session.ID) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      return {
        data: yield* reload
          .reload({ sessionID, expectedLocation: requestRef(request) })
          .pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
      }
    })
})
