export * as SessionCommand from "./command.js"

import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Session } from "@opencode/schema/session"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import { Effect } from "effect"
import { Command } from "../command.js"
import { Instance } from "../instance/service.js"
import { Plugin } from "../plugin/service.js"
import { Database } from "../database/database.js"
import { MkChadAdmission } from "./mkchad-admission.js"
import type { SessionSubmission } from "./submission.js"
import type { NotFoundError } from "./error.js"

/** Execute the named native command in its Session's instance after reserving fresh placement.
 * Input carries attachments/delivery and optional host continuation. Optional validate rechecks
 * captured placement after activation, before callback dispatch; its failures propagate without
 * invoking the callback. Controls fail InProgress before preparation; native command/location
 * errors propagate. The claim ends on callback exit, not provider completion.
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
  const database = yield* Database.Service
  yield* Effect.gen(function* () {
    yield* Plugin.awaitActivation
    const commands = yield* Command.Service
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
  }).pipe(instances.provide(input.session), (effect) =>
    MkChadAdmission.make(database.db).work({ sessionID: input.session.id }, effect),
  )
})
