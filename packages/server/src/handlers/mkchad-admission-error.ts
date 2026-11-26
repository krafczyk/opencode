import type { MkChadControls } from "@opencode/schema/mkchad-controls"
import { InvalidRequestError } from "@opencode/protocol/errors"

/** Translate a typed native U19 admission refusal to the existing HTTP 400 contract, retaining its scope. Other errors and defects stay with their native handlers. */
export function controlInProgress(error: MkChadControls.InProgress) {
  return new InvalidRequestError({
    kind: "control_in_progress",
    message: `MkChad ${error.scope} control in progress`,
  })
}
