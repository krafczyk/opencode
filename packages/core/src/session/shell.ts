export * as SessionShell from "./shell.js"

import type { Session } from "@opencode/schema/session"
import { Effect } from "effect"
import { Instance } from "../instance/service.js"
import { Plugin } from "../plugin/service.js"
import { Shell } from "../shell.js"
import { ShellResult } from "../shell/result.js"
import { SessionCwd } from "./cwd.js"
import { SessionInbox } from "./inbox.js"
import { SessionStore } from "./store.js"
import { SessionSubmission } from "./submission.js"
import { NotFoundError } from "./error.js"

/** Prepare one independent native Shell for the Session/command in its selected instance.
 * Optional expectedPlacement is rechecked under inbox serialization after Shell hooks,
 * immediately before create dispatch; stale placement fails Conflict before spawning.
 * Returns original-command Info and result/output Effects without waiting for completion,
 * preserving that command across later moves. Location, startup, missing Session and
 * InProgress failures propagate; native Shell owns process/output resources.
 */
export const start = Effect.fn("SessionShell.start")(function* (input: {
  session: Session.Info
  command: string
  expectedPlacement?: Session.ExpectedPlacement
}) {
  const instances = yield* Instance.Service
  const context = yield* Effect.gen(function* () {
    yield* Plugin.awaitActivation
    return {
      cwd: yield* SessionCwd.current(input.session.id),
      shell: yield* Shell.Service,
    }
  }).pipe(instances.provide(input.session))
  const info = yield* context.shell.create(
    {
      command: input.command,
      cwd: context.cwd?.absolute ?? input.session.location.directory,
      environment: context.cwd?.environment,
      timeout: 0,
      metadata: { sessionID: input.session.id, background: true },
    },
    input.expectedPlacement
      ? () =>
          Effect.gen(function* () {
            const store = yield* SessionStore.Service
            const inbox = yield* SessionInbox.Service
            yield* inbox.serialized(
              input.session.id,
              Effect.gen(function* () {
                const session = yield* store.get(input.session.id)
                if (!session) return yield* new NotFoundError({ sessionID: input.session.id })
                yield* SessionSubmission.checkPlacement(session, input.expectedPlacement)
              }),
            )
          })
      : undefined,
  )
  // Keep completion tied to the original shell even if the Session moves.
  return {
    info,
    result: context.shell.result(info),
    output: context.shell
      .output(info.id, { limit: 1024 * 1024 })
      .pipe(Effect.catchTag("Shell.NotFoundError", () => Effect.succeed(ShellResult.unavailable))),
  }
})
