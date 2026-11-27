/** Display-only CE child projection shared by native web/TUI renderers. No execution or cleanup authority. */

/**
 * Read U8 native sessionID/status and U11 role/instance progress/results, with legacy
 * sessionId and requested-label fallback for migrated/missing metadata. Never guess a child
 * from titles or output text. Child outcome/status is visible state, not serving/settlement proof.
 */
export function mkchadChild(input: {
  metadata: Readonly<Record<string, unknown>>
  input: Readonly<Record<string, unknown>>
  status?: string
  /** U11 defaults an omitted instance to the canonical native tool-call ID. */
  toolCallID?: string
  outcome?: "succeeded" | "failed" | "interrupted"
  running?: boolean
}) {
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined)
  const sessionID = text(input.metadata.sessionID) ?? text(input.metadata.sessionId)
  const role = text(input.metadata.role) ?? text(input.input.role)
  const instance = text(input.metadata.instance) ?? text(input.input.instance) ?? input.toolCallID
  const status = input.running
    ? "running"
    : input.outcome === "interrupted"
      ? "cancelled"
      : input.outcome === "failed" || input.status === "error"
        ? "failed"
        : input.status === "completed" && input.metadata.status !== "running"
          ? "completed"
          : "running"
  return {
    ...(sessionID ? { sessionID } : {}),
    ...(role ? { role } : {}),
    ...(instance ? { instance } : {}),
    status,
    migrated: !text(input.metadata.sessionID) && !!text(input.metadata.sessionId),
  }
}
