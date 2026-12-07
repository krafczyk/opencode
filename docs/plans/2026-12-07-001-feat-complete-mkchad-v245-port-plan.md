---
title: Complete MkChad v2.4.5 Port - Plan
type: feat
date: 2026-12-07
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Complete MkChad v2.4.5 Port - Plan

## Goal Capsule

Complete the remaining released MkChad `2.0.26` contracts on upstream `2.4.5`, then qualify a coherent, isolated compiled-Bun candidate. Preserve newer upstream behavior rather than transplanting old implementations.

Authority: current user constraints and applicable project instructions, then this Product Contract, then the implementation decisions below. `docs/mkchad/v245-port.md` records current evidence; `docs/mkchad/v2-port.md` and released source describe historical contracts, not candidate qualification.

Execution is serial, in small verified changesets. The coordinator owns integration, authoritative verification and local commits. No push, PR, release publication, deployed-tool change, live-service restart, private-data migration or parent gitlink update is authorized. A later execution workflow must respect this local-only tail.

Stop on a direct conflict with concurrent work, a required missing tool/runtime capability, destructive ambiguity, or evidence that a retained contract cannot coexist with the selected upstream owner. Record incomplete gates rather than claiming parity.

---

## Product Contract

### Summary

Port the remaining CE, editor, scoped-control, client/UI, history and release-integration contracts. Qualify them with synthetic data and isolated installed artifacts. Keep production adoption a separate decision.

### Problem Frame

Upstream changed Session execution, background subagents, Job reporting/recovery, Shell daemons and client reconciliation substantially between the two pins. Some fork foundations are already verified, but their presence does not establish complete CE behavior or installed parity. Restoring the abandoned large adaptation would obscure ownership regressions and weaken the evidence boundary.

### Requirements

#### Port boundary and execution

- R1. Preserve the released fork's functional contracts on the selected `2.4.5` base without adding security policy or unrelated native improvements.
- R2. Preserve modern native execution ownership, background-only subagents, Job reporting/recovery, Shell daemon behavior and durable inbox semantics.
- R3. Complete tracked CE execution with exact correlation, truthful serving evidence and settlement that includes descendant/background resource closure.
- R4. Preserve native authorization, ordered child rules, transient text projection and execution-scoped scratch ownership without granting authority through model metadata.

#### Editor, controls and interfaces

- R5. Restore exact editor/TUI targeting and admission-time placement without accidental submission or cross-target action.
- R6. Restore scoped inspection, context reload, directory change and Location reload with their released refusal, quiescence and uncertainty semantics.
- R7. Restore shared Client reconciliation and web/TUI presentation while retaining upstream history, focus and timeline stability.
- R8. Make CE child navigation work through genuine touch input, including the reported Android Chrome card-tap flow.

#### History and qualification

- R9. Preserve supported legacy and current history semantics through the Bun migration path, including interruption and retry.
- R10. Preserve compiled-Bun direct Linux x64/ARM64 packaging, embedded web, managed identity, authenticated readiness and upstream-update refusal.
- R11. Qualify the integrated source and isolated installed candidate separately; neither version strings nor historical tests establish runtime capabilities.
- R12. Keep production history, credentials, configuration, services, release pins and unrelated work untouched.

### Actors and Key Flows

- A1. Operator building and evaluating the isolated candidate.
- A2. User of the TUI or web app, including Android Chrome.
- A3. Trusted CE plugin consumer using native host capabilities.
- F1. A3 prepares an exact invocation, dispatches through the native leaf, observes settlement, cleans owned scratch and retires retention.
- F2. A2 targets a registered editor surface, edits or invokes a selected action, and submits only when requested.
- F3. A2 inspects the selected Session and confirms one scoped control; delayed responses reconcile against the original target.
- F4. A2 follows a child card and returns to preserved parent history through mouse, keyboard or touch.
- F5. A1 migrates synthetic supported history, installs a candidate artifact in isolation and verifies its identity and behavior.

### Acceptance Examples

- AE1. A child returns while a descendant Shell/Job finalizer remains active: observation stays unsettled and scratch remains present. Exact successful closure permits cleanup and retirement.
- AE2. A dispatch response is lost: exact correlation recovers observation without creating, resuming or redispatching work. Restart does not recreate consumed authority from history.
- AE3. An editor tab is replaced after registration: the stale generation is refused and no other tab receives the action.
- AE4. A directory mutation commits but its response is lost: the client reads the exact Session and reports uncertainty until reconciled; it does not retry the mutation.
- AE5. A user switches Sessions while a context reload is pending: the eventual result cannot reset the newly selected Session's state.
- AE6. Android touch activates a synthetic CE child card exactly once, opens that child and permits returning to unchanged parent history.
- AE7. An interrupted synthetic migration reruns without duplicated prompts, missing attachments or loss of the last valid history.

### Scope Boundaries

In scope: the eight functional groups in `docs/mkchad/v245-port.md`, using completed commits as the baseline; remaining consumer integration; isolated runtime and touch qualification.

Not authorized: production activation, service replacement/restart, credentialed provider experiments, publication, remote shipping, private-data migration or changing the DB default/channel policy. Do not use live sessions or `dev:live` for this work.

### Deferred to Follow-Up Work

Production adoption/rollback execution and deployment policy resolution require separate approval. Provider capacity expansion, enabling provider-native compaction, new security controls, clustered execution and unrelated upstream cleanup are not port-completion work.

---

## Planning Contract

### Verified Baseline

Selected upstream: `891bb1ba27226896e237752663fa4d9e5067ed1d` (`v2.4.5`). Released input: `c0f406d5532e1751a1becca47389de157c03c2b6`, based on `4617210822bdbb31e5749751afbfb4584ccedac8`. Planning baseline HEAD: `b5621d42d15001044db73d3f84e00a8d8dec532f`.

| Local commit | Completed boundary | Existing evidence |
|---|---|---|
| `334c834553` | Source provenance | 23 compatibility cases; CLI typecheck |
| `846e8d62d6` | Managed packaging/update refusal source | 61 focused tests; two installed opt-ins skipped; native neighbors |
| `ccf425b561` | Authenticated readiness lifecycle | Six HTTP/native-neighbor cases; Server typecheck |
| `a4bf0dcb1e` | Command-editor presence | 48 cases; one existing watcher skip; Core/Plugin typechecks |
| `d287e10c62` | Automatic-compaction ceiling | 394 subsystem cases; schema/client/type/generated checks |
| `b6ec314141` | CE submission/delivery and local environment | 514 Core cases; one existing skip; two HTTP/restart cases; 51 Client cases |
| `7604f37781` | Exclusive coordinator handles and inherited closure | 116 affected cases; 11 owned-lifetime cases repeated ten times |
| `b5621d42d1` | Ordinary Job resource gates | 216 affected cases; five lifetime cases repeated ten times |

These are prior receipts, not tests run during planning. Full repository verification and installed qualification remain pending. Later units extend these foundations; they do not re-port them.

### Key Technical Decisions

- KTD1. Adapt each released contract at its current upstream owner. (session-settled: user-directed — chosen over wholesale old-file restoration: this is a port that must retain newer native behavior.) Compare exact release-specific paths; the saved conflicting adaptation is reference only.
- KTD2. Preserve the existing security stance and managed lifecycle. (session-settled: user-directed — chosen over security expansion or native service replacement: neither belongs to this port.) Use compiled Bun, explicit server selection, existing authentication/TLS and synthetic DB selection.
- KTD3. Separate implementation evidence from installed qualification and production adoption. (session-settled: user-approved — chosen over treating verified commits as full parity: the confirmed scope includes remaining integration and isolated qualification, not rollout.)
- KTD4. Keep native ownership authoritative. Track exact Job generation, exclusive drain and inherited resource gates; do not replace numeric native report generations with the old implementation's representation. A terminal status, deletion or cancellation acknowledgement is not closure evidence.
- KTD5. Preserve the released optional plugin domains and truthful capability checks. The trusted consumer derives bindings and child rules; native leaves retain authorization, depth, placement, references, progress and execution. Observation/reconciliation/retirement never dispatch or wake work.
- KTD6. Serving evidence comes only from completed non-error assistants in the exact owned drain after its input promotion. Requested selectors, worker claims and latest-history scans are not evidence. Physical-provider identity stays unverified.
- KTD7. Retain browser-safe public contracts and generated clients. Recover released endpoint contracts against the new HttpApi; preserve existing experimental classification and mark genuinely new endpoints experimental under repository policy. Do not invent additional APIs for convenience.
- KTD8. Reuse newer client history/reconciliation behavior before porting old fixes. UI async lifecycles use the app's discriminated-union machines, with target and attempt identity inside the machine. Transport loss never implies mutation retry.
- KTD9. Use synthetic fixture coverage before modifying fragile lifetime and migration paths. Compile/install smoke checks prove packaging; actual device touch proves Android behavior. Desktop viewport resizing and DOM click do not prove touch.

### High-Level Technical Design

Native execution and consumer cleanup have separate owners:

```mermaid
flowchart LR
  CE[Trusted CE consumer] --> Adapter[Activation-scoped plugin domains]
  Adapter --> Leaf[Captured native subagent leaf]
  Leaf --> Job[Generation-specific Job]
  Job --> Drain[Exclusive Session drain]
  Drain --> Resources[Inherited descendant / Shell closure]
  Job --> Facts[Exact observation and serving facts]
  Resources --> Facts
  Facts --> CE
  CE --> Cleanup[Delete only consumer-owned scratch]
  Cleanup --> Retire[Native retention acknowledgement]
```

The attempt lifecycle separates terminal output from safe resource release:

```mermaid
stateDiagram-v2
  [*] --> Prepared
  Prepared --> Dispatched: native claim consumed
  Prepared --> Invalidated: stale / unload / direct-generation change
  Dispatched --> OutputTerminal: native execution ends
  OutputTerminal --> Settled: exact drain and resource closure succeed
  OutputTerminal --> Retained: closure unknown or failed
  Settled --> Cleaned: owned scratch deletion proven
  Cleaned --> Retired: exact native acknowledgement
  Dispatched --> Retained: lost facts / interrupted closure
  Retained --> Settled: exact cleanup-only reconciliation proves closure
  Retired --> [*]
```

The lifecycle diagram is a contract, not a new global state service. Processes may lose facts across restart; loss returns unknown, not fabricated settlement.

The scoped-control protocol preserves uncertainty:

```mermaid
sequenceDiagram
  participant UI as Selected UI target
  participant API as Authenticated handler
  participant Core as Native control owner
  participant Client as Shared reconciliation
  UI->>API: Confirm action with expected target
  API->>Core: Acquire exact admission fence
  Core->>Core: Check scope and establish quiescence
  Core->>Core: Commit reset / placement / lifecycle operation
  Core->>Core: Restore admission
  Core-->>API: Typed completion or refusal
  API-->>UI: Result, if transport survives
  UI->>Client: Refresh exact target after result or uncertainty
  Client-->>UI: Reconciled authoritative state
```

Control decision order is: reject stale/overlapping target; establish the operation's released preconditions; perform the mutation; restore admission; only then confirm. Timeout or transport loss cannot be translated into success.

### Assumptions and Planning-Time Resolutions

- The existing task-local Bun 1.4.4, frozen dependencies, isolated launcher and approved task workspace remain available. No system-wide tool installation or pin change is implied.
- Exact legacy contracts are obtained from released commit `c0f406d553`, not from absent current files. A path marked **new** below does not exist at the planning baseline.
- The untracked `.github/workflows/mkchad-release.yml` is potential user work. Inspect and preserve it; stop if adaptation would conflict with its ownership.
- Explicit synthetic `OPENCODE_DB` makes implementation and qualification independent of unresolved deployment-default policy.
- No external technology selection is needed. The pinned source, released implementation and existing tests are more authoritative than current unpinned documentation for this port.

### Sequencing

Complete native CE foundations U1–U6 before consumer qualification U7. Editor U8–U9 and scoped controls U10–U13 follow the same native owners. Client reconciliation U14 precedes UI integrations U15–U17. Migration U18 and release integration U19 feed final qualification U20. Execute serially even where the dependency graph permits independent work.

---

## Implementation Units

Primary paths are shown in this navigation index; each unit's Files field is authoritative.

| Unit | Outcome | Primary paths | Depends on |
|---|---|---|---|
| U1 | Tracked Job retention | `packages/core/src/job.ts` | Baseline |
| U2 | Shell resource settlement | `packages/core/src/shell.ts` | U1 |
| U3 | Tracked native-child execution | `packages/core/src/session/subagent-job.ts` | U1, U2 |
| U4 | Serving and text projection | `packages/core/src/session/model-request.ts` | U3 |
| U5 | Ordered child permissions | `packages/core/src/tool/plugin/subagent.ts` | U3 |
| U6 | Execution-scoped scratch | `packages/core/src/session/subagent-job.ts` | U2–U5 |
| U7 | Plugin/CE consumer integration | `packages/core/src/plugin/mkchad.ts` | U3–U6 |
| U8 | Exact editor relay | `packages/protocol/src/groups/mkchad-editor.ts` (new) | Baseline |
| U9 | TUI editor/admission placement | `packages/tui/src/mkchad-editor.ts` (new) | U8 |
| U10 | Scoped admission/inspection | `packages/core/src/session/mkchad-admission.ts` (new) | U3, U9 |
| U11 | Selected context reload | `packages/core/src/session/mkchad-context-reload.ts` (new) | U10 |
| U12 | Atomic directory controls | `packages/core/src/session/mkchad-directory.ts` (new) | U10 |
| U13 | Guarded Location reload | `packages/core/src/location-service-map.ts` | U10–U12 |
| U14 | Shared Client reconciliation | `packages/client/src/solid/data.ts` | U11–U13 |
| U15 | Web selected controls | `packages/app/src/session/mkchad-controls.ts` (new) | U14 |
| U16 | Child/TUI presentation parity | `packages/client/src/solid/mkchad-child.ts` (new) | U7, U9, U14 |
| U17 | Touch navigation regression | `packages/app/e2e/regression/mkchad-child-navigation.spec.ts` (new) | U16 |
| U18 | Bun history compatibility | `packages/core/src/database/v1-migration.bun.ts` | Baseline |
| U19 | Release integration | `packages/cli/script/package-mkchad-release.ts` | Baseline |
| U20 | Integrated installed qualification | `docs/mkchad/v245-port.md` | U1–U19 |

### U1. Retain and acknowledge exact tracked Job generations

**Goal:** Keep tracked facts available until exact settlement acknowledgement without changing ordinary Job reporting.
**Requirements:** R2, R3, F1, AE2; KTD1, KTD4.
**Dependencies:** Verified baseline.
**Files:** `packages/core/src/job.ts`; `packages/core/test/job.test.ts`; **new** `packages/core/test/job-retirement.test.ts`.
**Approach / patterns:** Extend the current SQLite/background/report-generation owner. Capture immutable per-generation closure and lifecycle facts; bounded retention refuses capacity before admission. Retire only the matching settled record. Follow existing generation-specific gates rather than restoring old Job storage.
**Execution note:** Characterize native reporting/recovery first, then reproduce missing tracked retention behavior.
**Test scenarios:** (1) Completed tracked Job survives ordinary reporting until exact acknowledgement. (2) Same-ID replacement cannot retire or settle the earlier generation. (3) Wrong, unknown, repeated and unsettled acknowledgements release no unrelated slot. (4) Capacity exhaustion refuses before execution. (5) Cancellation/shutdown closure and native report delivery retain their baseline ordering.
**Verification:** Focused retention, Job and background-report suites pass; no ordinary report-generation behavior changes.

### U2. Integrate Shell daemon and process closure gates

**Goal:** Make inherited resource settlement observe the actual native Shell lifecycle.
**Requirements:** R2, R3, F1, AE1; KTD1, KTD4.
**Dependencies:** U1.
**Files:** `packages/core/src/shell.ts`; `packages/core/src/tool/plugin/shell.ts`; `packages/core/test/tool-shell.test.ts`; `packages/core/test/native-resource-lifetime.test.ts`.
**Approach / patterns:** Attach gates at current daemon/spawn ownership boundaries. Preserve persistent-daemon reuse, output-file capture and independent Session environments. Shell exit and asynchronous finalizer closure are distinct facts.
**Test scenarios:** (1) Delayed background process/finalizer keeps an inherited drain unsettled. (2) Cancellation joins closure already begun by shutdown. (3) Failed closure cannot mint success. (4) Reused daemon resources cannot satisfy a prior generation's gate. (5) Ordinary foreground/background Shell output and cancellation remain unchanged.
**Verification:** Native Shell neighbors and lifetime tests pass, including deterministic repeated finalizer races.

### U3. Track the native background-only child execution

**Goal:** Bind each CE attempt to one native invocation, input, Job generation and exclusive child drain.
**Requirements:** R2, R3, F1, AE2; KTD1, KTD4, KTD5.
**Dependencies:** U1, U2.
**Files:** `packages/core/src/session/subagent-job.ts`; `packages/core/src/session/execution.ts`; `packages/core/src/tool/plugin/subagent.ts`; `packages/core/src/tool.ts`; `packages/core/src/tool/runtime.ts`; **new** `packages/core/test/subagent-ce-interface.test.ts`, `packages/core/test/subagent-retirement.test.ts`; `packages/core/test/tool-subagent.test.ts`; `packages/core/test/subagent-report.test.ts`.
**Approach / patterns:** Wrap only the producer-marked native leaf using canonical invocation context. Keep its background return and awaited progress. Claims freeze bindings before side effects; exact observation and correlation lookup are read-only. Preserve continued recovery and report scheduling; restart cannot reconstruct process-local authority. Use the existing registry/runtime boundary, not a second executable-entry or authorization abstraction.
**Test scenarios:** (1) One valid canonical invocation creates one correlated child/input. (2) Duplicate, stale, malformed, inflight or capacity-blocked claims fail before admission. (3) Same-Session continuation cannot overlap another owner. (4) Lost response reconciles without work; wrong correlation returns unknown. (5) Parent cancellation/deletion and descendant closure prevent early settlement. (6) Native background notification and restart-recovery behavior still pass.
**Verification:** Tracked interface/retirement, native subagent, coordinator and report suites pass together.

### U4. Restore exact serving observation and transient text projection

**Goal:** Provide host-observed serving facts and source-correlated transient text without rewriting durable input.
**Requirements:** R3, R4, F1; KTD5, KTD6.
**Dependencies:** U3.
**Files:** `packages/core/src/session/model-request.ts`; **new** `packages/core/src/session/assistant-observation.ts`; `packages/core/src/session/subagent-job.ts`; `packages/plugin/src/effect/session.ts`; **new** `packages/core/test/session-assistant-observation.test.ts`, `packages/core/test/session-text-projection.test.ts`.
**Approach / patterns:** Observe completed non-error assistant evidence inside the exact owned span after input promotion. Integrate projection into the existing hook chain before primary/title/generate/compaction flattening. Preserve originals, attachments and ambiguous source spans; hook failure/interruption aborts derivation.
**Test scenarios:** (1) Earlier/later unrelated assistants do not count. (2) Requested model or worker text cannot fabricate serving identity. (3) Provider error/aborted incomplete assistant yields no successful serving fact. (4) Consumed original span is removed only in transient derivations; durable text and attachments remain intact. (5) Altered/ambiguous spans stay unchanged. (6) Projection disposal/failure prevents stale completion from taking effect.
**Verification:** Exact evidence and all projection consumers pass with native model-request/compaction neighbors unchanged.

### U5. Restore trusted ordered child permission rules

**Goal:** Carry host-selected child rules through the native authorizing leaf without changing parent policy.
**Requirements:** R2, R4; KTD2, KTD5.
**Dependencies:** U3.
**Files:** `packages/core/src/tool/plugin/subagent.ts`; `packages/core/src/permission.ts`; `packages/plugin/src/effect/mkchad.ts`; `packages/core/test/tool-subagent.test.ts`; `packages/core/test/permission.test.ts`; **new** `packages/core/test/subagent-child-permissions.test.ts`.
**Approach / patterns:** Validate and detach ordered native rules at the trusted boundary. Omission preserves native inheritance; empty rules retain their distinct meaning. Continuation requires structural equality before model/agent/environment mutation or admission. Advertise support only when the native implementation exists.
**Test scenarios:** (1) Ordered allow/deny rules retain last-match behavior. (2) Omitted and empty rules differ as released. (3) Mismatched continuation rules fail before side effects. (4) Parent denies, external-directory checks, agent/depth checks and CE alias permission still apply. (5) Model-supplied binding fields cannot inject trusted rules.
**Verification:** Native authorization neighbors and exact child-rule tests pass without new permission policy.

### U6. Restore execution-scoped scratch release facts

**Goal:** Make scratch environment lifetime match the exact child and descendant resources.
**Requirements:** R3, R4, F1, AE1; KTD2, KTD4, KTD5.
**Dependencies:** U2, U3, U4, U5.
**Files:** `packages/core/src/session/subagent-job.ts`; `packages/core/src/session/native-resources.ts`; `packages/core/src/plugin/mkchad.ts`; `packages/plugin/src/effect/mkchad.ts`; **new** `packages/core/test/subagent-scratch.test.ts`; `packages/core/test/native-resource-lifetime.test.ts`.
**Approach / patterns:** Acquire temporary environment keys inside the exclusive child scope before admission. Restore only owned keys after descendant/background closure and before successor ownership. Expose exact unapplied/active/released/retained facts; native code never allocates or deletes consumer scratch.
**Test scenarios:** (1) Child and descendants see the intended scratch while parent/siblings remain independent. (2) Delayed Shell closure delays restoration and cleanup permission. (3) Failed/interrupted closure retains scratch facts. (4) Successor execution cannot inherit the previous temporary keys. (5) Unload/restart loses dispatch authority but cannot fabricate cleanup proof. (6) Pre-admission failure distinguishes unapplied from active scratch.
**Verification:** Lifetime tests prove no early restoration/deletion receipt; ordinary persistent environment behavior remains unchanged.

### U7. Expose coherent plugin domains and qualify the CE consumer

**Goal:** Connect the completed host capabilities to the existing consumer without weakening registration or routing checks.
**Requirements:** R1–R4, R11, F1; KTD1–KTD6.
**Dependencies:** U3, U4, U5, U6.
**Files:** `packages/core/src/plugin/mkchad.ts`; `packages/core/src/plugin/host.ts`; `packages/core/src/plugin/internal.ts`; `packages/plugin/src/effect/mkchad.ts`; `packages/plugin/src/promise/mkchad.ts`; `packages/plugin/src/promise/adapter.ts`; **new** `packages/core/test/plugin/mkchad-routing.test.ts`; `docs/mkchad/v245-port.md`.
**Approach / patterns:** Complete activation-scoped Effect/Promise forwarding and truthful permission/scratch capability flags. Qualify the exact external CE consumer version read-only against isolated candidate fixtures; modify this repository's host contract only where parity requires it. External consumer changes require their own repository scope and approval.
**Test scenarios:** (1) Missing required host domains refuse registration/operation rather than discarding fields. (2) Captured native leaf keeps authorization, depth, reference expansion and progress under direct and CodeMode calls. (3) Unload invalidates unused wrappers while consumed attempts retain native facts. (4) New direct input invalidates unused authority; internal-only delivery does not. (5) Shared-checkout failure/mismatch does not authorize unsafe post-egress fallback. (6) Exact cleanup precedes native retirement.
**Verification:** Both plugin APIs and the selected consumer exercise real host behavior, not version-only or import-only compatibility; limitations are recorded.

### U8. Restore the exact-target editor relay contract

**Goal:** Register and address one active UI surface without implicit selection or submission.
**Requirements:** R5, F2, AE3; KTD1, KTD2, KTD7.
**Dependencies:** Verified baseline.
**Files:** **new** `packages/schema/src/mkchad-editor.ts`, `packages/protocol/src/groups/mkchad-editor.ts`, `packages/server/src/handlers/mkchad-editor.ts`, `packages/server/test/mkchad-editor-http.test.ts`; `packages/server/src/routes.ts`; `packages/client/script/generate.ts`; **new** `docs/mkchad/editor-targeting.md`.
**Approach / patterns:** Recover released schema/relay semantics into the current authenticated HttpApi composition. Correlation identities are targeting, not authorization. Preserve client/tab/generation/launch identity, replacement/unmount invalidation, explicit target selection and action/result correlation. Regenerate clients through their owner.
**Test scenarios:** (1) Exact registered target receives the intended edit/action once. (2) Multiple eligible surfaces require explicit selection. (3) Stale generation, disconnect and replacement refuse without broadcasting. (4) Edit does not submit; explicit submit/native command follows released behavior. (5) Malformed input and missing native authentication fail through existing boundaries.
**Verification:** Real authenticated HTTP tests and generated Effect/Promise clients agree on request/result semantics.

### U9. Restore TUI targeting and explicit admission placement

**Goal:** Integrate the relay with real TUI surfaces and materialize prompts at the selected placement.
**Requirements:** R2, R5, F2; KTD1, KTD2, KTD5.
**Dependencies:** U8.
**Files:** **new** `packages/tui/src/mkchad-editor.ts`, `packages/core/src/session/prompt-reference.ts`, `packages/tui/test/mkchad-editor.test.ts`, `packages/core/test/session-editor-placement.test.ts`; `packages/tui/src/routes/session/index.tsx`; `packages/tui/src/context/data.tsx`; `packages/core/src/session/admission.ts`; `packages/core/src/session/command.ts`; `packages/core/src/session/session.ts`; `packages/core/test/session-prompt.test.ts`.
**Approach / patterns:** Use `@opencode/client` and location-scoped TUI data. Bind registration to actual surface lifetime. Preserve permission/form/composer distinctions. Resolve child/editor file, directory and agent references through native materialization at the selected directory, retaining attachments, request identity and delivery mode. New children merge environment overlays with the effective parent snapshot; continuation uses the child's own snapshot and must already match the selected directory.
**Test scenarios:** (1) Surface remount and Session switch invalidate old targeting. (2) Edit/submit and native commands keep their distinct effects. (3) Relative references resolve at selected placement, not the prior Location. (4) Missing/external-directory references follow native failures and approvals. (5) Queued/direct/command admission preserves first-admission idempotency and internal/direct origin. (6) Child environment overlays preserve inherited variables without mutating parent/global state; mismatched continuation directory fails before mutation.
**Verification:** Real TUI renderer and Core placement tests pass; ordinary prompt/command neighbors remain unchanged.

### U10. Restore scoped admission fences and aggregate inspection

**Goal:** Observe selected scope and prevent overlapping controls from admitting conflicting work.
**Requirements:** R2, R6, F3; KTD1, KTD2, KTD7.
**Dependencies:** U3, U9.
**Files:** **new** `packages/schema/src/mkchad-controls.ts`, `packages/core/src/session/mkchad-admission.ts`, `packages/core/src/session/mkchad-inspect.ts`, `packages/server/src/handlers/mkchad-controls.ts`, `packages/core/test/mkchad-admission.test.ts`, `packages/server/test/mkchad-controls.test.ts`; `packages/protocol/src/groups/session.ts`; `packages/server/src/handlers/session.ts`; `packages/core/src/session/admission.ts`.
**Approach / patterns:** Add process-local short claims and exact Session/Location fences, including inbound placement. Inspect durable counts in one transaction and label local activity as observation; unknown never means idle. Preserve privacy-safe aggregate fields and most-specific-root classification. Include all native admission routes, not just the UI path.
**Test scenarios:** (1) Overlapping scope refuses before side effects while unrelated Sessions continue. (2) Prompt, command, child, form and move admission cannot bypass a fence. (3) Pending queue/steer and interaction counts are correct. (4) Unknown activity blocks idle-only controls. (5) Nested known roots classify by the most specific owner. (6) Failure/interruption restores claims without leaking local ownership tokens over HTTP.
**Verification:** Concurrent native admissions and authenticated inspection tests pass with stable generated clients.

### U11. Restore quiescent selected-Session context reload

**Goal:** Reset only the chosen Session baseline after its owned activity has settled.
**Requirements:** R3, R6, F3, AE5; KTD2, KTD4, KTD8.
**Dependencies:** U10.
**Files:** **new** `packages/core/src/session/mkchad-context-reload.ts`, `packages/core/test/mkchad-context-reload.test.ts`; `packages/server/src/handlers/mkchad-controls.ts`; `packages/server/test/mkchad-controls.test.ts`; `packages/core/src/session/projector.ts`.
**Approach / patterns:** Fence the selected target, interrupt owned execution where required, and await descendant Jobs, Shell resources and interactions within the released five-second quiescence bound. Reset the baseline without discovering instructions or making provider calls. Confirm completion after admission restoration; pre-reset failure leaves the baseline unchanged.
**Test scenarios:** (1) Idle and active targets produce their distinct confirmed outcomes. (2) Delayed descendants/finalizers prevent early reset. (3) Timeout, closure failure and reset failure return the correct interrupted/failure facts. (4) Overlapping control refuses. (5) Sibling Session history and baseline remain unchanged. (6) Missing Session follows native not-found behavior.
**Verification:** State assertions prove both mutation ordering and restored admission, not just response tags.

### U12. Restore confirmed same-project directory changes

**Goal:** Change durable placement atomically without creating worktrees or silently crossing projects.
**Requirements:** R5, R6, F3, AE4; KTD1, KTD2, KTD7.
**Dependencies:** U10.
**Files:** **new** `packages/core/src/session/mkchad-directory.ts`, `packages/core/src/session/mkchad-directory-state.ts`, `packages/core/test/mkchad-directory.test.ts`; `packages/core/src/session/session.ts`; `packages/server/src/handlers/mkchad-controls.ts`; `packages/server/test/mkchad-controls.test.ts`.
**Approach / patterns:** Verify expected source and released filesystem/Git/origin preconditions under source and destination admission claims. Reuse native placement/projector ownership and preserve the separate queued-move contract. Noop/completion returns authoritative Session state after restoring admission; no durable mutation deduplication is invented.
**Test scenarios:** (1) Valid existing same-project directory commits once; same destination is noop. (2) Stale source, missing/non-directory/non-Git destination and missing/mismatched origin return released refusals. (3) Inflight inbound/outbound work blocks the operation. (4) Precommit failure preserves placement and registration state. (5) Postcommit event/response loss is reconciled by exact read, never automatic retry.
**Verification:** Core and real HTTP tests prove persisted placement, registration coherence and admission restoration.

### U13. Restore guarded exact-Location reload

**Goal:** Confirm old Scope closure and replacement activation for the requested Location only.
**Requirements:** R2, R6, F3; KTD1, KTD2, KTD4.
**Dependencies:** U10, U11, U12.
**Files:** `packages/core/src/location-service-map.ts`; `packages/core/src/instance/service.ts`; `packages/server/src/handlers/mkchad-controls.ts`; **new** `packages/core/test/mkchad-location-reload.test.ts`; `packages/server/test/mkchad-controls.test.ts`.
**Approach / patterns:** Extend current service-map lifetime ownership, not the absent old `instance.ts` file. Recheck expected durable Location before disposal, reject active/unknown affected work, and preserve bounded completion/recovery-failed/uncertain outcomes. This is Location scope replacement, never an app/server process restart.
**Test scenarios:** (1) Idle exact Location closes old scope and activates replacement before completion. (2) Stale context, overlapping control and busy sibling/unknown activity refuse before disposal. (3) Replacement failure restores admission and reports recovery failure. (4) Unconfirmed closure/restoration within the bound reports uncertainty. (5) Other Locations remain usable and response loss does not trigger retry.
**Verification:** Lifecycle tests observe actual scope closure/activation and sibling isolation.

### U14. Restore shared Client control reconciliation

**Goal:** Refresh exact affected state without losing loaded history or applying stale target results.
**Requirements:** R6, R7, F3, AE4, AE5; KTD7, KTD8.
**Dependencies:** U11, U12, U13.
**Files:** `packages/client/src/solid/data.ts`; `packages/client/test/solid-data.test.ts`; **new** `packages/tui/src/mkchad-reconcile.ts`, `packages/tui/test/mkchad-reconcile.test.ts`.
**Approach / patterns:** Extend upstream's authoritative reads, adjoining-page history merge and status reconciliation. Control result handling carries original target identity; reconnect and delayed reads cannot overwrite a different Session/Location. TUI consumers share client outcomes rather than inventing a second cache protocol.
**Test scenarios:** (1) Confirmed reset clears only its derived selected state. (2) Delayed old-target read cannot overwrite new target state. (3) Response/event loss requires exact read and retains uncertainty where the API has no receipt. (4) Reconnect preserves loaded adjoining history/cursor; non-adjoining pages are never spliced. (5) Background status transitions clear stale busy state without dropping visible messages.
**Verification:** Client history/status/control cases and TUI reconciliation tests pass with existing keepers retained.

### U15. Restore web selected controls

**Goal:** Expose the released controls with target-safe confirmation, bounded outcomes and usable focus.
**Requirements:** R6, R7, F3, AE4, AE5; KTD1, KTD7, KTD8.
**Dependencies:** U14.
**Files:** **new** `packages/app/src/session/mkchad-controls.ts`, `packages/app/src/session/mkchad-controls-machine.ts`, `packages/app/src/session/mkchad-controls-context.tsx`, `packages/app/src/session/mkchad-controls-dialog.tsx`, `packages/app/src/session/mkchad-controls-menu.tsx`, `packages/app/src/session/mkchad-controls.test.ts`, `packages/app/e2e/regression/mkchad-controls.spec.ts`; `packages/app/src/session/session-identity-header.tsx`; `packages/app/src/session/screen.tsx`; `packages/app/src/runtime/i18n/en.ts`.
**Approach / patterns:** One pure transition machine owns target, attempt, confirmation and uncertain outcome; a thin lifetime-bound driver owns I/O. Follow existing app machines, focus, RTL, locale and non-secure-origin rules. Preserve current UI during async refresh and never infer success from a notification alone.
**Test scenarios:** (1) Double activation admits one action synchronously. (2) Success/refusal/failure/timeout/cancel/dispose each exits pending state. (3) Target switch and stale results cannot affect the new Session. (4) Lost response exposes uncertainty and refresh, not retry. (5) Keyboard confirmation/cancellation restores sensible focus without scrolling history. Own transition coverage in unit tests and one integrated control journey in the e2e keeper, not duplicates.
**Verification:** Unit transitions and control keeper pass; changed session code meets strobe and changed-GUI lint gates.

### U16. Restore shared child presentation and TUI controls

**Goal:** Present CE children and released controls through native 2.4.5 client/view models.
**Requirements:** R5–R7, F2–F4; KTD1, KTD5, KTD8.
**Dependencies:** U7, U9, U14.
**Files:** **new** `packages/client/src/solid/mkchad-child.ts`, `packages/tui/test/mkchad-controls.test.ts`, `packages/tui/test/mkchad-child.test.ts`; `packages/client/src/solid/index.ts`; `packages/app/src/session/requests/background.ts`; `packages/app/src/session/route.tsx`; `packages/session-ui/src/timeline/detail.ts`; `packages/session-ui/src/timeline/projection.ts`; `packages/session-ui/src/timeline/session-timeline-row.tsx`; `packages/session-ui/component-tests/session-timeline-notices.spec.ts`; `packages/tui/src/routes/session/index.tsx`; `packages/tui/src/routes/session/message-parts.tsx`.
**Approach / patterns:** Normalize CE aliases/roles/child identities once in browser-safe Client code; use actual native tool output/progress, never executed metadata bridges. Keep ordinary subagent cards and upstream background reporting. Add TUI controls through existing selected-target data and reconciliation. Preserve timeline virtualization/focus rescue.
**Test scenarios:** (1) Ordinary and CE alias results render correct role, status and child target. (2) Missing/malformed optional child metadata does not fabricate a target. (3) TUI actions use selected scope and handle stale/uncertain outcomes. (4) Pending/running/completed/error/cancelled child states preserve native notices. (5) Older history and control focus remain stable during child updates. Use component tests for row presentation; U17 owns end-to-end navigation.
**Verification:** Shared projection, real TUI rendering and existing notice component tests pass; session/timeline strobe shows no unexplained regression.

### U17. Fix and qualify touch child navigation

**Goal:** Close the reported Android Chrome child-card activation gap without changing ordinary navigation semantics.
**Requirements:** R7, R8, F4, AE6; KTD8, KTD9.
**Dependencies:** U16.
**Files:** `packages/session-ui/src/timeline/session-timeline-row.tsx`; `packages/app/src/session/timeline/interaction.ts`; `packages/app/src/session/timeline/message-timeline.tsx`; **new** `packages/app/e2e/regression/mkchad-child-navigation.spec.ts`; `docs/mkchad/v245-port.md`.
**Approach / patterns:** Reproduce with synthetic parent/child data using touch events before changing production ownership. Fix the actual activation/gesture boundary; retain native links, scrolling, keyboard and mouse behavior. Use existing test harness selectors and production semantics, not test-only seams.
**Test scenarios:** Covers F4 / AE6. (1) Genuine tap on a CE child card navigates once to the exact child. (2) Touch scroll, selection or a cancelled gesture does not navigate. (3) Back returns to parent history/position. (4) Mouse and keyboard activation remain usable. (5) Synthetic fixture works over supported plain-HTTP origins without secure-context exceptions.
**Verification:** Touch-capable browser regression plus actual Android Chrome interaction on an isolated fixture. Record device/browser/input method; no DOM click or viewport-only substitution. Unavailable device verification remains an open gate.

### U18. Preserve Bun migration and history compatibility

**Goal:** Retain supported legacy/transitional/current history and current projection semantics.
**Requirements:** R2, R9, R12, F5, AE7; KTD1, KTD2, KTD9.
**Dependencies:** Verified baseline; qualify control interactions after U11–U14.
**Files:** `packages/core/src/database/v1-migration.bun.ts`; `packages/core/src/database/sqlite.bun.ts`; `packages/core/src/database/migration.ts`; `packages/core/test/v1-migration.test.ts`; `packages/core/test/database-migration.test.ts`; `packages/core/test/sqlite-bundle.test.ts`; `packages/core/test/sqlite-interrupt.test.ts`; **new** `packages/server/test/mkchad-migration.test.ts`, `docs/mkchad/history-compatibility.md`.
**Approach / patterns:** Characterize the actual Bun-selected importer and current SQLite transaction/projector owners. Port only missing released compatibility fixes. Distinguish legacy import from native 2.x schema upgrades and current-format reopen; do not route every store through the V1 importer. Use synthetic fixtures for absent transitional context-epoch tables, transitional history, released 2.0.26 stores and current candidate reopen. Do not replay durable events to mint CE authority or duplicate derived state. Preserve the SQLite 3.39.4 syntax floor required by Core instructions.
**Test scenarios:** (1) Supported variants preserve IDs, ordered prompts/assistants, references, attachments and context baseline. (2) Interruption before/within commit reruns without duplication/loss. (3) Malformed/unsupported source fails without replacing valid history. (4) Contending supported opens and retry preserve locking behavior. (5) HTTP/client reads and compaction continuation see coherent history after migration. (6) Current-format reopen performs no unnecessary migration.
**Verification:** Bun database/migration suites and real server reads pass; Node's noop importer is never counted as evidence.

### U19. Integrate the candidate release packaging workflow

**Goal:** Make the retained release path build and validate the selected source without publishing it.
**Requirements:** R10–R12, F5; KTD1–KTD3, KTD9.
**Dependencies:** Verified baseline; final artifact build waits for integrated source.
**Files:** `packages/cli/script/package-mkchad-release.ts`; `packages/cli/script/build.ts`; `packages/cli/test/package-mkchad-release.test.ts`; `.github/workflows/mkchad-release.yml` (existing untracked work; ownership must be reconciled first); **new** `docs/mkchad/release-qualification.md`.
**Approach / patterns:** Preserve direct glibc x64/ARM64 tarballs, embedded web, source binding, checksums, immutable-release checks and upstream-update refusal. Adapt obsolete package/build assumptions to current 2.4.5 tooling. Do not invent a release suffix or claim runtime capabilities before qualification. Validate locally; do not trigger or publish the workflow.
**Test scenarios:** (1) Correct source/managed version/architecture packages validate. (2) Wrong source, malformed identity, missing web, checksum mismatch and unsupported target fail. (3) Existing release binding cannot be overwritten. (4) Installed updater refuses before network I/O. (5) ARM64 cross-build metadata is distinguished from execution on compatible hardware.
**Verification:** Packaging tests and local dry validation pass; any user-owned workflow conflict stops adaptation without overwrite.

### U20. Qualify the integrated candidate and close the evidence ledger

**Goal:** Demonstrate the completed contracts on the integrated source and isolated installed distribution.
**Requirements:** R1–R12, F1–F5; KTD1–KTD3, KTD9.
**Dependencies:** U1–U19.
**Files:** `docs/mkchad/v245-port.md`; `docs/mkchad/release-qualification.md`; **new** `packages/cli/test/mkchad-installed.test.ts`, `packages/server/test/mkchad-qualified-runtime.test.ts`; existing unit and keeper files named above.
**Approach / patterns:** Use the approved isolated launcher and synthetic DB/config/provider fixtures. Record source commit/tree, Bun/tool versions, exact consumer version, artifact hashes, installed identity, embedded-web evidence and each exercised capability. Test explicit managed serving, never implicit native service replacement. Close the released-delta ledger with a disposition for every fork change: ported, preserved by an identified upstream implementation, or explicitly excluded by the agreed boundary; attach candidate evidence to each retained behavior. Capture remaining failures and unsupported environments honestly.
**Test scenarios:** (1) Authenticated non-ready/ready/stopping/failed lifecycle retains its contract. (2) Coherent installed CE prepare/dispatch/observe/cleanup/retire succeeds; missing capability/mixed source refuses. (3) Editor and scoped controls work through generated clients and both interfaces. (4) Server process-death recovery is exercised only by the external owned fixture supervisor, outside the app; no running user app/server is restarted. (5) Automatic compaction retains configured ceiling, lower natural thresholds and continuation history; no larger provider capacity is inferred. (6) Installed web serves the matching assets and touch qualification evidence is attached. (7) Synthetic history survives the supported migration/reopen path.
**Verification:** Full lint/typecheck, affected subsystem suites, generated stability, UI keepers, required installed opt-ins and architecture-qualified runtime checks meet the Verification Contract. Missing mandatory evidence prevents a full-parity claim.

---

## Verification Contract

This section defines execution gates; no tests, builds or runtime probes are run merely to write the plan.

### Isolation and proof ownership

- Use the approved task workspace and local Bun 1.4.4 described in `docs/mkchad/v245-port.md`. All HOME/XDG/cache/tmp/service roots and explicit `OPENCODE_DB` must be synthetic and task-owned before executable checks. Preserve the unchanged dependency lockfile and deployed tools.
- Keep expensive suites serial. Start with the unit's narrow failing reproduction, expand to affected native neighbors after it passes, and reserve broad verification for integrated closeout. Do not rerun completed baseline groups without a material dependency change.
- Read the applicable `unit-tests`, `tui-tests`, `app-e2e-tests` or `component-tests` skill before writing those tests. Use `focus-states` and `rtl-aware-development` for changed interactive UI. Match Effect v4 patterns using the `effect` skill during implementation.
- Prefer deterministic gates/deferred finalizers and synthetic clocks over sleeps. No real credentials/network in default tests. Installed and physical-device checks are explicit opt-ins and report their environment.
- Test each observable behavior once at its strongest owner. Keep native neighbor tests; do not weaken assertions to fit the port. A regression must demonstrate failure before its fix or an equivalent controlled mutation.

### Focused and generated gates

- Run exact relevant Bun test files from their owning package directory; repository-root tests are guarded. App unit tests use its configured browser/preload harness, not bare Bun defaults.
- Run `bun typecheck` in affected packages. If Bun and pinned TypeScript disagree, resolve against `bun run typecheck:tsc`; do not run standalone `tsc` or substitute compiler versions.
- After every public Protocol/Server HttpApi change, run `bun run generate` and `bun run check:generated` from `packages/client`. Review only owner-generated outputs; never edit generated client files manually.
- Existing `check:generated` compares generated files with git. Review/commit intentional generated changes coherently, then establish the clean regeneration receipt so expected changes are not mistaken for instability.
- For changed session/timeline code, run the strobe comparison required by `packages/app/AGENTS.md` using the matching benchmark named in `packages/app/perf/README.md`, against `origin/dev`, before editing and after integration. Explain any port-baseline difference; do not silently substitute another comparison base.
- Run focused app Playwright keepers using `bun run test:e2e -- <exact spec>` and component cases through the owning package's component script. Follow the harness skills; no live app/server restart is permitted. Browser automation outside the test runner uses `agent-browser` per app instructions.

### Integrated closeout

- Run canonical root `bun run check` once after focused integrated verification passes. GUI changes also require root `bun run lint:changed`; root check does not include that gate.
- Run affected subsystem tests across Core, Plugin, Protocol, Server, Client, CLI and TUI, plus the named app/session-ui keepers. Load the matching test skills before choosing package-specific runners.
- Installed opt-ins must use a fresh compiled artifact with embedded web and explicit isolated server configuration. Test native execution on each claimed supported architecture; cross-compilation alone proves packaging only.
- Exercise installed CE, editor, controls, migration and compaction continuation using synthetic data. Capture actual Android touch evidence separately from desktop automation.
- When broad verification finds related defects, fix and rerun the bounded affected subsystem before restarting the broad gate. Do not run simultaneous heavy builds/tests.
- Record command, environment, result, skips and reason for every required gate in the evidence ledger or its task-owned receipts. A missing tool, device, compatible architecture or external consumer capability is a blocker to that claim, not a pass.

---

## System-Wide Impact

The port crosses plugin APIs, native tool invocation, Session/Job/Shell lifetimes, HttpApi generation, shared Client caches and two interfaces. Public API changes require synchronized documentation and generated clients. Client runtime dependencies remain limited to Schema/Protocol; Core/Server imports do not belong in browser-safe helpers.

Model/tool paths must retain native permission and depth checks, reference materialization, placement and awaited progress. Human controls remain human-confirmed controls; this port does not add new agent control tools. Read-only host domains cannot dispatch, and cleanup-only reconciliation cannot restore execution authority.

Durable history is separate from process-local delivery/attempt authority. Migration, reconnect, Location replacement and Session-ID reuse must not infer authority from stored transcripts. UI caches and environment snapshots have different owners from durable data and must not be cleared globally to fix one target.

Users retain loaded history, stable focus and ordinary child navigation. Operators receive qualification evidence, not permission to replace a live deployment. External CE consumers require capability evidence beyond package versions.

---

## Risks & Dependencies

| Risk | Consequence | Mitigation / required evidence |
|---|---|---|
| Old Job/Shell code overwrites new ownership | Early settlement or broken recovery/reporting | KTD1/U1–U3; exact generation and delayed-finalizer tests |
| Provider completion mistaken for release | Scratch removed while descendants still use it | U2/U6; combined resource closure and retained-failure proof |
| Lost response mistaken for permission to retry | Duplicate child or control mutation | Exact correlation/target reads; AE2/AE4; unknown stays unknown |
| Incorrect existing-file claims | Implementer edits a nonexistent or wrong owner | New paths marked; exact current/released comparisons before editing |
| Migration proof uses wrong runtime | Bun-only compatibility gap survives | U18 plus compiled installed migration; no Node noop evidence |
| Client fixes replace newer history logic | Lost pages or scroll/focus regressions | U14–U17 and retained timeline keepers/strobe |
| Workflow is concurrent user work | Accidental overwrite/staging | Reconcile ownership before U19; stage only intended changes |
| Device/architecture or consumer unavailable | Qualification is overstated | Keep explicit unmet gate; do not claim full parity |

### Open Questions

- **Deferred; deployment-only:** DB default/channel policy at https://github.com/krafczyk/opencode/issues/1 remains unresolved. Explicit synthetic DB selection permits all planned implementation and isolated checks; no deployment default is chosen here.
- **Deferred to U7:** Which exact installed CE consumer revision is to be qualified? Record the available approved version before that integration check. Missing capability is reported; adapting a separate consumer repository is not implicitly authorized.
- **Deferred to U17/U20:** Availability of an isolated Android Chrome device/emulator and compatible ARM64 execution host is not established. Their qualification gates remain required for the corresponding claims.
- **Deferred to U19:** Release suffix and remote publication binding are not selected. Local validation uses a clearly non-published fixture identity; actual release selection/publication needs approval.

These do not block beginning implementation. They can block individual integration or qualification claims and must not be converted silently into defaults.

---

## Documentation and Landing Strategy

Update `docs/mkchad/v245-port.md` after each coherent verified boundary. Keep historical port notes historical. Document public plugin behavior, editor targeting, controls, migration support and release qualification where those units change the contract. Every affected public API needs documentation of inputs, outputs, failure and side effects.

Commit verified coherent changes locally using repository-style messages. Inspect status/diffs/staging before each commit and exclude unrelated user work. Do not broadly stage, amend, push or open a PR. Preserve the current port branch and its ancestry; production pins and parent gitlinks remain unchanged.

---

## Definition of Done

- Every R-ID is covered by its implementation units and observable verification; all eight functional groups have explicit dispositions in the current evidence ledger.
- U1–U19 retain modern upstream neighbors and the released contracts. U20 qualifies their integrated behavior rather than aggregating old success counts.
- Exact resource, serving, permission, scratch, editor, control, reconciliation, touch and Bun-history scenarios pass at their owning boundaries.
- Public APIs, generated clients and documentation agree; generated checks, full root check and changed-GUI lint pass.
- Installed artifacts have recorded source/tree/toolchain/hash identity, embedded-web proof and the tested capability set. Architecture/device gaps remain unmet gates, not implied passes.
- No abandoned adaptation code or test-only production seams remain in the intended diff. Preserve unrelated files and task artifacts needed for diagnosing incomplete work.
- Coherent verified changes are locally committed; no unauthorized remote shipping, deployment, restart, private-data access or migration occurred.
- Any unresolved P0/P1 finding blocks completion unless the user accepts it. Accepted/deferred findings and unrun verification are stated honestly; full parity is not claimed while required gates are unmet.

---

## Sources & Research

- `docs/mkchad/v245-port.md`: authoritative current groups, committed boundaries, isolated toolchain and receipts.
- `docs/mkchad/v2-port.md`: historical compatibility/ownership map and installed-evidence limitations; old command/tool paths are not current instructions.
- Released `c0f406d553` versions of `packages/plugin/src/effect/mkchad.ts`, `packages/schema/src/mkchad-controls.ts`, `packages/schema/src/mkchad-editor.ts` and associated implementation/tests: contract references only.
- Current `packages/core/src/job.ts`, `packages/core/src/shell.ts`, `packages/core/src/session/subagent-job.ts`, `packages/core/src/session/run-coordinator.ts` and `packages/core/src/session/native-resources.ts`: native lifetime owners to extend.
- Current `packages/client/src/solid/data.ts`, `packages/client/test/solid-data.test.ts`, `packages/app/AGENTS.md` and `packages/app/perf/README.md`: newer reconciliation, UI lifecycle and performance constraints.
- Current `packages/core/src/database/v1-migration.bun.ts` and `packages/cli/script/package-mkchad-release.ts`: runtime-specific history and artifact boundaries.

Research limits: repository/learnings research returned usable inputs, but several suggested paths were corrected against exact tracked files. Optional agent-native research was cancelled; delegated flow analysis was interrupted by a server restart and yielded no findings. The coordinator's flow pass supplied the acceptance examples and target/settlement/loss scenarios above. No external research, runtime experiment, test or build was used as new qualification evidence during planning.

Review coverage: local confidence and document checks corrected stale owner paths and tightened child-environment and migration boundaries. Resumed document review completed across coherence, feasibility, design, security, scope and adversarial lenses with no actionable findings or FYI observations. Cross-model corroboration did not run because this OpenCode host had no attested route under that workflow. Document review establishes neither implementation parity nor the pending consumer, device and architecture capabilities.
