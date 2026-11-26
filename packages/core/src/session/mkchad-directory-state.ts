/** Shared storage key for explicit MkChad directory-control Location bindings, projected atomically with movement and read at runtime graph acquisition. */
import type { Location } from "@opencode/schema/location"

/** KV key for the Project/root association projected by an explicit MkChad control at an exact Location, including optional workspace identity. Pure; no reads or writes. */
export const directoryBindingKey = (location: Location.Ref) =>
  `mkchad.directory:${JSON.stringify([location.directory, location.workspaceID ?? null])}`
