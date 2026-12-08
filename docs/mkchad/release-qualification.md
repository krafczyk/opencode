# MkChad candidate release qualification

U19 integrates the retained release workflow with the current CLI build layout.
It does **not** qualify an installed OpenCode candidate, select a release suffix,
or authorize a tag push, workflow run, publication or deployment. See the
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

These source checks do not complete U20. No real candidate was built or installed;
installed capability/embedded-web evidence, ARM64 runtime execution, physical
Android/touch selection and coordinator-owned final integrated checks/review remain
open. Strobe/provisioning/calibration/benchmarking is explicitly waived for strobe;
no performance claim or missing-prerequisite download is implied.
