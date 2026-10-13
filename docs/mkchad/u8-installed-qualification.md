# U8 installed native qualification

`script/mkchad/qualify-u8.ts` is an opt-in, deterministic qualification command.
It installs an **explicit local direct tarball** offline with scripts disabled,
checks the installed executable against its package checksum, and runs
`installed-u8.py` through the existing MkChad lifecycle and Java TLS broker. It
does not initialize a source Core application graph. Native fixture plugins use
the compiled host's public Promise/Effect APIs and actual tool registrations.

## Prerequisites and invocation

Use an isolated source snapshot with the provisioned frozen v2 dependencies and
authorized Bun. Canonical stale-v1 `node_modules` are unsuitable. Initialize clean
HOME, every XDG/config/cache/temp/service root, npm configuration and explicit
`OPENCODE_DB` **before Bun starts**, including preloads. The U8 `run.py` supervisor
provides that bootstrap; see [the port boundary](v2-port.md) for its inventory.

This host explicitly authorizes `/data1/matthew/mkchad-v1-v2/u8` when `/tmp` lacks
quota. The fixture admits only that exact additional task prefix; adjacent tasks,
existing/noncanonical roots and inherited environment fields remain refused.
All new build outputs, installs, runtime roots and retained evidence belong there.

Freeze the exact copied source inventory/tree before compilation. Use a **fresh**
build output namespace: the existing builder removes its selected outdir. Build
glibc Linux x64 with embedded web and frozen prerequisites, then privately pack:

```sh
python3 "$RUN" u8-build packages/cli /usr/sbin/bun run build \
  --target=opencode-linux-x64 --skip-install --outdir="$NEW_BUILD/output"
python3 "$RUN" u8-pack packages/cli /usr/sbin/bun run script/package-mkchad-release.ts \
  --build-dir "$NEW_BUILD/output/cli-linux-x64" --output-dir "$NEW_BUILD/packages" \
  --target linux-x64 --version 2.0.26-mkchad.0
python3 "$RUN" u8-installed packages/cli /usr/sbin/bun run ../../script/mkchad/qualify-u8.ts \
  "$NEW_BUILD/packages/opencode-ai-2.0.26-mkchad.0-linux-x64.tgz" \
  "$NEW_BUILD/source-identity.json" "$READ_ONLY_MKCHAD_CHECKOUT" \
  "$EXISTING_NODE_EXECUTABLE" "$EXISTING_NPM_CLI_SCRIPT"
```

All five qualification arguments are absolute paths. The source identity JSON
requires `baselineCommit` and `snapshotTree` as full lowercase Git object hashes;
these are caller-supplied frozen provenance, not inferred from the version label.
Record the inventory, immutable copied files, exact commands and build dependencies
separately. Do not use `--skip-web-ui`, download prerequisites or substitute a
runtime. Re-freeze/rebuild after any production runtime change.

Node/npm are used only for the offline local tarball installation; the application
remains compiled Bun. MkChad, Neovim, Java, curl, Python/pidfds and native pinned
build prerequisites must already be available. The MkChad checkout is read-only.
Qualification uses its production lifecycle, explicit foreground `serve`, fixed
username `opencode`, a fresh synthetic password over private transport and
CA-validated TLS. It performs no native daemon discovery/replacement/resume.

## What the proof measures

The local provider emits deterministic real model tool calls. Cases exercise:

- Native `ce_task_prepare`/`ce_task` aliases and CodeMode's canonical outer call
  identity; awaited progress before child preparation and native permission source.
- General inherited, agent-default and explicit model/variant selection; unknown,
  missing and primary agents, unavailable models/variants, depth and read denial.
  Each refusal requires successful exact preparation, the exact parent/`ce_task`/
  call ID and case-specific native diagnostic, plus no child side effect.
- Native file/directory/quoted-path/agent/data-attachment materialization in actual
  projected child input and provider requests; forged model fields are not authority.
- Real shell cwd/environment probes in siblings, parent inheritance, independent
  snapshots and scratch overlays.
- Strict identical/conflicting/cancelled/restart retries, command continuation once,
  direct versus synthetic delivery, pending queue and accepted queued generations,
  and ordered batched steers while a real provider request is held.
- Exact child/input/Job/drain generations and completed native assistant serving
  records; discarded native result reconciliation without another dispatch.
- A real background process accessing scratch after the child's final answer and
  after acknowledged cancellation; refusal until actual resource closure. The final
  assistant must be completed and non-error before measurement, and its exact ID,
  model and child delivery must appear in settled native serving evidence.
  Cancellation requires `interrupted: true`, eventual exact `cancelled` settlement,
  and no automatic child provider continuation after acknowledgement.
- A separate actual native shell-acquisition finalizer held across activation
  unload/reload, fresh exact reconciliation, and notification-delivered retained
  receipts. Native background completion's history-consumption path is exercised;
  arbitrary 25-entry eviction remains covered by the source owner tests.
- Depth-2 **tracked-to-tracked** foreground and background dispatch through public
  native hooks: the grandchild's actual prompt-admission Job Scope finalizer holds
  both exact receipts through completed outer/inner answers and partial release.
  Background activation unload/reload cannot release either owner or wake work.
  The Server acquires the existing process-global Subagent owner at application
  lifetime, so completed drains releasing their Location references do not discard
  retained receipts during reload while native Job finalizers remain held.
  Successful final release permits independent exact settlement/acknowledgement.
  Fixture depth 2 is temporary; default-depth refusal is checked before and after it.
- Observe/reconcile/retire provider-count invariants, wrong-reference refusal,
  acknowledgement becoming unknown, and installed restart refusing historical
  identities without restoring delivery authority or resuming provider work. Restart
  carries a separate settled **unacknowledged** receipt, asserts exact observe and
  reconcile facts immediately before stop, and requires both to be unknown afterward.

The public shell hook's acquisition finalizer delays the next model step. It is
therefore a separate case from the independently backgrounded process continuing
after a final answer. Neither case substitutes a status mock for native resources.
The private Unix control listener only binds trusted synthetic data or reads public
plugin observations; readiness polling never repeats a mutating control request.

## Receipts, failure and teardown

Fresh `q-*` install roots retain offline-install logs, `installed-identity.json`,
fixture process evidence and a pointer to a fresh short `t-*` runtime root. Runtime
receipts retain source hashes, isolated roots, named cases, real provider requests,
plugin observations, individual managed command results and process births/argv.
Artifact identity records binary/package/web hashes and Bun version/revision
separately from source provenance and measured capabilities.

Every HTTP/control operation and poll has a deadline. The Python proof has a
180-second overall bound and a bounded cleanup tail; its supervisor allows 240
seconds. Failures preserve evidence, release only task-owned gates, request managed
stop, close the local provider and signal only already-retained pidfds of exact
task-owned roles/descendants. Cleanup requires state/control absence, capture of
every managed generation and death of all captured processes. No recursive deletion
or serialized-PID recovery occurs. Forced supervisor death is not crash-cleanup
proof; do not adopt an interrupted fixture's PIDs from receipts.

Each explicit gate release and cleanup stage is error-isolated. Managed stop,
watcher/provider closure and bounded retained-pidfd teardown are always attempted;
cleanup failures are collected and reported after those attempts. A primary failure
remains primary, with cleanup failures attached and retained in the receipt. Cleanup
failure cannot produce a passing qualification result.

Credential-free guard negatives run with
`python3 test/fixtures/mkchad-v2/u8-guards.py` from the isolated CLI snapshot. For
live discriminating controls, append `no-op-interrupt` or `release-write` as a sixth
argument to `qualify-u8.ts`. These task-only controls **must fail qualification**:
the former substitutes a no-op interrupt without touching the owned child; the
latter first proves a real task-owned process is live with retained handles, raises
a named primary failure, then injects `OSError` only at its exact teardown release
write. Validate their exact expected failures and complete cleanup receipts
separately. An arbitrary nonzero exit is not a successful negative control.
The final production-runtime proof omits this argument and has no fault injection.

## Acceptance and limits

This is the U8 host mechanism proof, **not the U9 CE adapter**. Carrier/role/model
routing policy, consumer fallback and actual CE filesystem cleanup remain U9–U12.
Retirement only acknowledges exact settled ownership and leaves scratch intact.
Unknown/unsettled never authorizes fallback or scratch release. Model/variant
records are native host observations: physical provider remains `unverified`, and
absent native variant evidence remains `unverified`.

Architecture scope is native glibc Linux x64 with deterministic loopback transport.
Accepted U7 operator/container evidence is a prerequisite, not rerun here. Paid
providers, outer SIF qualification, publication, live activation, coordinator root
checks, review and final acceptance are separate gates. Same package version does
not equate artifacts. Execution diaries and exact receipts stay in task artifacts,
not this guide or the canonical plan.
