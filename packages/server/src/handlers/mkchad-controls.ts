/** Selected-Session read adapter; authentication remains owned by native server middleware. */
import { Effect } from "effect"
import { MkChadInspect } from "@opencode/core/session/mkchad-inspect"
import type { Session } from "@opencode/schema/session"
import { missingSession } from "./session-error"
import { ConflictError } from "@opencode/protocol/errors"
import type { MkChadControls } from "@opencode/schema/mkchad-controls"

/** Map cooperative admission refusal to the existing HTTP conflict contract; reveal scope only, never a local ownership token. */
export const controlInProgress = (error: MkChadControls.InProgress) =>
  new ConflictError({ message: `${error.scope} control in progress` })

/** Forward a decoded exact Session ID once; return aggregate data, map native missing identity to HTTP not-found, and propagate defects. Never boot a Location, request a provider or return local ownership. */
export const mkchadControls = Effect.gen(function* () {
  const inspect = yield* MkChadInspect.Service
  return {
    inspect: (sessionID: Session.ID) =>
      inspect.inspect(sessionID).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
  }
})
