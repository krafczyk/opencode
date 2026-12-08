/** Display-only child facts from native tool progress/results. Never execution or settlement authority. */
import { SessionID } from "@opencode/schema/session-id"
import { Option, Schema } from "effect"

const decodeSessionID = Schema.decodeUnknownOption(SessionID)

/** Return whether a tool name is a released delegation alias; preparation/observation tools are not child calls. */
export function childTool(tool: string) {
  return tool === "subagent" || tool === "task" || tool === "ce_task"
}

/**
 * Project optional producer progress/result metadata and requested labels into a child card.
 * `running` and `outcome` are live native child observations, not inferred from output text or titles.
 * Only observed sessionID (or migrated sessionId) supplies a navigation target: requested continuation IDs
 * cannot turn a refused call into a link. Malformed optional fields read as absent; this never throws or mutates.
 * A completed background call's stored running marker is not current child activity.
 * Returns the optional child target/role/instance, visible status and migrated-spelling marker; all are display facts.
 */
export function mkchadChild(input: {
  tool: string
  input: Readonly<Record<string, unknown>>
  metadata: Readonly<Record<string, unknown>>
  status?: string
  toolCallID?: string
  running?: boolean
  outcome?: "succeeded" | "failed" | "interrupted"
}) {
  const ce = input.tool === "ce_task"
  const canonical = ce
    ? Option.getOrUndefined(decodeSessionID(input.metadata.sessionID))
    : text(input.metadata.sessionID)
  const legacy = ce ? Option.getOrUndefined(decodeSessionID(input.metadata.sessionId)) : text(input.metadata.sessionId)

  return {
    ce,
    sessionID: canonical ?? legacy,
    role: ce
      ? (text(input.metadata.role) ?? text(input.input.role))
      : (text(input.input.agent) ?? text(input.input.subagent_type)),
    instance: ce ? (text(input.metadata.instance) ?? text(input.input.instance) ?? input.toolCallID) : undefined,
    status: input.running
      ? ("running" as const)
      : input.outcome === "interrupted"
        ? ("cancelled" as const)
        : input.outcome === "failed" || input.status === "error"
          ? ("failed" as const)
          : input.status === "streaming"
            ? ("pending" as const)
            : input.status === "running"
              ? ("running" as const)
              : ("completed" as const),
    migrated: !canonical && !!legacy,
  }
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined
}
