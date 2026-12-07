# Host serving observation and transient text

These are the U4 Core and Session-hook contracts. They do not claim installed
qualification or availability of the later public MkChad forwarding methods.

## Serving facts

`SubagentJob.observe(reference)` and `reconcile(correlation)` return detached,
process-local facts for the exact retained native Job and child drain. Their
`serving` array contains only completed, non-error native assistants whose steps
started after the bound input was promoted, inside that child drain. Earlier,
later and descendant assistants are not that child's serving evidence.

Each entry identifies the assistant message, its projected model selection and
the delivery epoch/generation observed at step start. A recorded variant is
`host-observed`; an absent variant is `unverified`. `physicalProvider` is always
`unverified`: neither model selection nor worker-authored text attests to the
physical provider. Requested selectors and opaque request metadata cannot create
serving facts.

Serving and settlement are different. `settled` requires the exact native Job,
child, descendant and resource closures; it can have an empty serving array after
failure or cancellation. Observers never start, resume or wait for work.
Retirement releases retained facts only after successful resource settlement.
Retired, missing and other-process references are unknown; history cannot
reconstruct them.

## Session `text.project` hook

Both Effect and Promise plugins can register `session.hook("text.project", ...)`.
The callback receives `sessionID`, request `kind` (`primary`, `title`, `generate`
or `compaction`) and complete real-user text drafts. Each draft has a read-only
`source` containing the original message ID and text, and editable `text`.
Callbacks return void. They should change text only when their own recorded
message identity and original text match; ambiguous or altered spans should be
left unchanged. The hook itself grants no admission, dispatch or origin authority.

Projection happens before lowering, title truncation and compaction flattening,
including background summaries, native-compaction retained users and exact
`keepID`-referenced recent sources. Anonymous legacy summaries remain unchanged.
History-free generation's auxiliary prompt has no durable user source to project.

Only transient derivations change. Original durable text, attachments, skills and
non-user messages are not rewritten. Captured correspondence prevents edits to
public source IDs or array order from redirecting a projection. Sources changed
while a callback waits are left unchanged. Invalid output, callback rejection or
defect, interruption, or registration disposal before the callback chain finishes
aborts derivation without sending raw fallback text. Disposal affects subsequent
derivations as well; it does not rewrite already-derived history or provider data.
