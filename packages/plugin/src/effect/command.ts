/** Native Effect command transforms and callback contracts; ordering and execution remain host-owned. */
import type { CommandApi } from "@opencode/client/effect/api"
import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Session } from "@opencode/schema/session"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import type { Effect } from "effect"
import type { Transform } from "./registration.js"

export interface CommandInvocation {
  readonly sessionID: Session.ID
  readonly prompt: PromptInput.Prompt
  readonly delivery: SessionInbox.Delivery
}

export interface CommandDefinition {
  readonly name: string
  readonly description?: string
  readonly execute: (input: CommandInvocation) => Effect.Effect<void, unknown>
}

/** Synchronous editor supplied during each replay of a native command transform. */
export interface CommandEditor {
  /**
   * Check presence at the current transform position. Sees preceding transforms
   * and this transform's earlier adds, not later transforms. Use only inside the
   * synchronous transform; reload replays with a fresh editor. This read does not
   * mutate, rebuild, acquire or execute a command, or perform I/O.
   *
   * @param name Exact command name as a string.
   * @returns True when present, false when absent; this check does not throw.
   */
  has(name: string): boolean
  add(definition: CommandDefinition): void
}

export interface CommandDomain extends Pick<CommandApi<unknown>, "list"> {
  readonly transform: Transform<CommandEditor>
  readonly reload: () => Effect.Effect<void>
}
