# Host-local plugin integration

The installed CE consumer 3.20.0 requires `child.resolveReferences: true` on every
tracked binding. Its previously failing execution gate now passes against the
native host, including real reference materialization and exact scratch cleanup
before retirement. This is local, isolated consumer evidence, not full-port or
installed-distribution qualification. The coordinator owns authoritative closeout.

## Forwarding contracts

Effect and Promise plugin contexts expose host-local `mkchad` operations, not HTTP
endpoints. `delivery({sessionID})` and `environment({sessionID, variables?})` retain
their existing semantics. The optional tracking owner adds:

- `subagentPermissions` and `subagentScratch`, only when actually supported.
- `trackSubagent(execute, binding)`, returning a wrapper around a captured,
  producer-marked native leaf. The binding callback receives its canonical tool
  context and returns opaque request JSON, delivery/direct fences, and optional
  ordered child permissions/scratch and `resolveReferences`. Unknown fields fail
  before child effects.
  Parent authorization, depth, placement, admission and awaited progress stay
  native. Promise invocation identity and native fiber/resource ownership are
  retained by an identity mapping; copied contexts grant no tracking authority.
- `observeSubagent(reference)` and `reconcileSubagent(correlation)`, detached,
  read-only exact native facts. Neither starts, wakes or retries work. Unknown is
  not settlement and must retain consumer recovery identity. Only exact successful
  Job/drain/descendant/resource closure permits `settled`.
- `retireSubagent(reference)`, exact successful retention acknowledgment, returning
  `retired`, `unsettled` or `unknown`. It does not cancel work, acknowledge native
  reports or delete a directory. Consumer directory ownership and native
  settlement are separate requirements; consumer cleanup must precede retirement.

Modern native Jobs retain their reporting behavior and empty output sentinel.
The plugin observation projects completed output using only the exact assistant
ID retained by the native serving observer. No requested selector, worker claim,
latest-message search or subsequent child drain can supply serving or output.
Physical-provider identity remains unverified. Missing exact completed output
fails instead of substituting history.

The optional hook owner adds `projectText(callback)`, returning an idempotent
registration. The callback edits only transient source-correlated user text before
lowering; durable text/attachments remain unchanged. Promise callbacks also receive
`{signal: AbortSignal}`. Rejection, interruption or participating-registration
disposal aborts derivation without raw fallback. Activation disposal prevents late
draft edits and invalidates unused wrappers/accessors, but does not clear consumed
native Job facts or stop their resources. A fresh activation may reconcile those
facts without recovering dispatch authority.

Malformed inputs, stale fences, wrong native leaves/canonical contexts, unavailable
owners and unload fail; missing optional owners leave their methods/flags absent.
No generated client or public Protocol route changes are involved.

Direct native child progress is awaited. CodeMode retains upstream's outer-call
progress policy: nested tools receive a no-op progress callback. These tests do
not claim nested child-progress forwarding or change the tool registry to add it.

## Native reference preparation and selected placement

`PromptReference.prepare` uses the parent's Location for a new default child and
the existing child's own Location for a continuation. Trusted optional
`child.directory` first selects an existing local directory relative to the parent
or absolute, with native external-directory approval; a continuation must already
match. Explicit `child.files`/`child.agents` are retained. It resolves `@path`,
`@"quoted path"`, `@'quoted path'` and `@agent` into native typed attachments,
preserving the original text and mention offsets. Existing files/directories
take precedence over agents; unknown mentions stay literal. It does not select
the child's execution agent. Omission/false retains ordinary native text behavior.

FileAccess owns read and external-directory approval using the canonical parent
Tool requester, including native CodeMode row attribution. Preparation precedes
agent/model/environment changes, progress and child prompt admission. Dispatch
rechecks delivered-input and activation authority after approval waits; a Location
changed during preparation refuses instead of admitting stale attachments.
Native expected errors remain tool failures, while declines, defects and
interruption retain their Causes through Promise forwarding.

Explicit attachments remain intact. URL-normalized `file:` attachments are
authorized without query/hash; native Session.prompt still owns URI validity,
missing-file errors, ranges, decoding, size checks and image normalization.
Non-local file targets explicitly refuse: current native attachment materialization
reads host files and must not silently read a same-named host path. Remote
attachment support and a second execution path are not introduced.

`child.environment` is a persistent overlay: new children merge the effective
parent snapshot, continuations merge their own snapshot, with defined host values
only when absent. Parent/global maps are never changed. Scratch keys keep their
separate exact native lifetime and unscoped baseline; an overlay is not cleanup
authority. Mismatched continuation placement refuses before mutation or progress.
See [native TUI pairing and placement](editor-targeting.md) for the UI consumer.

## Qualification boundary

`packages/core/test/plugin/mkchad-routing.test.ts` has credential-free native-owner
tests by default. Setting `MKCHAD_CE_CONSUMER` to an explicitly approved installed
package directory opts into importing its exact `compound-engineering.js`, not a
copied or emulated adapter. Use the task supervisor with isolated HOME, XDG,
temporary/service roots and synthetic database. The successful-registration probe
is not an execution qualification. The prepare/dispatch/observe/cleanup/retire
gate now passes with a real quoted file reference. Separate cases exercise missing
capability refusal and refusal of shared-checkout fallback after native failure or
serving mismatch. Default tests remain credential-free and do not import the
installed consumer.

The installed consumer, live configuration/history, services, deployed tools and
release pins remain untouched. No full-port or installed-distribution claim is
made. The coordinator owns the evidence ledger and authoritative verification.
