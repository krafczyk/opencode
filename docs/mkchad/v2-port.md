# MkChad pinned-v2 source, execution and local packaging boundary (U1–U3)

This document establishes **source provenance, a testable compatibility policy
seam, and isolated deterministic execution**. U1 traces R1, R8, R20 and R22;
U2 traces R1–R3, R19 and R22 (AE1, AE12–AE13). U2 includes a scoped installed
development smoke; U3 qualifies one local Linux x64 managed package. Integrated
candidate qualification and retained fork parity remain later gates. Publication,
private-data migration, paid-provider checks and live activation require separate
authorization.

## Exact references and evidence

- **Selected upstream v2:** `4617210822bdbb31e5749751afbfb4584ccedac8`;
  source pin with selected manifest version `2.0.26`.
- **Preserved fork v1 HEAD:** `6356184ac960c833dab7880edfac73c2d0c59935`;
  reference `1.18.35-mkchad.2`; retain ancestry and existing publication.
- **Preserved v1 upstream:** `53d1eabb61e21162157817bf677da0a4ad3332e3`;
  upstream `v1.18.35`.
- **Previous published fork:** `11fa9ea37ad6ed9bbd184664dc2c9fad9b79f8f7`;
  `1.18.35-mkchad.1` source from retained release notes.
- **V1 integration baseline:** `4d7c71786012008f8122cfbf50b12060bfce9094`;
  same tree as previous published fork, per retained notes.

Integration branch: `mkchad-v1-2`. Integration merges the upstream pin while
retaining the preserved v1 ancestry. Qualification records the resulting fork
commit and tree separately from the selected upstream source reference.
`upstreamCommit` is the base reference, **not** the hash of the resulting fork
tree or an assertion that a compiled artifact equals upstream.

The root and selected CLI/Core/Client manifests carry `mkchad.schemaVersion: 1`,
`family: "mkchad-v2"`, their component role, and the exact upstream commit.
All four retain upstream package version `2.0.26`. Root metadata also records
the preserved v1 references, `evidence: "source-only"`, and the U1 capability
set. No managed v2 release version has been selected by this unit.

Published npm `@opencode/cli@2.0.26` is not automatically identical to this source
pin or to the MkChad fork. A version string, managed suffix, successful import,
or read-only source check proves neither provenance nor installed capabilities.

## Production policy seam

`@opencode/cli/mkchad-provenance` exports:

- `source`: frozen source references with a frozen capability list. Its two
  capabilities are `mkchad.source-provenance.v1` and
  `mkchad.compatibility-check.v1`. They describe only U1's metadata and checker;
  they do not advertise a managed runtime or any pending port.
- `checkCompatibility(client, server, required)`: pure synchronous checking of
  unknown decoded JSON identities against the pinned family/source and a trusted
  caller-supplied capability list required on **both** sides.
- `Compatibility`: the typed success/refusal result. Success is
  `{ compatible: true }`; failures use fixed reasons and, where applicable,
  `side: "client" | "server"`. Peer content never appears in diagnostics.

Descriptors require `schemaVersion: 1`, a nonempty family of at most 64
characters, a full lowercase 40-character `upstreamCommit`, and at most 64
nonempty capability strings of at most 128 characters. Unknown extra fields
(including `version`) do not establish compatibility. Unknown descriptor schema
versions are refused. The checker returns `malformed-identity`, `mixed-family`,
`unsupported-family`, `source-mismatch`, or `missing-capability`, in that order;
client precedes server for side-specific failures. Empty required lists check
only the family/source boundary; they are not sufficient for managed admission.

The checker performs no I/O, retries, mutation, service discovery, replacement,
resume, or upgrade, and throws no validation errors for decoded JSON values.
It does not authenticate supplied identity or prove advertised capabilities.
Callers own transport/trust and must request the actual capability set for their
operation. Required names are trusted policy input, independent of version.

This is a narrowly exported production seam for later managed admission, not a
new Protocol/Server API and not a startup gate. U3/U9/U29 must connect verified
runtime evidence to the appropriate consumer gates. Existing upstream connection
code still warns and continues for some version mismatches; U1 does not claim
that all runtime connections already enforce this policy.

## Coherent compatibility matrix

| Client / integration set                               | Server / source set                                            | Disposition                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Preserved v1 editor, CE entrypoint, runtime            | Preserved `1.18.35-mkchad.2` runtime                           | Retained reference contract; historical v1 evidence only                    |
| Pinned v2 source components                            | Same pinned v2 source with all caller-required U1 capabilities | U1 source compatibility accepted; runtime qualification pending             |
| Pinned v2 managed editor / native-v2 CE                | Fully qualified pinned-v2 managed runtime                      | Target coherent set; pending later units and installed isolated evidence    |
| V1 client/editor/CE adapters                           | V2 runtime                                                     | Unsupported mixed family; refuse                                            |
| V2 client/editor/CE adapters                           | V1 runtime                                                     | Unsupported mixed family; refuse                                            |
| Upstream-only v2 or npm version match                  | MkChad managed consumers                                       | No managed capability/provenance inference; refuse absent required evidence |
| Same claimed MkChad family, different upstream commit  | Selected v2 pin                                                | Refuse source mismatch                                                      |
| Same pin/family, missing any required capability       | Selected v2 pin                                                | Refuse missing capability, even if versions match                           |
| Missing/malformed identity or future descriptor schema | Any managed consumer                                           | Fixed bounded malformed-identity refusal                                    |

The policy seam is scoped to the selected v2 source: even a coherent pair of v1
descriptors is `unsupported-family` here. It does not implement a v1 adapter.
Native v2 CE is the target; the protected v1 CE entrypoint remains independently
owned and must not be overwritten or routed into a mixed set. U1 adds no CE
runtime parity evidence. S1 starts with minimal native-v2 fixture configuration;
production configuration conversion belongs to later work.

## Component, toolchain and command boundaries

- **Workspace `opencode` (`2.0.26`):** `packageManager: bun@1.4.2`; `dev`
  runs CLI source, `check` is canonical full lint/typecheck, root `test` is
  intentionally guarded.
- **`@opencode/cli` (`2.0.26`):** `build` runs `script/build.ts` (compiled Bun),
  `build:node` runs `script/build-node.ts`, `dev` runs `src/index.ts`,
  `test:mkchad-provenance` is U1's focused check, `typecheck` runs `tsgo -b`.
- **`@opencode/core` (`2.0.26`):** `build` runs `script/build.ts`, `test` uses
  `script/test.ts`, `typecheck` runs `tsgo -b tsconfig.json tsconfig.tests.json`.
- **`@opencode/client` (`2.0.26`):** `generate` runs `script/build.ts`,
  `check:generated` regenerates and checks `src/promise/generated`,
  `src/effect/generated`, `src/effect/api`; `build` runs
  `script/build-package.ts`, `typecheck` runs `tsgo --noEmit`.

Runtime dependency direction is Schema → Core/Protocol → Server. Client may
import Schema/Protocol, never Core/Server; `sdk` composes Client, Core and Server.
After public Protocol/Server API changes, run `bun run generate` and
`bun run check:generated` from `packages/client`. Do not edit generated files.
U1 does not change those APIs or require generated-client churn.

Use `/usr/sbin/bun` 1.4.2, the already checked authorized fallback. Do not download
or substitute runtimes. The managed distribution retains **compiled Bun**:
Core's `#v1-migration` selects `v1-migration.bun.ts` on Bun but
`v1-migration.noop.ts` on Node/workerd. A Node build is not migration parity.
S1 does not adopt upstream native service ownership. The managed path will use
explicit `serve` / `--server` and authenticated `/api/info`, rather than native
service discovery/replacement/resume.

R20's target remains direct glibc Linux x64/ARM64 tarballs with an `opencode`
executable, embedded web client, full managed identity, immutable provenance,
and upstream-update refusal. The upstream Bun builder supports those targets
(`--target=opencode-linux-x64` / `--target=opencode-linux-arm64`) and takes
`--outdir`; these source options do not establish managed packaging success.
Do not use `--skip-web-ui` as evidence of embedded-web parity.

The preserved `.github/workflows/mkchad-release.yml` is **historical until
U29 adapts it**: it still targets removed `packages/opencode` paths. Use U3's local
packaging commands for the candidate. Its installed x64 proof is recorded below;
both-architecture and immutable release qualification remain with U29–U33.

## Reconciled fork dispositions and implementation owners

The retained [`.1` release notes](../releases/1.18.35-mkchad.1.md) enumerate the
fork contract; [`.2` notes](../releases/1.18.35-mkchad.2.md) add the configurable
V1 ceiling and explicitly leave then-existing V2 behavior unchanged. Their
historical test results are not transferable to this architecture. The following
mapping also covers the customization subjects in preserved v1 history.

- **Managed distribution and releases — U3, U29–U33:** managed
  version, direct tarballs, embedded web, upgrade refusal, release branch
  admission, source/tag verification and immutability hardening. Preserve
  historical workflow and notes. U3's local package proof is recorded below;
  final release qualification remains with U29–U33.
- **Plugin admission — U3, U9, U29:** upstream-baseline admission
  with full managed diagnostics (`efe0077d59`, `ca4153b49e`); a managed suffix
  alone is not a capability identity. U3 proves the small native-v2 plugin's
  installed loading; CE entrypoint and final release qualification remain pending.
- **Metadata execution — U8, U11–U12 (pending replacement):** replace the
  executed plugin metadata bridge (`d53bb5acc0`) with awaited progress.
- **Prompt input — U8, U11, U28 (pending):** qualify/port native-v2 prompt
  resolution (`6e17419cc5`), references and attachments.
- **CE child rendering — U11, U22 (pending):** routed child-session task
  cards in TUI/App and CE role labels (`254ed08da2`, `a14eac77ed`,
  `632078fd23`); use native-v2 CE and protect the separate v1 entrypoint.
- **Session/project controls — U19–U24, U35 (pending):** admission,
  aggregate inspection, atomic directory control, selected context reload,
  guarded project reload and internal move-registration intent. Preserve
  control semantics rather than recreate old runtime APIs.
- **Control consumers — U19–U24, U35 and U14–U17, U22–U24 (pending):**
  published session control API, App selected controls, TUI reconciliation and
  hardened control lifecycle; the latter group owns exact synchronization/recovery.
- **App recovery — U14–U17, U22–U24 (pending):** confirmed resync
  completion, status reconciliation and stale-state recovery (`5256999e0d`,
  `8fe3978c9e`, `8fa31614fa`). Installed evidence must verify recovery, not
  just imports.
- **Compaction — U18, U31 (pending):** V1 180K accounted-token ceiling,
  continuation proof and configurable `compaction.max_tokens` from `.2`.
  Preserve lower natural thresholds, accounting, disabled-auto behavior,
  reserve and recent-history budget semantics.
- **Database compatibility — U25–U28, U36–U37 (pending):** V1 databases
  without the transitional context-epoch table and V1/transitional/V2
  compatibility from semantic port fixes; require Bun and loss/recovery evidence.
- **Port qualification tests:** V1 port tests, timeout fixtures, release-label
  cases and integration commits remain historical evidence/reference fixtures
  for the corresponding owners above, not proof of V2 parity.

Provider/ACP improvements listed under upstream improvements in `.1` are
upstream baseline history, not additional MkChad fork capabilities. Host
compaction configuration and container pins are independently owned repositories;
U1 applies no live configuration or parent gitlinks. Pending dispositions remain
pending even where upstream has analogous native functionality.

## Verification and qualification limits

Run from `packages/cli`, with a fully isolated clean environment:

```sh
/usr/sbin/bun run test:mkchad-provenance
```

The test exercises actual exported policy behavior: coherent identity, exact
selected source/package references, missing capabilities, mixed families in both
directions, unknown schemas, malformed and size-boundary descriptors, differing
source commits, bounded diagnostics, and version-only refusal. CLI's Bun config
preloads `@opentui/solid/preload`; inspect it before executable checks. This test
starts no server and imports no runtime services.

Use the U2 fixture below for candidate invocation. Bootstrap the test runner
with clean HOME, XDG, temporary/cache/service roots and explicit `OPENCODE_DB`
**before Bun starts**, including its configured preload. Keep credentials
synthetic and do not use `dev:live` or protected live paths.

Run affected package `/usr/sbin/bun typecheck` serially with pinned dependencies
and isolated outputs. CLI/Core project builds currently require in-tree Core
`node_modules/.ts-dist` outputs; the compiled CLI builder also writes
`packages/cli/.cache/bun-app-archive.bin` and builds `packages/app/dist` despite
`--outdir`. These require an isolated source fixture or an explicitly documented
output exception before use; an external `--outdir` alone is insufficient.
Report unavailable/mismatched dependencies and missing verification gates rather
than silently installing tools or writing outside the task root. The root
`bun run check` is final coordinator verification, not U1's focused check.

S1–S7 must qualify the isolated installed candidate. Record exact integrated
commit/tree, toolchain, artifact checksums, installed executable and managed
identity, embedded-web behavior and the tested capability set alongside runtime
results. R22 requires documentation synchronized to that actual evidence. S8 is
the fixture-tested adoption/rollback runbook; publication, private-data migration,
paid-provider checks and live activation need separate authorization.

## U2 isolated deterministic execution fixture

`script/mkchad/fixture.ts` imports host primitives only; it does not initialize
OpenCode in the supervisor. `createFixture(root: string)` requires a new absolute
directory beneath `/tmp/mkchad-v1/opencode-v2-port/u2/` with an existing parent.
U3 also admits the explicitly declared `/tmp/mkchad-v1/opencode-v2-port/u3/`
task root and installed executable paths. Adjacent task names and noncanonical
paths remain refused. An existing, relative or out-of-scope root is refused. Creation supplies minimal
native-v2 `opencode.json`, an empty model catalog and a loopback deterministic
OpenAI-chat provider. It reads no inherited environment or stored credentials.
Server authentication uses fixed v2 username `opencode` and a fresh synthetic
password. The provider uses a synthetic key and fixed text/usage/SSE frames;
malformed requests fail and `/api/info` is not a provider fixture endpoint.

### Public fixture API and lifecycle

- `env`: frozen string environment constructed from explicit values, with no
  credential, proxy, telemetry, config-content, loader or service-env inheritance.
- `spawn(command: string[], { env?, terminal? })`: starts argv in the isolated
  project. A supplied environment must exactly match `env`; missing, changed or
  extra fields refuse before startup. File-backed stdout/stderr and argv/PID/exit
  evidence remain in the root. `terminal: true` attaches an owned Bun PTY at
  120×40 and combines terminal output in stdout. Spawn failures retain evidence.
- Returned process handles expose log paths, PID, observational `running()`,
  `write(data: string)` (PTY only; returns accepted byte count),
  `wait({ timeoutMs?, signal? })` (returns exit code), and idempotent `stop(reason?)`.
  Wait defaults to 10 seconds; allowed deadlines are 1–60,000 ms. Timeout or
  AbortSignal interruption stops that child and throws, retaining partial logs.
  Stop uses only the owned Bun child handle, TERM then KILL with two 500 ms
  waits. Unproven exit is an actionable teardown-timeout error.
- `serve(executable: string, source: SourceIdentity, { timeoutMs?, signal? })`:
  requires an absolute U2/U3 executable path and full lowercase Git commit/tree
  hashes supplied by the build owner. It measures executable SHA-256; it does
  **not** derive or verify build source from a version string. It starts explicit
  foreground `serve --hostname 127.0.0.1 --port 0`, then checks authenticated
  `/api/info` against the owned child PID and isolated tmp path and requires
  anonymous HTTP 401. Default startup bound is 30 seconds (maximum 60 seconds).
  Success returns URL, observed info, owned process and `tuiArgs: ["--server", url]`.
  Failure/timeout/interruption stops only that child, throws and preserves
  evidence. No registry lookup, discovery, replacement, resume or automatic
  execution recovery occurs.
- `evidence(): Promise<FixtureEvidence>`: observational copy of input paths,
  process records, source binding/checksum and any proven readiness. Artifact
  `bun` records the **fixture supervisor's** Bun version; process records keep
  their own source/checksum binding when argv uses that measured executable.
  A new explicit serve attempt clears previous readiness. Input glob entries
  inventory channel-dependent service names; they are not cleanup patterns.
- `close()` and async disposal: stop all in-memory owned handles and the provider,
  preserving all paths and failures. Use `await using` or `finally` cleanup.
  Repeated/concurrent close is idempotent. Serialized PIDs (including malformed
  or future evidence) never confer signaling/recovery authority. After a killed
  supervisor, retain evidence and start a new root; this API does not adopt old
  children or claim crash-cleanup proof. No recursive deletion occurs.
  Evidence-write failure is reported after owned-child teardown; earlier files
  and in-memory observations remain available.

The fixture isolates supported pinned startup defaults; it is not a sandbox for
arbitrary argv, custom plugins or tool commands that deliberately access external
paths. Authenticated application readiness here is distinct from later
credential-free broker proof and managed capability admission.

### Pinned startup input inventory

Source inspection includes `util/src/global-roots.ts`, `util/src/global.ts`,
`util/src/npm-config.ts`, CLI `database-path.ts`, `server-process.ts`,
`services/service-config.ts`, `services/server-connection.ts`, `config/config.ts`,
`config/migrate.ts`, Core `config/discovery.ts`, `database/v1-migration.bun.ts`
and `database/migration/20260805200742_import_legacy_credentials.ts`.

- **HOME and `OPENCODE_TEST_HOME`:** fresh home covers provider `.aws`, `.azure`,
  `.config/gcloud`, `.claude`, `.agents`, Bun config and credentials. Arbitrary
  inherited provider variables and external credential/config overrides are absent.
- **XDG:** all home roots, runtime root and config/data directory lists are
  explicit fixture directories before import.
- **Temporary paths:** `TMPDIR`, `TMP`, `TEMP` isolate `os.tmpdir()`, OpenCode tmp,
  native extraction and transient files.
- **Package caches/config:** Bun installation, package/transpiler caches and npm
  cache/prefix/user/global config use explicit fixture paths and empty npm config
  files, including the system-global config override.
- **Channel-selected database:** absolute `OPENCODE_DB` does not depend on the
  release channel or disable-channel fallback.
- **Previous-v2 migration:** data-root `opencode-next.db` is probed **even with
  explicit OPENCODE_DB**; its WAL/SHM/journal sidecars are also isolated.
- **Legacy tables/credentials:** isolated explicit database and sidecars, plus
  data-root `auth.json`.
- **Config/catalog:** fixture `opencode.json`, explicit config dir/file and empty
  model catalog; project discovery, model fetch, auto-update, watchers and FFF
  are disabled.
- **TUI/CLI migration:** config `cli.json`, `tui.json`, state `kv.json`, locks and
  channel-local storage all stay in the isolated roots.
- **Service defaults:** config/state `service.json`, channel-specific and legacy
  `service-*.json` roots are isolated. Explicit serve/--server bypass them and
  use no service default port.

### Reproduction and scoped installed evidence

Run from a disposable source snapshot's `packages/cli`, with frozen-lockfile v2
dependencies. Canonical checkout v1 `node_modules` are unsuitable. Before any Bun
invocation, create a clean bootstrap tree and pass only explicit environment:

```bash
b=/tmp/mkchad-v1/opencode-v2-port/u2/bootstrap
mkdir -p "$b"/{home,config/opencode,data/opencode,state,cache,runtime,tmp,bun,config-dirs,data-dirs}
env -i PATH=/usr/sbin:/usr/bin:/bin LANG=C.UTF-8 TERM=xterm-256color SHELL=/bin/sh \
  HOME="$b/home" OPENCODE_TEST_HOME="$b/home" \
  XDG_CONFIG_HOME="$b/config" XDG_DATA_HOME="$b/data" XDG_STATE_HOME="$b/state" \
  XDG_CACHE_HOME="$b/cache" XDG_RUNTIME_DIR="$b/runtime" \
  XDG_CONFIG_DIRS="$b/config-dirs" XDG_DATA_DIRS="$b/data-dirs" \
  TMPDIR="$b/tmp" TMP="$b/tmp" TEMP="$b/tmp" BUN_INSTALL="$b/bun" \
  BUN_INSTALL_CACHE_DIR="$b/cache/bun" BUN_RUNTIME_TRANSPILER_CACHE_PATH="$b/cache/transpiler" \
  npm_config_cache="$b/cache/npm" npm_config_userconfig="$b/config/npm-user.conf" \
  npm_config_globalconfig="$b/config/npm-global.conf" npm_config_prefix="$b/bun" \
  OPENCODE_CONFIG_DIR="$b/config/opencode" OPENCODE_DB="$b/data/opencode/fixture.db" \
  OPENCODE_PASSWORD=bootstrap-synthetic-only OPENCODE_CONFIG_PROJECT_DISABLE=1 \
  OPENCODE_DISABLE_MODELS_FETCH=1 OPENCODE_DISABLE_AUTOUPDATE=1 \
  /usr/sbin/bun test test/mkchad-fixture.test.ts
```

The native test is opt-in. Add `MKCHAD_FIXTURE_EXECUTABLE` (absolute U2 installed
path), `MKCHAD_FIXTURE_COMMIT` and `MKCHAD_FIXTURE_TREE` (the exact build source)
to that clean environment. A missing source binding refuses before startup.
This tests actual installed `serve`, authenticated readiness/anonymous refusal,
explicit `auth list`, a local-provider prompt and a PTY-backed TUI rendering
`Ask anything` and exiting after Ctrl-C. It asserts absence of service files.
Failure/readiness helpers in other tests are subprocess fixtures, **not** native
installation evidence.

U2 development smoke on Linux x64 used:

- Runtime/build source: U1 commit `e420ff452b7023bf65d853b27caae9dfe2001e8d`,
  tree `b02057a73718c0dcae48c4f7ff5946dd8c957e51`, selected upstream pin above.
  The copied snapshot overlaid only U2 harness/tests outside the runtime build
  graph; the build owner supplied the source binding separately.
- Authorized `/usr/sbin/bun` `1.4.2` (`744846f84`); existing frozen-lockfile
  dependencies copied from the read-only U1 snapshot. No lifecycle-script or
  additional dependency installation was required for the exercised paths.
- Package-local build, under the same clean bootstrap with explicit
  `OPENCODE_CHANNEL=u2` and `OPENCODE_VERSION=2.0.26-u2-native`:
  `bun run build --single --skip-install --skip-web-ui --outdir=/tmp/mkchad-v1/opencode-v2-port/u2/build`.
- Installed executable: `/tmp/mkchad-v1/opencode-v2-port/u2/install/opencode`,
  copied mode 0755 from `build/cli-linux-x64/bin/opencode`.
  SHA-256: `33eb0a9284e7d2c7b4bee821e513ea84680318096302ca73d171b16528d2e428`.
  Observed `/api/info` version `2.0.26-u2-native`, matching child PID/tmp root.
- Evidence/logs/databases remain beneath U2 test roots; U2 does not write
  experiments, credentials or runtime data into tracked paths.

`--skip-web-ui` deliberately limits this smoke: it establishes neither embedded
web parity nor U3 managed packaging, identity, update refusal, migration contents,
editor/broker contracts or later S1–S7 qualification. Native prerequisites for
unexercised paths retain their own later proof obligations. Root `bun run check`
and broad final verification belong to the coordinator.

## Native authenticated info lifecycle signal (U4 prerequisite)

Explicit foreground `serve` continues to expose `GET /api/info`. It has no request
body or required query parameters. Clients authenticate with fixed username
`opencode` and the configured password before receiving identity or lifecycle
information. Missing or incorrect authentication returns the existing HTTP 401
`UnauthorizedError` body, without identity or phase disclosure.

While non-ready, the native transport fallback returns JSON containing the existing
`version`, OS `pid`, current advertised `urls`, and `paths.tmp`, plus `code` derived
from Server's authoritative lifecycle state:

| State    | HTTP status | `code`             | `Retry-After` |
| -------- | ----------- | ------------------ | ------------- |
| starting | 503         | `service_starting` | `1`           |
| stopping | 503         | `service_stopping` | `1`           |
| failed   | 500         | `service_failed`   | absent        |

Ready requests still use the ordinary Protocol/Server HttpApi handler: HTTP 200,
the existing identity/capability response, no lifecycle `code`, and no `Retry-After`.
This addition is outside HttpApi and changes neither its success schema nor the
generated client surface. The codes match the adjacent unavailable-route responses;
their existing status codes and error bodies are unchanged.

An info probe is observational: it does not discover, adopt, replace, restart or
resume a service. Shutdown ordering is unchanged and may close a connection before
a stopping response can be received. Callers own bounded requests and retry budgets;
transport failure or timeout is not a lifecycle code and must not be inferred as a
phase. Authentication/readiness remains separate from credential-free broker proof.
The failed state remains observable when a native lifecycle owner retains a failed
boot; explicit foreground startup failure instead propagates and closes its
listener. Broker/TLS and comprehensive lifecycle qualification remain with U5/U6.
Native registry ownership and automatic execution recovery are not adopted.

Real HTTP tests observe starting before boot, actual SQLite initialization failure,
authentication refusal, and unchanged ready identity. The stopping state-machine
and Lua response interpretation are covered separately; shutdown probes closed
their connections before a stopping body could be captured. Wire delivery during
that transition is not guaranteed or inferred from a transport failure.

The phase-enabled Linux x64 qualification package is separate from the original
U3 artifact:

- Source baseline: `1103212a3a48ad777404fed747c43614fe667b01`;
  build snapshot tree: `c6865faede9c6b55b8184267f2cb8baa71f9e774`.
- Tarball under `u3/u4-phase/packages/`, relative to the disposable port root:
  `opencode-ai-2.0.26-mkchad.0-linux-x64.tgz`;
  SHA-256 `c67884d31e6b39de062d59a5a5849bb9e14b882863ed1cc95af72e601ae08494`.
- Compiled and installed executable SHA-256:
  `8e47527a93f7240ce81b83b3a6731f4dc27826292a4f42675534c1734ba4409d`.
- Seventeen affected Server tests and Server typecheck passed. The installed
  direct-package smoke passed 25 assertions with embedded web, native plugin,
  deterministic provider, explicit PTY and replacement refusal. This installed
  test exercises the ready path; transitional HTTP evidence is from the Server
  tests above.

## U3 managed local packaging and replacement refusal

U3 traces R1, R20 and R22 (AE2/AE13; KTD2/KTD11). One local Linux x64 package
passes the installed qualification below. The selected local build parameter is
`OPENCODE_VERSION=2.0.26-mkchad.0`, with
`OPENCODE_CHANNEL=mkchad`. This label is not a published release or a capability
claim. Workspace manifests and the immutable selected upstream reference remain
separate from the managed version.

### Owning commands and package API

From a disposable source snapshot's `packages/cli`, using the clean bootstrap
described above with its roots changed to `u3/bootstrap`:

```sh
/usr/sbin/bun run build --single --skip-install --outdir=/tmp/mkchad-v1/opencode-v2-port/u3/build
/usr/sbin/bun run script/package-mkchad-release.ts \
  --build-dir /tmp/mkchad-v1/opencode-v2-port/u3/build/cli-linux-x64 \
  --output-dir /tmp/mkchad-v1/opencode-v2-port/u3/packages \
  --target linux-x64 --version 2.0.26-mkchad.0
```

The first command requires the pinned app-build dependencies and builds the web
archive before compiling Bun. Managed builds reject `--skip-web-ui` and a version
prefix different from the CLI source manifest before clearing the build output.
The existing builder still owns/removes its selected output directory; use only
the task-specific build directory. It writes app/cache output inside the disposable
source, not the canonical checkout. Linux manifests now carry explicit libc.
Managed manifests also retain the source descriptor, binary SHA-256, web-archive
SHA-256 and Bun version/revision; `app-archive.bin` is a build-only validation
sidecar. Its bytes are separately embedded in the executable by the existing
builder. Metadata and sidecar validation do not independently prove embedding;
the installed HTTP test must establish that behavior.

`packages/cli/script/package-mkchad-release.ts` migrates the historical v1 packer:

- `createManifest({ target: string, version: string })` accepts only glibc
  `linux-x64`/`linux-arm64` and full `X.Y.Z-mkchad.N` labels; returns a private
  `opencode-ai` manifest with the single `opencode` entrypoint. Invalid input throws
  without I/O.
- `packageMkchadRelease({ buildDir, outputDir, target, version }: string fields)`
  requires inner `@opencode/cli-linux-*` metadata, exact version/OS/CPU/libc,
  executable binary/checksum, the selected source/family and required U1
  capabilities, and a matching nonempty Brotli archive containing `index.html`.
  It returns `{ tarball: string }`, creates staging/output paths, and throws on
  invalid inputs, filesystem/packing failure or an existing asset. Final local
  creation is atomic and never overwrites an existing tarball; owned staging is
  removed after ordinary success/failure. Abrupt supervisor death can leave
  staging, which has no publication authority. No remote resolution/publication,
  candidate execution or dependency installation occurs.
- The CLI requires all four options shown above and prints the output tarball path
  on success. Output remains `opencode-ai-<version>-linux-<arch>.tgz`, containing
  exactly `package/package.json` and `package/bin/opencode`. It has no wrapper,
  install script, stock-binary download or `opencode2` shadow entrypoint.

The historical release workflow still references the v1 package layout; use the
local commands above for this candidate. Both-architecture qualification and the
final immutable release workflow remain U29's responsibility. Local artifact
checksums identify the tested files, not a remote publication.

### Refusal and plugin disposition

CLI `version.ts` treats `-mkchad.` as a **replacement-refusal marker**, never as
provenance/capability admission. The updater's managed branch returns before
filesystem lookup, installation detection, policy reads, locks, network or
installer execution. Background `run(onInstall?)` returns no result and does not
call the callback; TUI `check()` returns `unavailable` with fixed managed guidance.
TUI `apply(version)`, `latest(method?)` and `upgrade(method, version)` fail with
that guidance. Method detection and removal return no operation. CLI `upgrade`
refuses before method/target lookup, including a request for the already installed
version and an explicit method. Upstream-only builds retain their existing behavior.

Pinned native-v2 plugin source validates a default `{ id, effect }` or
`{ id, setup }` definition (`Core plugin/module.ts`); it does not use v1's
semver-range admission. No baseline-stripping loader patch is justified from that
source observation. The installed test loads a `Plugin.define` native-v2 plugin
from the embedded `@opencode/plugin` runtime and observes the full
`ctx.app.version` value `2.0.26-mkchad.0`. No loader patch was needed for this
managed-suffix smoke. U9/U29 still own CE and final installed admission evidence;
this small plugin does not establish v1 plugin or CE compatibility.

### Local qualification evidence (2026-10-11)

Commands ran under the disposable clean bootstrap
`/tmp/mkchad-v1/opencode-v2-port/u3/run.py`, from
`u3/source/packages/cli`, with `/usr/sbin/bun` `1.4.2` (`744846f84`). The initial
snapshot lacked app-build dependencies. Install the complete pinned selection
from the disposable repository root before building:

```sh
/usr/sbin/bun install --frozen-lockfile --ignore-scripts \
  --filter opencode --filter @opencode/cli --filter @opencode/core \
  --filter @opencode/client --filter @opencode/app
```

This supplies `@sentry/vite-plugin@5.4.0` and the remaining declared web build
dependencies without altering the canonical checkout's dependency environment.
The managed build command above then passed with embedded web enabled.

Source and artifact identities are recorded independently of the managed label:

- Baseline commit: `4d56f2bb9d4fffa3aec72bf3cc5d8aef0b183f97`;
  baseline tree: `047bacd6f8f9493799d13d4f495f7275599e5fb4`.
- Build snapshot tree: `2ef64e0d5d924cbb7f8a29ee3535ca5852742ef0`, computed
  with Git-format object hashing over the actual disposable source plus U3
  overlays. It includes copied instruction/document content and is not a
  committed release identity. Later smoke-test and documentation corrections
  did not change the compiled runtime/build sources.
- Tarball: `opencode-ai-2.0.26-mkchad.0-linux-x64.tgz`;
  SHA-256: `700bbe26fbae4b0262062403a6ad598a77c99ba97b4fc15bd2a5eff86133fd45`.
- Compiled and npm-installed executable SHA-256:
  `01f32e05ad4ce43c58478e54ccbe601045e50f8190c0c139f298805639991a12`.
- Embedded web archive SHA-256:
  `95e24d71d42135a9408753a8e9b8b84bcc5c6bcebaca6ce376b2123f60b0f4a0`.
- Per-file identities: `u3/source-identity.json`. Installed evidence and logs:
  `u3/installed-9924ef8b-bcb3-4ab3-9fed-07c9300788f8/`, beneath the task root.

Observed verification:

- Packaging, managed-refusal and fixture suite: **31 passed**, with two native
  opt-ins omitted from that deterministic run. Invalid target coverage includes
  inherited object names (`__proto__`, `constructor`, `toString`); a failing
  reproduction preceded the own-key validation fix.
- Existing updater-install, upgrade, archive and provenance suite: **64 passed**;
  five Windows-only cases skipped on Linux.
- Native direct-install opt-in: **1 passed**, 25 assertions. The other native
  fixture was already exercised separately in U2.
- Affected CLI typecheck passed with generated outputs in the disposable snapshot.
- Full CLI package suite: **374 passed, 11 skipped**, across 52 files. The native
  opt-ins have the separate evidence above; platform-specific cases remain scoped
  to their supported hosts.
- Initial proof observed the missing packer, updater network tripwire and CLI
  success before managed refusal, plus U3 roots rejected before fixture extension.

The opt-in test in
`test/package-mkchad-release.test.ts` requires `MKCHAD_PACKAGE_TARBALL`,
`MKCHAD_PACKAGE_NODE` (existing Node executable for npm only), `MKCHAD_PACKAGE_NPM`
(npm CLI script), `MKCHAD_FIXTURE_COMMIT` and `MKCHAD_FIXTURE_TREE` in the clean
supervisor environment. It performs an offline, script-free local npm install
under a fresh U3 root, then checks exact full version, authenticated serve/web,
native plugin, deterministic provider, explicit PTY TUI, CLI refusal, unchanged
binary checksum and absent service/shadow files. This qualification used the
existing `/nvim/node-v24.21.0-linux-x64/bin/node` and npm only for the offline
installation; OpenCode itself remained compiled Bun. The native CLI version
output is `opencode v2.0.26-mkchad.0`, while `/api/info` and the plugin report
the undecorated full version. Embedded HTML and its JavaScript asset both returned
HTTP 200. Package evidence/logs remain in the fixture root.

Root `bun run check` and the shipping tail remain final integration gates.
Publication, second-architecture qualification, private migration, paid providers
and live activation are outside this local evidence.

### Running the upstream CLI suite under isolation

For the full upstream CLI suite, let configuration follow its explicit isolated
XDG root rather than pinning `OPENCODE_CONFIG_DIR` in the supervisor. Some tests
deliberately replace XDG roots per subprocess, so inheriting the bootstrap config
override makes those subprocesses read the wrong test configuration. In the
otherwise clean bootstrap environment, run from disposable `packages/cli`:

```sh
env -u OPENCODE_CONFIG_DIR /usr/sbin/bun run test
```

Keep HOME, all XDG roots, temporary/cache paths and explicit `OPENCODE_DB` isolated.
This changes only the suite supervisor's optional configuration override; the
candidate fixture still supplies and validates its complete frozen environment.
The five service/configuration failures observed with the override passed as a
focused group after this correction, followed by the passing full package suite.
