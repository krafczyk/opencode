import type { CommandApi } from "@opencode/client/promise/api"
import type { PromptInput } from "@opencode/schema/prompt-input"
import type { Session } from "@opencode/schema/session"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import type { Transform } from "./registration.js"

/** Native callback invocation with an optional opaque, explicit host expansion continuation. */
export interface CommandInvocation {
  readonly sessionID: Session.ID
  readonly prompt: PromptInput.Prompt
  readonly delivery: SessionInbox.Delivery
  /**
   * Admit one expansion into this exact Session. Rejects wrong Session, reuse,
   * removed/recreated owner, post-settlement calls and native preparation failures.
   * Preparation inherits invocation cancellation; final admission rechecks the
   * callback lifetime even for escaped/fire-and-forget calls. Resolves void after
   * admission. Child/unrelated calls cannot inherit it; never serialize it.
   */
  readonly submission?: {
    readonly prompt: (
      input: PromptInput.Prompt & {
        readonly sessionID: Session.ID
        readonly delivery?: SessionInbox.Delivery
        readonly resume?: boolean
      },
    ) => Promise<void>
  }
}

/** Register a named native callback; resolves void or rejects on execution failure. Callback owns its effects and explicit expansion admission. */
export interface CommandDefinition {
  readonly name: string
  readonly description?: string
  readonly execute: (input: CommandInvocation) => Promise<void>
}

export interface CommandEditor {
  add(definition: CommandDefinition): void
}

export interface CommandDomain extends Pick<CommandApi, "list"> {
  readonly transform: Transform<CommandEditor>
  readonly reload: () => Promise<void>
}
