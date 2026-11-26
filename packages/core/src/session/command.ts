/** Resolve and invoke the Session's Location-owned command registry, with explicit optional host expansion context, placement validation and native error propagation. */
export * as SessionCommand from "./command.js"

import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Session } from "@opencode/schema/session"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import { Effect } from "effect"
import { Command } from "../command.js"
import { Instance } from "../instance/service.js"
import { Plugin } from "../plugin/service.js"
import type { SessionSubmission } from "./submission.js"
import type { NotFoundError } from "./error.js"

/** Execute the selected Location's callback, explicitly forwarding the host-local continuation.
 * Optional validate is the native owner's serialized fresh-placement check after
 * activation and before callback admission. Its errors propagate without invoking
 * the callback. No implicit authority is inherited or new execution owner created.
 */
export const execute = Effect.fn("SessionCommand.execute")(function* (input: {
  session: Session.Info
  command: string
  text: string
  files?: PromptInput.Prompt["files"]
  agents?: PromptInput.Prompt["agents"]
  skills?: PromptInput.Prompt["skills"]
  delivery?: SessionInbox.Delivery
  submission?: Command.Invocation["submission"]
  validate?: Effect.Effect<void, SessionSubmission.Conflict | NotFoundError>
}) {
  const instances = yield* Instance.Service
  const commands = yield* Plugin.awaitActivation.pipe(Effect.andThen(Command.Service), instances.provide(input.session))
  if (input.validate) yield* input.validate
  yield* commands.execute({
    name: input.command,
    invocation: {
      sessionID: input.session.id,
      prompt: {
        text: input.text,
        files: input.files,
        agents: input.agents,
        skills: input.skills,
      },
      delivery: input.delivery ?? "steer",
      submission: input.submission,
    },
  })
})
