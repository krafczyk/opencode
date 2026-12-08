/** Selected-Session controls; authentication remains owned by native server middleware. */
import { Effect } from "effect"
import { MkChadInspect } from "@opencode/core/session/mkchad-inspect"
import { MkChadContextReload } from "@opencode/core/session/mkchad-context-reload"
import { MkChadDirectory } from "@opencode/core/session/mkchad-directory"
import type { Session } from "@opencode/schema/session"
import { missingSession } from "./session-error"
import { ConflictError } from "@opencode/protocol/errors"
import type { MkChadControls } from "@opencode/schema/mkchad-controls"

/** Map cooperative admission refusal to the existing HTTP conflict contract; reveal scope only, never a local ownership token. */
export const controlInProgress = (error: MkChadControls.InProgress) =>
  new ConflictError({ message: `${error.scope} control in progress` })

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
