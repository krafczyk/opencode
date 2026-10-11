declare const OPENCODE_VERSION: string
declare const OPENCODE_CHANNEL: string
declare const OPENCODE_ARTIFACT: string

const version = typeof OPENCODE_VERSION === "string" ? OPENCODE_VERSION : "local"
const channel = typeof OPENCODE_CHANNEL === "string" ? OPENCODE_CHANNEL : "local"
const artifact = typeof OPENCODE_ARTIFACT === "string" ? OPENCODE_ARTIFACT : "cli"

export { version as OPENCODE_VERSION, channel as OPENCODE_CHANNEL, artifact as OPENCODE_ARTIFACT }
export const OPENCODE_LOCAL = channel === "local"

/** Managed suffix is a replacement-refusal marker only, never capability/provenance admission. */
export const OPENCODE_MANAGED = /-mkchad\./.test(version)

/** Fixed upgrade guidance; no target version or publication availability is inferred. */
export const ManagedUpgradeMessage =
  "MkChad manages this OpenCode installation. Install a reviewed MkChad package or update the managed MkChad container."
