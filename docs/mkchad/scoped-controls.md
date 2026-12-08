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
`MkChadControls.InProgress`. Public affected actions map it to the existing HTTP 409
conflict contract, without ownership tokens. Native execution registration also
refuses before starting; advisory wakes may be ignored without deleting durable
work. Every control/claim releases on success,
failure or interruption. Completion reporters retain durable outbox work when
admission refuses rather than blocking resource settlement behind the control.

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
operation receipt. Client/UI target-and-attempt reconciliation remains U14 work.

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
durable mutation receipt or deduplication API. UI reconciliation remains U14 work.

These are isolated source contracts, not compiled/installed qualification. U13
Location reload remains separate. Nothing here authorizes deployment or migration
of private history.
