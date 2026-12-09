# MkChad candidate release qualification

U19 integrates the retained release workflow with the current CLI build layout.
U19 alone does **not** qualify an installed OpenCode candidate. The bounded U20
x64 evidence below does not select a release suffix or authorize a tag push,
workflow run, publication or deployment. See the
[port evidence ledger](v245-port.md) for integrated qualification status.
`2.4.5-mkchad.0` is only a local, nonpublished fixture identity.

## Build and package ownership

- Build from the selected source in `packages/cli`, using the pinned Bun 1.4.4
  compiled-executable path, not `build-node.ts` or an interpreted entry point.
- `OPENCODE_VERSION` supplies the full managed version. Its base must match the
  source manifest. `OPENCODE_TARGET=linux-x64` or `linux-arm64` selects the glibc
  target explicitly. The workflow uses matching native Linux runners.
- `script/build.ts --single --skip-install --outdir=<owned-build-directory>`
  deletes that output directory before building. Use a dedicated disposable
  directory, never a package, shared build root or reviewed artifact directory.
  `--skip-install` skips the build script's dependency install, **not** all network
  access. Keep the existing dependency/toolchain pins.
- Managed builds must build and embed the current web app; `--skip-web-ui` refuses.
  Outputs are `cli-linux-x64` and `cli-linux-arm64`, each containing
  `bin/opencode`, `package.json` and the validation sidecar `app-archive.bin`.
- The build records the existing source descriptor, binary/web SHA-256 hashes,
  Bun version/revision and available PTY metadata. That descriptor identifies the
  selected upstream pin; it is not an attestation of the integrated fork commit
  or runtime capabilities. Record the actual fork commit/tree separately.

The local packager accepts only the two glibc targets and full `X.Y.Z-mkchad.N`
versions. It uses the existing compatibility validator, checks matching generated
metadata, executable permission, ELF64 architecture, binary/web checksums and a
nonempty decodable compressed web archive with `index.html`.

From `packages/cli`, packaging an already prepared build uses:

```sh
bun run script/package-mkchad-release.ts \
  --build-dir "$BUILD_ROOT/cli-$TARGET" \
  --output-dir "$ASSET_ROOT" \
  --target "$TARGET" \
  --version "$APPROVED_VERSION"
```

Run executable checks only through the approved isolated task launcher, with fresh
HOME, all XDG/cache/tmp/service roots and explicit synthetic `OPENCODE_DB`. The
workflow prepares equivalent runner-local roots before setup/build/smoke steps.
It never needs live history or implicit background-service discovery for this
packaging smoke check.

The output is `opencode-ai-<version>-<target>.tgz`, a private direct-install npm
package containing only `package.json` and `bin/opencode`. The web sidecar is not
an extra installed file: the real build embeds it in the executable. The packager
validates the sidecar but cannot by itself prove its bytes are embedded. Existing
tarballs cannot be replaced; atomic local publication fails on an existing asset
and removes only its own staging directory.

## Local test configuration

Default CLI tests keep the portable manifest, archive, packaging and source
provenance checks enabled. Task-bound fixture and updater qualification is skipped
unless `MKCHAD_FIXTURE_TEST_ROOT` is explicitly set; the skipped suite names state
that requirement. There is no historical machine-path fallback.

The root must already exist, be absolute and canonical, and be beneath one of the
task directories authorized by `script/mkchad/fixture.ts`. For this v2.4.5 task use
the operator-approved `/data1/matthew/mkchad-v1-v2/v245/fixtures` (or an existing
subdirectory). The harness creates exclusive children and retains their evidence;
it does not provision missing parents or authorize arbitrary write roots.

From `packages/cli`, through the approved isolated launcher:

```sh
env -u MKCHAD_FIXTURE_TEST_ROOT bun test --timeout 30000 \
  test/mkchad-fixture.test.ts test/mkchad-update-refusal.test.ts \
  test/package-mkchad-release.test.ts test/mkchad-provenance.test.ts test/app-archive.test.ts

env MKCHAD_FIXTURE_TEST_ROOT=/data1/matthew/mkchad-v1-v2/v245/fixtures \
  bun test --timeout 30000 test/mkchad-fixture.test.ts \
  test/mkchad-update-refusal.test.ts test/package-mkchad-release.test.ts \
  test/mkchad-provenance.test.ts test/app-archive.test.ts
```

Installed qualification is separately opt-in: `MKCHAD_FIXTURE_EXECUTABLE` selects
the native executable test; `MKCHAD_PACKAGE_TARBALL` selects the offline install
test. Both require the explicit approved root and full lowercase 40-character
`MKCHAD_FIXTURE_COMMIT`/`MKCHAD_FIXTURE_TREE` build identities. The native test
requires an existing executable artifact beneath an authorized task directory.
The package test also requires `MKCHAD_PACKAGE_NODE` (executable Node binary) and
`MKCHAD_PACKAGE_NPM` (readable npm CLI script). Artifact/tool paths must be absolute
and accessible. Without both the task root and its artifact selector an installed
test is skipped with those requirements in its name. Once both are set, incomplete
prerequisites fail before fixture creation or installation rather than falling
back. A skip is not installed evidence. These tests neither build an artifact nor
establish that an older artifact qualifies newer source.

## Workflow smoke and publication boundaries

The package step installs the local tarball into a runner-owned prefix with npm
offline and lifecycle scripts/audit/funding disabled. It expects
`opencode v<version>` from `--version`. Managed `upgrade` must exit nonzero **and**
report the existing MkChad refusal. The shell captures that expected failure
without `set -e` aborting before the diagnostic check. The source updater tests
separately prove refusal before network/install detection; a matching string from
a synthetic executable is not that proof.

The release source-branch policy accepts independent versioned fork branches:

- Only release/rehearsal tags are triggers. Their peeled commit must match the
  checkout and be reachable from remote `mkchad`, `mkchad-v1`, or a branch matching
  `mkchad-X.Y.Z` with three decimal numeric components, such as `mkchad-2.4.5`.
  Versioned branches can retain an independent linear fork of their upstream tag;
  merging the port into the older `mkchad` branch is not required. Similar names
  with missing components, suffixes or nonnumeric components are not eligible.
  The matching branch must be pushed before its release tag. Missing or unrelated
  remote branches refuse publication; stale local tracking refs do not qualify.
- Rehearsal tags cannot enter publication. Release publication requires the
  `mkchad-release` environment approval and repository immutable-release setting.
- Both architecture assets and `SHA256SUMS` are required. Existing releases or
  drafts refuse rather than being overwritten or implicitly reconciled.
- Tag identity is rechecked after approval and before/after publication. A complete
  draft and downloaded checksum evidence precede publication; published identity,
  complete assets and immutability are checked afterward. No clobber path is added.
- Draft creation uses the existing verified tag, without an explicit `--target`
  commit. Supplying `target_commitish` can trigger GitHub's workflow-write check
  when the release commit differs from the default branch's workflow files;
  `GITHUB_TOKEN` cannot acquire that permission. Omitting this redundant argument
  retains `--verify-tag` and all explicit tag/commit checks without widening token
  permissions. The actual draft shell has offline argument/refusal regression
  coverage in `packages/cli/test/mkchad-release-workflow.test.ts`.

These remote gates were retained, not exercised or newly certified locally. No
GitHub credential/API access, release mutation, tag push or workflow trigger was
used for U19.

### Published `.1` recovery (2026-12-09)

The operator subsequently authorized release and explicit publication recovery.
Run [48234189790](https://github.com/krafczyk/opencode/actions/runs/48234189790)
validated `c6744292fe73c4f536936f8a89e38c9f6984a4b5`, built both native packages,
and passed the workflow's version/updater smoke checks. It failed only when draft
creation returned HTTP 403 under `GITHUB_TOKEN`, despite `contents: write`.
The redundant `--target` argument above was removed; tag verification, approval,
immutable-release and asset/checksum gates were not weakened.

The approved recovery reused artifacts 16252200871 (x64) and 16251127725 (ARM64),
not a rebuild. Their downloaded ZIPs match the API-recorded SHA-256 digests. Exact
tar member sets, managed version, ELF architecture and manifest binary checksums
were independently verified without executing the downloaded binaries. The actual
workflow asset/draft/publication shells then ran through the operator's existing
GitHub CLI credential context. Both the complete draft and published assets were
downloaded again and checked against the generated `SHA256SUMS` before acceptance.

| Published package                            | SHA-256                                                            |
| -------------------------------------------- | ------------------------------------------------------------------ |
| `opencode-ai-2.4.5-mkchad.1-linux-x64.tgz`   | `90e8da82f032304ae6083169869c81b28b0c38e95104bd6f910749ad0fee2907` |
| `opencode-ai-2.4.5-mkchad.1-linux-arm64.tgz` | `dcfa507632c7b6b6c1d106cec4338ee7cc5e867b311d9e4ce537928e99ac69bc` |

[Release 475741344](https://github.com/krafczyk/opencode/releases/tag/v2.4.5-mkchad.1)
is published with `immutable: true`, the exact two packages and `SHA256SUMS`.
Annotated tag object `298e4c87af4d290d82f5370195381244148d3de7` still peels to
`c6744292fe73c4f536936f8a89e38c9f6984a4b5`; no tag was moved, deleted or recreated.
The workflow repair is a later branch commit, not the release's build identity.

The actual draft-shell regression fails before the fix, then passes all three
cases (verified tag, changed tag, unavailable remote) ten consecutive times.
The focused workflow/packager group passes 21 cases with the existing installed
opt-in skipped. Canonical root check, workflow shell syntax and publication
ShellCheck pass. Recovery evidence is retained task-locally under
`/data1/matthew/mkchad-v1-v2/v245/release-recovery/`, with isolated verification
receipts under `runs/release-publish-*`.

The original Actions run remains failed; it was not rerun with a modified tag.
Successful operator-authenticated publication does not claim a fresh hosted
`GITHUB_TOKEN` run passed. Native ARM64 build/version/updater smoke is not full
ARM64 capability parity, and physical Android/touch selection remains unqualified.
No deployment, runtime pin, live database or DB/channel policy changed.

## Local U19 evidence and remaining gates

- Packaging baseline: 16 passes, one installed opt-in skipped. The final focused
  package/provenance/updater/archive group passes 49 cases, including two added
  packager-boundary table entries for malformed identity and changed web bytes;
  the installed opt-in remains skipped. CLI typecheck and scoped lint pass.
- Local dry validation parses the actual workflow YAML, syntax-checks its shell
  blocks and runs ShellCheck on the three changed package steps. The actual pack/
  smoke shell passes with a tiny task-owned compiled fixture and real offline npm
  install; unexpected updater success and unrelated failure both reject. This is
  shell/packaging integration evidence, **not an OpenCode candidate execution**.
- Build-command routing is checked with a recording shim for both targets, not a
  real application build. The retained existing-release guard is checked against
  absent/present synthetic bindings using a local `gh` stub, never a remote API.
- Task-local receipts and the exact workflow backup are indexed in
  `/data1/matthew/mkchad-v1-v2/v245/u19-handoff.md`. The old artifact path and version
  expectation fail locally; after correcting those two assumptions in the dry
  command, the old `set -e` handling still fails on the expected refusal.

Read-only prerequisite inventory found the committed model snapshot and x64 PTY
0.6.0 payload, but no cached ripgrep 16.0.0 payload for either Linux target and no
installed ARM64 PTY package. The existing ripgrep resolver would download on a
cache miss. No helper/runtime download or dependency provisioning was attempted.
Web-build success, the remaining native dependency closure and Bun target-runtime
availability are not established by that inventory.

U20 must separately record the selected commit/tree, toolchain, artifact hashes,
installed identity, actual embedded-web serving and the capabilities exercised
with synthetic data. A real compiled build/install, installed updater refusal,
managed authenticated readiness, CE/editor/controls/history/compaction integration
and native runtime checks remain unrun here. Static ARM64 ELF metadata or a
cross-build is not ARM64 runtime parity; compatible hardware execution is separate.
Physical Android/touch qualification also remains separate. Do not claim release
readiness or full parity from U19's fixtures.

## Bounded U20 source follow-up

The additional `424542f7c7` model-limit contract is retained by upstream 2.4.5's
OpenAI transform, which no longer lowers catalog capacity. The existing catalog
keeper now checks context/input/output limits for GPT-6 Astra, GPT-6.1 Sol and
GPT-5.10 under synthetic ChatGPT authentication. Eligibility, authentication and
compaction policy are unchanged; this is not real-provider capacity evidence.

The additional `470a74c535` inactivity contract needed a bounded adaptation:
pending native Forms/permissions now retain their cached Location and the owning
Session's cached ancestors across Locations, including when ancestors are idle.
Global Forms retain their Location without requiring an active Session. Waiting
does not consume the inactivity window; settlement restores ordinary idle eviction.
The newer active-execution/background-Job retention, configurable idle timeout,
default/private instance ownership and explicit interruption/shutdown are preserved.
Unlocated standalone Forms have no Location to retain. Pending input is not made
durable across process restart.

Two new TestClock cases exercise global Form retention/answer/idle eviction and
a waiting child with idle parent/grandparent Locations. They supplement, rather
than duplicate, the existing tracked question/permission waits, Client snapshot
races and web/TUI descendant hydration. Receipts and bounded source-group
dispositions are indexed in the task-local `u20-source-handoff.md`.

These source checks do not complete U20 or establish installed behavior. Subsequent
x64 candidate evidence is recorded below; ARM64 runtime execution, physical
Android/touch selection and coordinator-owned final integrated checks/review remain
open. Strobe/provisioning/calibration/benchmarking is explicitly waived for strobe;
no performance claim is implied.

## Bounded U20 compiled and installed Linux x64 evidence

**Historical, superseded for corrected-source qualification.** This section retains
the exact original `afbe09f5d2` evidence; it does not qualify subsequent runtime
corrections. The new candidate and its independent identity are recorded below.

The operator separately approved retrieval of required, already-pinned x64 builder
payloads. The only newly retrieved payload was ripgrep 16.0.0
`x86_64-unknown-linux-musl`, from the exact release URL in the existing resolver.
Its archive matches the source-pinned SHA-256
`54268ab4643c00a290a29b0086066d64b3f56236dd805ec64629a86f9bd29fd0`.
No dependency/lock/pin change, system installation, ARM64 helper retrieval or
strobe provisioning occurred.

The real managed CLI was built once, with web and ripgrep enabled, from clean fork
commit `afbe09f5d2e38445b1b9654245f2be61124ec7f2`, tree
`c6f4e5ef87a5f4c9d52d673796511d741c4a5cea`, using Bun 1.4.4 revision
`38afee6c84fcf48c0edb2466aa4b27d287a59c30`. Later edits affect only this guide and
the installed test's task-root selection; the artifact is not described as built
from a later final commit. Its source descriptor still advertises source provenance
only, not blanket runtime capability certification.

| Local artifact                            | SHA-256                                                            |
| ----------------------------------------- | ------------------------------------------------------------------ |
| Compiled and offline-installed executable | `011a36ad1544913d7ca62c0e01728473f4562c84226988a4ea4f13efdd5d43bf` |
| Web archive validation sidecar            | `f2f50482219254ccad620ddb5a00fd99a992584d70f3a6c513cbe3260012d4ef` |
| Direct-install x64 tarball                | `1dfcc51181296ab5feaa3bfc44804b0bb3b8891a7f000c0b50bea52ac2d4ce87` |

The actual `package-mkchad-release.ts` packaged this candidate; npm installed only
that tarball offline into a synthetic prefix. The existing installed opt-in passes
one case (25 assertions): managed version, authenticated explicit `serve`, actual
embedded HTML/JavaScript, native plugin activation, deterministic model response,
explicit-server PTY TUI and four nonzero managed-upgrade refusals with unchanged
executable bytes. Source updater tests remain the ordering proof for refusal before
network/install callbacks; the installed check does not instrument all outbound I/O.
The opt-in now honors the existing `MKCHAD_FIXTURE_TEST_ROOT` convention rather than
requiring the historical `/tmp` task path. Set that variable to the approved fixture
root alongside `MKCHAD_PACKAGE_TARBALL`, `MKCHAD_PACKAGE_NODE`,
`MKCHAD_PACKAGE_NPM`, `MKCHAD_FIXTURE_COMMIT` and `MKCHAD_FIXTURE_TREE` when using it.

Additional task-only journeys exercise the installed executable, not source-host
substitutes:

- Authenticated `/api/info` matches the owned child PID and synthetic temporary
  root; anonymous requests refuse. Served HTML and its referenced JavaScript/CSS
  bytes match decompression of the actual build's web archive, not just its sidecar
  checksum. This proves matching embedded serving, not a mounted web-control test.
- The exact approved CE consumer 3.20.0 (main SHA-256
  `289aca4d0a69552882ed33bffc90a44c1fc829ffcf74140a684eaaae4a83b5c1`)
  loads read-only in the compiled host. Real delivered input drives prepare,
  dispatch, native child reference materialization and a native child Shell call.
  An observational wrapper forwards all operations to the real host: it records
  exact native settlement, serving facts, released scratch environment and deleted
  owned scratch before retirement, followed by an unknown retired reference.
  Physical-provider identity remains unverified; no external provider is contacted.
- Generated clients exercise inspection, idle context reload, same-directory noop,
  actual same-Project Git-worktree directory change, stale-source refusal and exact
  Location reload. The paired installed PTY TUI consumes an append action without
  submitting, reports completion, and rejects a closed original target. Existing
  transcript entries survive; directory change adds its native location-switch
  record. This does not requalify every source fence/uncertainty failure matrix or
  the mounted web controls.
- Both existing synthetic legacy and released-schema fixtures migrate through the
  installed Bun importer, retain attachment/answer/completed-compaction history,
  complete native manual compaction, reopen in a new owned fixture process and
  continue using the new checkpoint. These are migration-registry cutoff fixtures,
  not byte-identical historical databases. A separate installed journey completes
  automatic compaction with configured ceiling 50000, model context 200000 and
  synthetic previous prompt usage 60000. This is deterministic ceiling/continuation
  evidence, not provider capacity measurement or the full lower-native-limit matrix.

All executable commands use the approved isolated supervisor. The upstream builder
has fixed in-tree `packages/app/dist`, `packages/cli/.cache/bun-app-archive.bin` and
ripgrep-cache paths; these were absent before this build. Their outputs remain
ignored beneath the approved task root, with only the exact missing x64 ripgrep
cache entry symlinked to a task-owned payload directory. No unrelated cache was
deleted. Build warnings (native-config import extensions, CSS optimization and
chunk size) remain recorded, not treated as a clean lint result.

Exact commands, intermediate harness failures, helper hashes, per-asset hashes,
consumer identities, runtime/teardown evidence and remaining gates are indexed in
`/data1/matthew/mkchad-v1-v2/v245/u20-installed-handoff.md`. No production runtime
fix or test-only production seam was needed. Process-death recovery, transitional
starting/stopping/failed lifecycle forcing, real-provider capacity, ARM64 execution,
Windows/macOS and physical Android/touch selection were not qualified by this slice.
Controlled fixture close/reopen is not crash recovery. Root check, GUI lint,
generated stability and independent final review remain coordinator-owned gates.
Default database/channel policy issue 1 is unchanged: all databases here were
explicit and synthetic. U20 remains incomplete; no deployment, publication,
architecture parity, performance or full-port completion claim follows.

## Corrected-source Linux x64 candidate qualification

The corrected candidate was built once from clean branch `mkchad-2.4.5`, commit
`3fd2dbb8fe66cc769f231f196928fe56918a0c4a`, tree
`066777ff3839de08785666591280bb3518509c27`. Bun is the approved local 1.4.4,
revision `38afee6c84fcf48c0edb2466aa4b27d287a59c30`. The checkout remained clean
through all installed journeys and the pre-documentation audit; subsequent edits
are documentation only. No later documentation commit is the build identity.
`2.4.5-mkchad.0` remains a local fixture version, not a selected release.

The actual builder used `OPENCODE_TARGET=linux-x64 --single --skip-install` and a
new dedicated `build/final-x64-3fd2dbb8fe` output directory under the approved task
root. Web and ripgrep were enabled. The already-cached pinned x64 payload was
reused; no payload download, dependency/pin/tool change or ARM provisioning ran.
Fixed in-tree ignored app/archive outputs were regenerated. Vite native-config,
12 generated-CSS optimization and chunk-size warnings remain in the build log.
The actual release packager produced a new tarball, installed by actual offline
npm with lifecycle scripts, audit and funding disabled into a new synthetic prefix.

| Corrected local artifact                  | SHA-256                                                            |
| ----------------------------------------- | ------------------------------------------------------------------ |
| Compiled and offline-installed executable | `1ef406a98bfd6bcc6243ac5935e836c64349afee1d2cef27a36e90acba0013ae` |
| Web archive validation sidecar            | `1d16d0d3718356391e1c7bfaa6ff076fcd2acfc549b49cbaf3f01f22a95cea69` |
| Direct-install x64 tarball                | `ef99b2026404c626137c3d380ff99f5e687d3a34ead347d20b6dcf393744cc4b` |

Bounded checks against that installed executable pass:

- Both installed opt-ins use explicit approved fixture roots and full artifact/
  source/tool selectors: two distinct cases, 33 and 15 assertions respectively.
  They cover authenticated owned-child readiness, explicit-server clients/TUI,
  native plugin/provider execution and four managed-upgrade refusals. Filtered
  cases are not passes; no source regression matrix is counted as installed proof.
- Authenticated serving matches the actual archive's HTML and all 91 referenced
  JavaScript/CSS assets byte-for-byte. HTML SHA-256 is
  `b84163ad88a5452f297c2f8543ee30f155b0922895e2b2f178e43429a33401ed`.
  This is embedded serving, not a mounted web-control journey.
- The same approved read-only CE 3.20.0 consumer (main SHA-256
  `289aca4d0a69552882ed33bffc90a44c1fc829ffcf74140a684eaaae4a83b5c1`)
  performs real prepare/dispatch/native child Shell/observe/scratch cleanup/retire
  in the compiled host. Native assistant serving is observed; physical-provider
  identity remains unverified. The paired actual TUI/editor and generated client
  exercise edit-only append, closed-target refusal, inspection, context/Location
  reload, same-Project worktree movement and stale-source refusal.
- A new post-move generated-client prompt carries old `expectedPlacement` plus a
  nonexistent file reference. The installed API returns HTTP 409 `ConflictError`,
  before preparation/admission; inbox and history remain unchanged. This narrow
  check does not replace the source-owned full placement/origin/refusal matrix.
- Both synthetic legacy/released-schema lineages migrate through the installed
  Bun importer, preserve historical attachments/answers/compaction, compact,
  gracefully reopen and continue from the checkpoint. A separate journey observes
  automatic compaction at configured ceiling 50000 under synthetic prior usage
  60000 and model context 200000. These remain synthetic lineage/usage fixtures.
- **External owned-process death recovery:** a task-only supervisor retains the
  actual `Bun.spawn` child handle for explicit `serve --service` in fresh synthetic
  roots. This mode enables the existing boot recovery owner; no `opencode service`
  command, live registration, PID rediscovery or production recovery seam is used.
  The offline model is held after durable claim/admission and before response.
  Only that newly launched child receives SIGKILL; proven exit precedes explicit
  successor launch against the same synthetic DB. The claim survives death with
  attempts 0, the held successor shows attempts 1 on the same claim/input, and
  completion clears the claim and resets attempts. Completed warmup history stays
  unchanged, original user IDs occur once, and exactly one restart notice and one
  recovered answer are observed. This is one root-Session SIGKILL case, not a
  parent/child recovery matrix, daemon failure, power-loss or exactly-once claim.

Exact new paths, helper/tool/consumer/asset hashes, stable host replay commands,
receipts and owned-child exit evidence are in
`/data1/matthew/mkchad-v1-v2/v245/final-x64-handoff.md` and
`final-x64-command-index.json`. Archived U20 receipts/artifacts were not replaced.
The worker changed only this guide, leaving production code, tests, generated
clients and plan untouched. The coordinator subsequently updated the evidence
ledger and performed the independent reruns and final gates below.
ARM64 execution, physical Android/touch selection, Windows/macOS, real-provider
proof, mounted web controls and exhaustive native lifecycle/uncertainty/recovery
matrices remain unrun here. Strobe/provision/calibrate/benchmark stays waived and
excluded. Default DB/channel policy issue 1 is unchanged. U20/full parity and
release/deployment readiness are not established by these bounded x64 results.

### Coordinator closeout

`host-final-x64-integrated`, `host-final-x64-history`,
`host-final-x64-compaction`, `host-final-x64-recovery` and
`host-final-x64-installed` independently pass against the exact corrected artifact
above, each in new synthetic roots with verified child teardown. The recovery
rerun again observes durable claim survival, one automatic attempt after proven
owned SIGKILL, unchanged original inputs and successful claim release. No live
service was restarted and no prompt was resubmitted to simulate recovery.

Canonical `host-final-root-check`, full-port `host-final-gui-lint` and
`host-final-generated` pass. Existing unrelated repository lint warnings remain;
the changed-GUI gate is zero-problem. Eight focused browser keepers also pass
against a freshly built fixture bundle: seven on a non-secure HTTP origin and the
unchanged Clipboard API neighbor on its intended loopback origin. The initial
combined browser receipt retains its one wrong-origin failure; it is not relabeled
green. Source/browser and actual installed evidence remain distinct.

All ten independently validated review findings have focused verified corrections.
There is no second full-branch-review or cross-model corroboration claim. The
known out-of-scope e2e typecheck diagnostics remain unresolved, not hidden by the
canonical root check. Native ARM64 and physical Android/touch selection still lack
the required qualification; U20/full parity remains open. Strobe is waived, not
passed, and no publication, release suffix selection, deployment or DB-policy
change is authorized by this closeout.
