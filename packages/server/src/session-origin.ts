/** Host-owned in-process router provenance. Never decoded from request JSON or headers. */
import { Context } from "effect"

/** Defaults to external user input; only the Code Mode router provides true for model-authored calls. */
export const InternalSessionInput = Context.Reference<boolean>("@opencode/server/InternalSessionInput", {
  defaultValue: () => false,
})
