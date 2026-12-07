/** Location-owned native callback registry; invocation continuations are explicit host-local inputs, never ambient authority. */
export * as Command from "./command.js"

import { Command } from "@opencode/schema/command"
import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Session } from "@opencode/schema/session"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import type { CommandInvocation } from "@opencode/plugin/effect/command"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Schema } from "effect"
import { Bus } from "./bus.js"
import { State } from "./state.js"

export const Info = Command.Info
export type Info = Command.Info
export { Event } from "@opencode/schema/command"

/** Native invocation; expansion authority is explicit and owned by the submitting host call. */
export interface Invocation {
  readonly sessionID: Session.ID
  readonly prompt: PromptInput.Prompt
  readonly delivery: SessionInbox.Delivery
  /** Same-session one-use continuation; see CommandInvocation for failure and side effects. */
  readonly submission?: CommandInvocation["submission"]
}

/** Named callback definition. Receives Invocation and resolves void or fails; owns its side effects and explicit expansion admission. */
export interface Definition {
  readonly name: string
  readonly description?: string
  readonly execute: (input: Invocation) => Effect.Effect<void, unknown>
}

/** Synchronous transform-local command editor; reads never rebuild the registry or execute callbacks. */
export type Editor = {
  /**
   * Check presence at this transform's current position. Sees preceding
   * transforms and earlier adds in this transform, but not later transforms.
   * Use only during the synchronous transform; reload replays with a fresh editor.
   * This read does not mutate, rebuild, acquire or execute a command, or perform I/O.
   *
   * @param name Exact command name as a string.
   * @returns True when present, false when absent; this check does not throw.
   */
  has: (name: string) => boolean
  add: (definition: Definition) => void
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("Command.NotFoundError", {
  command: Schema.String,
  message: Schema.String,
}) {}

export class ExecutionError extends Schema.TaggedError<ExecutionError>()("Command.ExecutionError", {
  command: Schema.String,
  message: Schema.String,
}) {}

export interface Interface extends State.Transformable<Editor> {
  readonly get: (name: string) => Effect.Effect<Info | undefined>
  readonly list: () => Effect.Effect<Info[]>
  /** Execute one native callback with the supplied explicit Invocation. Returns void; missing commands and callback failures map to native typed errors. */
  readonly execute: (input: {
    readonly name: string
    readonly invocation: Invocation
  }) => Effect.Effect<void, NotFoundError | ExecutionError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Command") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const info = (definition: Definition) =>
      Info.make({
        name: definition.name,
        description: definition.description,
      })
    const state = State.create<Map<string, Definition>, Editor>({
      name: "command",
      initial: () => new Map(),
      editor: (editor) => ({
        has: (name) => editor.has(name),
        add: (definition) => editor.set(definition.name, definition),
      }),
      notify: State.changes(
        (commands) => Array.from(commands.values(), info),
        () => bus.publish(Command.Event.Updated, {}).pipe(Effect.asVoid),
      ),
    })

    return Service.of({
      reload: state.reload,
      transform: state.transform,
      get: Effect.fn("Command.get")((name) =>
        Effect.sync(() => {
          const definition = state.get().get(name)
          return definition ? info(definition) : undefined
        }),
      ),
      list: Effect.fn("Command.list")(() => Effect.sync(() => Array.from(state.get().values(), info))),
      execute: Effect.fn("Command.execute")(function* (input) {
        const definition = state.get().get(input.name)
        if (!definition)
          return yield* new NotFoundError({ command: input.name, message: `Command not found: ${input.name}` })
        return yield* definition.execute(input.invocation).pipe(
          Effect.tapError((error) => Effect.logError("command execution failed", { command: input.name, error })),
          Effect.mapError((error) => new ExecutionError({ command: input.name, message: errorMessage(error) })),
        )
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Bus.node],
})

/** Splits a command's argument text on whitespace, keeping quoted strings and `[Image N]` placeholders whole. */
export function parseArguments(input: string) {
  return (input.match(argsRegex) ?? []).map((argument) => argument.replace(quoteTrimRegex, ""))
}

const argsRegex = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi
const quoteTrimRegex = /^["']|["']$/g

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string")
    return error.message
  return "Command execution failed"
}
