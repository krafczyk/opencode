/** Direct selected-session adapters, sharing native authentication and request context. */
import { Effect } from "effect"
import { MkChadDirectory } from "@opencode/core/session/mkchad-directory"
import { MkChadInspect } from "@opencode/core/session/mkchad-inspect"
import { MkChadContextReload } from "@opencode/core/session/mkchad-context-reload"
import { Session } from "@opencode/schema/session"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { missingSession } from "./session-error"

/** Acquire native control readers/mutator for the Session HttpApi group. Decoded ID/input are forwarded once; native missing Session becomes HTTP not-found. Typed outcomes are returned unchanged and defects propagate. No prompt, execution, provider request, authorization policy or retry is introduced. */
export const mkchadControls = Effect.gen(function* () {
  const directory = yield* MkChadDirectory.Service
  const inspect = yield* MkChadInspect.Service
  const reload = yield* MkChadContextReload.Service
  return {
    inspect: (sessionID: Session.ID) =>
      inspect.inspect(sessionID).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
    changeDirectory: (input: MkChadControls.ChangeDirectoryInput) =>
      directory.change(input).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
    reloadContext: (input: MkChadControls.ReloadContextInput) =>
      reload.reload(input).pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
  }
})
