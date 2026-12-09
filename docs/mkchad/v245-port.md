# MkChad v2.4.5 port

This branch starts at upstream tag `v2.4.5`, commit
`891bb1ba27226896e237752663fa4d9e5067ed1d`. Its port input is the released fork
`v2.0.26-mkchad.1`, commit `c0f406d5532e1751a1becca47389de157c03c2b6`, whose
upstream base is `4617210822bdbb31e5749751afbfb4584ccedac8`.

This is a port, not a new migration or a change to the supported security stance.
Live deployment, history, configuration, parent gitlinks and release pins remain
unchanged. Historical `v2-port.md` evidence applies to its original source only;
it is not qualification evidence for this branch.

## Current closeout status

Retained source contracts and the additional 2.0 patches are implemented at the
current owners. All ten validated final-review P2 findings have verified local
corrections; no P0/P1 was reported. Canonical root lint/typecheck, full-port GUI
lint and generated-client stability pass on corrected source. Targeted suites and
eight browser keepers pass in their appropriate origin environments; no full
upstream test sweep or strobe benchmark was substituted for patch verification.

The corrected compiled/installed Linux x64 candidate is built from clean
`3fd2dbb8fe66cc769f231f196928fe56918a0c4a`, tree
`066777ff3839de08785666591280bb3518509c27`. Coordinator-installed CE, editor,
controls, matching web bytes, synthetic migration/compaction and external owned
SIGKILL recovery journeys pass. Later documentation commits are not its build
identity. See [exact artifacts and limits](release-qualification.md#corrected-source-linux-x64-candidate-qualification).

**U20/full parity remains open:** native ARM64 and physical Android/touch-selection
qualification are unavailable. Desktop touch emulation is not Android evidence.
Strobe is explicitly waived; exact upstream Back scroll restoration is outside
the agreed port scope. Deployment DB/channel policy remains issue 1; no live
data, service, deployed tool, release pin or parent gitlink changed. The later
operator-authorized branch/tag push and `.1` publication recovery are recorded in
[release qualification](release-qualification.md#published-1-recovery-2026-12-09);
the original Actions run remains failed. No deployment occurred. Evidence below is
chronological: earlier unbuilt/unqualified checkpoints are historical, not the
current x64 status.

## Functional groups

1. Managed provenance, compiled-Bun packaging and upstream-update refusal.
2. Authenticated readiness lifecycle signals.
3. Native CE execution, delivery, serving receipts, command/text hooks, child
   permissions and execution-scoped scratch.
4. Exact editor/TUI targeting and explicit admission placement.
5. Configurable automatic-compaction ceiling.
6. Scoped admission, inspection, directory/context/Location controls.
7. Shared Client reconciliation, web/TUI controls and CE child presentation.
8. Managed legacy migration/history preservation and release integration.

Port groups in dependency order, retaining upstream improvements instead of
replacing files with old versions. Regenerate public clients from the owning API.
Adapt consumers only where a changed contract requires integration work.

## Local verification

The operator approved `/data1/matthew/mkchad-v1-v2/v245` as a task-specific
storage exception and a local Bun 1.4.4 installation, matching the new upstream
manifest. No system tool is replaced. `run.py` in that task directory wraps the
existing isolated command supervisor with clean HOME, all XDG/cache/tmp/service
roots, explicit synthetic database selection and owned-child teardown.

Dependencies were installed from the unchanged v2.4.5 lockfile with
`bun install --frozen-lockfile --ignore-scripts`. Executable capability and
installed integration results must be recorded separately from source provenance.

### Source identity group

The retained compatibility suite passes all 23 cases against the new pin. Before
updating manifest provenance it correctly failed on the old upstream identity.
CLI package `bun typecheck` passes on Bun 1.4.4. Receipts are `provenance-red`,
`provenance-green` and `provenance-types` under the task's `runs/` directory.
The source-only capability list remains unchanged; this is not installed runtime
qualification or permission to mix old and new source descriptors.

### Managed packaging and update refusal

The port retains direct glibc x64/ARM64 tarballs, embedded-web/checksum metadata,
the compiled-Bun boundary, and refusal of stock replacement. Upstream 2.4.5's
`OPENCODE_TARGET` selection, bundled helpers/models and updater installation
methods are retained. Its new `managed()` updater query remains inert for a
MkChad-managed build; all latest/upgrade methods refuse before I/O.

`packaging-focused` passed 61 tests with two installed opt-ins explicitly skipped;
`packaging-upstream` passed the unchanged updater/upgrade/archive neighbors.
`packaging-types` passed CLI typecheck. Fixture subprocesses use the executing Bun
instead of the historical host path, and accept the approved task-local data roots.
No package had been built or installed at that initial source checkpoint; later
compiled qualification is recorded below.

### Authenticated readiness lifecycle

The non-ready info response retains the existing `service_starting`,
`service_stopping` and `service_failed` codes without changing native authentication,
transport ownership or the ready API schema. Six real-HTTP lifecycle/native
neighbor tests and Server typecheck pass (`lifecycle-green`, `lifecycle-types`).
The initial retained test exposed the new upstream ready-info `hostname` field;
its exact expected key list was adapted, not removed. Transitional responses and
their authentication behavior remain unchanged. No public API generation is
needed for this transport fallback change.

### CE command preservation seam

Core and both plugin APIs retain transform-local `editor.has(name)`, including
Promise forwarding, ordered replay and disposal. The existing 2.4.5 batching
adapter is preserved. Two new-upstream test fixtures needed the added required
editor method; only their fixture editors changed, not native assertions.

`command-focused-final` passed 48 tests with one existing watcher skip across
command/config/plugin and affected automation/goal consumers. Core and Plugin
typechecks pass (`command-core-types-final`, `command-plugin-types`). This does
not yet qualify the native CE execution/delivery port or the external CE consumer.

### Automatic-compaction ceiling

The released `compaction.max_tokens` contract is ported through 2.4.5's normalized
config observer. The default remains 180000 tokens, with unknown model capacity,
native lower thresholds, manual requests and summary sizing preserved. Background
summaries now prepare near the same capped automatic threshold, retaining the new
upstream precomputation and history-reference behavior. See [configuration and
semantics](compaction.md).

`compaction-subsystem-green` passes all 394 cases across config normalization,
binding, native compaction and the Session runner. `compaction-schema-tests`
passes 15 contract hygiene tests. Core, Schema and Client typechecks pass. The
Promise config type was regenerated from its owning Schema; no generated file
was hand-edited.
`compaction-check-generated` confirms regeneration is stable, and the focused
Client contract/Effect/Promise suites pass (`compaction-client-tests`).

### CE submission and delivery ownership

Authenticated prompt/command handlers retain strict optional request identities,
host-owned direct origin and one-use command expansion continuations. Internal,
synthetic and child input stays internal regardless of metadata. Accepted ordered
batches and the latest direct-bearing batch remain process-local, detached and
available before model/tool work; no transcript replay reconstructs authority.
Committed deletion invalidates the old scope before interruptible observers run.
The native inbox service keeps ownership of promotion and boundary ordering.

Effect and Promise plugins expose activation-scoped delivery and environment
accessors. Unload invalidates accessors without clearing native facts or snapshots.
Environment writes replace the full independent Session snapshot; they do not
grant cleanup ownership or start work.

`ce-delivery-subsystem-final` passes 514 tests with one existing watcher skip across
17 affected Core files. An initial native-neighbor run caught two prompt-conflict
error-mapping regressions; they were corrected without changing native assertions.
`ce-delivery-http-final` passes both retained authenticated HTTP/restart tests.
Core, Plugin, Server and Client typechecks pass; focused Client Effect/Promise
tests pass all 51 cases. Public clients were regenerated from Protocol, never
edited by hand; `ce-delivery-check-generated` confirms stable regeneration.
Exact-path lint reports no warnings or errors.

This unit does not implement tracked-child execution, serving/resource receipts,
child permissions or scratch cleanup. External CE consumer and installed-runtime
qualification remain pending.

### CE execution-lifetime foundation

The native run coordinator now retains exclusive process-local execution handles,
exact-handle interruption and independently observable resource closure. Failed
closure cannot produce a successful resource receipt. Inherited descendant drains
retain their resource and lifecycle gates, while ordinary wakes and joins preserve
the upstream behavior. The adaptation keeps 2.4.5's continued-recovery position,
draining snapshots, tracing isolation and settlement-window interruption behavior.

`ce-owned-coordinator-subsystem` passes 116 tests across the coordinator, new owned
handle contracts, native Session execution and subagent-report neighbors. Core
typecheck and exact-path lint pass (`ce-owned-core-types-final`,
`ce-owned-coordinator-lint`). This is the coordinator foundation only: Job/Shell
resource producers, tracked-child execution, serving receipts and scratch cleanup
are not yet integrated. The full repository check remains deferred until the port
groups are integrated; no installed or live-runtime qualification is implied.

### CE native Job resource gates

Ordinary Jobs now retain their actual generation's shared closure gate when an
execution owner is inherited. Runs receive the Job-owned resource Scope, not the
caller's Scope. Cancellation joins closure already begun by owner shutdown; failed
closure remains observable, and shutdown cannot grant an attempt settlement
receipt. Same-ID replacement cannot replace an earlier captured closure gate.
The native SQLite background table, numeric report generations, cancellation
hooks, quiet cancellation and notification/recovery ordering are retained.

`ce-job-resources-red` first exposed all four missing inherited gates.
`ce-job-resources-subsystem` then passes 216 tests across ten affected Job,
coordinator, Session execution, subagent-report and Code Mode files. All five
resource-lifetime tests also pass ten consecutive repetitions. Core typecheck and
exact-path lint pass (`ce-job-resources-types-final`, `ce-job-resources-lint`).
Shell resource gates, serving receipts, child permissions and scratch cleanup
remain pending; tracked Job retention is recorded separately below.

### Exact tracked Job retention

Opt-in tracked starts retain detached lifecycle facts by a host-issued exact
generation, independently of numeric native report generations and ordinary
history eviction. The 256-record bound refuses before admission or execution.
Only acknowledgement of that exact successfully closed generation releases its
slot; wrong, repeated, unsettled or other-registry references release nothing.
Notification acknowledgement remains independent. Shutdown and failed resource
closure cannot fabricate settlement, and replacement cannot settle its predecessor.

`ce-u1-retention-characterize` characterized 48 native cases before production
changes; `ce-u1-retention-red` exposed the absent tracked-start interface. A
strengthened lifecycle assertion also caught loss of late-background identity in
a superseded generation before correction. Coordinator verification
`ce-u1-authoritative-core` passes 100 cases across retention, Job, inherited
resources, subagent reports, native subagents and the run coordinator. All 11
retention cases pass ten repetitions (`ce-u1-authoritative-repeat`). Core
typecheck and exact-path lint pass (`ce-u1-authoritative-typecheck`,
`ce-u1-authoritative-lint`). This completes U1 only; tracked-child integration and
installed CE qualification remain pending.

### Native Shell settlement

Inherited owners now retain each command's actual spawned-process/output closure,
daemon wait and auxiliary-fiber closure, plus background-notice finalizers. Gates
belong to the exact command, not the shared daemon lifetime. A successor cannot
settle its predecessor. Stop acknowledgement, visible exit and removal remain
distinct from successful resource closure; failed or interrupted closure grants
no settlement. Persistent-daemon reuse, file-backed output, Session environment
isolation and native foreground/background behavior are preserved.

`ce-u2-characterize` passed 125 existing cases with six existing skips before
production changes. Corrected real-spawner tests in `ce-u2-owner-red` then
demonstrated three premature-success failures; the earlier setup failures remain
in their receipts, not counted as regression evidence. Coordinator verification
`ce-u2-authoritative-subsystem` passes 159 cases with the same six skips across
Shell/tool, inherited resources, tracked Jobs and subagent reports. Nine new Shell
cases and five native Job lifetime cases pass ten repetitions
(`ce-u2-authoritative-repeat`); Core typecheck and exact-path lint also pass
(`ce-u2-authoritative-typecheck`, `ce-u2-authoritative-lint`). Daemon edge cases
use the existing protocol fixture and process-finalizer cases use the real
spawner; installed-daemon qualification remains pending. This completes U2, not
tracked-child or scratch integration.

### Exact native child execution

Tracked wrappers now bind the producer-marked native subagent leaf to the runtime's
canonical invocation, one admitted input, an exact retained Job and an exclusive
child drain. Native permissions, depth, reference expansion, awaited progress,
background-only return, numeric reporting and continued restart recovery retain
their existing owners. Observation, lost-response reconciliation and retirement
never dispatch work. Durable refusal-only markers prevent replay after retirement
or restart without reconstructing tracking authority. Failed admission releases
the empty child's execution claim; host shutdown instead preserves native recovery.

`ce-u3-characterize` passed 66 native cases and `ce-u3-interface-red` exposed the
missing reconciliation interface before production changes. The interrupted
adaptation was preserved and completed, not restored wholesale. Strengthened
tests then exposed an admission-defect recovery claim and premature terminal Job
state during scoped host shutdown before their fixes. Coordinator verification
`ce-u3-authoritative-subsystem` passes 349 cases with six existing Shell skips
across 13 affected/native-neighbor files; all 38 interface, retirement and owned
coordinator cases pass ten repetitions (`ce-u3-authoritative-repeat`). Core
typecheck and exact-path lint pass (`ce-u3-authoritative-types`,
`ce-u3-authoritative-lint`). Restart evidence uses fresh native owner graphs over
shared synthetic SQLite, not installed process-kill qualification.

The newer 2.0 pending-interaction regression is characterized here: native tracked
children awaiting questions or permissions survive two simulated hours with
inactivity sweeps enabled and complete after answers, without restoring the old
sweeper. This does not qualify all interaction/ancestor retention cases. U3 is
complete; serving receipts, child-rule/scratch support and plugin-consumer
integration remain pending, and unsupported fields are refused.

The U1–U3 midpoint simplification pass applied one shared ordinary-start path
(reuse/quality) and removed one redundant observation clone (efficiency), keeping
the Job owner's detached snapshot. Test-only branching cleanup and conversion of
bounded polling to event listeners were not applied: neither justified changing
the test's observation ordering here. All 57 affected child/report/lifetime cases,
Core typecheck and exact-path lint pass after cleanup (`ce-u3-simplify-tests`,
`ce-u3-simplify-types`, `ce-u3-simplify-lint`). Broad verification remains reserved
for integrated closeout.

### Serving facts and transient text projection

U4 records serving only from completed, non-error assistants published after the
bound input's promotion inside the exact owned child drain. Earlier, later and
descendant assistants, requested selectors and worker text cannot supply that
identity; physical-provider identity remains unverified. Both plugin APIs expose
the transient `text.project` hook before primary, title, generate and compaction
lowering, including native retained users and exact referenced recent text.
Durable originals and attachments remain unchanged. Hook failure, interruption
or participating-registration disposal aborts derivation without raw-text fallback.
See [observation and projection contracts](ce-observation.md).

`ce-u4-characterize` passed 117 existing cases before production edits;
`ce-u4-owner-red` then exposed missing serving facts and unprojected primary text.
Coordinator verification `ce-u4-authoritative-subsystem` passes 627 cases across
20 affected/native-neighbor files. The 20 new observation/projection cases also
passed ten repetitions (`ce-u4-repeat`). Core and Plugin typechecks and exact-path
lint pass (`ce-u4-authoritative-core-types`, `ce-u4-authoritative-plugin-types`,
`ce-u4-authoritative-lint`). Public HTTP contracts are unchanged; no client
generation was needed. Child rules, scratch, public MkChad forwarding and installed
consumer qualification remain pending.

### Trusted ordered child permissions

U5 validates and detaches host-selected ordered native child rules before native
dispatch. Omission preserves inheritance; an explicit empty ruleset remains
distinct. Continuations require structurally equal ordered rules before mutation,
progress or admission. Parent authorization, native agent/depth checks,
external-directory policy and the CE alias's native `subagent` permission remain
unchanged. Model arguments and metadata cannot supply trusted rules. Core support
and shared plugin input types are present; U7 still owns public forwarding and
truthful capability advertisement. See [child permission contracts](child-permissions.md).

`ce-u5-characterize` passed 187 existing cases before edits and
`ce-u5-owner-red` exposed refusal of valid trusted child rules. Expanded tests
also caught mutation during mismatched continuation before correction.
Coordinator verification `ce-u5-authoritative-subsystem` passes 281 cases across
nine affected authorization/subagent/serving files; all 26 child-rule cases passed
ten repetitions (`ce-u5-repeat`). Core/Plugin typechecks pass
(`ce-u5-authoritative-core-types`, `ce-u5-authoritative-plugin-types`); exact-path
lint reports no warnings/errors (`ce-u5-lint`). Scratch and installed consumer
qualification remain pending; no new permission policy was introduced.

### Execution-scoped scratch

U6 acquires temporary environment keys inside the exact child Scope before
progress/admission. Ordinary descendants inherit the same native generation;
parent/sibling environments remain independent. Restoration waits for admission,
descendant and background resource closure and changes only still-owned keys.
Failed/interrupted closure and persistent directory aliases retain non-cleanable
facts. Native code never allocates or deletes consumer scratch. See
[scratch lifetime contracts](subagent-scratch.md).

Real-owner tests exposed two integration defects before correction: direct native
resumption of an idle descendant inherited the previous attempt's temporary path,
and concurrent admission-Scope closure lost a finalizer failure. Shell now reads
an execution view keyed by inherited native generation, keeping direct resume
behavior while excluding unrelated overlays. Shared admission closure is joined
through its original Deferred; a second Scope close cannot fabricate success.

`ce-u6-characterize` passed 166 cases with six existing skips before edits;
`ce-u6-owner-red` exposed absent scratch support. The successor and shared-close
reds are `ce-u6-direct-successor-red`, `ce-u6-resolve-tool-owner-red` and
`ce-u6-close-admission-red`. Coordinator verification
`ce-u6-authoritative-subsystem` passes 323 cases with six existing skips across
19 files. All 15 scratch cases pass ten repetitions (`ce-u6-close-repeat`);
snapshot/resource and execution-view repetitions also pass in the resolve
receipts. Core/Plugin typechecks and exact-path lint pass
(`ce-u6-authoritative-core-types`, `ce-u6-authoritative-plugin-types`,
`ce-u6-authoritative-lint`). This completes local U6 behavior, not public consumer
forwarding or installed cleanup qualification.

### Public CE host integration

U7 exposes activation-scoped Effect/Promise tracking, projection, observation,
correlation and retirement with truthful child-rule/scratch flags. Promise
forwarding preserves canonical invocation/resource context and native Causes.
Output comes from the exact retained completed assistant ID, not a latest-history
scan or the native Job's empty reporting sentinel. Missing capability or unsupported
input refuses. Unload invalidates unused authority while consumed facts remain
native-owned. See [plugin host contracts](plugin-host.md).

Qualification exposed a dependency on native reference preparation originally
scheduled in U9. That bounded slice was brought forward: quoted/unquoted file,
directory and agent mentions become typed native attachments in the selected
child Location under canonical parent approval, before child mutation/admission.
Stale placement refuses. U9 editor/TUI, directory/environment overrides and full
placement work remain pending. Direct progress remains awaited; CodeMode retains
upstream's no-op nested-progress policy, not newly promised child forwarding.

The approved installed CE 3.20.0 consumer was imported read-only by the explicit
`MKCHAD_CE_CONSUMER` gate. Main, adapter, retirement and resolver SHA-256 identities
are recorded in `fresh-ce-u7-ref-consumer-hashes` (main
`289aca4d0a69552882ed33bffc90a44c1fc829ffcf74140a684eaaae4a83b5c1`).
Coordinator `ce-u7-authoritative-consumer` passes 59 cases, including real native
prepare/dispatch/observe/owned-scratch-cleanup/retire, missing-domain refusal and
unsafe shared-checkout fallback refusal. `ce-u7-authoritative-subsystem` passes
252 cases across 16 files. Core/Plugin typechecks and exact-path lint pass
(`ce-u7-authoritative-core-types`, `ce-u7-authoritative-plugin-types`,
`ce-u7-authoritative-lint`). Dedicated-projector source reordering first failed
for both APIs (`ce-u7-projector-correspondence-red`), then passed after preserving
captured correspondence, including ten repetitions. This is isolated source-host
consumer evidence, not compiled-distribution qualification.

An intermediate incorrect nested-progress repetition exceeded its outer shell
timeout and has no final supervisor receipt (`fresh-ce-u7-ref-progress-repeat`).
Its failed assertions and incomplete teardown evidence are excluded, not treated
as passes or exact closure proof. Corrected progress-policy repetitions and all
coordinator commands above have complete receipts. No live service was touched.

### CE midpoint review follow-up

The U1–U7 source review completed ten lenses with four independently validated
P2/P3 findings; no P0/P1 finding was reported. Cross-model corroboration was
unavailable under the documented OpenCode host-attestation boundary. The review
artifacts are task-local under `ce-code-review/ce-foundations-20261207`; remaining
plan units were outside its implementation-completeness claim.

Finding #1 is corrected: inherited native resource ownership now covers
coordinator lifecycle hooks and descendant-report delivery as well as the drain.
A cancelled tracked root retains the descendant's durable completion notice but
does not automatically restart; new direct user input still runs normally.
`fresh-ce-review-root-cancel-red-ordered` first exposed the consumed notice after
an unwanted restart. Both descendant modes passed ten repetitions, and
`ce-review-root-authoritative` passes 125 affected cases across nine files; Core
typecheck also passes (`fresh-ce-review-root-types-final`).

Finding #2 is corrected: inherited daemon creation reserves its resource gate
before dispatch. An ambiguous create response or interruption cannot grant
scratch settlement; successful creation binds the exact command closure, while
known pre-dispatch unavailability preserves ordinary spawned fallback. All six
real-owner ambiguity regressions failed before the fix
(`fresh-ce-review-daemon-owner-scratch-red`). The corrected focused group passes
ten repetitions, and `ce-review-daemon-authoritative` passes 226 affected cases
with six existing skips across eight files. Core typecheck and exact-path lint
pass (`fresh-ce-review-daemon-types-final`, `fresh-ce-review-daemon-lint`). This
does not claim recovery or installed-daemon qualification for ambiguous commands.
Finding #3 is corrected in the scratch and child-permission guides: optional U7
public operations and truthful flags are documented without implying compiled
installed-distribution qualification. Exact implementation/link review and
whitespace checks pass; this documentation-only correction needs no runtime test.
Finding #4 is corrected: the public host delegates binding validation/detachment
to the native tracking owner once. Supported behavior is unchanged. The expanded
52-case refusal matrix was characterized before removing the redundant decode
and passes ten repetitions; `ce-review-binding-authoritative` passes 156 cases
including the exact CE consumer. Core/Plugin typechecks and exact-path lint pass
(`fresh-ce-review-binding-core-types`, `fresh-ce-review-binding-plugin-types`,
`fresh-ce-review-binding-lint-config`). All four actionable midpoint findings are
locally corrected; advisory test gaps and final integrated qualification remain
separate, not silently counted as complete.

### Exact-target editor relay

U8 restores the released stable `/api/mkchad/editor/*` relay through current
Schema/Protocol/Server composition and generated Effect/Promise clients. Explicit
client/tab/generation/launch identity addresses one mounted surface; registration
replacement, disconnect, placement changes and response loss never broadcast or
implicitly submit. Claims consume at most one action once; receipts distinguish
admission, execution, completion and uncertainty. The server does not implement UI
actions. See [editor targeting contracts](editor-targeting.md); native TUI/CLI
consumption remains U9 work.

`fresh-ce-u8-characterize` passed eight native cases before changes, and
`fresh-ce-u8-http-red` then observed 404 for the missing registration endpoint.
Coordinator verification `ce-u8-authoritative-http` passes 20 authenticated HTTP
cases across five files; `ce-u8-authoritative-client` passes 54 cases. All 11
editor HTTP cases pass ten repetitions (`fresh-ce-u8-repeat`). Schema/Protocol
contract suites pass 24/14 cases; affected package typechecks and exact-path lint
pass. Client generation ran twice with stable content and again under coordinator
receipt `ce-u8-authoritative-generate`; generated native command/prompt skill
references also synchronize already-implemented request identity fields.
The initial generated check only reported intentional uncommitted client changes;
the canonical staged check passes (`ce-u8-authoritative-generated`). No generated
file was hand-edited. This is source relay coverage, not mounted UI or installed
candidate qualification.

### Mounted TUI targeting and child placement

U9 connects explicit `--editor-launch` pairing to actual keyed TUI Session,
composer, permission and Form lifetimes. Pairing requires an explicit server and
existing Session. Append edits only; explicit submission observes native admission;
reachable native commands report dispatch, not asynchronous completion. Surface
replacement, Session move, expiry and response loss revoke the captured generation
without replay. Delayed composer preparation rechecks the private target fence
immediately before admission. No generic experiment infrastructure was changed.

Trusted child bindings now carry selected native directory, typed files/agents
and independent environment overlays. New children inherit the effective parent
snapshot; continuations overlay their own snapshot and must already match the
selected directory. Parent cwd cannot redirect reference materialization. Scratch
keys remain separately scoped and restore the persistent overlay baseline.

Native Core/TUI baselines passed before edits (`fresh-ce-u9-core-characterize`,
`fresh-ce-u9-tui-characterize`); retained placement fields and mounted registration
first failed in `fresh-ce-u9-placement-red` and `fresh-ce-u9-tui-red`. A continuing
scratch regression exposed overwritten temporary keys before ordering correction;
the delayed-admission negative control fails when its final fence is removed.
Coordinator `ce-u9-authoritative-core` passes 239 cases with the exact installed CE
source consumer; `ce-u9-authoritative-tui` passes all four renderer/native-neighbor
cases ten times; `ce-u9-authoritative-cli` passes four cases. Nine placement cases
also pass ten repetitions. Core/TUI/CLI/Plugin typechecks and focused lint pass;
command receipts are indexed in the task-local `u9-command-index-final.json`.
No public HTTP change or regeneration was needed. Installed/compiled TUI behavior
and broader controls remain unqualified pending later units.

### Scoped admission and aggregate inspection

U10 restores stable authenticated `session.inspect` with browser-safe generated
clients. Durable placement, message/inbox counts and background identities share
one transaction; native Job/Shell/interaction/Location observations are separate,
nonblocking and privacy-safe. Unknown or unclosed work cannot establish idle.
Most-specific known roots determine directory classification. See
[scoped-control contracts](scoped-controls.md).

Native admission owners now share short per-database process-local claims and
exact Session/Location fences, including inbound placement. Earlier claimed nested
work may finish; new overlapping prompt/command/child/Form/permission/Shell/move/
create/fork/import work refuses before its effects. Claims never span model or
resource-completion waits. All exits restore admission. Native report outboxes
survive refusal; this is cooperative ordering, not a new authorization policy or
clustered ownership. No U11–U13 mutation endpoint is exposed prematurely.

The native baseline passed 202 cases before changes. Real overlap and HTTP reds
are `fresh-ce-u10-overlap-red` and `fresh-ce-u10-inspect-red`; the earlier missing
interface assertion is not behavior proof. Expanded coverage exposed duplicate/
stopped-owner registration and premature independent Shell idleness before fixes.
Coordinator `ce-u10-authoritative-core` passes 663 cases with six existing skips
across 27 files; `ce-u10-authoritative-http` passes 33 cases across ten files and
`ce-u10-authoritative-ce` passes 120 exact-consumer/lifetime/placement cases.
All 15 scoped cases pass ten repetitions; the two registration regressions also
pass ten repetitions. Affected package typechecks and exact-path lint pass.
Generated client content is stable and the final staged check passes
(`ce-u10-authoritative-generated`). Task-local `u10-handoff.json` and `u10-command-index-final.json`
retain the bounded scope and all 71 worker receipts, including setup failures.
Full-root and installed candidate qualification remain reserved for closeout.

The U8–U10 simplification pass applied three behavior-preserving changes: one
reuse correction (resolve inbound move paths once), one quality correction
(explicit classification precedence) and one efficiency correction (Set-based
background notification reconciliation). Five suggestions were not applied:
exact-target comparison and sequential discovery retain their current ordering,
while registry indexing, coordinator join and composer recovery rewrites were
not worth their larger state/lifetime churn. All 90 affected cases, Core
typecheck and focused lint pass (`ce-u8-u10-simplify-tests`,
`ce-u8-u10-simplify-types`, `ce-u8-u10-simplify-lint`). Full-root verification
remains reserved for integrated closeout.

### Quiescent selected-Session context reload

U11 restores stable `session.reloadContext`: exact Session admission is fenced,
owned execution/descendant Job/Shell resources and interactions settle within the
released five-second quiescence bound, then one replayable instruction-reset fact
clears only that baseline. History, sibling state, metadata, permissions and
Location remain unchanged. Reload performs no instruction discovery/provider
request; the next explicit execution establishes a fresh baseline. Completion is
returned only after admission restoration. Pre-reset failure/timeout preserves the
baseline; postcommit response loss is uncertain, never an automatic mutation retry.

The baseline passed 85 native cases before edits. The real Job-finalizer red
(`fresh-ce-u11-owner-red`) exposed premature reset in the initial composition;
the missing-module setup failure is not behavior evidence. All 21 reload cases
pass ten repetitions (`fresh-ce-u11-repeat`). Coordinator
`ce-u11-authoritative-core` passes 629 cases with six existing skips across 13
files; `ce-u11-authoritative-http` passes 17 cases. The HTTP run emits the native
listener-count warning also seen by the worker; teardown receipts are complete,
but the warning is not a resolved leak diagnosis. Schema/Protocol/Client suites,
affected package typechecks and focused lint pass. Native reset event inventories
and generated clients are synchronized; the staged generated check passes
(`ce-u11-authoritative-generated`). Directory/Location controls and installed qualification remain
separate, pending units.

### Confirmed same-project directory changes

U12 restores stable `session.changeDirectory` separately from native queued/steered
movement. Explicit expected source, existing destination and released Git/origin
preconditions are checked under source/destination admission fences. One native
move fact atomically commits registration, placement and selected baseline reset;
live predecessor validation is transactional and not replayed. Marked repository
identity retains priority over markerless registration. No worktree, Project,
provider request or instruction discovery is created by the control.

Native baseline characterization passed 47 cases; the released HTTP route first
returned 404 (`fresh-ce-u12-http-red`). Expanded coverage caught markerless-primary
eligibility and, during coordinator review, incompatible cached Shell owners whose
visible exit hid held/failed finalizers. The latter two cases incorrectly completed
before the exact owner-wide activity guard (`fresh-ce-u12-cache-owner-red`). Empty
compatible caches retain native behavior; no unrelated work is cancelled.

All 40 directory cases pass ten repetitions (`fresh-ce-u12-cache-repeat`). Final
coordinator Core verification covers the directory/admission/reload/move/Project/
Bus/native-neighbor chain (`ce-u12-authoritative-final-core`); the authenticated
HTTP group passes 18 cases (`ce-u12-authoritative-http`). Affected package types,
Schema/Protocol/Client contracts, focused lint and whitespace checks pass. The
Protocol/OpenAPI and native API-skill artifacts were additionally regenerated by
the coordinator (`ce-u12-authoritative-protocol-generate`); final staged client
generation passes (`ce-u12-authoritative-generated`). All 43 initial worker receipts and their
failure dispositions are indexed in task-local `u12-commands.md`; cache follow-up
receipts remain separate. Lost postcommit event/HTTP responses reconcile by exact
Session read, never automatic retry. Location reload and installed qualification
remain pending.

### Guarded exact-Location reload

U13 restores stable `location.reloadSelected` at the current default/private
service-map owner. It refuses stale context, resident activity, pending inputs,
interactions and unknown/failed resource observations before disposal. Exact
routing is reserved and borrowed old Scopes are pinned, actually closed and joined
before replacement construction. Other Locations, history, baselines and durable
placement stay intact. Construction readiness does not wait for asynchronous
plugins. Independent global Forms are fenced only for Location reload; lightweight
unlocated Form consumers retain their native behavior.

The service-owned transition retains admission/routing after caller disconnect or
an uncertain response until terminal closure/construction. The released total
observation bound is **ten seconds including admission**. The initial worker
packet incorrectly requested five; coordinator source comparison corrected that
before commit. Three strengthened held-closure/build cases first failed on early
uncertainty (`ce-u13-released-bound-red`), then all 27 lifecycle cases passed ten
repetitions (`ce-u13-authoritative-repeat`). The initial native closure red showed
ordinary invalidation returned before either borrowed Scope closed; the missing
HTTP route separately returned 404. See task-local `u13-handoff.md` for all 53
worker receipts and honest intermediate failure dispositions.

Coordinator `ce-u13-authoritative-core` passes 498 cases with six existing skips
across 13 actual files; an unmatched guessed inspect-test path is not counted.
`ce-u13-authoritative-http` passes 30 cases across four files. Affected package
types, Schema/Protocol/Client contracts, focused lint and whitespace pass. Protocol,
OpenAPI, native API references and clients were regenerated again after correcting
the documented deadline. The staged client check passes
(`ce-u13-authoritative-generated`). This replaces Location Scopes only, never an app/server/daemon process.
Shared Client/UI reconciliation and compiled/installed qualification remain pending.

The U11–U13 simplification pass found no reuse issue and applied one efficiency
guard: ordinary Job closure skips ancestry pruning when no ancestry exists.
Two suggestions were not applied: Bus positional-hook restructuring did not
justify retouching publication ordering, and registered-root SQL narrowing needed
platform containment/tie-equivalence evidence beyond this pass. All 88 affected
cases, Core typecheck and focused lint pass (`ce-u11-u13-simplify-tests`,
`ce-u11-u13-simplify-types`, `ce-u11-u13-simplify-lint`). No authorization,
validation, failure-retention or exact closure check was removed.

### Shared Client control reconciliation

U14 adds exact observational Client repair for original Session metadata, activity,
inbox, interactions and native adjoining transcript history. Live changes cannot
be overwritten by older repair reads; deletion/reuse, API replacement and disposal
revoke stale publication. Loaded adjoining pages, cursors, visible message identity
and siblings are retained. A TUI lifetime adapter shares these outcomes and refreshes
the captured/authoritative Location without a second cache protocol. Successful
reads do not reconstruct lost mutation receipts; mounted controls remain later work.

The additional 2.0 `1241eb8bf2` pending-interaction race fix is adapted at the newer
Client owner: read-scoped journals retain live permission/Form admissions and
settlements, including canonical-location global Forms and successful local replies.
The initial snapshot race assertions failed before production edits; later red
cases exposed lost live transcript input and stale deletion/404 publication. The
32 added Client cases and 12 TUI adapter cases drive actual generated APIs/events
and Solid stores; setup/typing failures are separately recorded in task-local
`u14-handoff.md` with all 31 receipts.

Coordinator `ce-u14-authoritative-client` passes 152 cases across nine files;
`ce-u14-authoritative-tui` passes 53 cases across five files. All 84 data cases and
53 TUI/neighbor cases pass ten repetitions, with final adapter repetitions and
Client/TUI typechecks, focused lint and whitespace also passing. No public HTTP or
generated contract changed. Parent-only descendant hydration, mounted web/TUI
controls, separate inactivity-retention cases and installed qualification remain
pending, not implied by these read-race fixes.

### Historical web-control prerequisite stop

U15 stopped before App source/test edits at the mandatory pre-edit strobe gate.
The installed strobe 0.44.1 entrypoint and local Bun/Chromium are available, but
fresh isolated roots have no trace processor v59.1 or calibration. Its status
reports `valid: false`, approximately 13% background CPU load and no X11 display
or native presentation observation; page GPU suitability is unverified. Read-only
preflight receipts are `fresh-ce-u15-strobe-prereq`,
`fresh-ce-u15-strobe-capabilities` and `fresh-ce-u15-strobe-validity`. No benchmark,
automatic prerequisite download, calibration, host-policy change, App/server
restart or substitute performance claim was made.

The operator subsequently waived strobe, prerequisite downloads, calibration and
benchmarking, directing verification toward our specific changes and immediate
integrations. This supersedes the prerequisite blocker, not the recorded failed
preflight or the distinction between correctness and performance evidence. The
stop preceded web implementation; its nested-request and U15 limitations are
superseded by the evidence below. No performance claim is made. The unrelated
release workflow remains untouched and untracked.

### Web selected controls

U15 restores inspection, observational resync and human-confirmed context,
directory and exact-Location controls in the existing desktop/narrow Location
menus. One pure machine owns target, attempt, native outcomes and uncertainty;
the lifetime-bound driver uses existing generated APIs and shared Client repair.
Double activation cannot dispatch twice. Closing or switching removes feedback,
not a dispatched native operation; bounded late settlement repairs only the
original cache. API replacement prevents repairs crossing API owners. Directory
placement observed after response loss is not a recovered mutation receipt.
Keyboard dismissal restores the opener without moving loaded history. See
[web-control behavior](scoped-controls.md#web-selected-controls).

The interrupted attempt left partial source and failed checks, not an accepted
completion report. Its exact command receipts had settled with child teardown
before serial recovery. Recovery preserved that work and strengthened existing
tests: `u15r-outcomes-red`, `u15r-late-repair-red` and `u15r-placement-red` exposed
lost native outcome distinctions, premature original-cache repair and stale
placement feedback before their corrections. Earlier missing-module, stale-build
and fixture-readiness failures are not counted as behavioral reds. Full evidence
and command dispositions are task-local in `u15-recovery-handoff.md`.

Coordinator `ce-u15-authoritative-unit` passes 19 pure transition cases;
`ce-u15-authoritative-browser` passes the integrated control journey, two modified
nested question/permission keepers and two immediate header/reply neighbors, with
no retries. Parent-only nested descendant hydration uses the unchanged upstream
request-tree owner and replies to the exact descendant. Desktop and narrow forced
RTL screenshots were inspected; they are not physical Android evidence. The
browser mocks HTTP responses and does not requalify native mutation behavior.
App typecheck and task-scoped GUI lint pass (`ce-u15-authoritative-types`,
`ce-u15-authoritative-lint`); the isolated fixture build also passed during recovery.

`typecheck:e2e` remains failing with 214 diagnostic lines outside the U15 additions,
matching the earlier partial-work receipt after removing its five U15 errors. This
comparison is not a pristine-HEAD baseline or a passing e2e typecheck. Unrelated
typing/configuration cleanup was not attempted. Strobe remains explicitly waived;
no full upstream suite or repeated neighboring suite was run. No public API changed,
so client regeneration was unnecessary. U16–U20, final integrated qualification,
physical Android and compiled x64/ARM64 installed evidence remain incomplete.

### Shared child presentation and selected TUI controls

U16 adds one browser-safe Client projection for native delegation aliases and CE
producer child facts. Web/TUI cards and App background tasks reuse their native
owners; absent or malformed CE identity never invents a navigation target from
request arguments, titles or answer text. Live native activity/outcomes determine
visible status, not a retained background `running` marker. Labels and completed
cards are display facts, never serving or resource-settlement receipts.

The TUI command palette now offers human-confirmed selected controls through the
existing reconciliation adapter; `session.mkchad.controls` is configurable and
unbound by default. Native outcome distinctions, observation bounds and original
target repair are preserved without mutation retry. Integration exposed unstable
media API wrappers in the TUI data context: each accessor call changed identity,
so U14's ownership fence rejected that same client's reads. Memoizing the wrapper
until its underlying API changes restores mounted reads without changing media
semantics. Late original-cache repair now starts after selection changes but
cannot route or publish feedback to a new target.

The alias behavior first failed in `u16-child-red`; controlled native-dispatch,
background-filter and late-repair guard removals failed in `u16-card-negative`,
`u16-background-negative` and `u16-late-repair-negative`, then were restored before
green verification. Fixture, typing and loader failures are separately classified
in task-local `u16-handoff.md`, which indexes all 47 worker command receipts.

Coordinator `ce-u16-authoritative-client`, `-tui`, `-background`, `-projection` and
`-components` pass 92 distinct focused cases: 26 additions and 66 retained immediate
neighbors. The real TUI keeper hydrates and answers a running grandchild's question
and permission with only its parent selected, using unchanged upstream family/
request owners. The existing notice component suite proves native/CE card wiring,
visible outcomes, retained older history and focused-card identity; its screenshots
were inspected. This is not a touch/whole-app virtualization or installed claim.
All five affected package typechecks and scoped GUI/non-GUI lint pass under the
corresponding `ce-u16-authoritative-*` receipts; child teardown is complete.
No public HTTP contract changed. Strobe remains waived; U17–U20, physical Android,
separate inactivity-retention cases and compiled/installed qualification remain open.

### CE child touch navigation qualification

U17's current native link plus U16 already accepts genuine emulated touch input on
the CE role/instance label. No activation defect was reproduced and no production
gesture or navigation rewrite was made. One case extends the existing child
navigation keeper: native CDP cancellation and drag do not navigate; a real tap
opens the observed child rather than a different requested continuation, adds
exactly one history entry and Back retains the parent content. Two unchanged
mouse/keyboard navigation neighbors retain their existing contracts.

The initial strict Back-position assertion failed even through ordinary native
subagent cards (final CE resting-release observation: 854 to 919 pixels). The
operator explicitly chose **preserve upstream Back behavior** rather than extend
the port with general scroll restoration. The final keeper therefore asserts
retained exact parent content, not arbitrary pixel restoration. Earlier failed
position probes remain recorded, not relabeled as passes. Physical touch text
selection was not qualified by exploratory desktop long-press/selection probes.

Coordinator `ce-u17-authoritative-browser` passes all three cases without retries;
App typecheck and scoped GUI lint pass (`ce-u17-authoritative-types`,
`ce-u17-authoritative-lint`). The environment attachment confirms Chromium
151.0.7922.71, one touch point, coarse pointer, hover none and
`isSecureContext=false` at the synthetic HTTP origin. This is desktop Chromium
touch emulation, not Android Chrome. The task-isolated availability check found
neither adb nor an emulator; no provisioning or user-device access was attempted.
Physical Android and touch-selection qualification remain open. Task-local
`u17-handoff.md` retains the failed probes and command index; the final coordinator
receipts supersede its failing-source status only for the operator-approved scope.
No public API changed; strobe remains waived and U18–U20 remain unfinished.

The U15–U17 simplification pass found no reuse issue and applied one efficiency
guard: ordinary subagent cards and CE cards without child identity no longer scan
the Session list for unused outcome presentation. The quality suggestion to
extract the small status-precedence expression was not applied; it did not justify
additional helper/type churn. Two owning component cases, session-ui typecheck
and scoped GUI lint pass (`ce-u15-u17-simplify-components`, `-types`, `-lint`).
Validation, native status precedence, focus and navigation semantics are unchanged.

### Bun migration and history preservation

U18 adapts only the missing managed V1 preservation branches at the actual Bun
importer. Recorded routed/subtask history, incomplete compaction requests, captured
attachments and source identities remain history, never newly admitted work.
Completed compaction keeps native recent text beside source metadata. Representable
message-level revert/snapshot state and equivalent ordered permission rules are
preserved, including the additional `039f9671e6` empty-diff and literal retired-tool
denial fixes. Unsupported required source history refuses its Session transaction
without replacing the last valid projection. Released scoped-file coordinate and
partial-run refusal boundaries are unchanged; no new security policy was added.
See [format ownership, retry and evidence limits](history-compatibility.md).

The native SQLite adapter, journaled schema migrations, locking, auxiliary import,
directory attribution and current/previous-V2 upgrade owners remain intact. The
selected Effect SQLite driver already retains the native busy timeout/WAL retry;
restoring the old custom adapter was unnecessary. Completed stores do not reimport,
and no transcript replay reconstructs CE ownership. No public API or generated
client changed.

`u18-preservation-red` exposed lost revert state and lossy malformed-source import
before production edits; strengthened coverage also caught an existing target
masking raw source revert. Task-local `u18-handoff.md` and `u18-command-index.json`
separate these behavioral reds from fixture/typing failures and index 35 commands.
Coordinator `ce-u18-authoritative-core`, `-transactions` and `-http` pass 59 distinct
focused cases: 47 importer, eight native transaction/migration neighbors, two new
HTTP/history/compaction/reopen integrations and two existing HTTP/history keepers.
Core/Server typechecks and exact-path oxlint/Effect rules also pass under the
corresponding `ce-u18-authoritative-*` receipts, with complete child teardown.

Fixtures execute current implementations of the exact historical migration-prefix
cutoffs; they are synthetic schema-lineage examples, not byte-identical historical
databases. Interruption is controlled fiber/transaction interruption, not power-loss
qualification. Offline compaction runs the native service, not a real-provider/full
runner journey. Compiled/installed migration, architecture/platform qualification,
physical Android/touch selection and U19–U20 remain open; no live data was accessed.

### Release packaging integration

The operator explicitly approved adapting and locally committing the pre-existing
untracked release workflow for U19. Its original bytes were backed up task-locally
at `u19/original/mkchad-release.yml` (SHA-256
`e6614f0e7dd6da36b6699a22758f61a3ca60de84e60c9c61b7624ae2d0e638ba`).
Validation and publication policy remain byte-identical: protected branch/tag
binding, rehearsal exclusion, approval, immutable-release and no-overwrite gates
were not relaxed. No remote workflow or release operation was performed.

Build/package steps now use `packages/cli`, explicit matrix targets and dedicated
runner-local build/startup roots. Pack consumes `cli-*` outputs, offline smoke
expects `opencode v<version>`, and expected nonzero managed upgrade refusal no
longer aborts the shell before its diagnostic check. Existing build/packager owners
already supply target/web/provenance/no-overwrite contracts and remain unchanged.
See [packaging and qualification boundaries](release-qualification.md).

Coordinator `ce-u19-authoritative-package` passes 49 focused package/provenance/
updater/archive cases, with one installed-candidate opt-in explicitly skipped.
`ce-u19-authoritative-workflow` parses actual YAML and passes nine local dry result
checks, including actual pack/offline-install/smoke shell with a tiny compiled
fixture, expected failure branches and argument routing for both targets. This is
not an OpenCode executable or embedded-web qualification. CLI typecheck, scoped
lint and formatting pass (`ce-u19-authoritative-types`, `-lint`, `-format`). The
original hash and unchanged policy bytes were independently checked. Task-local
`u19-handoff.md` indexes earlier path/version/refusal-shell failures and 17 receipts.

No real application compile/install ran: pinned ripgrep payloads are absent for
both targets and ARM64 PTY is unavailable locally. No prerequisite download or
skip-helper bypass was attempted. U20 must distinguish these build prerequisites
and unrun installed/device/architecture gates from passing source/dry evidence;
no release suffix, deployment policy or full-parity claim is selected here.

### Remaining additional-input source qualification

The bounded U20 source follow-up characterizes `424542f7c7` at the existing OpenAI
catalog test: newer model context/input/output limits remain catalog-owned. The
newer upstream provider has no blanket capacity override, so no provider behavior,
eligibility, authentication or compaction policy was changed.

For `470a74c535`, active-drain and running-Job retention alone missed global Forms
and idle ancestors in other Locations. Two owning TestClock regressions failed
before the current activity observer was adapted. Sweeps now retain pending
native Form/permission owners and their cached durable Session ancestors, refreshing
the post-answer inactivity window without booting absent graphs or reinstating the
old execution-cancelling sweeper. Located interaction events also touch the cached
owner. Explicit interruption/shutdown and existing configuration remain unchanged.

Coordinator `ce-u20-authoritative-source` passes 27 focused cases, including the
two additions and directly affected existing retention/Form/catalog owners; 40
unselected cases are not counted. Core typecheck and scoped oxlint/Effect rules
pass (`ce-u20-authoritative-types`, `-lint`). Two untouched provider-test AST
diagnostics were separately confirmed against HEAD and left outside this change.
The existing tracked TestClock warning is not claimed as diagnosed. Task-local
`u20-source-handoff.md` indexes all source receipts, failed exploratory probes and
the eight-group release-delta correspondence. No further missing retained runtime
source group was identified by that bounded correspondence; it is not independent
final review or installed qualification. U20 remains incomplete.

### Compiled x64 qualification and final review checkpoint

With explicit operator approval the builder retrieved its pinned x64 ripgrep
payload into task-local storage. One real compiled-Bun candidate was built from
clean `afbe09f5d2e38445b1b9654245f2be61124ec7f2`, tree
`c6f4e5ef87a5f4c9d52d673796511d741c4a5cea`, then packaged and installed offline.
Binary SHA-256 is `66512504c751d2b3d1993e60816533b59719fdff64702cffdf6804ce4c55ff5ec`;
tarball SHA-256 is `0f507d6cafb3dd77d16da9a6c9d7d10ff0fe713883b96e130697ad057d8672a7`.
The local fixture version is not a selected release. Artifact/helper/web details
and capability limits are in [release qualification](release-qualification.md).

Coordinator `ce-u20-authoritative-installed`, `-integrated`, `-history` and
`-compaction` rerun actual installed updater refusal, authenticated serving and
matching embedded bytes, exact installed CE lifecycle/scratch cleanup/retirement,
paired TUI/editor, scoped controls, Bun synthetic import/reopen and offline
compaction. All pass with task child teardown. These are bounded journeys, not
every lifecycle/failure matrix. Abrupt process death was not exercised.
The root check, full-port changed GUI lint and generated stability also pass
(`ce-u20-root-check`, `ce-u20-gui-lint`, `ce-u20-generated-stability`).

Twelve final review lenses completed without tests or project writes; cross-model
adversarial review could not start because host attestation was unknown, so its
local fallback ran. The separate validator confirmed ten P2 findings: nested
scratch baseline precedence, released admission error/placement contracts, Code
Mode input provenance, five stale-read/original-cache repair cases and portable
CLI fixture roots. No P0/P1 was reported. Full hydrated findings and the single
validator batch are task-local in `ce-code-review/final-afbe09/review.json`.
These findings are **not fixed at this checkpoint**. The caller will address them
with focused regressions; subsequent runtime edits require a new candidate, not
relabeling this artifact as final. U20 and full parity remain incomplete; ARM64,
physical Android/touch selection and owned process-death recovery remain open.

Review follow-up #1 restores explicit new-child temporary-key baseline precedence
under an ancestor scratch lease, including empty values and persistent aliases of
the child's scratch directory. The two owning regressions fail before the fix;
29 scratch/placement cases pass in coordinator `ce-review-scratch`. Core typecheck,
scoped lint/Effect rules and formatting pass in `review-scratch-*` receipts. No
closure policy or consumer ownership changed. The old installed artifact predates
this runtime correction; its evidence is not transferred to the new source.

Review follow-up #2/#8/#9 restores the released HTTP400
`InvalidRequestError(kind=control_in_progress)` while genuine durable identity
conflicts remain 409. Code Mode's host-owned in-process router now supplies internal
input provenance without trusting request JSON/headers; external authenticated
user input remains direct. Optional `Session.ExpectedPlacement` again travels
through Schema, Protocol, generated clients and captured editor prompt/command/
synthetic/Shell paths. Fresh placement checks bracket preparation and final
admission/dispatch, while native durable-ID retries retain first admission.
Owning HTTP, delayed-preparation and mounted-editor assertions fail before their
corrections. Coordinator `ce-review-admission-core`, `-http`, `-tui` pass 64 cases;
worker direct schema/protocol/client neighbors bring the unit to 137 distinct
cases. Six affected typechecks and exact-path lint/Effect rules pass. Canonical
generation twice produces identical bytes; its precommit stability check reports
the expected uncommitted output diff, not a green receipt. The postcommit check
must establish clean generated stability. Full commands and limitations are in
task-local `review-admission-handoff.md`. No authorization policy expanded.

Review follow-up #3/#5/#6/#7/#10 fixes ordered exact-target repair: mutation-loss/
timeout observations require their own post-attempt read; final transcript
publication reapplies removal fences after awaited older-message reads and merges
their newer live tool state; inbox reads replay ordered revert removals without
dropping later admissions. TUI original Location catalogs refresh after selection/
adapter cleanup on the same API owner, while stale routing/feedback remains fenced.
Five new owning regressions and strengthened existing cases expose the defects
before correction. Coordinator `ce-review-client`, `-web`, `-tui` pass 148 distinct
cases. Client/App/TUI Bun and pinned TypeScript checks, scoped lint and whitespace
checks pass in `review-client-*` receipts. No new public HTTP contract or mutation
retry was introduced. The admission follow-up's postcommit generated check now
passes (`ce-review-admission-generated`). Task-local `review-client-handoff.md`
retains setup failures separately from behavioral evidence. CLI-root finding #4
is still open at this checkpoint; installed evidence still awaits rebuild.

Review follow-up #4 removes historical machine-path fallbacks from CLI
qualification tests. Explicit `MKCHAD_FIXTURE_TEST_ROOT` now gates task-bound
fixture/updater checks; installed opt-ins additionally require explicit accessible
artifacts/tool selectors and full build identities. Portable checks remain active;
the fixture allowlist and runtime are unchanged. Coordinator
`ce-review-fixture-default` passes 45 with 21 truthful skips; explicit-root
`ce-review-fixture-explicit` passes 64 with two installed opt-ins skipped. Counts
are overlapping, not additive. CLI typecheck, scoped lint and formatting pass in
`review-fixture-*` receipts; task-local `review-fixture-handoff.md` records the
unavailable-parent baseline and configuration probes. All ten validated final
review findings now have source corrections and focused evidence. Final root
gates, correction review and a rebuilt installed candidate remain unfinished;
no platform/device/crash gate is silently waived by these corrections.

The final native/history/review-fix simplification pass applied one computation
guard: managed Bun migration no longer scans all messages for an upstream-only
parent-subtask suppression branch. Existing 47 importer cases, Core typecheck and
scoped lint/Effect/format checks pass (`ce-final-simplify-migration`,
`ce-final-core-types`, `ce-final-simplify-checks`). The tiny record-guard reuse
suggestion was declined as unnecessary import churn; no quality rewrite was
identified. Preservation, validation and error semantics are unchanged.

### Corrected candidate coordinator closeout

The corrected artifact was compiled once from clean `3fd2dbb8fe66cc769f231f196928fe56918a0c4a`
with the same pinned Bun/toolchain and cached x64 helper. Binary SHA-256:
`1ef406a98bfd6bcc6243ac5935e836c64349afee1d2cef27a36e90acba0013ae`;
tarball SHA-256:
`ef99b2026404c626137c3d380ff99f5e687d3a34ead347d20b6dcf393744cc4b`.
It supersedes the afbe09 artifact for corrected-source evidence; historical
artifacts and failed probes remain retained. Task-local `final-x64-handoff.md`
records paths, tool/helper/consumer/asset hashes and 13 successful worker receipts.

Coordinator `host-final-x64-integrated`, `-history`, `-compaction`, `-recovery` and
`-installed` all pass. These exercise actual CE 3.20.0 prepare/dispatch/observed
native child Shell/scratch cleanup/retirement, authenticated matching HTML plus
91 assets, real paired TUI/editor, scoped controls and stale expected-placement
refusal, two synthetic Bun migration lineages, configured automatic compaction,
manual compact/reopen/continue and actual offline install/updater refusal.
The root-Session recovery journey SIGKILLs only a newly launched retained child
handle after durable claim/delivery, proves exit, explicitly starts its successor
against the same synthetic DB and observes automatic recovery without resubmission.
This is not power-loss, child/Job crash-matrix or exactly-once external-effect proof.
Synthetic `serve --service` is used only to activate existing boot recovery; there
is no service discovery/replacement or live registration. All host receipts prove
owned-child teardown.

Final `host-final-root-check`, `host-final-gui-lint` and `host-final-generated`
pass. Root lint retains unrelated baseline warnings; no claim of zero repository
diagnostics is made. The full-port changed-GUI gate reports zero problems. A fresh
fixture-enabled App build passes (`host-final-ui-build`), followed by seven
plain-HTTP control/request/navigation keepers. An eighth unchanged clipboard/header
neighbor failed on that deliberately non-secure origin because Clipboard API is
absent; only that case was rerun on its intended loopback origin and passes
(`host-final-header-loopback`). The seven passes were not repeated or relabeled;
`host-final-ui-keepers` honestly remains an exit-1 receipt. These are eight distinct
browser cases, not physical-device or installed mounted-web proof.

The earlier 214 out-of-scope e2e typecheck diagnostics remain separately recorded;
they are not fixed or represented as a passing e2e typecheck. The corrective diff
was inspected by the coordinator and verified at its owning tests; the original
twelve-lens review and independent finding validation are not misrepresented as
a second whole-branch review. Full-parent/child recovery/failure matrices,
Windows/macOS, native ARM64, physical Android/touch selection and real-provider
identity/capacity are not inferred from x64/source evidence. Only native ARM64 and
the required physical touch qualification remain unavailable mandatory parity
gates; no broader upstream assurance or new security requirement was added.
U20 stays evidence-limited, not fully complete. Remote shipping and production
adoption remain unauthorized.

### Additional 2.0 patch input

The operator extended the port input to the newer `mkchad-v1-2` history through
`f3446f99bdf775a3205dc0bc0c83885d623e9087`. The original released pin remains the
baseline; these are additional retained contracts, not changes to the security
stance or permission for deployment. Exact release-scoped comparison found:

| Commit | Contract | Current disposition / remaining verification |
|---|---|---|
| `039f9671e6` | Empty legacy revert diff and literal retired-tool denial preservation | U18 ports and qualifies both at the managed Bun importer, retaining raw-source checks, literal denial ordering and unsupported-state refusal. Installed migration remains unqualified. |
| `424542f7c7` | Newer ChatGPT models retain catalog context/input capacity | Upstream 2.4.5's OpenAI transform has no blanket override. The U20 source follow-up strengthens the existing catalog characterization for newer models while leaving implementation and eligibility unchanged; actual provider capacity is not measured. |
| `1241eb8bf2` | Live pending interactions survive older read snapshots; parent-only clients hydrate descendant requests | U14 adapts snapshot-race protection, including global Forms, with native history retained. U15/U16 qualify parent-only nested question/permission hydration and exact replies using unchanged upstream web/TUI request-tree owners. |
| `470a74c535` | Human-input waits survive inactivity sweeps, including cross-Location ancestor retention | U3 proves tracked question/permission waits. The U20 source follow-up ports and verifies missing global-Form and cached cross-Location ancestor retention at the current activity owner, preserving subsequent inactivity grace and native shutdown semantics. Installed retention remains unqualified. |

`f3446f99bd` merges the stop-recovery change and documents the combined release;
its release suffix/publication is not adopted for the candidate.

### Historical abandoned adaptation

The attempted large CE patch encountered substantial changes in native background
subagents, Job recovery, Shell daemon ownership and inbox services. Its unverified
adaptation was saved outside the repository as a task-local patch and removed
from the working source. Its retained runtime contracts were subsequently adapted
in the smaller committed units documented above; the abandoned patch is not an
implementation input to restore. Current source, focused evidence and explicit
additional-input dispositions supersede that historical source-work stop.
Independent final review and compiled/installed/device qualification remain
separate unfinished gates; source correspondence does not establish full parity.

The [completion plan](../plans/2026-12-07-001-feat-complete-mkchad-v245-port-plan.md)
defines the remaining implementation units and isolated qualification gates. It
does not authorize production rollout or extend the evidence recorded here.
