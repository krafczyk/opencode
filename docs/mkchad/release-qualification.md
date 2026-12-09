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

The workflow's retained release policy is unchanged:

- Only release/rehearsal tags are triggers. Their peeled commit must match the
  checkout and be reachable from protected `mkchad` or `mkchad-v1`. The feature
  branch is not made publishable by relaxing that policy.
- Rehearsal tags cannot enter publication. Release publication requires the
  `mkchad-release` environment approval and repository immutable-release setting.
- Both architecture assets and `SHA256SUMS` are required. Existing releases or
  drafts refuse rather than being overwritten or implicitly reconciled.
- Tag identity is rechecked after approval and before/after publication. A complete
  draft and downloaded checksum evidence precede publication; published identity,
  complete assets and immutability are checked afterward. No clobber path is added.

These remote gates were retained, not exercised or newly certified locally. No
GitHub credential/API access, release mutation, tag push or workflow trigger was
used for U19.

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
