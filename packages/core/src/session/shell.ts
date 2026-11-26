/** Native Session shell preparation/admission using the existing Shell owner. */
export * as SessionShell from "./shell.js"

import type { Session } from "@opencode/schema/session"
import { Effect } from "effect"
import { Instance } from "../instance/service.js"
import { Plugin } from "../plugin/service.js"
import { Shell } from "../shell.js"
import { ShellResult } from "../shell/result.js"
import { SessionStore } from "./store.js"
import { SessionInbox } from "./inbox.js"
import { SessionSubmission } from "./submission.js"
import { NotFoundError } from "./error.js"

/** Prepare native Location shell services, then create one server-owned shell.
 * Optional expectedPlacement is rechecked under SessionInbox serialization after
 * activation/hooks at the native Shell.create before-admission callback; mismatch
 * fails Conflict before spawning. No admission lock spans awaited preparation.
 * Returns native info/result/output observations. Waiting/disconnection does not
 * cancel the shell; native Shell/Session owners retain completion and cleanup.
 */
export const start = Effect.fn("SessionShell.start")(function* (input: {
  session: Session.Info
  command: string
  expectedPlacement?: Session.ExpectedPlacement
}) {
  const instances = yield* Instance.Service
  const shell = yield* Plugin.awaitActivation.pipe(Effect.andThen(Shell.Service), instances.provide(input.session))
  const info = yield* shell.create(
    {
      command: input.command,
      cwd: input.session.location.directory,
      timeout: 0,
      metadata: { sessionID: input.session.id, background: true },
    },
    input.expectedPlacement
      ? () =>
          SessionInbox.serialized(
            input.session.id,
            Effect.gen(function* () {
              const store = yield* SessionStore.Service
              const session = yield* store.get(input.session.id)
              if (!session) return yield* new NotFoundError({ sessionID: input.session.id })
              yield* SessionSubmission.checkPlacement(session, input.expectedPlacement)
            }),
          )
      : undefined,
  )
  // Keep completion tied to the original shell even if the Session moves.
  return {
    info,
    result: shell.result(info),
    output: shell
      .output(info.id, { limit: 1024 * 1024 })
      .pipe(Effect.catchTag("Shell.NotFoundError", () => Effect.succeed(ShellResult.unavailable))),
  }
})
