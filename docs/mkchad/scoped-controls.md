# Scoped admission, inspection and Session controls

U10 restores the released stable `GET /api/session/:sessionID/inspect` route.
It uses the server's existing authentication. `sessionID` is the exact native
Session ID; an unknown Session or missing owning Project returns HTTP 404.
Successful responses are `{ data: MkChadControls.Inspection }`. Effect and Promise
clients expose `client.session.inspect({ sessionID })`.

The response contains:

- `session`: authoritative ID and durable Location (directory and optional workspace).
- `project`: owning ID and primary directory.
- `location`: classification and optional most-specific containing known root.
  A nested registered directory wins over a containing primary worktree.
- `directories`: existing known primary, Git-recognized and registered directories,
  with their classifications. Filesystem/Git discovery is observational.
- `counts`: delivered user messages and completed assistant responses. Unpromoted
  inbox inputs are not delivered user messages; synthetic inputs are not user
  prompts. A completed assistant record counts even if it ended with an error.
- `control`: observed activity, overlapping control scope, short admission claims,
  unclosed native Job generations, pending queue/steer items (including native
  controls), and pending permission/Form counts for this exact Session.

Durable placement, message/inbox counts, directory registrations and running
background identities share one SQLite read transaction. Local activity and
interaction counts are separate observations, **not a lease or an atomic promise
of idleness**. No transcript text, Form fields/answers, permission resources,
credentials, or process-local ownership tokens are returned.

Inspection does not boot or wait for a Location, register a directory, execute a
command, wake a Session, or request a model. It observes already-ready default and
private native instances, including other Locations that may retain this Session's
interactions after a move. Independent global Forms are not assigned to a Session.
Pending, closing, detached retained, or unavailable graphs and unsupported
observation capabilities cannot establish idle. An unrecovered execution claim,
unrecovered running background Job, or nonlocal workspace also prevents an idle
conclusion. Native Job resource finalizers remain activity after visible completion;
status, cancellation acknowledgement and history eviction do not prove closure.
Independent Shell process/output scopes and auxiliary fibers likewise remain
activity after visible exit or removal. Failed/ambiguous Shell closure is unknown,
not idle; observations do not start, cancel or rerun commands.

## Host-local admission

Core's `MkChadAdmission` shares one registry per native database owner. Session
fences cover exactly one Session; Location fences cover an exact canonical
directory/workspace identity, resident Sessions and inbound placement. Another
Session or worktree outside the selected scope continues normally. These are
cooperative process-local correctness controls, not ACLs, filesystem confinement,
clustered locks, or durable operation receipts.

Native prompt/command callbacks, child dispatch, creation/fork/import, Session Form
and pending-permission registration, synthetic/compaction/skill admission,
Shell startup and move preparation use short claims before effects. Native
execution start/doorbell registration also checks the same owner without holding a
claim across completion. Existing input promotion, queue/steer/cancel lifecycle,
write-ahead recovery claims and native Job ownership remain separate.

A control closes admission before waiting for earlier claims (at most five seconds).
Earlier claimed nested work can finish; new overlapping work refuses
`MkChadControls.InProgress`. Public affected actions retain HTTP 400 with
`{ _tag: "InvalidRequestError", kind: "control_in_progress", message: "MkChad <scope> control in progress" }`
(`scope` is `session` or `location`), without ownership tokens. Genuine durable-ID
and strict-submission conflicts remain HTTP 409. Native execution registration also
refuses before starting; advisory wakes may be ignored without deleting durable
work. The owning operation releases its control/claim on success,
failure or interruption. For Location reload, that owner is the service worker,
not its submitting request (see below). Completion reporters retain durable outbox work when
admission refuses rather than blocking resource settlement behind the control.

Authenticated external prompt/command submissions retain direct-user provenance
on root Sessions. Model-authored Code Mode `opencode://` calls use the same native
authentication, permission and API-access checks, but a private host router context
marks their prompt/command admission internal. Caller JSON, metadata and headers
cannot supply this context or direct authority. Synthetic input and Shell completion
notifications remain internal; none of these model/internal inputs advance the
latest direct-bearing delivery generation. This does not restrict existing API access.

## Selected context reload

`POST /api/session/:sessionID/context/reload` with `{}` restores the released
stable route, under the same native authentication and permissions. Both clients
expose `client.session.reloadContext({ sessionID })`. Missing identity returns 404;
successful HTTP responses contain `{ data: MkChadControls.ReloadContextResult }`.

The control fences only the explicitly selected Session. It interrupts its owned
execution where needed and joins exact native drain, descendant Job, command
process/output, auxiliary-fiber and interaction cleanup within a five-second
quiescence bound. Job terminal state, cancellation acknowledgement, deletion and
inspection counts are not closure proof. Already-ready default/private graphs are
included; unavailable, failed or ambiguously dispatched resources cannot confirm
quiescence. Standalone interactions remain replyable and cause failure, not a
fabricated cleanup receipt. Native closure continues after caller interruption or
timeout; no service or daemon is killed. Background report outboxes and restart
recovery remain native-owned; selected completion notices do not automatically
restart the stopped work.

Only after successful closure does one replayable `session.instructions.reset`
event atomically clear that Session's `InstructionState` baseline. Existing native
history selection retires earlier operative instruction notices; the visible
transcript, siblings, identity, metadata, permissions and Location remain unchanged.
Reload does not discover instructions or issue provider/tool requests. The next
explicit execution establishes the new baseline through normal discovery.

Outcomes are returned **after admission reopens**:

- `idle_complete`: reset with no active work to interrupt.
- `interrupted_complete`: reset after owned activity settled.
- `refused` / `control_in_progress`: an overlapping control owns the scope.
- `failed_before_reset`: unchanged baseline; `interrupted` records whether activity
  was interrupted/drained, and `reason` is `quiescence_timeout`,
  `quiescence_failed` or `reset_failed`.

Event/transport loss after commit is uncertain, not proof of failure. Reconcile
the **original explicit Session**, never the newly selected UI target; do not
automatically retry the mutation. There is no durable operation deduplication or
operation receipt. Shared Client reads and mounted web controls are described below.

## Confirmed directory change

The retained stable `POST /api/session/:sessionID/directory` accepts
`{ expectedSource, destination }`, both absolute directory paths. Both generated
clients expose `client.session.changeDirectory({ sessionID, expectedSource, destination })`.
The path Session is the only target. Native authentication is unchanged; missing
identity returns HTTP 404. Results are wrapped in `{ data }` over HTTP:

- `completed` / `noop`, with the authoritative `session` read after admission reopens.
- `refused`, with `stale_source`, `blocked`, `missing_directory`, `not_directory`,
  `not_git`, `origin_missing` or `origin_mismatch`.
- `precommit_failed`: native publication failed before commit; placement,
  registration, instruction baseline and event storage roll back together.

Expected source is checked before discovery; equivalent canonical destination is
a write-free noop even when the old directory is missing or work is pending.
Otherwise the control fences the selected Session and exact source/destination
Locations, including inbound native movement. Earlier short admissions may finish
within five seconds; unresolved activity or incomplete owner observations blocks
the mutation. This idle-only operation **never cancels running work**. Inspect
counts alone are not a quiescence receipt or permission to mutate without fences.

An existing known same-Project root is eligible. For an unregistered Git checkout,
both primary and destination must have matching normalized origin identity
(SSH/SCP and HTTPS host/path forms compare equally; local/file origins do not).
The destination must already be a directory. Most-specific registered roots retain
their classification and subpath. Native marked repository identity takes precedence
over a markerless registration; a mismatched native owner refuses. Nonlocal or
explicit-workspace mutation cannot confirm this host-local operation.

One native `session.moved` fact atomically registers the eligible root, changes
placement and clears only the selected instruction baseline. Replay reconstructs
the same placement/registration/reset. Markerless runtime ownership comes from the
existing native registration table, not another binding store. An empty incompatible
cached markerless graph may be detached after commit, without booting a replacement;
resident Sessions or pending interactions/resources prevent that detachment. Siblings,
history, metadata and policy are preserved. The next explicit execution discovers
destination instructions; old operative instruction notices remain in the visible
transcript but are not reused as current policy.

No directories/worktrees, branches, indexes, Projects, prompts or provider requests
are created. After commit, the native warm model connection closes so the next
explicit request reconnects with destination configuration; refusal/precommit failure
leaves it alone. Ordinary native queued/steered `session.move` remains separate, including
its child-placement behavior and instruction-history semantics.

If a response or event is lost after commit, read the **original exact Session**
to reconcile placement; stay uncertain until that read succeeds. Never automatically
retry the mutation or reconcile against a newly selected UI Session. There is no
durable mutation receipt or deduplication API.

## Guarded exact-Location reload

The retained stable `POST /api/location/reload-selected` accepts `{ sessionID }`.
Both generated clients expose
`client.location.reloadSelected({ sessionID, location: { directory } })`.
The existing `location[directory]` query (or native directory header/default)
supplies the expected request context; the server does **not** boot it first.
Normal authentication is unchanged. Missing Session returns 404; malformed input
returns 400. Browser-safe Core input is `MkChadControls.ReloadLocationInput`;
HTTP derives `expectedLocation` from native request context, not ownership tokens.

Session and exact canonical directory/workspace admission fences drain earlier
short claims. Stale durable placement, active/recovering resident execution,
unclosed or failed native execution/Job/Shell resources, pending queue/steer
inputs, permissions, Forms (including independent global Forms), or incomplete
native ownership refuse **before disposal**. No work is cancelled. Every cached
default and private graph at that exact Location participates; another directory
in the same Project does not. Explicit nonlocal workspaces cannot establish this
host-local proof. Unknown ownership is not idle. Inspection/counts alone are not
closure proof.

The native lifetime owner reserves routing, pins the actual entries against last
borrower release, shuts them down, and joins the original Scope-close results.
A Scope's `Closed` tag is not completion: its finalizers may still be running or
may fail. Replacement construction starts only after successful old closure.
All formerly cached default/private graphs are warmed; a cold target constructs
one default graph. **Activated means the native graph is constructed**, not that
asynchronous plugins/hooks are loaded. Plugin loading retains native lazy
semantics. There is no model/provider request, Session execution, instruction
baseline reset, placement/history mutation, process/server/daemon restart, or
replacement of another Location. Ordinary global reload/invalidate retain their
separate native behavior.

HTTP results are `{ data: MkChadControls.ReloadLocationResult }`:

- `completed`: actual old Scope closure and replacement construction confirmed,
  after admission restoration.
- `refused`: `stale_context`, `blocked`, or `control_in_progress`; no disposal.
- `recovery_failed`: terminal native shutdown/closure/construction failure;
  admission restored. No speculative fallback or automatic build retry.
- `uncertain`: the released ten-second total observation deadline, including admission, cannot confirm the lifecycle
  and restored admission. The service-owned transition **retains admission and
  routing** until its original terminal result, even after caller disconnect.
  It never later disposes a newly booted successor to make an old request succeed.

Independent global-Form registration is ordered only against Location reload;
Session/directory controls retain their independent-Form policy. Answer waits do
not hold registration claims. Siblings outside the exact Location remain usable.

Response loss is uncertain, never an automatic mutation retry. Reconcile reads
against the **original explicit Session and Location**, not a new UI selection.
Reads can establish current placement/usability but cannot reconstruct a lost
reload receipt; there is no durable operation deduplication.

## Shared Client observational reconciliation

`data.session.reconcile(sessionID, { after? })` forces reads of the **original exact
Session** metadata, native transcript, inbox, permissions, Forms and activity. It
waits for older fills and coalesces concurrent repairs. A fresh local `after` object
for a control response, response loss or observation timeout queues a new repair
behind an older attempt; the object is never serialized and grants no authority.
The returned value is the current cached Session, including a newer live move.
Read errors, deletion, API replacement and owner cleanup reject; callers must retain
uncertain mutation outcomes rather than automatically retrying.

The native adjoining-page loader retains loaded history and its cursor, bridges
short gaps, and replaces a non-adjoining range instead of silently skipping
messages. Reconciliation preserves newer live transcript changes and optimistic
input, including tool completion in retained older pages and removals arriving
during individual message reads. Pending inbox snapshots replay committed revert
range removals in event order, without discarding admissions received afterward.
Activity reconciliation changes only the requested Session, not a sibling.
It does not clear visible history, metadata or policy. There is no Client-side
instruction-baseline cache to clear: only the server's confirmed reset clears that
derived baseline. Reconciliation itself never resets it.

Pending permission/Form reads retain live admissions and settlements that overtake
their snapshots, including successful local replies/cancellations. Global Forms
are reconciled at the response's canonical Location, retaining other Locations'
Forms even when IDs match. These journals live only for their overlapping read;
deletion/reuse and changed API owners cannot republish an old Session snapshot.

The TUI `createMkchadReconciliation` adapter captures the selected Session/API
lifetime before dispatch. Its `reconcile({ location? })` returns `completed`
(reads succeeded), `failed` (with the read cause), or `stale` (target/lifetime or
placement changed), each carrying the original `sessionID`. It refreshes catalogs at the authoritative Session Location,
or an explicitly captured original Location for a Location control, never a newly
selected default. Original catalog invalidation and reads survive selection changes
and adapter disposal while the shared data/API owner remains active. Only a
still-current target may update routing or completion feedback. `completed` is
**not** confirmation of a lost reset or Location-reload receipt. UI phase machines,
confirmation, feedback and bounded user waits remain the mounted consumers' job;
the adapter adds no control dispatch, automatic retry, service connection or restart.

These are isolated source contracts, not compiled/installed qualification.
Nothing here authorizes deployment or migration of private history.

## Web selected controls

The selected Session's project/Location menu exposes **Inspect session**, **Resync
session**, **Reload session context**, **Change session directory**, and **Reload
selected Location**, including in the narrow-screen Location bar. These are human
controls, not model tools. Inspection and resync only read; mutations require a
separate confirmation showing the captured Session and source directory. Directory
change also shows an editable destination and known-directory choices.

The dialog preserves the rendered history during reads. Inspection and refresh
have ten-second local observation bounds; mutation observation has a fifteen-second
local bound, without shortening the native Location operation's ten-second deadline.
Native completion, refusal, pre-reset/precommit failure and recovery failure keep
their distinct meanings. Closing a dialog stops its visible observation, not a
dispatched native operation. Its bounded request may still repair the original
cache when it settles, without publishing feedback to another selected Session.
API replacement and unmount revoke old feedback; repairs never cross API owners.

Transport loss stays uncertain. **Refresh original target** performs reads only,
never retries a mutation, and cannot reconstruct a lost reload receipt. Observing
the requested directory confirms current placement, not the earlier operation;
a later refresh showing different placement revokes that observation. Keyboard
confirmation and dismissal return focus to the menu opener without scrolling
history. No app, server or daemon process restart is performed.

## TUI selected controls

In the command palette, choose **Selected Session controls** for inspection,
read-only resync, context reload, directory change or exact-Location reload.
`session.mkchad.controls` is an optional CLI keybinding (unbound by default).
Inspection displays the captured Session, placement, project, known directories,
counts and native activity observations. These observations are not an idle lease.
Context and Location mutations require a separate confirmation; entering and
submitting a directory confirms that destination against the displayed source.
No command here submits a prompt, invokes a model tool or restarts a process.

The native five-second context-quiescence and ten-second total Location bounds
are unchanged. Local reads wait at most ten seconds and mutation observation at
most fifteen. Native refusals, pre-reset/precommit failures, idle/interrupted
context completion and Location recovery failure remain distinct. Response loss
stays uncertain even if a later read succeeds. Close or Escape removes feedback,
not dispatched service-owned work. A bounded late result may repair the original
Session cache through its captured API, including after selection changes; it
cannot route or publish feedback to the new selection. API replacement prevents
cross-owner repair. Native dialogs restore the previous input focus on dismissal.

## Shared child presentation

Native `subagent`/`task` calls and CE's `ce_task` alias share the native child-card
renderers. CE cards show producer role/instance labels and native visible activity
or outcome. A stored background call's `running` marker is not current activity,
and a completed card is not a serving or resource-settlement receipt.

Only a child ID from native producer progress/result metadata supplies a CE
navigation target, with the released `sessionId` spelling accepted for migrated
history. Missing or malformed optional facts never infer a child from a title,
answer text or requested continuation ID. Native background reports and ordinary
subagent behavior retain their upstream owners. Child updates do not clear loaded
history or move focus; the existing timeline virtualization/focus-rescue path is
unchanged. Touch navigation and physical-device qualification remain separate.
