# Native MkChad v2 packages

U29 owns the local package/release-workflow boundary for R1/R20/R22, F7 and
AE2/AE13. The managed distribution is compiled Bun, direct **glibc Linux x64 or
ARM64**, with one `opencode` executable and embedded web/plugin/PTY payloads.
Source/focused success does not authorize publication, qualify an unavailable
architecture, or establish live adoption. U28's preservation changes and U22's
control consumers remain part of the integrated source.

## Build and package contract

Use the provisioned Bun 1.4.2 and pinned dependency execution tree. In this
development environment it is `/usr/sbin/bun`, with the sole current-v2 tree at
`/tmp/mkchad-v1/opencode-v2-port/u19/source`. Canonical checkout dependencies are
not a substitute. Build serially; check disposable bytes and inodes first.

From that tree's `packages/cli`, under the isolated launcher described below:

```sh
OPENCODE_VERSION=2.0.26-mkchad.1 OPENCODE_CHANNEL=stable \
  /usr/sbin/bun run build --single --skip-install --outdir="$TASK/build"
/usr/sbin/bun run script/package-mkchad-release.ts \
  --build-dir "$TASK/build/cli-linux-x64" --output-dir "$TASK/packages" \
  --target linux-x64 --version 2.0.26-mkchad.1
```

On native ARM64 use `cli-linux-arm64` and `--target linux-arm64`. `--single`
measures the executing host. An explicit `--target=opencode-linux-arm64` on x64
is a cross-build, not native qualification. Do not download another runtime,
install an emulator, or use static headers as execution evidence.

The builder's `--outdir` is destructive to the selected output directory. Select
a fresh task-owned destination. It also writes the normal app build and CLI
archive cache **inside the sole disposable source tree**; never build against the
canonical checkout or live state. Managed builds reject missing embedded web and
versions inconsistent with the CLI source manifest. The inner outputs are:

- `cli-linux-<arch>/bin/opencode`: compiled Bun executable.
- `cli-linux-<arch>/package.json`: `@opencode/cli-linux-<arch>` metadata, full
  version, Linux/CPU/glibc, U1 source descriptor, binary/web SHA-256, Bun identity,
  and `mkchad.pty: { version, sha256 }` for the helper selected for embedding.
- `cli-linux-<arch>/app-archive.bin`: build-only web validation sidecar.

`packageMkchadRelease({ buildDir, outputDir, target, version })` validates U3's
metadata/checksum/nonempty Brotli web contract and additionally requires an ELF64
little-endian executable header with machine 62 (x64) or 183 (ARM64). A matching
metadata CPU cannot disguise the opposite machine or a shell script. A header
check establishes neither executability on the intended host nor helper execution.
It throws on mismatched payloads and produces no candidate on validation failure.

The output is `opencode-ai-<full-version>-linux-<arch>.tgz`, containing exactly
`package/package.json` and `package/bin/opencode`. It has no stock installer,
wrapper, postinstall, or `opencode2` entrypoint. Existing local tarballs are never
overwritten; ordinary success/failure removes owned staging. Retain interrupted
receipts and inventory any abandoned task-owned copies before removing them.

## Source and installed identity

A managed version or U1 `upstreamCommit` is not the integrated build identity.
Record the canonical baseline commit, the actual source bytes/tree (including
uncommitted assigned changes), source/dependency snapshot comparison, build
command, toolchain, package SHA-256, installed binary SHA-256, web SHA-256, and
native helper SHA-256 separately. A historical Git HEAD in the execution tree
does not describe its actual current source. Documentation-only closeout after a
build is recorded as such rather than relabeling the measured build tree.

The installed verifier uses an absolute prefix executable and requires its digest
to match package metadata. An old/stock `opencode` earlier on PATH is a failed
selection, even with a plausible version string. Writable-prefix replacement is
refused by digest comparison before qualification. This package does not rewrite
the operator's global PATH; managed deployment/admission consumers retain their
own identity checks. The smoke includes an intentional old-binary PATH shadow,
observes the mismatch, and continues only with the exact installed executable.

Runtime capability evidence is distinct from package metadata. `/api/info`
currently advertises native `persistentPty`, not a new wire-level MkChad capability
list. The opt-in smoke observes full version/PID/authentication, actual plugin-host
`subagentPermissions`, `subagentScratch`, delivery/tracking/text-projection seams,
generated-client inspection/context reload and the TUI's actual
`mkchad.captureSession`/generated control methods. No new capability advertisement
or API contract is inferred from a version. CE policy/serving, TLS deployment and
migration completeness retain their owning unit evidence.

## Verification recipes

All local executable work, including preparation and negative probes, must use:

```sh
python3 -B /tmp/mkchad-v1/opencode-v2-port/u29/run.py \
  UNIQUE_LABEL ABSOLUTE_CWD SECONDS COMMAND ARGUMENTS...
```

Each label is new. This runner supplies fresh HOME, every XDG root, cache/tmp/
service roots and explicit `OPENCODE_DB` **before Bun/preloads**, finite bounds,
serial heavy work and exact-owned child teardown. It retains `command-start.json`,
`command.json` and `output.log`. Do not use live paths or historical PIDs for cleanup.
The workflow similarly establishes isolated startup roots before Bun setup/build.

Useful bounded local recipes (run from the canonical child through that runner):

```sh
python3 -B /tmp/mkchad-v1/opencode-v2-port/u29/source.py inspect
python3 -B /tmp/mkchad-v1/opencode-v2-port/u29/source.py sync
python3 -B /tmp/mkchad-v1/opencode-v2-port/u29/source.py build
```

The task-local recipe synchronizes only the twelve U29 assigned paths, refuses
other source differences, compares Git-enumerated actual source bytes, and invokes
the owning builder/packer without dependency installation or Git mutation. Build
receipts bind the pre/post source and four exact output files. The host owns final
review, affected/broad checks, build/install acceptance, commits and parent gitlink.

Default deterministic checks from the sole tree's `packages/cli`:

```sh
/usr/sbin/bun test test/package-mkchad-release.test.ts \
  test/mkchad-package-smoke.test.ts test/mkchad-provenance.test.ts test/app-archive.test.ts
/usr/sbin/bun typecheck
```

The legacy U3 native opt-in remains separate. The new native opt-in is
`test/mkchad-package-smoke.test.ts`, with these variables supplied inside the clean
runner environment, before the test command:

- `MKCHAD_SMOKE_TARBALL`: absolute exact local tarball path.
- `MKCHAD_SMOKE_SHA256`: independently recorded expected package SHA-256.
- `MKCHAD_SMOKE_TARGET`: `linux-x64` or `linux-arm64`; must match measured native host.
- `MKCHAD_SMOKE_COMMIT`, `MKCHAD_SMOKE_TREE`: full baseline commit and actual build
  source tree, bound by the source receipt.
- `MKCHAD_SMOKE_WEB`: exact build's `app-archive.bin`.
- `MKCHAD_SMOKE_NODE`, `MKCHAD_SMOKE_NPM`: existing Node executable and npm CLI
  script, used only for offline script-free install.
- `MKCHAD_SMOKE_ROOT`: optional fresh exclusive absolute evidence root; otherwise
  a new directory under isolated TMPDIR.
- `MKCHAD_SMOKE_SHADOW`: optional absolute independently verified old/stock
  executable. The test uses it as a PATH shadow and temporarily replaces only its
  own installed prefix symlink, requires digest refusal, then restores the selected
  managed link. Without it, an old-version shell fixture supplies the negative.

The smoke fails before installation for a wrong digest or mismatched native host.
It installs the local tarball offline, checks executable selection and identity,
starts explicit authenticated foreground `serve`, compares served HTML and JS to
the exact web archive, executes a terminal through the **embedded persistent PTY
helper** and hashes its extracted file, renders the actual explicit-server PTY TUI,
and checks CLI upgrade refusal for all seven installation methods plus omitted and
same-version requests. Evidence and logs are retained even on failure. Child
commands and HTTP calls have finite bounds; only captured handles are stopped.
No provider request is submitted by this smoke.

PTY qualification polls only `snapshot.text` for `U29_EMBEDDED_PTY`; the echoed
command in `snapshot.info.args` cannot satisfy the output gate. A shared predicate
serves the native poll and deterministic regressions: metadata-only markers with
empty or unrelated text are rejected, and a marker in terminal text is accepted.
The extracted helper must still match the recorded build hash.

The default source test covers every updater surface: background `run`/callback,
TUI `check`/`apply`, `latest` with/without every method, direct `upgrade`, method
detection and removal. It deliberately omits installation-service layers and trips
on network access. This is source proof of refusal, not execution of every internal
updater method inside the installed executable. The installed CLI and actual TUI
are complementary evidence. Package/binary digests must remain unchanged.

Wrong digest/architecture probes must retain a **failed** native-test receipt;
an expected-red driver exit is not a passing installed qualification. A skipped
native opt-in or absent ARM runner is unavailable, never a pass.

### Operator-run Docker-emulated ARM64

From the parent checkout, run this single host command:

```sh
python3 opencode/script/mkchad/qualify-arm64-docker.py
```

From the child checkout, omit `opencode/`. The launcher resolves source relative to
itself, independently of cwd. Prerequisites are Python 3.9+, Git, a local working
Docker CLI/engine with Linux ARM64 execution (Docker Desktop or configured
QEMU/binfmt), sufficient Docker storage, and network access for image/apt/frozen
source dependencies during this **operator-invoked** setup. Bind mounts must be
accessible to the engine and writable as the caller's numeric UID/GID. Source and
dependencies are extracted/installed in Docker-private writable storage; no host
`node_modules`, HOME, config, credentials or Docker socket is mounted. The only
binds are the source archive read-only and the compact artifact directory.

The launcher first runs ARM64 Node24 before the tools-image build. When execution
is unavailable, it fails with retained logs. If the cause is missing binfmt, an
operator who explicitly chooses host-wide registration may run:

```sh
docker run --privileged --rm tonistiigi/binfmt --install arm64
```

The launcher never runs that command. Ordinary test containers have no privileged
mode, host networking or published ports. This recipe does not change the managed
runtime's supported security/deployment profiles.

It snapshots **actual tracked/index-named working-tree bytes**, including staged
and unstaged edits and the five explicitly named launcher/test assets. Ignored
dependencies and all other untracked files are excluded. Missing tracked paths
are recorded as deletions. The checkout and index are read-only inputs. Baseline
commit/tree, actual Git-format source tree, per-file modes/SHA-256, staged/unstaged
path summaries and archive SHA-256 are retained; the integrated dirty source is
not relabelled as HEAD. Use a quiescent checkout while taking the snapshot.

The tools image uses `node:24-bookworm` (glibc) and official
`oven/bun:1.4.2-debian`, with declared Python/setuptools/make/g++/pkg-config/Git/CA
packages. Tags are resolved at execution: image inspections retain IDs/digests and
the tools build uses their resolved digests. Tags are not immutable identities.
Fresh HOME/all XDG/cache/tmp/service roots and explicit DB precede Bun; default
warnings remain enabled. Normal frozen-lockfile lifecycle runs (Git hooks disabled
in the extracted non-Git snapshot), then the actual managed builder uses
`--single --skip-install`, embedded web enabled, stable channel, source CLI version
plus `-mkchad.1`, with publication unset. The exact current packer creates the local
ARM64 tarball. The corrected installed smoke offline-installs it with scripts
disabled and checks embedded web, real persistent PTY terminal text/helper digest,
client/plugin/TUI capabilities, prefix selection and update refusals. Architecture
is measured normally inside ARM64; it is never overridden.

Options (seconds; each must be in 1..86400):

| Option              | Default                                                     | Bound                                               |
| ------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| `--output PATH`     | new unique `/tmp/mkchad-v1/opencode-v2-port/arm64-docker-*` | Exclusive retained output; an existing path refuses |
| `--docker-timeout`  | 600                                                         | Each Docker control/pull/preflight/cleanup call     |
| `--image-timeout`   | 1800                                                        | Tools-image build                                   |
| `--install-timeout` | 1800                                                        | Frozen source dependencies, with lifecycle          |
| `--build-timeout`   | 3600                                                        | Actual managed build, including embedded web        |
| `--smoke-timeout`   | 3600                                                        | Existing installed smoke                            |
| `--timeout-scale`   | 4                                                           | Smoke deadlines, integer 1..10                      |

Extraction and packing also have fixed 120-second bounds, tool probes 60 seconds.
The outer qualification container has the sum of install/build/smoke bounds plus
600 seconds for bounded preparation/packing/evidence work. No failed mutation is
retried. Success/failure/interrupt attempts removal of only the invocation's owned
unique named containers, in reverse order, each bounded by `--docker-timeout`.
Receipt/log I/O failures do not prevent either exact removal attempt: cleanup uses
an independent subprocess path, with console fallback for unavailable logs.
Failed/timed-out removals remain failures. Persistence errors are retained in
memory and reported on stderr, with a best-effort final `result.json`; incomplete
evidence always gives a nonzero launcher exit, even if removals succeed. Existing
output is preserved, but its last writable receipt may be incomplete; consult the
exit status and console diagnostics. Forward commands still refuse to spawn when
their receipt or logs cannot be written. Logs, package, metadata, web archive,
source archive/manifest, image identities, `artifacts/container-result.json`,
`artifacts/smoke-evidence.json`, and
compact `artifacts/smoke-logs.tar.gz` are retained. Each outer command has argv,
bound, exit and log in `result.json`. Standard error is retained separately so
diagnostics cannot corrupt Docker/tool JSON observations. Failed attempts retain their actual status;
exit zero without matching passed ARM64 smoke evidence cannot pass. The uniquely
tagged tools image and ordinary Docker build cache remain engine-owned for operator
inspection/cleanup; the launcher never prunes Docker storage or changes the daemon.

Both outer and smoke evidence say `executionProfile: docker-emulated-arm64`.
`nativeHardwareQualification` remains false. A successful operator run proves only
**Docker-emulated ARM64** execution. The operator selected this profile for local
U29 ARM64 acceptance; it is not native ARM64 hardware qualification. The release
workflow retains its separate native ARM64 runner gate. No actual Docker/ARM
execution is inferred from the launcher's deterministic tests.

The same smoke defaults to `MKCHAD_SMOKE_EXECUTION_PROFILE=direct-native` and
`MKCHAD_SMOKE_TIMEOUT_SCALE=1`, preserving existing deadlines. Only `direct-native`
and `docker-emulated-arm64` are accepted profiles. Direct smoke accepts a finite
scale in 1..10 (including fractions), consistently applied to existing command,
HTTP, poll, cleanup and test deadlines, without changing acceptance predicates.
The emulated updater-source test also has headroom above its child deadline;
direct-native timing stays unchanged. Evidence records measured platform/
architecture, profile and scale.

Hermetic launcher checks use disposable Git repositories and an observed fake
Docker CLI; run through the U29 isolated runner in this environment:

```sh
python3 -B script/mkchad/arm64-docker/test_launcher.py
```

## Workflow admission and remote boundary

`.github/workflows/mkchad-release.yml` admits peeled tags reachable from
`origin/mkchad-v1-2`, checks out the verified commit, builds in `packages/cli`, packs
`dist/cli-linux-*`, and requires the native installed smoke on Linux x64 and
`ubuntu-24.04-arm` before verified package upload. Source reachability is not proof
that remote branch protection exists. Native evidence is retained separately.

`rehearsal-v<version>-mkchad.<revision>` can exercise validation/packaging but
cannot enter the publish job. Real `v<version>-mkchad.<revision>` publication still
requires the protected release environment, enabled immutable releases, absence of
an existing draft/release, exact asset set and checksums, reverified tag identity,
downloaded draft verification, and final published immutability/checksum checks.
Those existing remote gates are preserved, not executed by U29. No remote tags,
assets, branch protection, environment secrets, or immutable-release configuration
are claimed to exist from local checks.

## Evidence status

The coordinator accepted the local `2.0.26-mkchad.1` package scope using native
Linux x64 and the operator-selected **Docker-emulated Linux ARM64** profile.
These are separate measured builds, not evidence of publication or live adoption.
The native x64 candidate has:

- Baseline commit: `11078adccd5bb8aacf7017dc357d66504d0cd9ca`.
- Measured build source tree: `eda3681f6e69bc64977cc9ec817ad1bfbd40d238`.
- Package SHA-256: `95fefe0fefb54a5e83ff2a05da8ee72da0c42c2be7444a3e956e204d6c756101`.
- Installed binary SHA-256: `1b70501741481b118f3bdfef075930f747704eb20e3fd14e1aeebb96a5d04747`.
- Embedded web SHA-256: `3c09c4df16575662df1752927f82935e045039fbbb6d5c26e4f020e32287b8b2`.
- Executed embedded helper `0.2.0` SHA-256: `a02e0cf5a03cf78364ba903d16cfd64b37178128839393f0e84b967f9caeeb84`.
- Native installed smoke passed with real stock-package shadow and writable-prefix
  replacement refusal. The wrong-digest and missing-ARM-runner probes retain
  **failed** test receipts before installation, not installed passes.

Later changes add the Docker launcher/assets, smoke-fixture corrections and
owning docs; the builder, packer and compiled runtime inputs remain identical to
the measured x64 build. Earlier installed attempts failed fixture setup/activation or an incorrect
home-screen placeholder expectation for a selected Session; no native behavior
was changed to make them pass. Their receipts remain available in the task result.

Review follow-up corrected the PTY output guard above. The earlier retained x64
snapshot does contain the terminal marker; it was not a failed helper execution.
Discriminating red/green regressions and one corrected exact-candidate native x64
trial are recorded in `/tmp/mkchad-v1/opencode-v2-port/u29/fix-pty-result.md`.
That trial passed with observed terminal text and the same helper digest, without
rebuilding the unchanged runtime.

### Operator ARM64 observation

The actual operator run is retained at
`/tmp/mkchad-v1/opencode-v2-port/arm64-docker-0b7169a1663a48b2ac118a4bc270228e`:

- Baseline commit: `11078adccd5bb8aacf7017dc357d66504d0cd9ca`.
- Measured build source tree: `c9b6fa8cff0bc36066cb69ac1e30052a28920d02`.
- Package SHA-256: `f73e30947a38c6f624dfaf74b2af1c75b877cd9e6cd5d8707fe35105d6b2729f`.
- Installed binary SHA-256: `47c2d38d629efa9d1aca06d7551d7ba1c5a8ae8dd0d32bf6984b7768c6699416`.
- Embedded web SHA-256: `3c09c4df16575662df1752927f82935e045039fbbb6d5c26e4f020e32287b8b2`.
- Executed embedded helper SHA-256: `d387f8c9ea902558c605e24e0469bdd9035a89641f2960420c11f53f47da28f7`.

The coordinator independently audited package/binary/web/helper identities,
ELF ARM64 metadata, the source manifest/archive, actual ARM64 Node24/Bun1.4.2,
passed inner/outer commands and both owned container removals. Installed evidence
includes embedded web equality, actual `U29_EMBEDDED_PTY` terminal text, plugin/
client/TUI capabilities, stock selection/prefix replacement and update refusals.
Build and smoke took approximately 2,044 and 140 seconds respectively. Evidence
explicitly records `nativeHardwareQualification: false`.

A subsequent reviewed cleanup fix prevents artifact-storage failures from
blocking either exact container removal. Its only post-run source differences
are the host launcher, its hermetic tests and this guide; container entrypoint,
Dockerfile, builder, packer, smoke and compiled-runtime inputs still match the
operator snapshot. The earlier exact-source audit and actual run remain unchanged;
the historical measured tree is not relabelled as the final source tree. Fault
injection verifies receipt/log failures, failed/timed-out removal and truthful
nonzero results. No repeated ARM64 build is needed for that launcher-only repair.

### Coordinator closeout verification

The final affected group passed **93 tests**, with seven disclosed
platform/native-opt-in skips and zero failures. CLI typecheck and the canonical
root check passed: 36 typecheck tasks, zero lint errors and 1,589 retained advisory
warnings. All **eight hermetic launcher contracts** passed. The completed
nine-lens package review identified one unsound PTY qualification
predicate; its metadata-only counterexamples failed before correction, and the
current native poll requires the marker in actual terminal text. The separate
Docker-scope review identified the storage-dependent cleanup defect above; both
validated findings are fixed with proof-first evidence.

The coordinator independently offline-installed the exact x64 package above and
passed the corrected native smoke: actual terminal output and matching extracted
helper, embedded web equality, real plugin/client/TUI capabilities, stock shadow/
prefix-replacement refusal, managed upgrade refusal and owned teardown. The
existing build was reused because only test/documentation bytes changed after it;
builder, packer and compiled-runtime inputs remain bound to the measured source.
Expected negative probes retained nonzero failed receipts for an incorrect package
digest and requested ARM64 execution on this x64 host; neither is an ARM pass.

Receipts are under `/tmp/mkchad-v1/opencode-v2-port/u29/runs/host-u29-` labels
`closeout-docker-contracts`, `closeout-cli`, `closeout-types`,
`closeout-root-check`, `native-x64`, `wrong-digest` and `arm-unavailable`.
The operator audit is `runs/host-operator-arm64-audit/`; final evidence and source
delta accounting are recorded in the task's `integration.json`.
Cross-model attestation was unavailable; local adversarial
review completed. Missing workflow/ELF counterfactual tests remain coverage
suggestions, not claims of an existing runtime defect or new qualification gates.

**U29 local acceptance covers native x64 and Docker-emulated ARM64**, per the
operator's selected ARM64 profile. Native ARM64 hardware qualification remains
unavailable and is not a local pass. The workflow's native release gates remain
unchanged. No full-release, remote publication, private-data migration or live
adoption acceptance follows from these local observations.
