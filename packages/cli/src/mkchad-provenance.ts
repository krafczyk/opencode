/**
 * Source-only MkChad identity and a synchronous compatibility policy seam.
 * This module performs no I/O, authenticates no peers, and does not initialize
 * OpenCode state. Runtime admission must supply independently verified identity
 * and capability evidence; importing this module does not install such a gate.
 */
import manifest from "../../../package.json"

/**
 * Immutable selected upstream and preserved-v1 source references. Capabilities
 * describe only this source provenance/compatibility seam, not installed server,
 * editor, CE, migration, packaging, or lifecycle parity. No build identity or
 * artifact checksum is inferred from the workspace's upstream version string.
 */
export const source = Object.freeze({
  ...manifest.mkchad,
  capabilities: Object.freeze([...manifest.mkchad.capabilities]),
})

/**
 * A policy decision with fixed diagnostics that never echo untrusted peer data.
 * Failure identifies the offending side when applicable; success establishes
 * declared compatibility only, never peer authentication or runtime parity.
 */
export type Compatibility =
  | { readonly compatible: true }
  | {
      readonly compatible: false
      readonly reason: "malformed-identity" | "source-mismatch" | "missing-capability"
      readonly side: "client" | "server"
    }
  | { readonly compatible: false; readonly reason: "mixed-family" | "unsupported-family" }

type Identity = {
  schemaVersion: 1
  family: string
  upstreamCommit: string
  capabilities: string[]
}

/**
 * Check unknown client/server descriptors against the selected MkChad v2 pin.
 * Each descriptor requires schemaVersion 1, a nonempty family (up to 64 chars),
 * a full lowercase upstream commit hash, and at most 64 nonempty capability names
 * (up to 128 chars each). Extra fields, including version, are ignored.
 *
 * @param client Unknown decoded client identity; no version-based inference.
 * @param server Unknown decoded server identity; callers own transport and trust.
 * @param required Trusted capability names required on both sides, independent
 * of version. Pending runtime capabilities must be requested explicitly.
 * @returns A fixed-size Compatibility decision; malformed, mixed, unsupported,
 * wrong-source, and incomplete sets fail closed. This pure synchronous function
 * makes no retries, performs no I/O or mutation, and throws no validation errors
 * for decoded JSON input. It does not connect, replace, resume, or update services.
 */
export function checkCompatibility(client: unknown, server: unknown, required: readonly string[]): Compatibility {
  if (!isIdentity(client)) return { compatible: false, reason: "malformed-identity", side: "client" }
  if (!isIdentity(server)) return { compatible: false, reason: "malformed-identity", side: "server" }
  if (client.family !== server.family) return { compatible: false, reason: "mixed-family" }
  if (client.family !== source.family) return { compatible: false, reason: "unsupported-family" }
  if (client.upstreamCommit !== source.upstreamCommit)
    return { compatible: false, reason: "source-mismatch", side: "client" }
  if (server.upstreamCommit !== source.upstreamCommit)
    return { compatible: false, reason: "source-mismatch", side: "server" }
  if (!required.every((capability) => client.capabilities.includes(capability)))
    return { compatible: false, reason: "missing-capability", side: "client" }
  if (!required.every((capability) => server.capabilities.includes(capability)))
    return { compatible: false, reason: "missing-capability", side: "server" }
  return { compatible: true }
}

function isIdentity(input: unknown): input is Identity {
  return (
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    "schemaVersion" in input &&
    input.schemaVersion === 1 &&
    "family" in input &&
    typeof input.family === "string" &&
    input.family.length > 0 &&
    input.family.length <= 64 &&
    "upstreamCommit" in input &&
    typeof input.upstreamCommit === "string" &&
    /^[0-9a-f]{40}$/.test(input.upstreamCommit) &&
    "capabilities" in input &&
    Array.isArray(input.capabilities) &&
    input.capabilities.length <= 64 &&
    input.capabilities.every(
      (capability: unknown) => typeof capability === "string" && capability.length > 0 && capability.length <= 128,
    )
  )
}
