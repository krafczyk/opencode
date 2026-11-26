/** Browser-safe compaction configuration contracts; Core owns runtime defaults and effects. */
export * as ConfigCompaction from "./compaction.js"

import { Schema } from "effect"
import { NonNegativeInt, PositiveInt, optional } from "../schema.js"

/** Verbatim recent-history budget, independent of the automatic trigger ceiling. */
export class Keep extends Schema.Class<Keep>("Config.Compaction.Keep")({
  tokens: NonNegativeInt.pipe(optional),
}) {}

/**
 * Serializable compaction policy. Decoding rejects invalid token budgets; omitted
 * fields remain omitted on encoding. Runtime defaults and compaction side effects
 * belong to Core, including the 180000-token automatic ceiling when unset.
 */
export class Info extends Schema.Class<Info>("Config.Compaction")({
  auto: Schema.Boolean.pipe(optional),
  max_tokens: PositiveInt.annotate({
    description:
      "Automatic-compaction token ceiling (default 180000). Only lowers a known native threshold; independent of buffer and keep.tokens.",
  }).pipe(optional),
  keep: Keep.pipe(optional),
  buffer: NonNegativeInt.pipe(optional),
}) {}
