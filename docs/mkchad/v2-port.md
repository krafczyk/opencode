# MkChad pinned-v2 source, execution, packaging and U8 host boundary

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

The [native v2 release guide](v2-release.md) owns U29's adapted workflow,
`packages/cli`/`dist/cli-linux-*` packaging, native installed smoke and architecture
evidence limits. Historical U3 installed x64 proof is recorded below;
final architecture and immutable release qualification retain their separate gates.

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
- **Metadata execution — U8, U11–U12:** U8's host boundary uses awaited
  progress in place of the executed plugin metadata bridge (`d53bb5acc0`);
  CE consumer integration remains U11–U12. See the current U8 contract below.
- **Prompt input — U8, U11, U28:** U8 supplies native-v2 reference/attachment
  host seams (`6e17419cc5`); CE consumers and migration remain U11/U28.
- **CE child rendering — U11; U22 source/native fixtures:** routed child-session task
  cards in TUI/App and CE role labels (`254ed08da2`, `a14eac77ed`,
  `632078fd23`); U22 consumes the native-v2 CE display projection described below.
- **Session/project controls — U19–U22/U35 source/focused; U23–U24 pending:**
  scoped admission, aggregate inspection and atomic selected-session directory
  control are implemented. U20 exposes the direct directory/inspection routes and
  replay-consistent registration intent described below. Selected context reload
  now has the U21 quiescent native-owner boundary below. U35 implements guarded
  exact-Location reload below. U22 implements web presentation and shared Client/TUI
  reconciliation; standalone TUI actions and MkChad adoption remain with U23/U24.
  Preserve control semantics rather than recreate old runtime APIs.
- **Control consumers — U20–U22/U35 source/fixtures; U23–U24 pending:**
  direct App controls and host-owned TUI reconciliation share the native Client.
  U23/U24 own the remaining standalone control adapter and MkChad integration.
- **App recovery — U14–U17/U22 source/fixtures; U23–U24 pending:** confirmed resync
  completion, status reconciliation and stale-state recovery (`5256999e0d`,
  `8fe3978c9e`, `8fa31614fa`). Installed evidence must verify recovery, not
  just imports.
- **Compaction — U18 source/focused, U31 configuration adoption pending:**
  configurable `compaction.max_tokens`, default 180K, caps the native automatic
  trigger. See U18 below for configuration, accounting differences and focused
  continuation evidence. Source success does not apply the Schumann override or
  establish installed qualification.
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
task root and installed executable paths. U8 additionally admits the explicitly
authorized `/data1/matthew/mkchad-v1-v2/u8/` data-volume prefix. Adjacent task names and noncanonical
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

U29's [native v2 release guide](v2-release.md) supersedes the historical workflow
layout and adds executable architecture validation and current installed smoke.
The local commands above remain the owning builder/packer entrypoints. Local
artifact checksums identify tested files, not remote publication or unavailable
second-architecture qualification.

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

## U8 host boundary: current contract and installed evidence

U8 implements the native host seams for R4–R7/F2, AE3–AE4 and KTD4–KTD6, under
[the owning plan](../../../docs/plans/2026-10-11-001-feat-opencode-v2-port-plan.md).
The selected mechanism is **constrained native Promise-subagent wrapping plus
narrow native host extensions** for strict admission, delivery, child inputs and
exact resource settlement. **U8 is accepted for the Linux x64 boundary below:**
coordinator installed qualification, affected package suites, generated-client
equivalence, root checks and review followup passed. U9–U12 consume this mechanism
and own the remaining CE routing policy and filesystem cleanup.
Manifest evidence remains source-only U1 and advertises no U8 routing capability.

### Native mechanism, trust and activation lifetime

Plugins capture the preceding executor inside `editor.update`, or capture
`editor.get("subagent")` and `editor.add` a wrapped `ce_task` alongside `ce_task_prepare`.
Reload replays transforms against preceding native definitions; captured executors
never recursively look up overrides/aliases. Direct provider tools and CodeMode
are supported. CodeMode uses its outer `execute` call ID: one tracked dispatch per
canonical invocation, without invented inner IDs or multiple dispatch authorities.

Core requires canonical `ToolInvocation` Session/assistant/tool-call context and
producer-marked native Subagent function identity. Its WeakSet grants provenance,
not permission or an executable registry. Promise additionally requires capture
from that activation's editor and carries runtime by invocation-object identity;
raw/copied/mismatched contexts and foreign executors refuse. No second executor,
registry or catalog authorizer is added. Leaves own agent/model/depth/child resolution
and inherited child permissions. Action `subagent` uses the actual parent assistant/
tool-call source; `context.progress` is awaited before native prompt preparation/admission.

Captured native Effect failures cross Promise in a private rejection carrier;
rethrowing restores the original Cause, including typed tool errors, exact permission
decline defects and interruption. Ordinary Promise rejections remain defects;
wrappers replacing rejections own their replacement semantics. Awaited progress
replaces the old metadata bridge.

Authorized Server `Session.userPrompt`/`userCommand` sink entries supply direct
eligibility for top-level operator clients/scripts. Core/PluginHost paths are
internal; parentage overrides eligibility, and synthetic/control/child inputs never
mint it. JSON origin/generation/correlation is not authority. The workspace trusts
explicit local tools/cooperative same-user processes: no physical-human or same-user
cryptographic attestation is claimed. Embedders without password enforcement own
external access control.

Promise/Effect `ctx.mkchad` accessors and unused wrappers/bindings fail/reject after
unload, including a held binding returning afterward. Registration disposal changes
future snapshots but leaves captured wrappers valid within activation. Consumed
attempts, frozen bindings, receipts and Session facts outlive activation; new
activations can observe them without dispatch authority. Durable-only embedders
without the native owner fail rather than fabricate receipts.

### Strict submission, message reservations and command expansion

Prompt/command Protocol/generated clients accept optional `request: { id: string,
retry?: boolean }`, with 1–128 character IDs scoped across one host database. First
ownership omits retry or uses false; retry=true refuses unknown ownership. Without
opt-in, ordinary first-admission-wins ignores retried prompt payload/mode, and equal
unowned command text can execute twice. CE opt-in/retry policy remains U10-owned.

`SessionSubmission` binds exact Session, detached original payload, effective delivery,
prompt/command kind and server/internal entry **before reconciliation/callbacks**.
Object key order is immaterial; content, metadata, IDs and mode bind. Concurrent
identical calls join a per-ID lock and return the saved native Exit, including
failure/interruption, without repeating preparation/callback/admission/wakeup.
Conflicts, invalid ownership IDs, unknown retries and capacity yield payload-free
typed `Session.SubmissionConflict` (HTTP 409); failures/interruption are not retried
automatically. Wire schemas also validate request shape.

Native KV digest tombstones precede strict side effects; message-ID markers refuse
unowned reuse after cancellation/restart. Unowned prompts recheck at final serialized
admission after async preparation, before reconciliation/revert/admission: a later
strict reservation wins over preparing unowned work. Strict callers retain their
own reservations. Minimal refusal facts persist without transcript/payload replay;
fresh database services refuse old identities even with retry=false. Restart never
reconstructs delivery authority from inbox/history or grants replay through this seam.

At most **4096 live-Session owned operations** (in-flight/cached) are retained; capacity
refuses before work instead of evicting facts. Removal frees result slots, invalidates
held operations/pending/delivery facts and rotates epoch, retaining tombstones.
Successful Deleted projection, invalidation and aggregate removal share admission
serialization with recreation/result reads. Notifications follow outside the lock;
interruption cannot preserve authority. Failed projection preserves the owner; old
callbacks cannot restore removed/recreated results. This is admission invalidation,
not execution/resource retirement.

Commands receive optional opaque `invocation.submission.prompt`, an **explicit one-use host
closure** independent of strict identity, binding original request, invocation,
exact Session epoch and delivery mode. Cross-Session, removed/recreated, repeated
and post-settlement use refuses. Built-in init/review/MCP/config callbacks explicitly
forward it for same-Session expansion; config children and unrelated
`ctx.session.prompt` stay internal. Custom Promise/Effect callbacks must call it.
Prompts capture validated ownership under serialization and recheck epoch after
interruptible preparation. Promise expansion retains invocation context/cancellation
signal; callback completion cancels escaped preparation and final admission rechecks
lifetime, preventing post-settlement fire-and-forget admission. Strict retries return
the original Exit without another callback/provider request. No wire/ambient context
transfers one-use direct origin.

### Separate native delivery and retained direct facts

`ctx.mkchad.delivery({ sessionID: string })` returns detached `{ epoch: string,
generation: number, batch: DeliveryFact[], direct: { generation: number,
deliveryGeneration: number, batch: readonly DeliveryFact[] } }`.

Facts carry `messageID`, user/synthetic `type`, direct/internal `origin` and original
host input/request ID when available. `SessionInbox.promote` publishes the complete
ordered accepted batch after projection, serialized/uninterruptible and before
runner/model/tool work. Native generation advances only on nonempty accepted batches,
not empty/queued/rejected/cancelled work. Delayed events, model-visible handles and
transcript scans never supply authority.

`direct` retains the complete latest **direct-bearing batch**, including internal
entries in that batch. Its generation advances only for accepted direct-bearing
batches; `deliveryGeneration` identifies the corresponding native batch. Internal,
synthetic and background-only promotions can advance native generation without
erasing direct facts. Both cursors share the Session ownership epoch; zero means
no corresponding local fact. Removal clears both; restart reconstructs neither.
Malformed/unknown Session reads and unloaded accessors fail/reject without mutation,
admission, wakeup, provider work or authority reconstruction.

### Tracking, exact observations and bounded retention

`ctx.mkchad.trackSubagent(execute, binding)` wraps the captured native leaf. The
callback receives canonical `Tool.Context` and returns `{ requestID: string,
request: Record<string, JSON>, delivery: { epoch: string, generation: number },
direct?: { epoch: string, generation: number }, child?: SubagentChild }`.
Request IDs are 1–128 characters; generation inputs are positive integers. `request`
is the consumer-owned frozen attempt payload.

The host validates/detaches the binding, requires current native delivery and,
when supplied, current direct generation, reserves bounded ownership, then invokes
the native leaf. Claim consumption follows **all native subagent, placement and
reference permissions**, rechecking activation and epoch immediately before child
side effects. With `direct`, internal-only intervening promotions leave an unused
binding valid; new direct input invalidates it. Without `direct`, native generation
is the consumption fence. Consumed attempts retain their frozen request/delivery/
direct/child options. Host facts do not interpret role, carrier or candidate policy.

Duplicate request/invocation claims, malformed/stale bindings, competing tracked
children and already-active native children refuse before another child admission.
Tracking ownership failures are typed `Tool.Error`; native leaf failures retain
their Cause. Minimal native KV digest markers bind request and canonical invocation
before dispatch and survive acknowledgement/restart. They cannot reconstruct a
capability, execution or retained receipt; no unknown work is replayed by this seam.

- `reconcileSubagent({ parentSessionID, messageID, toolCallID, requestID })` returns
  read-only retained facts by exact correlation after response loss; malformed or
  unknown correlations return `{ state: "unknown" }`.
- `observeSubagent(reference)` uses the host-issued reference with those four fields
  plus UUID `id`, actual `childSessionID` and owned `inputMessageID`. Every field must
  match; UUID identity is independent of reused child/Job IDs and timestamps.
- Known observations return `{ state: "unsettled" | "settled", reference, binding,
  jobGeneration?, drainGeneration?, info?, serving }`. Generation facts can be absent
  before their stage starts. `info` is native status/output/error, not cleanup proof.
  Wrong/malformed/lost/acknowledged references return `{ state: "unknown" }`.
- `retireSubagent(reference)` returns `{ state: "retired" }` only for exact settlement,
  releases its retained record and matching native Job slot/history, and thereafter
  observation/reconciliation becomes unknown. Unknown/unsettled releases nothing.
  Unload fails/rejects all three accessors. They never wait on execution, cancel,
  wake, resume, dispatch, call a provider or remove filesystem scratch.

There are **256 Subagent reservations** and **256 unacknowledged tracked Job slots**
(`Job.TRACKED_LIMIT`); running and settled entries count, and capacity refuses before
work rather than evicting facts. Pre-Job failed claims release their reservation;
started tracked facts require exact settled acknowledgement. Ordinary untracked
Jobs/Subagents allocate no receipt slots and remain admissible at tracked capacity.

Native `Job.startTracked(StartInput)` returns visible `info`, exact
`execution: { id, generation }` and generation-pinned terminal `completion` Effect;
duplicate-running-ID/capacity refusal is typed `Job.TrackingConflict`.
`observeExecution(execution)` returns detached unknown or unsettled/settled Info.
`retireExecution(execution)` acknowledges only settled ownership and consumes only
its matching native history, returning `{ state: "retired" }`; unknown/unsettled
returns that state without release. No wait/cancel/wake/provider work or filesystem
cleanup occurs. The **25-entry consumed-history** policy and notification lifecycle
remain separate; history eviction and `completeBackground` cannot erase retained
facts. Same-ID replacements have independent generations, including late finalizers.
Unknown always means retain resources and refuse fallback.

### Global owners, cancellation and nested resource settlement

Server's application graph **pins the existing `SubagentJob.node`** alongside native
Job/Session execution owners. Global tagging alone, with only Location consumers,
could lose the shared receipt map on reload after completed drains released their
Location references while Job finalizers stayed held. Application-lifetime acquisition
now retains it across that reload, adding no owner/registry. Application shutdown/
process loss supplies no durable receipt; plugins do not own consumed attempts.

Native Bun SQLite bootstrap establishes the existing **5000 ms connection-local
busy timeout before initial WAL setup**, with handle cleanup already registered.
This accommodates short lock overlap during native close/replacement while retaining
the application pin and downstream database tuning. Persistent contention still
fails boot with the original native `SQLITE_BUSY`; there is no application retry
loop or whole-bootstrap deadline. Bun's native wait is synchronous, and SQLite can
refuse some lock conflicts without invoking its busy handler. This adds no local-
filesystem restriction to the supported HPC/NFS/Lustre/GPFS disposition. The runtime
change requires fresh **build-qualification-05** and coordinator qualification;
build04's installed evidence below does not qualify this changed bootstrap.

`SubagentJob.startTracked` acquires exclusive `SessionExecution.startOwned` before
child admission, parks its exact drain behind an admission gate, admits once with
`resume: false`, then releases the gate. Each coordinator busy period has a UUID and
resource Scope spanning coalesced drains. Run/ensuring finalizers and successful
Scope closure resolve its resource gate. Job supplies its own Scope to run/admission
and awaits that exact child gate and serving collection before its own successful
closure can mark settlement. Initial pre-drain interruption also resolves the gate
only with proof that no drain resource Scope was acquired.

Visible completed/cancelled status, provider answer, terminal wait/completion, cancel
acknowledgement, idle state and notification acknowledgement are **not settlement**.
Running `Job.cancel(id, generation?)` awaits shared closure; terminal cancel returns
Info without awaiting remaining finalizers. Both require exact observation/retirement.
Repeated `Scope.close` cannot mint settlement; owner shutdown remains unsettled even
after overlapping cancel finishes. Failed closure retains original Cause/ownership.
Old Session handles cannot interrupt successors; Job block/background/cancel pin
generation. Ordinary/tracked block cleanup unregisters only its captured Scope's
waiter, leaving successors intact.

The tracked drain carries host-local `NativeResources` through Shell, global Jobs,
notifications and descendant drains. Background shells retain actual process-Scope
closure and output/exit/timeout fiber gates. Ordinary descendant Jobs retain shared
actual closure without extra tracked slots. Nested **tracked** Jobs carry only the
caller's optional resource owner into global launch, never activation Scope/Claim/
Location context; their successful Job closure also belongs to the ancestor. Each
child keeps independent drain ownership/UUID/receipt/acknowledgement. Inner receipts
cannot substitute for ancestor settlement.

Notification admission/acknowledgement can schedule more work, so the root stays
owned through its notification doorbell/new descendant gates. Foreground return or
background notification cannot bypass held admission finalizers; partial release
keeps both nested receipts unsettled, final successful closure permits independent
acknowledgement, and defective closure leaves both unsettled. PID/status/history
never proves retirement. Failed/interrupted attempts suppress only their automatic
wakes; external input keeps ordinary semantics. Joining a stopping descendant returns
the exact Exit without implicit retry. Child interruption cannot prove background
resource closure: live/unproven work retains receipts and blocks cleanup/fallback.

### Native references, placement and local environment

`SubagentChild` optionally supplies host-selected `directory: string`, string-map
`environment` overlay, `resolveReferences: boolean`, and canonical
`PromptInput.Prompt` `files`/`agents`. Only the binding callback supplies these
validated/detached options; model tool arguments do not supply them. Omission
preserves ordinary native prompt strings, placement and independent snapshots.

`PromptReference` resolves whitespace-delimited `@path`, `@"path with spaces"`,
`@'path with spaces'` and `@agent` into typed native attachments. Existing paths
precede agent IDs; unknown mentions stay literal. Relative paths use selected child
Location `FileAccess`. Read/external-directory permission uses canonical parent
context before admission. File URI authorization uses normalized schemes, including
mixed-case/leading whitespace, stripping query/hash; original URIs materialize.
Inline data keeps native decoding/size/image rules. Agent attachments are context
hints, not permission/selection authority. Required `agent` selects execution:
`general` is explicit; missing/unknown/primary agents refuse. Inherited/agent-default/
explicit model/variant, continuation and depth rules retain native semantics.
Native input is `{ agent, description, prompt, model?, sessionID?, background? }`;
selectors use `providerID/modelID#variant` (variant optional). New children prefer
explicit model, agent default, then parent model; continuation keeps native switching.
Output is `{ sessionID, status: "completed" | "running", output }`. Foreground failure/
cancellation surfaces native tool errors; background return is not settlement.

Native `Session.prompt`/`SessionPrompt.prepare` materializes actual bytes/listings
into projected child input and provider requests. Unsupported/malformed attachments
fail with native typed errors without external URL fetch or model input admission.
A created child can retain an idle interruption record on preparation failure;
that is neither admitted user input nor serving evidence.

Directory selection requires an existing implicit-local directory and native
external-directory approval; continuing children must already have that placement.
Host-only `Session.create.childLocation` preserves ordinary location/parentID
exclusivity and wire create inputs. Native execution discovers the actual child
Location for tools, instructions and shell cwd. Explicit-workspace child options
refuse rather than claiming remote placement/environment support.

Child environment is an **overlay** on the effective parent's snapshot for new
children or the continuing child's own; absent snapshots use defined host values.
The complete merged map replaces child environment before progress/admission/execution;
sibling/global values stay independent, with no environment logging/persistence.
`ctx.mkchad.environment({ sessionID: string, variables?: Record<string, string> })`
separately reads a detached effective map or **replaces the full snapshot**. Omission
reads; empty maps erase inherited values. Merge the read map before adding scratch.
Standalone access does not automatically copy parent snapshots. Malformed IDs/values,
unknown Sessions and unload fail/reject without mutation; unload retains snapshots.
No provider work, wakeup, durable environment write or resource cleanup occurs.

### Serving truth and consumer responsibilities

`AssistantObservation` follows exact `Step.Started` projection, collecting only
assistant IDs in that drain generation after owned-input delivery. Only exact
projected completed non-error records qualify: no latest scan, reused-child history,
requested selector, worker text or timestamp substitutes. Serving carries assistant
ID, native `model { providerID, id, variant? }`, child delivery epoch/generation,
`evidence: "native-assistant"` and `physicalProvider: "unverified"`. Present native
variants are `host-observed`; absent variants stay `unverified`. These host facts
are not physical-provider/proxy attestation.

Scratch is consumer-owned in frozen request/child environment, correlated by exact
reference/input/Job/drain UUIDs. Background processes can access it after final answer
or cancel acknowledgement; cleanup waits for exact successful settlement. U12 must
retain verified facts and perform exact CE-owned deletion; host retirement acknowledges
ownership only and leaves scratch intact. Unknown/unsettled blocks cleanup/fallback.
Actual CE registration, routing/catalog/role/candidate policy, carrier parsing/
ambiguity, frozen handles, ordered fallback and scratch deletion remain U9–U12;
fixture CE names do not implement that consumer.

### Accepted installed identities, verification and limits

The [installed qualification guide](u8-installed-qualification.md) owns commands,
coverage, deadlines and teardown: fresh offline/script-free installation,
uninstrumented compiled Bun/embedded web, production MkChad/Java CA-validated TLS,
synthetic authentication and deterministic provider calls. Isolated HOME/all XDG/
config/cache/tmp/service roots, empty catalog and explicit DB precede Bun/preloads.
Environment `mkchad-v1` authorizes quota-override `/data1/matthew/mkchad-v1-v2/u8`;
the established executable is `/usr/sbin/bun` 1.4.2. Node/npm is for offline install
only. Native discovery/replacement/resume is not adopted; accepted U7 evidence is
a prerequisite, not a new outer-SIF proof.

Accepted candidate `build-qualification-05`, including the native SQLite bootstrap
correction, has independently recorded identities:

| Fact | Identity |
| --- | --- |
| Baseline commit | `65dcc70b6c4d1fd534a448d0ba5367756fba2996` |
| Frozen snapshot tree | `1a25c2f71850d0a4f11f86f63ea5c2e07d190638` |
| Tarball SHA-256 | `db356548a0d3ca6000e6cb36b082f6887e884fc8b631d9f6b2c11bc7ff6d1c62` |
| Installed binary SHA-256 | `29b6061612240c907a651b0a2fe23b4af4b0e18717afad6e7e3ed346e4304389` |
| Embedded web archive SHA-256 | `f6f76f850da653a8843febcfc8fc57226c581f8cf9720a6d890a12316ce89abb` |
| Bun version/revision | `1.4.2` / `744846f844374847c902b5e7fd59b4342a51ef99` |

Coordinator `r-661c41` / install `q-851bc693` / runtime `t-rcuv7idc/proof.json`
passed **33 installed cases**. Coordinator facts:
**103 provider calls**, no provider errors, cancelled child counts **[2, 2]**, all
roles captured/all captured dead, state/control absent, no residual signaling and
empty cleanup failures. Facts bind to frozen inventory/artifacts; later prose/commit
identity neither changes runtime nor renames that tree. Version equality alone is
not source/capability proof.

Durable task evidence is under [the U8 task root][u8-task]; each `r-*` keeps exact
argv/cwd/exit in `command.json` and full logs. Compact navigation:

| Evidence | Task-relative location |
| --- | --- |
| Freeze, package and coordinator proof | `build-qualification-05/source-identity.json`, `q-851bc693/installed-identity.json`, `r-661c41/command.json`, `t-rcuv7idc/proof.json` |
| Current coordinator gate roll-up and review dispositions | `final-acceptance.md`, `fullcheck/coordinator-accepted-20261013/verification.json` |
| Final installed handback and discriminating controls | `final-installed-proof-fixes.md`, `final-installed-receipt.json`, `final-installed-negative-controls.json` |
| Application-lifetime owner reproduction | `final-installed-owner-reproduction.md` |
| Nested ownership, waiter and reservation fixes | `final-nested-owner-fix.md`, `final-job-waiter-fix.md`, `final-reservation-fix.md` |
| Native SQLite contention cause, regression and lifecycle recovery | `native-lock-cause.md`, `sqlite-bootstrap-fix.md`, `native-lock-fixed-final/`, `r-208998/` |
| Test isolation and pinned Client contract repairs | `zsh-test-isolation.md`, `client-verification-fixes.md` |
| Earlier source characterization/generation/owner/reference evidence | `retry-delivery-notes.md`, `retirement-notes.md`, `subagent-owner-notes.md`, `reference-interface-notes.md` |
| Historical reviews and retained transport dispositions | `review-u8-20261012/`, `review-u8-final-20261013/`, `coordinator-transport-disposition.md` |

Current coordinator verification passed serially in the private frozen-dependency
workspace. The source ledger preserves canonical symlinks; the compiled snapshot
materializes regular-file links and records that representation separately.

| Gate | Result | Task-relative receipt |
| --- | --- | --- |
| Core custom package runner | 6712 passed, 33 existing host/optional skips | `fullcheck/r-c8cfe62a` |
| Server package | 86 passed, 1 existing skip | `fullcheck/r-99a2707d` |
| Plugin package | 9 passed | `fullcheck/r-1f19b69c` |
| Client package | 224 passed | `fullcheck/r-07611612` |
| CLI package | 375 passed, 11 existing platform/native-opt-in skips | `fullcheck/r-33c743b1` |
| Native lifecycle neighbors | 7 passed | `fullcheck/r-5604285d` |
| Client generate / check:generated | Both passed; canonical outputs match | `fullcheck/r-5dfa24b1`, `fullcheck/r-bb80733f` |
| Root lint and package typechecks | 36/36 tasks; 0 lint errors, 1488 warnings | `fullcheck/r-f4a34294` |
| Python qualification guards | 4 passed | `fullcheck/r-117c36dc` |

The original full-suite failures remain recorded. Zsh tests now provide their own
`TMPPREFIX` as well as `TMPDIR`; Client fixture drift was reproduced on exact
pre-U8 HEAD before repair, with strict request transport assertions strengthened.
Native SQLite contention has real-lock red/green and bounded-refusal proof plus
uninstrumented native replacement/crash recovery. Review findings were resolved
with targeted regressions; historical review artifacts retain their original
verdicts. Earlier build04/root evidence does not qualify the SQLite change.

Core SessionSubmission/admission/inbox, Job/SubagentJob/
SessionExecution/NativeResources and the Subagent leaf own runtime; plugin public
contracts are `packages/plugin/src/{promise,effect}/mkchad.ts`. Server pins the graph;
Protocol/generated clients carry strict inputs without Client→Core/Server imports.

Retained **unresolved, non-blocking P2 observations** remain distinct:

- Original TLS loss `r-dbe73c` is not causally explained by later successful probes
  or proofs; no failed mutation replay or transport fix is claimed.
- Incomplete broker-stop observations include live negatives `r-8a8841` and
  `r-9b3c4d`: their exact pidfd tail proves captured exits, but normal managed cleanup
  qualification failed and stale fixture metadata was retained. Expected-red guards
  do not make those runs passing installed qualifications; later normal stop success
   does not fix or explain them.
  Build05's first attempt `r-0ea6ac` / `t-xnh8ukmn` also failed its pre-restart
  stop response. Its separate cleanup stop succeeded with all captured exits,
  state/control absent and no residual signalling. The one fresh successful
  qualification is distinct; `coordinator-build05-stop-disposition.md` records
  the bounded decision and preserves the failed attempt without a causal-fix claim.
- Original restored-password readiness refusal remains unresolved.
- `td-tmdu_j8l` compiler-launch termination is unproven; missing identity/empty
  capture is not cleanup. Retain evidence without adopting/signaling historical PIDs.

Scope is **native glibc Linux x64 CPU with a deterministic local provider**.
No physical-provider, ARM64/GPU, outer-SIF, publication, live activation, private-data
migration or actual scratch-deletion proof is claimed. No all-attempts-clean claim
is supported. Acceptance retains these limits; later architecture, consumer and
deployment gates remain independently required.

[u8-task]: /data1/matthew/mkchad-v1-v2/u8/

## U10 native pre-flattening text projection prerequisite

`ctx.mkchad.projectText(callback)` is an optional native host capability in both
Effect and Promise plugin APIs. Detect the method's presence; an arbitrary
`session.hook("text.project", ...)` registration is not host-capability proof.
The Promise adapter leaves the method absent when its Effect host lacks it.
Registration uses the existing Location `PluginHooks` Session chain and one
idempotent disposable attached to both the caller Scope and activation Scope.
Closing either Scope or explicitly disposing removes it, even when an Effect
caller supplies an independent longer-lived Scope; there is no second registry.

The callback receives `SessionTextProjection` with `sessionID`, request `kind`
(`primary`, `compaction`, `title`, `generate`) and readonly `sources`. Each entry
has readonly `source: { messageID, text }` containing the exact native durable
real-user identity and complete original text, plus editable `text`, initially
equal to that original. Only editable text is applied by native-captured
correspondence; changing IDs/arrays cannot redirect application. Attachments,
skills, synthetic/system/assistant messages and anonymous checkpoints are not
projection sources. The envelope does not clone attachment payloads or history.

Effect callbacks return `Effect<void, unknown>`; Promise callbacks return void or
`Promise<void>` and additionally receive `{ signal: AbortSignal }` for bounded
resolver cancellation. Registration returns a disposable registration, performs
no provider work/admission/persistence and is removed on unload. Registration
racing activation closure cannot leave a usable live registration. Future calls
after unload fail/reject; a held callback completing after unload cannot apply
its draft. Callback rejection, malformed non-string output or interruption stops
the derivation rather than falling back to raw text.

Native `SessionModelRequest.projectText` makes transient user copies and preserves
non-user messages. Required callers project before primary/generate transcript
lowering, compaction splitting/request flattening, native freshly reloaded
retained-user selection, and title first/recent trimming/labels/join. Compaction
hooks supplying a summary retain already-projected recent context. Title history
retrieval can still fall back to its first user, but that text is projected too;
projection failures cannot enter the history fallback or provider-model fallback.
Automatic compaction's due decision and title scheduling after accepted delivery
stay native-owned. Generate's additional anonymous `prompt` is not a source.

This is projection only: durable accepted input is unchanged, while derived
checkpoints and transient requests may contain projected text. Existing anonymous
checkpoints are neither scanned nor repaired. Source IDs/text provide no direct
origin or routing authority. CE must consume authentic `ctx.mkchad.delivery`
separately and preserve R4–R5; native strict retry, one-use command origin,
permissions, execution and settlement retain their existing owners. No command
span map, template change, carrier grammar, Protocol/Server/client change or new
capability advertisement is supplied. The integration scope retains v1's exact
command-input contract: a CE-generated prefix, one exact `$ARGUMENTS` occurrence
and an unambiguous surrounding template. Arbitrary duplicated/transformed
positional arguments have no promised lossy inverse through this prerequisite.

### Native projection qualification

Coordinator verification under
`/data1/matthew/mkchad-v1-v2/u10/native-projection/` qualifies this native
prerequisite on glibc Linux x64 with a synthetic consumer and deterministic local
provider. The integrated CE consumer has its own subsequent acceptance boundary.

| Identity / gate | Observed result |
| --- | --- |
| Source baseline | `4361bbed17bc2c9e85bf91e1cac5e3ae42a9a19c` |
| Tested and compiled working-overlay tree | `85b260e7f8cfc0f29656c1e26c9b2b6fa111e218` |
| Local tarball SHA-256 | `dfae73e25ebd9e8bf492fa86ffc1a8a61518f384d7b697ed4a416d86589663f3` |
| Installed binary SHA-256 | `315d5dcff6b094854d7bd8db654b58a061cf80e10ec18751b9b915abeece4e91` |
| Focused projection/lifetime tests | 40 passed |
| Core custom package runner | 6740 passed, 39 existing CI-profile skips, 0 failed |
| Plugin package | 9 passed |
| Root lint/typechecks | 36 successful tasks, 1488 existing warnings, 0 errors |

The build uses authorized Bun 1.4.2 and the approved locked dependencies, preserves
canonical symlinks, includes the embedded web archive, and is installed offline
with scripts disabled. `build01/installed-identity.json` binds the source, tarball,
binary and web identities. Final qualification prose is the only later source
difference; it does not relabel the compiled overlay tree.

Installed proof `../np-smoke04/proof.json` records **16 passed cases, 2 explicitly
unavailable cases and 36 provider requests**, with no provider errors. Actual
production MkChad TLS/authentication and embedded HTML are exercised. Automatic
initial title, summary checkpoint recent text, subsequent primary/generate
requests and supported command expansions consume projected text while original
user messages remain unchanged. Quoted/internal/synthetic/child/attachment
controls, large ordinary input, projection rejection, cancellation and repeated
disposal retain their distinct behavior. All captured processes are terminal;
managed state, pending state and control are absent, with no cleanup errors.

Title regeneration has no public entrypoint in this fixture; held-callback
activation unload and native-provider retained-user compaction are covered by
native-service tests rather than this installed summary-provider proof. They are
not counted as installed passes. No CE routing, actual-provider, ARM64/GPU,
publication or live-adoption claim follows from the synthetic consumer.

The native review's validated activation-Scope disposal defect was reproduced
before correction and verified through independent Effect scopes, registration
races, unload, composition and callback failure. Its original `Not ready` report
remains in `review-native-projection-20261013/`; `review-fix.md` records the applied
disposition. `install-attempt-disposition.md` and `installed-disposition.md`
preserve failed fixture attempts separately from final acceptance.

## U11 narrow native child-permission prerequisite

The installed U11 p02 reproduction demonstrated a CE consumer-extension gap:
older hosts discard an unknown `child.permissions` binding field and native
children inherit the complete parent Session rules. A full parent allow can
override the general agent's explicit recursion deny; the filtered-parent
negative control preserves that deny. This is ordinary native inheritance,
not a native-baseline vulnerability finding. CE U11 remains staged/blocked
pending its own implementation and qualification.

Both plugin APIs now expose optional readonly
`ctx.mkchad.subagentPermissions?: true`. A trusted consumer requiring child
rules must check `ctx.mkchad.subagentPermissions === true` **before registering
its required dispatch tools or preparing/dispatching work**, and refuse clearly
otherwise. The flag is host-local and absent on older hosts and durable-only
embedders without the native Subagent owner. The scoped host and Promise adapter
forward it only when true; they never infer support from `trackSubagent`
presence, package/managed version, an unknown hook or a wire marker. It grants
no execution authority and does not override unload invalidation.

The existing trusted `trackSubagent(execute, binding)` callback may supply
`child: { permissions?: Permission.Ruleset }`. The exact canonical type is
`readonly Permission.Rule[]`, with string `action` and `resource` and
`effect: "allow" | "deny" | "ask"`; both MkChad entrypoints re-export the
canonical `Permission` namespace, and Promise re-exports Effect's exact
`SubagentChild` type. The host validates with native `Permission.Rule`/`Ruleset`
and detaches the array and entries before invoking the native leaf. Malformed,
non-array, invalid-field and v1-shaped input fails with native tracking
`Tool.Error` before child creation, progress, admission or provider work.
Consumed owner facts and detached observations retain these ordered rules.

After native parent `subagent`, placement and reference approvals and tracking
claim consumption, the native leaf passes supplied rules to the existing
`Session.create` boundary before progress/admission. This replaces only new-child
Session inheritance. **Omission preserves full parent inheritance**; an explicit
empty array means no Session rules. Native configured policy still merges agent
rules before Session rules with last-match semantics. CE owns exact derivation,
selection and translation; this seam adds no subset/intersection engine or
independent authorizer. Native leaves still perform all actual authorization.
The model-visible subagent input and public wire inputs acquire no permission
carrier. Model arguments cannot substitute rules for the trusted binding.

For continuation, provided rules must be structurally equal to the existing
child's Session rules, including exact array order (object key order is immaterial).
The leaf reloads the child after native approvals and claim consumption, compares
that fresh record, and uses it for subsequent continuation decisions. A child
permission update during an interruptible reference approval cannot make the
comparison use the earlier snapshot. Omitted rules retain the original path.
Mismatch returns native `ToolFailure`/`Tool.Error` with
`Subagent child permissions do not match the existing session`, after approvals
and claim consumption but before any agent/model/environment mutation, progress,
admission or provider work. Existing authority is never changed. Omitted rules
retain ordinary native continuation. Parent permission declines retain their
original Cause; depth, references, cwd, environment, cancellation and exact Job/
drain settlement continue through their existing native owners.

Source/service evidence belongs to
`packages/core/test/subagent-permissions.test.ts` and the existing native
interface/retirement/lifetime and plugin suites. It uses the actual captured
native executor, native Permission service, tool catalogs and Session execution
with deterministic provider responses. Evidence is retained under
`/data1/matthew/mkchad-v1-v2/u11/native-permissions/`. Coordinator qualification
below establishes the installed native primitive, not CE-derived policy/executor
implementation, U11 acceptance or integrated routing qualification.

### Native child-permission qualification

The coordinator tested and compiled working-overlay tree
`f15e1ec99bec577eb0d15380b7bfb80e9e13ddd7`, based on native commit
`7a0ffc22f7c7507f9f29ce19433c1a3a29fe1fb3`, using authorized Bun 1.4.2 and the
approved locked dependency snapshot. The final documentation changes are the
only later source difference; they do not relabel the tested/compiled tree.

| Identity / gate | Observed result |
| --- | --- |
| Local tarball SHA-256 | `fbec2fe574adc3fe80368a84f502fd8f77985abaa5c414a7fb850967ee1d7fa8` |
| Installed binary SHA-256 | `b2a73e9c46075c0154aa3051f0a6b858eba72dfe46b6f22aaf1106ecfae8c6a8` |
| Embedded web archive SHA-256 | `6b07e3ca3b71516a5eee73e0163e91741acb1723a7a555c927ec3a0691c035de` |
| Native permission / MkChad host tests | 39 passed |
| Uninstrumented npm subsystem | 17 passed |
| Full Core custom runner | 6767 passed, 39 existing CI-profile skips, 0 failed |
| Plugin package | 9 passed |
| Root lint/typechecks | 36 successful tasks, 1488 existing warnings, 0 errors |

`build01/installed-identity.json` binds the exact source, tarball, installed binary,
embedded web and toolchain. Installation used an offline local tarball, scripts
disabled, existing Node/npm and an explicit private prefix. No dependency or
runtime substitution occurred.

Installed proof `i02/proof.json` records **11 passed cases and 26 deterministic
provider requests**, with no provider errors, under production MkChad TLS and
synthetic authentication. The actual Promise host flag is true. Explicit,
filtered and empty Session rules preserve the effective general-agent recursion
deny, hide native `subagent` and create no nested child. Omission inherits the
complete parent rules and permits an actual nested native child as the control.
Forged model-input rules cannot replace the host binding. Ordered continuation
mismatch leaves the child and input/provider state unchanged; a fresh matching
continuation recovers with distinct exact execution ownership and settlement.
Parent denial retains native `permission.rejected`, and malformed host rules
refuse without child work. Exact retained observations start no provider work.

All captured owned processes are terminal; state, pending state and managed
control are absent, with no cleanup errors. The synthetic consumer does not
implement CE U11. Held-approval concurrent rule updates, exact consumed-claim
replay fencing, unload/cancellation and held-finalizer settlement are covered by
native-service tests rather than counted as installed passes. Physical-provider,
ARM64/GPU and live-adoption qualification remain outside this proof.

The original review's P1 continuation-freshness finding was reproduced before
the reload fix and verified by deterministic held-approval and recovery tests;
its historical `Not ready` report remains unchanged. `review-fix.md` and the
coordinator acceptance ledger record the resolution. The first installed run
`i01` remains failed because its fixture expected the wrong parent-denial message;
`installed-attempt-disposition.md` records the corrected exact native expectation.
Earlier full/focused npm timeouts remain unexplained and retained. The authorized
fresh uninstrumented subsystem/full gates passed at unchanged deadlines; this is
current qualification evidence, not a causal timeout fix or an all-attempts-pass
claim. See `coordinator-gates.md` and `npm-paired-disposition.md` for that limit.

## U12 narrow native scoped-scratch prerequisite

Installed characterization `u12/p01/proof.json` demonstrated that the existing
`child.environment` overlay remains in a child after exact old-job settlement.
Removing its private temp directory then breaks an ordinary later native Shell
operation that uses the declared TMPDIR. This is the documented persistent
environment behavior, not a native-baseline vulnerability. CE U12 therefore needs
an opt-in execution-scoped temp contract before performing scratch deletion.

Both native plugin APIs now expose optional readonly
`ctx.mkchad.subagentScratch?: true`. A consumer requiring scoped scratch must check
`=== true` before registration/preparation. Old hosts silently discard unknown
binding fields; versions, tracking presence and the earlier child-permission flag
are not support evidence. Durable-only hosts leave the flag absent. Scoped/Promise
adaptation forwards it only when actually true, with ordinary unload invalidation.

The trusted native binding may supply
`child: { scratch: { directory: string } }`, where directory is an absolute local
path selected/owned by the consumer. Native validates/detaches that field before
child work. There is no model argument or wire carrier. Omission preserves the
existing persistent `environment` overlay exactly. Native allocates or deletes no
directory and grants no filesystem cleanup instruction from the path alone.

The tracked owner acquires TMPDIR/TMP/TEMP in the exact exclusive child execution
Scope before admission/provider work. A readiness gate observes early owned-drain
failure rather than stranding admission if interruption beats initial startup.
The restoration finalizer follows actual descendant/background resource closure,
but completes before that Scope releases the child to a successor. It atomically
restores only keys still equal to its directory; unrelated concurrent variables,
newer explicit temp choices, and explicit snapshot clear are preserved.

New nested scratch-bound children restore unscoped parent temp values instead of retaining an
ancestor's disposable scratch directory, unless the caller explicitly selected a
persistent temp override. Existing children retain their own baseline. Full host
inheritance and defined parent variables remain native-owned. Same-child overlapping
temp leases refuse before mutation; one exact Scope owns one overlay.

Retained native observations optionally include
`scratch: { directory, environment: "unapplied" | "active" | "released" | "retained" }`.
Released means no effective TMPDIR/TMP/TEMP still aliases that directory. An
explicit baseline alias is retained and cannot authorize consumer deletion.
Unapplied means no scoped overlay was acquired; it is not directory ownership
proof. CE must combine exact settled Job/drain identity, released/unapplied scratch
state and its own allocation proof before exact deletion/acknowledgment. Unknown,
unsettled, active or retained facts never authorize cleanup or fallback.

Source/service evidence lives in `test/session-scratch.test.ts` and the actual
native binding tests in `test/subagent-permissions.test.ts`. It is recorded under
`/data1/matthew/mkchad-v1-v2/u12/native-scratch/`. The acquisition and restoration
registration form one uninterruptible handoff; cancellation before the initial
drain leaves no leased environment. The candidate below has actual installed
scratch support. The earlier U11 binary does not acquire this capability merely
because its version string matches. CE U12 consumer lifecycle/retirement is not
implemented by this native prerequisite.

### Native scoped-scratch qualification

The coordinator tested and compiled overlay tree
`cc244c8cd9827299deaa938ba62c53e4f25b119c`, based on native commit
`7a0ffc22f7c7507f9f29ce19433c1a3a29fe1fb3`. Later changes affect only this
qualification prose, not runtime/test/build inputs. Authorized Bun 1.4.2 and the
approved locked dependency donor were used; no dependency or runtime substitution
occurred. The local Linux x64 candidate includes the embedded web archive and was
installed offline with scripts disabled under an explicit private prefix.

| Identity / gate | Observed result |
| --- | --- |
| Local tarball SHA-256 | `d92f4cb0b3b1ee7ed2bfd9fdeb253cdd25e8380d9e47634c3b17bdc80feb0b30` |
| Installed binary SHA-256 | `4f9bc8212c1afeca2be8387b72f8380b94fb4e951e4c140eef8eacfa5ac57897` |
| Embedded web archive SHA-256 | `6b07e3ca3b71516a5eee73e0163e91741acb1723a7a555c927ec3a0691c035de` |
| Focused scratch/environment/native-host tests | 56 passed, 482 assertions |
| Core package typecheck | Passed |
| Plugin package | 9 passed |
| Root lint/typechecks | 36 successful tasks, 1488 warnings, 0 errors |
| Current full Core custom runner | 6783 passed, 39 existing CI-profile skips, 0 failures; 108484 assertions across 272 files |
| Earlier full Core run, retained | **Failed**: 6781 passed, 39 existing CI-profile skips, 2 timed-out tests, 1 between-test error |
| Fresh observability subsystem | 6 passed at unchanged deadlines; timeout cause unresolved |
| Authorized npm + observability recovery run | **Failed**: 22 passed, npm fixture timed out at unchanged 5000 ms deadline |

Installed `s01/proof.json` passed **7 cases with 28 deterministic provider
requests**, no provider errors, production MkChad CA-validated TLS and synthetic
authentication. The actual native leaf uses scoped temp keys and preserves parent
and child canaries/cwd. After exact release and removal of only its newly owned
empty directory, ordinary later native Shell work succeeds using the restored
baseline; the old exact receipt remains unchanged. An actual completed assistant
does not release scratch while its background process remains held. Exact closure
restores temp keys while preserving a cooperative update. Concurrent children
have independent scratch roots/lifetimes, and an explicit persistent alias is
reported retained without deletion. All captured processes are terminal, managed
state/pending/control are absent, and cleanup errors are empty.

**The native scoped-scratch prerequisite is accepted for the recorded Linux x64
boundary; CE U12 consumer lifecycle/retirement remains separate and pending.** The
earlier full Core run timed out in the existing npm reification and OTLP initialization
fixtures. The OTLP timeout also produced a later assertion error after its child
exited 143. A fresh six-test observability run passed, but no causal repair is
claimed. With explicit user authorization, one fresh combined npm/observability
run passed the other 22 tests but again timed out in npm reification. The conditional
full rerun was therefore not performed. No test deadline, fixture or runtime was
changed to silence these failures. `coordinator-blocker.md` and
`coordinator-verification.json` retain the exact failures, source/artifact binding
and historical bounded disposition. U11 acceptance evidence remains its separate
historical boundary.

A separately authorized two-run timing investigation subsequently passed the
untouched single npm fixture and the phase-instrumented fixture at unchanged
deadlines. Current storage capacity/inodes were ample; host-wide I/O pressure was
observed without CPU saturation or swap traffic during the probes. Dependency-load
and shared-cache timing are plausible, but instrumentation/cache warming confound
comparison, and the earlier slow failure was not reproduced. No attribution to
other work or causal fix follows. `npm-diagnostic-disposition.json` and the appended
blocker disposition preserve metrics and exact teardown separately from the failed
gate. These two diagnostic passes do not replace full Core qualification.

The user then explicitly authorized another full Core gate. Fresh
`runs/scratch-core-full02` passed the complete custom package runner at unchanged
test deadlines, with no test filters, npm phase instrumentation, dependency/runtime
substitution or behavioral changes. Passive aggregate host metrics are retained
alongside its receipt/log; collection reported no errors. The runner completed in
184.97 seconds, and the supervisor confirmed exact child teardown with no timeout
or remaining child handles. The passing gate qualifies the same tested/compiled
tree above, with current canonical runtime/test/build inputs unchanged. It does
not prove that disk contention caused the earlier failures or that a timing defect
was fixed. `coordinator-acceptance.json` and `final-acceptance.md` bind the current
passing gates, source/artifact identity, installed proof and historical limits;
the earlier blocked ledger, failed runs and timing evidence remain unchanged.

## U14 exact editor-to-TUI bridge (source/focused evidence)

U14 implements the native source boundary for R9–R10/F3, AE5 and KTD7. It uses
native authenticated HttpApi/Location routing and generated Promise/Effect clients,
the real prompt composer/submission queue, native keymap dispatch and Session
navigation. Native plugin RPC is Location-scoped and TUI plugin APIs have no prompt
or exact-client acknowledgment channel; those seams alone cannot implement this
contract. The new relay is narrowly editor-owned, not a general extension framework
or a recreation of v1's HTTP/TUI APIs. No bridge actions are published to the global
event stream or exposed as model/prompt tools.

### Launch, capture and public API

An editor-owned launcher first creates or selects an existing canonical Session
through the authenticated native API, then starts its owned PTY TUI with:

```sh
opencode /absolute/project --server https://managed-endpoint \
  --session ses_existing --editor-launch opaque-fresh-launch-correlation
```

Use the existing managed authentication and CA trust configuration; the correlation
is not a credential or an authorization principal. `--editor-launch` requires an
explicit `--server` and an existing `--session`; missing Sessions are refused rather
than silently created/submitted. The launch value is 1–128 characters. Do not reuse
it for a different TUI process. Native discovery/replacement/resume is not adopted.

Each keyed active Session UI registers a fresh tab lifetime token, a strictly
increasing generation within its random process-local client ID, and its owning
launch correlation. Native Server checks the real Session/project/Location before
acceptance. Delayed older registrations cannot replace newer generations. Closing,
switching or replacing its active composer/permission/form surface invalidates that captured target; reopening
the same Session is a new generation. Shared persisted tab layout is not authority.
Ordinary native Session resynchronization keeps the same UI registration;
actual identity/placement or active UI replacement rotates its lifetime. Native
permission/form UI retains fresh command and selection access; append and explicit
submit refuse while no editable native composer is mounted.
Home/uncreated Sessions and explicit-workspace placement are not bridge targets.

All seven endpoints are POSTs under `/api/mkchad/editor/`, with the ordinary
`location[directory]` query and native authentication. JSON contracts live in
`@opencode/schema/mkchad-editor` and are readonly/browser-safe. The Promise root
re-exports canonical `MkchadEditor` types only, alongside its generated wire DTOs,
preserving its thin runtime boundary without Effect, Schema or Protocol imports.
The Effect entrypoint re-exports the exact canonical `MkchadEditor` Schema runtime
namespace and types. Client imports neither Core nor Server.

| Endpoint / generated `client.mkchadEditor` method | JSON payload | Result / side effects |
| --- | --- | --- |
| `register` | `{ registration: { clientID, tabID, generation, launchID?, sessionID } }` | TUI-only registration; `ready` plus exact `target`, or `refused`. No prompt work. |
| `resolve` | `{ launchID? , targetID? }` | Observational `ready` plus captured target, `target-required`, `stale` or `refused`; both selectors together refuse. |
| `action` | `{ id, target, action, ttlMs }` | Admits one invocation; `accepted` is **not** execution acknowledgment. |
| `claim` | `{ target }` | Owning TUI renews its lease and claims at most one action once; response loss never causes redelivery. |
| `ack` | `{ id, target, state }` | Records the actual claimant's UI result; no action is executed here. |
| `status` | `{ id, target }` | Observational retained result; unknown/restarted history returns `uncertain`. |
| `close` | `{ target }` | Idempotent invalidation of only that composer; no Session/process/service cleanup. |

The target binds server registration `id`, `clientID`, `tabID`, `generation`,
canonical `sessionID`, native `projectID` and `location.directory`. Capture the
**whole** object. A later `resolve` is a new selection, never a way to redirect or
retry an old invocation. Launch resolution never picks first/latest by directory;
uncorrelated independent TUIs get actionable `target-required` unless an exact
registration ID was explicitly supplied. No endpoint lists/broadcasts prompt actions.

Before enabling editor actions, the launcher must bound observational `resolve`
polling (recommended total 5 seconds, individual requests at most 1 second) and
require `ready`. On timeout/stale/refusal, report target-required/unavailable. U15–U17
own the Lua/editor consumers and their wait/selection UX, not this native primitive.

### Closed actions, completion and recovery

`action` is exactly one of:

- `{ type: "append", text }`: append 1–65,536 characters to the **native editable
  composer**, preserving existing attachments/mentions/mode and imposing a 65,536
  character resulting draft bound. This never submits or calls a provider.
  Native textarea text and tracked parts are synchronized before checking the
  resulting bound or appending, including deferred content-change/IME notifications.
- `{ type: "submit" }`: explicitly invoke and await native composer submission.
  It uses native agent/model, command expansion, permissions, editor context,
optimistic admission and failure handling. A lifetime fence is checked again
  before delayed native admission, after preparation and at the final Client HTTP
  boundary; queued work cannot reach a later tab. Already admitted explicit work
  keeps native Session execution semantics; UI closure does not cancel it.
  Editor-originated prompt/command/shell and synthetic editor-context inputs carry
  optional `expectedPlacement: { projectID, directory }` to native admission.
  Native SessionInbox ordering checks freshly loaded implicit-local placement
  before preparation and again afterward (command expansion and shell create hooks
  included); mismatch refuses with native conflict before context/input admission.
  This targeting precondition is separate from authentication and actual native
  authorization. Omission preserves ordinary native/CE and strict-request semantics;
  decoded Effect inputs also accept explicit `undefined`, encoded as an omitted key,
  on prompt, command, synthetic and shell requests. A supplied placement still
  requires both canonical project ID and directory; malformed values are rejected.
  Strict request equivalence includes a supplied precondition.
  Failed admission restores the native draft when its composer is still mounted
  and untouched; an unknown response remains `uncertain` and is never resent.
  The invocation deadline also bounds native preparation, optimistic queue/gate
  and HTTP subscriber waits, releasing composer bookkeeping even when the native
  response stays held. Already-sent work remains native-owned; expiry neither
  cancels an admitted Session/shell nor resends it. Recovery cannot overwrite a new edit.
- `{ type: "command", command }`: dispatch one currently reachable native keymap
  command ID, bounded to 128 characters, through the existing native keymap.
  Result `acknowledged` means dispatch only: it guarantees neither a particular
  native handler winning nor asynchronous command/provider completion. Explicit
  commands retain their native effects, including submission commands.
  Native `prompt.submit` and `prompt.queue` receive the captured private invocation,
  preserving delivery mode and the final queued HTTP fence after dispatch acknowledgment.
- `{ type: "selection", sessionID }`: invalidate and refresh through native Session
  synchronization even for cached destinations, then navigate through native routing in the same project/Location.
  The captured target/TTL is rechecked after asynchronous loading and destination
  placement is checked again before navigation. Cross-Location selection refuses.
  Failed refresh never falls back to the cached record.

Independent upstream behavior was reproduced in the production App/Session fixture:
a late Session refresh can re-register the global command layer, whose `app.exit`
can outrank the already-mounted form dismissal at equal native priority. The
adopted U14 scope leaves native form/keymap priority unchanged and excludes the
priority fix and its independent form-cancellation/global-exit assertions. The
retained held-destination-refresh tests cover MkChad stale-selection and source
lifetime fencing; they do not guarantee native form cancellation after refresh.
The earlier installed i03 attempt remains failed: it did not retain the winning
handler identity, and a missing completed proxy DELETE row does not prove no
request was initiated. This observation is not a native-fix prerequisite or an
additional U14 acceptance gate. Historical diagnostics and excluded-fix evidence
remain private under the U14 task root.

The TUI rechecks the complete captured identity immediately at the actual callback
boundary, including queued UI callbacks, plus local placement and native TTL. The
native prompt path repeats its fence after asynchronous preparation. Selection may
unmount the old UI synchronously. Disposal permanently revokes its executor, even
if the same Session/placement values recur or a native command retained its callback;
already-admitted work remains native-owned. The process-local Args owner serializes
keyed Session/UI replacements: the successor can mount normally, but its registration
waits for the predecessor's bounded execution, exact acknowledgment attempt and
scoped close attempt. A UI disposed while waiting never registers and cannot let
later replacements bypass that tail. A completed selection may acknowledge after
local revocation; a lost or timed-out acknowledgment remains uncertain and is never
replayed. Server replacement still closes the old generation, and terminal receipt
facts cannot be overwritten by late old-generation acknowledgments.
The relay never directly calls Session.prompt,
executes commands, selects a different TUI, or falls back to provider submission.

Outcome states are `accepted`, `executing`, `completed`, `acknowledged`, `refused`,
`stale`, `expired`, and `uncertain`. `completed` describes a UI operation/native
admission, **not** provider completion. Native Session events/status, permissions,
forms, review and completion APIs remain their existing owners. HTTP 400 handles
malformed contracts; native authentication/location errors retain their responses.

Invocation IDs bind the exact target/action/TTL once. Equal concurrent admissions
observe the same retained outcome; conflicts refuse without another action. Claim
is atomic and single-use. Do not retry action/register/claim/ack after an unknown
transport outcome; query `status` by the original id/target within a caller-owned
deadline. After a lost claim/ack or interrupted process, uncertain means retain the
uncertainty and obtain operator direction, never blind resend. No event replay or
history scan reconstructs submission authority, and missing streams require no
duplicate prompt submission to observe current state.

Limits are 128 live / 1024 lifetime registrations and 4096 retained invocation
receipts per server owner, 16 outstanding actions per target, 1–5000 ms action TTL,
and a 5000 ms registration lease. TUI register/claim/ack/close calls each have a
1000 ms bound; claims are serial with a 200 ms idle interval. Transport subscriber
waits are bounded even if a transport ignores its AbortSignal.
After local disposal, a claimed execution has at most its remaining 5000 ms TTL,
then an independent 1000 ms acknowledgment attempt and 1000 ms close attempt before
the successor may register (at most 7000 ms total, plus its own 1000 ms registration).
Registration/claim and idle waits are interrupted immediately on local disposal;
an observed late registration response permits only exact scoped cleanup. These
bounds release UI lifecycle ordering, not native execution ownership or uncertainty.
Target generations and
receipt tombstones are retained to refuse replay; capacity refuses rather than
evicting authority. Terminal receipts retain a digest and exact identity, not draft
text. Pending payloads expire on request or a scoped 250 ms sweep; shutdown clears
the in-memory owner. Server/TUI use their common managed host clock. This is bounded
process-local correlation, not durable exactly-once execution across server restart.

### Evidence and qualification boundary

Focused regression tests cover reversed launch registration, different projects and
same-directory clients, multiple composer generations, exact claim/ack/status,
append-versus-submit, malformed/oversized inputs, queue bounds, expiry, target close,
lost claim/ack, interruption during registration, delayed UI scheduling and native
queued admission after a target switch. Latches and injected time establish ordering.
The actual production Session/Args owner and generated HTTP transport also execute
against the real relay with a successor UI mounted before the old acknowledgment
is released. Tests observe retained server receipts, lost/hung acknowledgment,
held close, disposal during held destination loading and superseded waiting UIs.
Controller tests additionally hold transport promises that ignore abort, proving
bounded successor availability and no revival/replay of disposed native work.
The HTTP test uses real native auth/Location/Session handlers and generated clients
without starting a service or provider. Behavioral reds preceded the generation
fence, final Client admission fence and selection-lifetime acknowledgment fixes.

U14's native bridge boundary is accepted for Linux x64 with the scoped evidence
below. The private coordinator checkpoints record a compiled-Bun/embedded-web
candidate from source04, overlay tree
`d29a741259d8d57b9cb4f872639d5701c5121341`, installed binary SHA-256
`d25c937b744a3fe2a8d7696782ce800b7d9eeea5d789fdb95364583b0d4ddde9`.
Installed attempt i03 observed production managed TLS, embedded web, three competing
PTY clients across two Projects, exact launch pairing, editable append, one explicit
submission, native command dispatch and selection. It later failed the independent
held-refresh form-cancellation check described above; the entire attempt is not
relabeled as passing. Its observed bridge flows remain scoped evidence. Source04
already uses unchanged native form priority; removing the later priority fix alone
does not require rebuilding that artifact. Resume verification compared all 8,814
tracked source paths with source04: only this guide and the excluded native
`persistent-pty.test.ts` cleanup helper differ. Every runtime, generated contract
and retained bridge test is byte-identical to that installed source. The installed
executable still matches the SHA-256 above. The observed successful i03 flows
satisfy the adopted representative smoke; the later native-priority failure remains
an independent upstream limitation, not a passing check or a port prerequisite.
The U12 binary (`4f9bc821…`) lacks this bridge; integrated Lua/editor proof belongs
to U15–U17. Existing U8–U12 installed dispositions remain their historical boundaries.
The existing eleven-lens review's ten actionable findings were addressed by the
prompt/admission, lifetime and documentation followups before source04 was built.
This continuation adds no implementation or tests: it removes the explicitly
excluded native changes and updates evidence. Earlier affected-package and root
checks remain applicable to the unchanged implementation. Fresh isolated checks
under `/tmp/mkchad-v1/opencode-v2-port/resume-20261126/` passed:

- Production TUI/controller bridge: 43 tests, zero failures; TUI typecheck passed.
- Native relay and generated HTTP integration: seven tests, zero failures.
- Core editor placement fence: three tests, zero failures, using Core's runner.
- Client contracts and admission: 65 tests, zero failures.
- Real Client generation and `check:generated`: both passed with no drift.
- `git diff --check` passed. The native form and persistent-PTY test files now
  exactly match the pre-U14 baseline.

The TUI tests still emit the previously observed native tab-persistence cleanup
diagnostics; their passing result does not claim those diagnostics were fixed.
No additional native security tests, form-priority changes, PTY cleanup framework
or installed fault matrix are part of this boundary. Final candidate integration,
publication, private migration and live activation retain their later gates and
authorization. Private U14 command
receipts, failed attempts and checkpoints are retained under
`/data1/matthew/mkchad-v1-v2/u14/`.

## U18 automatic-compaction ceiling

U18 restores R17/F5/AE11/KTD9 at the public Schema → config normalizer → config
plugin → native SessionCompaction due decision. The default ceiling is **180000**
tokens. Set the Schumann override in the owning configuration to **500000**:

```jsonc
{
  "compaction": {
    "auto": true,
    "max_tokens": 500000,
    "buffer": 20000,
    "keep": { "tokens": 8000 }
  }
}
```

| Setting | Contract |
| --- | --- |
| `max_tokens` | Optional positive integer; defaults to 180000 at runtime. Other positive integers are supported. Zero, negative, fractional, non-finite and non-numeric values are invalid. |
| `buffer` | Native non-negative headroom below the known input/context window. Applied before the ceiling. An omitted buffer keeps native reserve policy. |
| `keep.tokens` | Native non-negative recent-history budget, default 15000. Independent of the ceiling and headroom. |
| `auto` | Defaults to true. False still disables both automatic due checks and provider-overflow recovery; explicit manual compaction remains available. |

For a known window, the automatic trigger is
`min(native buffered threshold, max_tokens)`, with an inclusive `>=` comparison.
The native window is the model's input limit when known, otherwise its context
limit. The cap cannot enlarge a lower threshold. With neither limit known, native
automatic compaction remains disabled; the cap does not invent model capacity.
Summary/native-provider request budgets, shrinking, manual requests and overflow
recovery keep their native policy; the cap changes only the automatic due decision.

### Compatibility with v1 configuration and accounting

Existing fork `max_tokens` and `auto` keep their names. The normalizer accepts the
legacy headroom/retention names and maps them to current fields:

```jsonc
// Legacy: { "compaction": { "max_tokens": 500000, "reserved": 20000, "preserve_recent_tokens": 8000 } }
{ "compaction": { "max_tokens": 500000, "buffer": 20000, "keep": { "tokens": 8000 } } }
```

- If old and new leaves disagree, current `buffer` / `keep.tokens` wins with the
  existing conflict diagnostic. Equal values do not conflict.
- `prune` and `tail_turns` remain unsupported and are omitted with diagnostics;
  v2 uses checkpoint compaction rather than v1 pruning. Remove those legacy fields.
- The public config codec rejects an invalid ceiling. File normalization records
  an invalid diagnostic and omits that leaf while preserving valid sibling policy;
  ordinary config diagnostics remain authoritative. Config reload/removal uses
  the existing ordered overlays and restores the default for an absent ceiling.
- V1 preferred a reported truthy `tokens.total`, otherwise summed input, output
  and cache read/write. V2 retains native measured-plus-estimated accounting:
  the latest eligible same-provider assistant contributes input, cache read/write,
  output and reasoning, with subsequent model-visible content estimated. Without
  eligible usage, native request estimation applies. No new provider accounting
  or billing guarantee is introduced.
- Native provider-context compaction still uses the provider's existing mechanism.
  Encrypted context remains locally unmeasurable; native provenance/fresh-usage
  and just-completed-checkpoint guards still apply. Continuation rebuilds from the
  checkpoint before another automatic decision.
- V1's natural threshold used its output/reserved calculation and derived its
  omitted retention budget from usable capacity. V2 keeps its native buffer rule
  (10% with the existing 16000-token minimum where applicable) and independent
  15000-token retention default. Explicit 20000/8000 budgets above preserve the
  intended headroom/retention settings without pretending both runtimes account
  identically.

### Focused verification boundary

Disposable source/dependencies and command receipts are under
`/tmp/mkchad-v1/opencode-v2-port/u18/`, based on clean `5c5cbaf8e2` and authorized
`/usr/sbin/bun` 1.4.2. Every command starts with fresh HOME/all XDG/cache/tmp/service
roots and explicit `OPENCODE_DB` before Bun or preloads. Dependencies are copied
from the accepted source donor while preserving relative workspace links to the
fresh U18 production source.

Proof-first tests observed dropped ceilings, missing invalid diagnostics and a
large-window prompt running without the required checkpoint. After implementation,
the six-file affected Core group passes **306 tests**, including the config codec,
default/override/custom ceilings, lower/unknown limits, auto-off, buffer/retention,
reload removal and a cap-triggered real Session runner checkpoint plus continuation
without an immediate loop. Existing native-provider and transport tests run
unchanged. The existing above-180K native threshold test explicitly selects a
500K ceiling to preserve its original native assertions. No new native accounting,
security or generic continuation conformance tests are introduced.

Client shapes come from the real `packages/client` generator; Effect consumers
continue to use the canonical Schema type. Schema/Core/Client typechecks, eight
existing Schema config tests and 62 existing Client contract/import tests pass.
Two generator runs produced identical bytes across all 11 generated files. The
worker's initial literal `check:generated` returned 1 for the intended unstaged
`max_tokens` DTO addition against the old index, not generator drift. The coordinator
then added that genuine DTO output to the disposable snapshot's comparison index;
`generated-authoritative` reran the real generator and `check:generated` passed.
No generated file was hand-edited.

Coordinator `core-authoritative` passed all 306 affected tests again. The canonical
root `bun run check` passed in the isolated snapshot (`root-check-authoritative`):
36 typecheck tasks succeeded, with zero errors. The root linter emitted 1488
advisory warnings; changed-file lint reported zero warnings/errors. Two existing
Prettier suggestions outside the changed logic remain untouched. This evidence
does not claim a warning-free upstream repository.

The unit is qualified at its source/config/continuation boundary. It does not build,
install or adopt a new candidate, alter live configuration, or reopen U14–U17
evidence. In particular, Checkpoint A's installed U14 binary is not evidence of
this newly added ceiling; final candidate artifact qualification remains later work.

## U19: scoped admission and aggregate inspection

U19 traces R11–R15/KTD8 at the **Core service boundary**, starting from clean
`mkchad-v1-2` HEAD `899abc9e13183232ebaef6e0b2a8bc6e5f155526`.
`behavior_changed: true`. This is source/focused evidence, not an installed
control API or qualification of U20/U21/U35.

### Admission contract

`@opencode/core/session/mkchad-admission` exports `MkChadAdmission.make(db)`.
The native database owner selects one process-local registry; it owns neither
execution services nor durable state. Its returned operations are:

- `work(target, effect)`: reserve a fresh durable Session placement and optional
  inbound destination, run a short native admission/registration Effect, and
  release its claim on success, failure, defect, or interruption. `target` is a
  typed Session ID plus optional destination Location, or an explicit Location
  plus optional Session ID. Results and errors propagate; an active conflicting
  fence returns `MkChadControls.InProgress` before the Effect runs.
- `withSession(sessionID, effect)`: close new admission for one Session, wait for
  earlier short claims (including their nested admissions), recheck placement,
  then run the owning control. Existing active execution does **not** prevent
  acquiring the fence. Admission is synchronously restored in an uninterruptible
  finalizer on every exit, including interruption while waiting for earlier claims.
  The preserved five-second admission-drain bound returns `InProgress` and restores
  the fence if earlier registration cannot settle; the control body is not run.
- `withLocation(location, effect)`: the same lifecycle for the exact native
  Location key, including workspace identity. It conflicts with resident Session
  controls and inbound placement, rather than every worktree of a Project.
- `observe(sessionID, location)`: read the matching control category and in-flight
  ordinary Session claim count without acquiring ownership, waiting, or starting
  work. Reload-only global-Form registration claims are excluded; U35 drains them
  explicitly and checks whole-Location pending Forms.
- `whenOpen(target)`: wait interruptibly for conflicting controls at fresh native
  placement to release. This grants no claim or bypass; callers retry ordinary
  admission and handle another `InProgress` race. The host-only Session facade
  exposes the same wait as `whenAdmissionOpen(target)`.

Overlapping independent controls refuse instead of queuing. A control can reserve
compatible source/destination Locations under its own Session lease. Ownership is
an internal, live Effect context, never a token or bypass accepted from JSON.
Acquire control ownership outside an admission claim and before database mutation
transactions. Never hold a short claim across execution completion waits.

Native hooks cover strict request reservation, prompt/synthetic/compaction
admission, inbox promotion, execution registration and continuation, subagent
dispatch, shell registration, movement, creation/forking and deletion. The native
Session mutex and existing deferred-notification ordering remain intact; creation
and deletion release their claims before deferred observers run. Preparation can
be represented by a claim until its durable/local registration is visible to a
control's precommit inspection. Execution completion is awaited outside that
claim, allowing U21 to fence, interrupt, await settlement and reset later.

At runner continuation boundaries, a claim spans serialized next-item selection
through manual compaction delivery and its visible `Compaction.Started` publication.
Instruction preparation likewise retains a claim through `InstructionsUpdated`
publication, including retry preparation. Move transport closure, context loading,
compaction execution, provider calls and completion waits remain outside these
registration claims; a separately claimed move still reserves its destination.

Native command admission retains one claim across Location plugin activation and
callback execution, including configured `!` shell-template expansion through its
existing concurrency-two evaluator. Earlier callbacks finish registering their
input/local work before a Session or exact-Location control body enters; inspection
reports the preparation claim as activity. New commands refuse before preparation
when the fence is already closed. Native prompt callbacks return after admission,
and provider execution/completion remains separate from that claim. Command lookup,
template syntax, callback error mapping and non-fenced behavior retain native policy.

`Session.withAdmission(target, effect)` is a host-only Core service boundary for
native tool registration. Shell admission reserves both fresh Session placement
and the shell's actual Location graph after preparation/permission callbacks.
Location admission applies even when native shell metadata is omitted or opaque,
before hooks and again at startup registration. Metadata remains optional and is
echoed unchanged; a recognized Session ID additionally participates in admission.
These checks order concurrent work against MkChad fences and add no metadata
validation or authentication/authorization policy.
The server-owned startup fiber retains that claim through registration even when
its submitting caller disconnects; the native caller's cancellation timing is kept.
Movement reserves the normalized destination before native destination resolution
can persist anything. Abort and interaction replies remain available for draining
existing work. Advisory wakeups and exclusive starts do not create new work
through an active fence. Outside a fence the native behavior remains the baseline.
Low-level inbox admission retains its native `LifecycleConflict` error contract;
the Session facade provides the richer `InProgress` refusal before entering it.

Native background shell/subagent completion is existing-work delivery. If synthetic
admission encounters a control fence, the existing scoped observer retains the exact
notification identity and payload and retries after release, including interruption
or failure of the control. The durable background marker is acknowledged only after
successful admission. Fresh public synthetic submissions still refuse `InProgress`.
At this handoff the old attempt's notification gate succeeds **before** the observer
waits for the fence; a control draining that attempt must not await its own release.
Actual Shell/process, child-drain and Job closure gates remain independently required.
Deferred delivery runs without the old `NativeResources` context, so later execution
cannot attach resources to an already-settled attempt. A stopped original attempt
still suppresses its automatic wake; the synthetic stays admitted in the inbox.
Outside active fences the native delivery/acknowledgement path is unchanged.

### Native HTTP admission refusal

Existing native Session create/remove/fork/move/prompt/command/skill/synthetic/
shell/compact/background handlers translate typed `MkChadControls.InProgress` to
HTTP **400** with the existing `InvalidRequestError` body,
`kind: "control_in_progress"`, and message `MkChad session control in progress`
or `MkChad location control in progress`, using the scope reported by Core.
Location-only `POST /api/shell` uses the same translation, including omitted or
opaque metadata. Core callers still receive typed `InProgress`; other native
errors, spawn defects and authentication retain their existing behavior.

This translation grants no admission and performs no retry or rollback. In
particular, native backgrounding hands off existing blocking Jobs before attempting
synthetic admission: a fenced synthetic refusal leaves that prior handoff intact.
There are no new schemas, endpoints or generated contracts. Operator-specific
directory/context/reload outcomes remain with U20/U21/U35.

### Inspection contract

`@opencode/core/session/mkchad-inspect` exports `MkChadInspect.Service`, `node`,
and pure `hasBlockers(control)`. `inspect(sessionID)` returns the browser-safe
`MkChadControls.Inspection` contract from
`@opencode/schema/mkchad-controls`, or `Session.NotFoundError` for a missing
Session/Project. Database defects propagate.

The snapshot reports:

- Authoritative durable Session Location and Project identity/canonical directory.
- Most-specific containing-root classification: `primary_worktree`, `recognized_worktree`,
  `registered_directory`, or `unregistered`.
- Separate `userPrompts` and `completedAssistantResponses` SQL aggregates. Only
  projected users count; synthetic messages and pending inbox items do not.
  A completed assistant has a non-null completion timestamp, including errored or
  interrupted terminal responses.
- Separate `pendingInputs.queue` and `.steer` counts of unconsumed inbox rows,
  including native control items; these are not additional projected users.
- Local execution/claim/job/shell activity, active control category, and pending
  permission/form category counts. `hasBlockers` treats unknown activity, in-flight
  claims, jobs, pending inputs and pending interactions as blockers.
- Existing same-Project directories from canonical/registered metadata and
  read-only Git worktree discovery, filtered to existing directories.

Durable fields and aggregates share a read transaction. Filesystem discovery and
process-local state are subsequent observations; ordinary inspection is not a
mutation lease. Later precommit consumers must inspect under U19 ownership.
Permission/form counts are obtained inside their native owners, never by loading
their bodies into the inspector. `Job.activeCount(sessionID)` observes native
running/closing jobs and descendants without returning output, and retains that
observation through real resource closure even after visible terminal history is
consumed. It does not change native Job execution, cancellation or accounting.
Existing cached Location graphs are inspected, including original owners after a
Session moves, without initializing a new graph. Observation borrows only an
already-completed cache entry; an acquiring graph is unavailable immediately,
so an unrelated Location build cannot hold inspection or its control fence open.
Ordinary native graph acquisition still waits for its build as before.
An absent local graph is known empty; an unavailable observation, an unresolved durable execution claim, or
unsupported explicit workspace placement cannot be reported as idle. Compatibility
permission implementations may omit `pendingCount`; that observation is unknown.

Inspection never calls `Project.resolve`, persists registration, loads transcripts,
wakes a drain, invokes a provider/model/tool, or changes environment/configuration.
Schema carries only serializable records/errors, not registry or runtime objects.
There is no new Protocol/Server HttpApi or generated-client change in U19.

### U19 evidence and limits

All executable checks use the already-authorized `/usr/sbin/bun` 1.4.2 in the sole
prepared snapshot `/tmp/mkchad-v1/opencode-v2-port/u19/source`. The preparation
receipt records 43 independently copied dependency trees and 48 workspace-relative
links inside this snapshot. Verification reused those prepared dependencies without
further installation or a retired snapshot. `u19/run.py` supplies fresh HOME, all
XDG/cache/tmp/service roots and
`OPENCODE_DB` before executable startup; each command has a unique label and a
bounded exact-owned teardown receipt under `u19/runs/`.

The initial `red-01` run failed because the two production modules did not exist.
A later behavioral red, `red-reservation-01`, used the native strict prompt path:
a fenced request returned refusal but still wrote a native KV request tombstone.
The new reservation hook fixes that concrete before-side-effects violation.
`red-shell-startup-01` separately demonstrated early claim release when a native
shell caller was interrupted during deferred registration; ownership now remains
with the actual startup fiber. `red-legacy-01` demonstrated two retained-contract
gaps: the five-second admission-drain refusal and nested registered-root precedence.
Both now have passing deterministic tests, using TestClock/Deferred rather than
wall-clock race sleeps.
Deferred-gated tests cover work/control and overlapping-control races, unrelated
same-Project Location progress, inbound placement, compatible owning leases,
failure/interruption restoration, native prompt preparation, shell/subagent
refusal, active execution interruption/settlement, delayed Job cleanup, separate
projection/inbox counts, and original resource owners after movement. The provider
sentinel replaces the actual native LLM boundary; inspection/refusal scenarios
observe zero requests, while the active-execution test deliberately observes one
request and no successor.

The focused command is run from `source/packages/core` through `run.py`:

```sh
/usr/sbin/bun run test -- test/mkchad-admission.test.ts test/mkchad-inspect.test.ts
```

`focused-final-04` passed **13 tests, zero failures**. Existing affected tests remain
unchanged; `affected-final-02` ran this command from the same package:

```sh
/usr/sbin/bun run test -- test/session-execution.test.ts test/session-prompt.test.ts test/session-move.test.ts test/session-shell.test.ts test/session-remove.test.ts test/tool-shell.test.ts test/tool-subagent.test.ts test/session-owned.test.ts test/session-mkchad-delivery.test.ts test/subagent-ce-interface.test.ts test/subagent-lifetime.test.ts test/subagent-retirement.test.ts test/shell-cleanup.test.ts test/job.test.ts test/session-submission-retirement.test.ts test/session-editor-placement.test.ts
```

It reported **331 passed, 19 inherited native skips, zero failures**. The skips are
the unchanged native platform/tool-availability/UID guards, not U19 proof. Earlier
failures are retained honestly: `focused-01`/`focused-03` exposed new fixture mistakes;
`focused-02` exposed our shadowed Job observation variable; intermediate Core
typechecks exposed our integration/type errors, including new fixture assertions.
These were corrected rather than weakening existing native tests. No independent
upstream failure or missing prerequisite is being treated as a pass.

Schema `/usr/sbin/bun typecheck` passed in `types-schema-final`; Core's same package
command passed in `types-core-final-05`, including its tests. Changed-file oxlint
also passed with zero warnings/errors (`lint-changed-final-03`). The coordinator's
final root check is recorded below. Builds,
installed services/smokes and full native qualification were not run for this
focused unit. Public transport generation is not applicable. Directory mutation,
context reset and exact-Location invalidation themselves remain U20/U21/U35 work.

Finding #3's completion followup has separate proof-first evidence under the same
U19 root. `fix3-red-01` reproduced failed `InProgress` resource gates for native
shell and subagent completions before the production edit. Four final Deferred/
FIFO-gated regressions cover exact-Location shell and selected-parent subagent
fences, successful/interrupted control release, retained notification identity and
payload, acknowledgement after admission, and stopped-attempt wake suppression.
A held actual tracked Job finalizer keeps its receipt unsettled; successful native
resource settlement occurs while the control remains held, before deferred delivery.
`fix3-focused-final-02` passes 20 tests. The snapshot-only negative control
`fix3-negative-final-01`, disabling only the two retry handoffs, fails all four new
cases with retained `InProgress` defects. After restoring those handoffs,
`fix3-affected-final-01` passes 212 tests with 19 unchanged native skips across ten
files, including the unchanged native shell/subagent, lifetime, retirement, cleanup,
Job, owned-session and execution tests. These are source/service checks, not an
installed qualification or an expanded native policy/security gate.

Finding #4's Location-only native shell regression has proof-first evidence in
`fix4-red-02`: all four omitted/opaque metadata cases spawned through a held
exact-Location fence before correction, including a Deferred-held preparation race.
`fix4-green-01` passes those four cases, checking refusal before hooks/registration,
no command file side effect, same-Project/different-Location progress, metadata echo,
successful execution after release and no provider requests. `fix4-focused-01`
passes all 24 admission/inspection tests, retaining the earlier findings' regressions.
`fix4-affected-01` passes 100 unchanged native shell tests with 19 inherited skips;
`fix4-types-core-01` passes Core typecheck. The first `fix4-red-01` exposed a test
fixture's incorrect same-Project assumption and is not behavioral bug evidence.

Finding #5's command followup has proof-first evidence in `fix5-red-01` and
`fix5-red-02`, before the production edit: four real-path Session/exact-Location
race cases failed. Two actual configured shell interpolations are held open by
FIFOs, with Deferred latches observing native subprocess spawn and releasing each
FIFO independently. The old code reported `idle`/zero claims and entered control;
releasing the first interpolation spawned the third and wrote its file while the
control body was held. Separate real plugin-readiness holds demonstrated callback
invocation after control entry. The native provider-completion baseline passed in
those red runs.

`fix5-green-01` passes all five command cases. `fix5-focused-01` passes all **29**
admission/inspection tests, retaining findings #1–#4 coverage. The corrected command
claim keeps controls in their prior-registration drain until callback completion,
permits nested input registration from the earlier owner, and refuses fresh commands
while the control body is held. The provider-gated case verifies command return and
zero admission claims while execution is still active; a control can then enter,
interrupt and join the native completion wait. `fix5-affected-01` passes **69** tests
with one unchanged native-watcher skip across nine existing command, config,
activation, submission/delivery and placement files; none of those tests were edited.
Core typecheck passed in `fix5-types-core-02`. These are concurrency correctness
checks at the source/service boundary, not new command validation or security policy.

Finding #6's continuation followup has behavioral red evidence in `fix6-red-02`:
four Session/exact-Location cases entered control before manual-compaction or
instruction publication and before registration returned. Deferred latches surround
the actual native Bus publication on a running Session's tool continuation, retaining
real inbox/message/instruction projections. `fix6-green-01` passes all four cases;
controls now drain their registration claims. The manual-compaction cases also hold
the actual provider request after registration with zero admission claims, then
interrupt execution and join the native completion wait while control remains held.
The instruction cases admit the changed instruction state before control entry and
start no second provider request through the fence.

`fix6-focused-02` passes all **33** admission/inspection tests, preserving #1–#5
regressions. `fix6-affected-01` passes **368** unchanged native tests across eleven
runner/retry, compaction/transport, instruction-state/system-prompt, execution,
prompt and move files. Core typecheck passes in `fix6-types-core-02`; changed-file
lint passes with zero warnings/errors in `fix6-lint-01`. The initial `fix6-red-01`
had fixture mistakes (wrong compact call shape and no native discovery reload),
and the first typecheck caught a fixture generic-comparison error; neither is
counted as behavioral proof. No native policy or security checks were added.

The bounded U19 HTTP integration followup addresses the introduced root typecheck
failure in `host-final-root-check-01`, after the coordinator's
`host-final-affected-01` passed 708 Core tests with 20 inherited skips across 34
files. Before handler edits, `http-integration-red-02` reproduced HTTP 500 for ten
native Session admission routes under both real fence scopes and for direct
Location-only shells. The Session cases observed unchanged Session/message/inbox/
Project/KV state and zero preparation, command, shell or provider work.

`packages/server/test/mkchad-admission.test.ts` now covers all eleven typed Session
handlers, Location-only shell refusal, ordinary admission after release and retained
spawn-defect HTTP 500 behavior. Its six cases pass in `http-integration-green-03`.
The final formatted source passes `http-integration-affected-01`: **24 tests across
11 Server files, zero skips/failures**, including unchanged native fixtures.
Server `/usr/sbin/bun typecheck` passes in `http-integration-types-02`; changed-file
oxlint and pinned Prettier checks pass in `http-integration-lint-01` and
`http-integration-format-03`. Each receipt confirms no timeout and no remaining
child handles. The first red attempt encountered an empty HTTP 500 body that the
new fixture incorrectly parsed as JSON; the first green attempt and typecheck
caught new fixture Shell field/decoded-ID mistakes, corrected without native edits.
The root check rerun is recorded below. These are HTTP translation checks,
not U20 implementation, installed qualification or additional security policy.

### Authoritative U19 integration verification

Seven review lenses plus independent finding validation identified six introduced
admission/inspection defects and one classification-comment correction. All seven
were addressed. External cross-model review could not start because host identity
attestation was unavailable; the local adversarial fallback completed instead.
Proof-first descendant-job tests reproduced hidden background work after an
intermediate Job closed (`fix-1-red-native-shell-01`, `fix-1-red-transitive-01`).
A Deferred-held unrelated Location build reproduced inspection waiting on startup
(`fix2-red-held-location-final`). Both corrections are covered in the combined run.

After the fixes and behavior-preserving cleanup, the coordinator ran:

- `host-final-affected-01`: **708 Core tests passed, 20 inherited skips, zero
  failures**, across 34 files, including all 33 new Core admission/inspection
  regressions and unchanged affected native suites. The selection receipt excludes
  a nonexistent historical test pattern rather than claiming it as coverage.
- `host-final-server-01`: **24 Server tests passed, zero failures**, across 11
  files, including six new native-route translation cases and unchanged suites.
- `host-final-root-check-02`: root **`bun run check` passed**, with all **36**
  typecheck tasks successful. Root lint retained **1488 advisory warnings and zero
  errors**. The first root run exposed the new refusal missing HTTP translation;
  the Server followup fixed it before this rerun.
- `final-polish-format-check-01` and `http-integration-format-03`: pinned Prettier
  checks passed. Canonical/snapshot source equality and `git diff --check` passed.

Every final command used fresh isolated roots and reported no timeout or remaining
child handles. Cleanup removed redundant observer state and facade aliases and
used native tag-selective retry without changing gate, notification, or execution
ordering. Broader lifecycle-bracketing rewrites, shared completion abstractions and
unmeasured performance changes were not adopted during this unit. The existing
OpenCode security stance is unchanged; these additions enforce only the specified
MkChad control ordering and its inspection/transport contract.

## U20: atomic selected-session directory control

U20 traces **R11/R13/R16, F4, AE8/AE10 and KTD8**, from U19 child HEAD
`5faf7ef7390c6ef018c67cc28f57beee6748789d`. `behavior_changed: true`.
This is deterministic source/service/HTTP evidence, not installed qualification.

### Direct API and responsibility

`@opencode/core/session/mkchad-directory` exports `MkChadDirectory.Service`
and its process-global `node`. `change(input: MkChadControls.ChangeDirectoryInput)`
accepts `{ sessionID: Session.ID, expectedSource: AbsolutePath,
destination: AbsolutePath }`. Browser-safe contracts live in
`@opencode/schema/mkchad-controls`; runtime ownership stays in Core.

The operation acquires U19's Session fence, checks the current durable source,
then checks canonical same-directory noop **before** inspecting blockers or the
destination filesystem/Git repository. A missing Session is native typed
`Session.NotFoundError`. A stale expected source refuses even if the requested
destination would otherwise be noop. Same-directory noop needs neither idle state
nor a discoverable source directory. Canonical comparison is lexical absolute-path
normalization; it performs no filesystem discovery.

For a non-noop, U19 aggregate inspection under ownership must report idle with no
unknown observation, unresolved native execution claim, queued/steered input,
running/closing Job or shell, permission or form. The operation does not load
transcript or interaction bodies to evaluate eligibility. It checks that the
destination exists and is a directory. A containing same-Project registered root
(including the primary directory) is eligible without Git-origin validation.
Otherwise read-only Git discovery must find a checkout/worktree whose normalized
origin matches the selected Project's primary checkout. Missing/non-directory,
non-Git, origin-less/file-origin and mismatched unregistered destinations refuse
before persistence. `Project.normalizeOrigin(string)` exposes the unchanged native
SSH/SCP/HTTPS host/path comparison policy; file/local/malformed remotes supply no
identity. `Project.resolve` is never used as preflight.

After preflight, compatible exact source/destination Location fences are acquired
under the Session fence, outside admission claims and database transactions. They
order inbound placement and destination controls without fencing the whole Project.
One native `SessionEvent.Moved` publication commits registration, exact placement,
the native location-switch history marker and deletion of **only this Session's**
`InstructionState` baseline. Existing history/metadata/identity and unrelated
Sessions remain intact. The next native instruction preparation establishes a new
baseline; the control itself starts no instruction discovery graph or provider.

The moved event's optional `directoryControl` payload records the expected source,
same Project and registration root. A publish-only `Bus.PublishOptions.beforeProject`
assertion checks the live Session/project/source before projection inside the native
immediate transaction. Replay does not run that assertion: native Project adoption
is a cross-aggregate fact that need not appear in a rebuilt Session stream. The
projector registers the root with event creation time, updates placement and resets
the baseline. The registration intent is durable
and replayable, not a local commit hook. Registration or later projector failure
rolls back the entire transition. Nested destinations keep exact placement and
root-relative subpath. Ordinary native queued moves omit this payload and retain
their existing admission/completion and instruction-epoch behavior.

The direct move also derives `metadata.instructionReset: true` on its projected
location-switch message. Runner history and model-context preview omit only
instruction-update System notices preceding the latest such sequence. The stored
messages and user-visible history retain those notices unchanged. Thus the next
destination model request uses the fresh destination baseline without reactivating
source policies; later destination updates remain chronological. Ordinary native
queued moves derive no reset marker and keep their previous chronological refresh.
The marker and the direct move's recorded predecessor Project are reconstructed
from the existing durable control payload, without a new event or wire schema.

The same projector transaction stores the explicit control's Project/root binding
in native KV, keyed by exact destination directory and optional workspace identity
(`mkchad.directory:` plus the JSON tuple). It works even when optional event
archival is disabled, and event replay reproduces the binding. Markerless Location
acquisition uses that binding and its existing Worktree/Project registration, so a
registered plain root outside the primary checkout runs under the completed
Session's Project rather than a new directory-hash Project. Under the exact
destination fence, the control observes the existing owner before publication.
An incompatible owner with resident Sessions, pending Forms/permissions or running
shells refuses `blocked` before committing a binding, placement or baseline reset;
an acquiring owner also refuses rather than being replaced without observation.
An idle, empty incompatible graph is detached only after successful commit, and
its replacement is acquired lazily. A matching Project/root graph is retained,
including unrelated Sessions' Form owners. Cold acquisition also preserves native
Sessions with an incompatible Project, while an existing same-Project binding may
accept more Sessions before its first graph acquisition. Preflight never boots that graph. Marked
directories retain native VCS resolution; placements without explicit control
state retain native resolution. No ambiguity refusal or native identity/security
policy is added.

`Location.resolver` captures the native Project/filesystem/Database services and
returns a resolver accepting an exact `Location.Ref`. Runtime graph acquisition,
`Session.create` (including ordinary inherited subagent children), native queued
movement destination resolution and `SessionTransfer.import` share it. Each call
reads the current committed binding, so later admissions persist the same Project
and registered-root-relative subpath used by runtime tools. Bound import reuses the
existing Project without rewriting its VCS metadata; native fallback already
persists its resolved Project. Direct-control preflight remains read-only and does
not use this resolver.

`MkChadControls.ChangeDirectoryResult` is a closed union:

- `{ type: "noop", session: Session.Info }`: confirmed unchanged placement.
- `{ type: "completed", session: Session.Info }`: authoritative post-commit Session.
- `{ type: "refused", reason }`: `stale_source`, `blocked`, `missing_directory`,
  `not_directory`, `not_git`, `origin_missing` or `origin_mismatch`.
- `{ type: "precommit_failed" }`: native mutation/projection failed atomically.

All confirmed results are returned after admission restoration. Observer notification
is deferred until ownership releases. Notification/caller/transport loss after commit
cannot undo committed state or justify a mutation retry. Native unexpected read or
notification defects propagate; callers reconcile uncertainty with exact Session
reads. There is no durable deduplication ledger or automatic retry.

The existing Session HttpApi group exposes:

- `POST /api/session/:sessionID/directory`, JSON `{ expectedSource, destination }`,
  response `{ data: ChangeDirectoryResult }`; generated
  `client.session.changeDirectory(input)` unwraps `data`.
- `GET /api/session/:sessionID/inspect`, response `{ data: Inspection }`; generated
  `client.session.inspect({ sessionID })` unwraps `data` and uses U19's read-only
  aggregate contract. Inspection alone does not acquire a mutation lease.

Missing Session maps to native HTTP 404 `SessionNotFoundError`; malformed payloads
keep native HTTP 400 handling. `handlers/mkchad-controls.ts` forwards decoded input
once from the existing Session handler. Native optional authentication and
request-selected context are preserved. Same-project/directory checks are trusted-
operator correctness guardrails, **not authorization, confinement, object ACLs,
stronger credentials/permissions or malicious-same-user protection**. This unit adds
no prompt, model-visible tool call, provider request, working-tree/index/branch change,
worktree creation, context-reload action or Location reload.

Session-scoped HTTP form creation reserves a short U19 admission claim **before**
reading durable placement or selecting its native Form owner, and retains the claim
through registration. An active Session or exact-Location fence returns the existing
HTTP 400 `InvalidRequestError` with `kind: "control_in_progress"` and its native
scope message. This prevents a directory change from completing with a concurrently
registered form stranded in the old Location. Form list/get/reply/cancel remain
available to settle existing interactions; ordinary form behavior is unchanged.

### U20 verification and limits

All Bun/formatter/generator checks ran serially with `/usr/sbin/bun` 1.4.2 through
`/tmp/mkchad-v1/opencode-v2-port/u20/run.py`, using only the prepared
`u19/source` snapshot/dependencies. Each label has fresh HOME/XDG/cache/tmp/service
roots and explicit `OPENCODE_DB`, with receipts and logs under `u20/runs/`.

- `red-core-01` witnessed the initially absent direct Core module after the first
  real-Git/atomicity/refusal tests were authored. `red-server-01` witnessed the
  absent routes (HTTP 404); one subsequent JSON parse failure in that run is fixture
  fallout, not a separate behavioral red.
- `focused-core-05`: **27 pass**, covering independent same-origin Git checkout and
  real linked worktree, nested registered non-Git placement, dirty/staged/untracked/
  ignored bytes and exact Git index preservation, branch/HEAD/worktree-list identity,
  all refusal categories, actual active/retrying execution, pending categories,
  baseline isolation, rollback, source/project assertions, replay, exact-Location
  ordering and notification loss. Deferred gates and the native test clock replace
  wall-clock race sleeps. `negative-atomic-replay-01` disabled only the new projector
  branch in the disposable snapshot: five selected cases failed, one native
  missing-Session case still passed. The branch was then restored.
- `affected-core-01`: **178 pass, zero failures/skips**, across 12 files, including
  the 27 new cases, unchanged U19 admission/inspection tests and native move,
  projector, instruction-state/system-prompt/instructions, Project, Bus routing,
  execution and retry tests.
- `affected-server-final-01`: **30 pass, zero failures/skips**, across 12 files,
  including five new handler cases. They exercise authenticated and optional-auth
  routes, durable ID/source targeting with a different request-selected directory,
  typed missing/malformed/refused/noop/precommit outcomes, aggregate inspection and
  a generated Promise client whose response is discarded **after the real handler
  commits**. It dispatches one mutation, then repairs through generated exact reads.
- `affected-client-final-01`: **58 unchanged Promise/Effect client tests pass**.
  Core, Schema, Protocol, Server and Client package typechecks pass in
  `types-core-02`, `types-schema-01`, `types-protocol-final-01`,
  `types-server-final-01` and `types-client-final-01`. Changed-file lint has zero
  warnings/errors (`lint-changed-01`); pinned Prettier 3.6.2 formats the authored TS.
- Finding #1's bounded form followup reproduces the actual HTTP race at Deferred-held
  Git preflight and moved-event publication: `forms-red-01` observed create **200**,
  post-move get **404**, and **one** pending form in the original native owner. Both
  active fence scopes also admitted creation, and held registration had no claim.
  `forms-green-02` passes **six** focused HTTP cases, including claims before the
  durable placement read and through native registration, refusal at both fence
  scopes, unchanged reads/reply/cancel, and successful fresh-owner create/get/cancel
  after the move. These use real Git, Database, Form owners and HTTP handlers, not a
  listening/installed server. Server typecheck passes in `forms-types-server-01`.
  `forms-affected-server-01` passes **36 tests across 13 files**;
  `forms-affected-core-01` passes **89 tests across five files**, including unchanged
  native Form and move tests. Both have zero failures/skips. Changed-file lint and
  pinned formatting pass in `forms-lint-01` and `forms-format-check-02`.
- Finding #2's external markerless-root proof (`project-red-01`) completed under
  Project `2106e13b43c42ee60aadce354ba58a892b4d7229`, then acquired runtime Project
  `0535303ccb8880d9cc182d50e15b6f108772a111`; the actual native
  `opencode.worktree_list` returned no worktrees. `project-red-cached-02` also
  reproduced the mismatch with a previously acquired native graph. The strengthened
  Core fixture now proves cold/cached owner agreement, exact nested placement,
  no preflight graph/project creation, native worktree listing, binding replay,
  binding/reset/registration rollback and zero-provider behavior. A matching-owner
  regression (`project-red-matching-owner-01`) prevented unnecessary graph teardown
  from closing another Session's Form owner. `project-green-matching-owner-01`
  passes **30 U20 Core cases**. The HTTP test also verifies completion, inspection,
  acquired runtime ownership and native worktree listing with event archival
  disabled. Final affected runs pass **247 Core tests across 17 files**
  (`project-affected-core-final-01`) and **37 Server tests across 13 files**
  (`project-affected-server-final-01`), including all six preserved form-race cases;
  both have zero failures/skips. Final Core/Server typechecks pass in
  `project-types-core-final-02` / `project-types-server-final-01`; six-file lint
  and pinned formatting pass in `project-lint-final-01` /
  `project-format-check-final-02`. Exact attempts and paths are recorded in
  `/tmp/mkchad-v1/opencode-v2-port/u20/project-result.md`. This fix changes no public
  Protocol/event schema, generated output or native Project-resolution policy.
- The serial integration followup reproduced a populated incompatible owner in
  `project-integration-red-02`: an unrelated native Session and pending Form existed
  at the external markerless destination before registration. Direct movement
  completed, cancelled the Form, changed native Form GET to **404**, and left
  inspection reporting zero pending Forms under a differently routed Project.
  The precommit occupancy check now refuses `blocked`, preserves the native owner,
  Project/history and pending Form, and leaves reply available through native HTTP
  routing (`project-integration-green-server-01`: **1 pass**). Final affected runs
  pass **261 Core tests across 18 files** and **38 Server tests across 13 files**
  (`project-integration-affected-core-01` / `project-integration-affected-server-01`),
  with no failures/skips. These include resident-only occupancy and a valid native
  global Form without a resident Session, plus all six unchanged form-race cases.
  Empty cold/cached and matching-owner fixtures remain supported. Core/Server
  package types and narrow formatting pass. Exact attempts, fixture corrections
  and final evidence are recorded in
  `/tmp/mkchad-v1/opencode-v2-port/u20/project-integration-result.md`.
- Findings #3/#4's paired replay/baseline correction confirms both behavioral reds
  before production edits in `replay-baseline-red-03`: native Session-aggregate
  replay after markerless/unborn/remote Project adoption fails the old predecessor
  assertion; actual next destination requests include a source instruction-update
  System notice alongside the fresh destination baseline, both live and replayed.
  `replay-baseline-focused-core-01` passes **37 directory cases**, including adopted
  aggregate replay, persisted/user-visible notice preservation, actual direct and
  replayed next model requests, native queued movement retaining chronological
  updates, later destination refresh, and rollback of a deliberate in-transaction
  predecessor change. Final affected checks pass **371 Core tests across 21 files**
  and **38 Server tests across 13 files**, zero failures/skips
  (`replay-baseline-affected-core-01` / `replay-baseline-affected-server-01`). Existing
  form races and occupied incompatible owner preservation remain green. Core/Server
  types pass in `replay-baseline-types-core-02` / `replay-baseline-types-server-01`.
  Exact attempts, fixture corrections and paths are recorded in
  `/tmp/mkchad-v1/opencode-v2-port/u20/fix-replay-baseline-result.md`.
- Review-02 finding #1's binding-admissions followup reproduced all five actual
  caller mismatches before production edits (`binding-admissions-red-01`): ordinary
  child, top-level creation, queued movement, import and the native subagent tool
  persisted a directory-hash Project while runtime tools used the committed
  Project. Inspection and Project-filtered listing disagreed. Six new directory
  cases cover those callers and native marked-directory fallback after binding;
  the subagent case uses a Deferred latch after real child creation, then releases
  and completes through the native runner with one fixture model request. All
  other new admission cases observe zero requests. The focused directory suite
  passes **43 cases** (`binding-admissions-focused-core-01`); final affected runs
  pass **389 Core tests across 22 files** and **38 Server tests across 13 files**
  (`binding-admissions-affected-core-01` / `binding-admissions-affected-server-01`),
  zero failures/skips. Existing native tests, replay/baseline corrections,
  occupied-owner preservation and all six form-race tests remain intact. Core and
  Server types, changed-file lint and pinned formatting pass. Exact attempts and
  paths are recorded in
  `/tmp/mkchad-v1/opencode-v2-port/u20/fix-binding-admissions-result.md`.

Provider-boundary sentinels use actual native owners/database/events. Idle controls,
refusals, replay and HTTP/client-loss cases observe **zero provider requests**;
active/retrying cases deliberately create one existing request and confirm the
control creates no successor. The native location-switch marker is retained, not
misreported as a prompt/provider/tool call.

`generate-final-01` ran `bun run generate` in `packages/client`. Generated outputs
were copied faithfully from the snapshot (never hand-edited):
`src/effect/api/api.ts`, `src/effect/generated/client.ts`,
`src/promise/generated/client.ts`, `src/promise/generated/types.ts`. New endpoints
are appended after native Session endpoints so generation preserves existing native
type names. `check-generated-final-01` successfully regenerated the identical four
files, but its final **Git clean-diff gate exits 1** because the snapshot's historical
index does not include U20's uncommitted generated additions. Byte-for-byte equality
against the transferred first-generation files was separately confirmed after this
second generation. That worker result is not counted as a passing gate. The
coordinator's candidate-index regeneration check is recorded below.

Intermediate failures were new-fixture mistakes (native location-switch history
expectation, omitted exposed test services, permission/form setup, event-version
spelling, Server-only unavailable `drizzle-orm` import and Bun fetch typing), all
corrected without changing native tests or installing dependencies. Exact attempts
and dispositions are retained in `u20/result.md`. Every executed command receipt
reports no timeout and no remaining child handles. Installed/compiled qualification,
U21/U35 and client UI/reconciliation remain later gates;
this unit makes no installed or live-adoption claim.

### Authoritative U20 integration verification

The initial nine-lens review and independent validation identified four functional
defects. A targeted correctness/reliability followup identified one further binding
integration defect; independent validation confirmed it. All five are fixed and
covered by native-path regressions. The coordinator additionally reproduced and
corrected occupied incompatible destination-owner teardown during integration.
External cross-model review remained unavailable; the initial review completed its
local adversarial fallback. These are cooperative correctness findings, not a
broader native security stance.

Final coordinator checks used the same sole prepared snapshot and isolated wrapper:

| Check | Observed result | Receipt label |
|---|---|---|
| Affected Core, including all 43 directory cases and U19 regression coverage | **962 passed, 20 inherited skips, zero failures**, 47 files | `host-final-core-02` |
| Affected Server, including direct controls, form races and existing routes | **38 passed, zero failures**, 13 files | `host-final-server-02` |
| Existing Promise/Effect Client tests | **58 passed, zero failures**, two files | `host-final-client-01` |
| Literal `bun run check:generated` | **Passed**, generated bytes unchanged | `host-check-generated-01` |
| Root `bun run check` | **Passed**, all **36** typecheck tasks successful; **1488** inherited lint advisories, zero errors | `host-root-check-02` |

The generation check used an explicit private candidate Git index under `u20/`,
seeded from the snapshot baseline and containing only the four intended generated
additions. Regeneration then produced no diff against those candidate bytes; it
changed neither canonical nor default snapshot index state. Final canonical/snapshot
equality also covers the generated files. The later binding fix changed no public
contract or generated consumer, so that generation evidence remains applicable.
The root check was repeated only after that material integration correction;
previous green runs remain historical evidence. Final receipts report no timeout
or remaining child handles. Source diff checks pass; existing native tests and the
  user's OpenCode security disposition remain unchanged.

## U21: quiescent selected-session context reload

U21 implements **R11/R14/R16, F4, AE9/AE10 and KTD6/KTD8**, against clean
`800272e425ea0c0878390492c5218df165e91856`. `behavior_changed: true`.
Evidence is isolated source/service/HTTP verification, not an installed or live
qualification. The existing trusted-local-operator, optional shared Basic-auth,
request-selected context, permissions and ordinary native validation remain
unchanged. This adds no object ACL, principal, confinement or credential policy.

### Direct API and ordered outcome

`@opencode/core/session/mkchad-context-reload` exports
`MkChadContextReload.Service` and its process-global `node`.
`reload({ sessionID: Session.ID })` owns one U19 selected-Session fence. The
existing Session HttpApi exposes **POST `/api/session/:sessionID/context/reload`**
with an empty object payload and `{ data: ReloadContextResult }` response.
The generated Promise/Effect method is `client.session.reloadContext({ sessionID })`.
The target is the durable Session ID, including when request-selected directory
differs from its Location. Missing Sessions and malformed JSON retain native
not-found/decoding responses; no additional body-validation policy is introduced.

Browser-safe outcomes live in `@opencode/schema/mkchad-controls`:

- `idle_complete`: the selected baseline reset committed with no active work.
- `interrupted_complete`: reset committed after interrupting/draining selected work.
- `refused`, reason `control_in_progress`: an overlapping control or undrained
  admission claim refused before entering this control. Controls never queue.
- `failed_before_reset`, with `interrupted: boolean` and reason
  `quiescence_failed`, `quiescence_timeout` or `reset_failed`: the old baseline
  remains authoritative; work may already have been interrupted. Original native
  failure Causes are logged rather than replaced with a successful closure claim.

Confirmed results follow U19's synchronous, uninterruptible fence restoration,
including failures and caller interruption. This owner has no fallible/asynchronous
restoration step and therefore no fabricated recovery-uncertain success result.
Native read/notification defects and transport/caller loss remain uncertainty for
the caller, including after commit. Exact Session/inspection reads reconcile current
state, not causality or an operation receipt. Never automatically resend the
mutation; a later explicit invocation is a new control. There is no durable
retry/deduplication ledger.

### Native settlement and fresh instruction baseline

The fence drains earlier short claims, blocks new selected prompt/command/tool/
shell/form/execution admission and conflicts with movement and other controls.
Abort and replies remain available. Other Sessions/Locations retain ordinary work.
The control has a **five-second quiescence bound**, in addition to U19's existing
five-second admission-drain bound.

`SessionExecution.quiesceForControl` observes the captured coordinator's actual
resource-Scope closure and lifecycle completion. Native `interrupt`, `awaitIdle`
and visible terminal status retain their existing behavior; none substitutes for
this successful closure gate. Failed Scope closure remains available to this
control even after visible idle. `Job.quiesceForControl` cancels native unsettled
Jobs and their transitive descendants, including terminal Jobs still closing and
descendants of already-settled intermediate Jobs, then awaits their exact shared
closure. Cancellation runs in the native owner, so a timeout does not inherit an
uninterruptible finalizer into the control's deadline or misreport success.
The Job control hook accepts a per-Session native-owner settlement callback and
a final captured-ID verification callback. Reload uses these to interrupt and join
the **actual independently owned child executions**, not just the Jobs waiting on
`Session.resume`. Execution resources and lifecycle must settle alongside Job
closure; every captured descendant's Shell, interactions and durable execution
claim are checked before reset. Captured IDs pin retained ancestry until successful
settlement and verification, including across caller timeout or failed closure.
Job remains independent of execution services, and admission remains an independent
primitive. Ordinary `Job.cancel` and joined-waiter interruption policy are unchanged.
Tracked receipts are not consumed. Native Shell retains its actual process,
output and auxiliary-fiber closure for selected-session control, including
independent Session shells. Control stop uses its captured native kill handle.
Its optional synchronous `onSelected` callback records interruption as soon as
Shell resources are captured, before stop or closure waits. An independent Shell
with no Job or active Session execution therefore still reports `interrupted: true`
if its actual process finalizer fails (`quiescence_failed`) or exceeds the existing
deadline (`quiescence_timeout`). Successful closure remains the reset gate; either
failure preserves the baseline and history cutoff and restores admission before return.

Only existing ready Location owners are borrowed, including original owners after
movement; the control never boots, disposes or reloads a Location or shared server.
Native permission assertion/Form waiting interruption cleans up its own pending
interaction. A standalone pending interaction, unknown owner, unresolved durable
execution claim, unsupported workspace or failed closure prevents reset. This does
not reject every permission or invent a replacement interaction policy: existing
replies/cancellation remain available and unrelated interactions remain intact.

U19 completion handoff is preserved: an old notification-attempt gate settles
before delivery waits for the fence outside that lifetime. U21 additionally parks
the **exact existing background notification IDs** selected for draining. Their
native shell/subagent observers deliver and acknowledge after release but suppress
automatic wake, including ordinary untracked Jobs with no tracked attempt owner.
Job selection and notification parking now use one retained-ancestry Session
closure, extended by pending-background subagent edges. This includes descendants
behind a successfully closed foreground bridge with no background marker. Parking
precedes both Job cancellation and composed execution interruption; unrelated exact
notification IDs keep ordinary completion/resumption behavior.
The marker is process-local, removed on native notification acknowledgement, and
does not change non-control completions. The control cannot generate a provider
request indirectly through its cancellation notifications.

One minimal durable internal `session.instructions.reset` event commits the reset.
Its projector deletes only this Session's `InstructionState` and stores its sequence
as the model-history cutoff in native KV (`mkchad.instructions-reset:<sessionID>`),
in the same native event transaction. Creation/deletion clear this Session projection;
replay reconstructs it, including when optional event archival is disabled during
normal operation. It records a semantic baseline change, not a retry receipt.
Runner history and model-context preview use the same cutoff alongside U20's direct
directory marker: only **earlier instruction-update System notices** stop being
operative. Persisted/user-visible messages, identity, durable Location, metadata,
ordinary history and unrelated Session baselines are preserved. The control itself
discovers no instructions and creates no prompt, tool call or provider request.
The next explicit native execution discovers the edited applicable instructions
as its fresh baseline; later ordinary refresh stays chronological. Native queued
movement and global reload policies are unchanged. The internal event is omitted
from public live-event definitions but remains available in native durable logs
and replay, reflected by standard client generation.

Native forks snapshot the parent's actual explicit-control retirement cutoff in
optional `session.forked.2.data.instructionControlCutoff`, alongside the newest
instruction values and entries. Projection preserves copied visible messages and
adopts that baseline, storing `min(parentCutoff, lastActuallyCopiedSequence + 1)`
for the fork (zero for an empty copied prefix). The fact freezes the parent's
cutoff at fork creation; replay does not consult a later parent reset. Thus retired
notices stay inoperative, copied notices newer than the cutoff stay chronological,
and new fork-authored instruction updates remain operative even when the fork ends
before the original reset. Facts without the optional field retain their prior
chronological behavior. Fork copy/settlement, placement and native policy are unchanged.

### U21 evidence and remaining gates

All executable checks use authorized `/usr/sbin/bun` 1.4.2 through
`/tmp/mkchad-v1/opencode-v2-port/u21/run.py` and the sole prepared `u19/source`
dependency/source snapshot. Each label supplies fresh HOME/all XDG/cache/tmp/service
roots and explicit `OPENCODE_DB` before startup. Receipts and logs are under
`u21/runs/<label>/`; the complete handback is `u21/result.md`.

- `red-core-01` observed the absent control module before production edits;
  `red-server-01` observed the absent route before transport edits.
- `negative-native-boundaries-01` temporarily disabled only the explicit cutoff
  and substituted native `interrupt(awaitSettlement)` in the disposable snapshot.
  All three actual next-request cases saw stale operative notices, and the actual
  failed execution-finalizer case incorrectly completed. Four cases failed, the
  successful-finalizer control passed. Canonical hooks were restored immediately.
- `red-background-wake-01` reproduced one automatic real model request from a
  cancelled ordinary background shell after fence release. The exact-notification
  parking fix is exercised by real native background shell and subagent cases.
- `focused-core-final-01`: **19 passed**, covering idle/active/replayed/non-archival
  next-model-request baselines, unchanged visible history/Location/other baseline,
  held execution/Job finalizers, closure defects, TestClock timeout, interruption,
  reset rollback, native shell/interaction cleanup, background notification handoff
  and lost postcommit notification. The descendant case wraps the real native
  process spawner with a Deferred-held resource finalizer after an intermediate
  Job settles; the control waits and preserves its baseline until actual closure.
  This characterization passed without a further native policy change.
- `affected-core-01`: **1023 passed, 20 inherited skips, zero failures across
  51 files**. Existing U19/U20 controls and native execution/instruction/Job/
  retirement/resource/prompt/move/runner/shell suites ran unchanged. This retains
  the ordinary queued-move chronological-refresh assertions. The seven Schema
  event-manifest tests pass (`schema-events-01`); only the expected new internal
  event inventory and its public exclusion were added to that contract fixture.
- `focused-server-03`: **13 passed**; `affected-server-01`: **44 passed across
  13 files**, zero failures/skips. Authenticated and optional-auth routes preserve
  durable-ID targeting, native malformed JSON/missing-Session handling, typed idle/
  interrupted/refusal/reset-failure outcomes and no-provider behavior. Two generated
  client cases lose transport before dispatch or after real commit: each dispatches
  exactly once and reconciles through generated exact reads without another reset.
- Core, Schema, Protocol, Server and Client typechecks pass in `types-core-final-01`,
  `types-schema-02`, `types-protocol-01`, `types-server-01`, `types-client-01`.
  The **58 unchanged Client tests** pass in `affected-client-01`.
- `generate-01` succeeds; four tool-produced generated files are transferred
  faithfully. `check-generated-01` successfully regenerates but exits **1** at its
  historical snapshot Git-index comparison, which includes intended U19/U20/U21
  differences. This is not counted as a passing generated-clean gate; the host owns
  the literal candidate-index gate. No index was changed or generated file hand-edited.

Early test/type failures are preserved separately as fixture/integration mistakes
in `u21/result.md`; unchanged native tests were not weakened. The coordinator owns
final root `bun run check`, candidate-index generation, integration and any later
installed qualification; completed coordinator gates are recorded below. The
implementation leaf launched no listening service, installed no dependencies and
made no commits/gitlink changes. This unit makes no installed, private-data or
live-adoption claim. U35 and UI/plugin controls remain
with their later owners.

### U21 bounded descendant-settlement corrections

The original 19-case evidence above is historical. Its ordinary background-child
case released the provider gate after reload, and its settled-intermediate shell
case checked requests before notification acknowledgement/child idle. Neither was
proof of the corresponding child-settlement/no-wake guarantee. The bounded #1/#2
corrections and full exact handback are in `u21/fix-descendants-result.md`.

- `descendants-red-03`: the actual ordinary background child held an open provider
  stream, but reload returned before its execution resource finalizer even began.
  All three initial resource/lifecycle variants reproduced that defect.
- `descendants-red-notification-01`: after actual process closure, notification
  acknowledgement and child execution idle, the settled-intermediate descendant
  shell produced one unwanted native model request carrying its cancellation.
- `descendants-focused-core-03`: **23 passed, zero failures, 235 assertions**.
  Four new ordinary-child cases hold the actual coordinator resource Scope and
  native lifecycle hook separately: success, failed resource closure, TestClock
  timeout/retry after Job closure, and transitive settled-bridge ancestry. Baseline
  and reset-event assertions bracket those exact gates. The strengthened
  descendant Shell case awaits acknowledgement and child idle before asserting no
  model work, then proves an unrelated notification still wakes its own Session.
- `descendants-affected-core-01`: **480 passed, 19 inherited skips, zero failures,
  3444 assertions across 24 named affected files**, preserving native
  tests and ordinary queued-move/chronological-refresh policy. Core and Server
  package typechecks pass (`descendants-types-core-03`, `descendants-types-server-01`);
  direct-control/admission/form HTTP regressions pass in `descendants-affected-server-01`
  (**25 passed, zero failures, 227 assertions across three files**).

These changes affect Core owner composition and documentation only; public
Protocol/events/HTTP and generated Client bytes remain unchanged. No additional
security stance or native cancellation policy is introduced. The original
historical-index generated-check failure and coordinator-owned final gates above
remain recorded; this bounded correction does not manufacture a staged-index pass.

### U21 bounded fork-retirement correction (#3)

`u21/fix-fork-result.md` records the exact changes, receipts and limits. The initial
`fork-red-01` reproduces retired `U21_FORK_OLD_POLICY` in actual next model requests
for both after-reset and earlier-boundary forks. `fork-negative-uncapped-01` removes
only the cap in the disposable snapshot: both earlier-boundary and empty-prefix
forks lose their first new instruction update. The canonical projector is restored
immediately afterward. A separate early assertion failure (`fork-green-01`) was a
fixture mistake about the native update renderer, corrected without native changes.

- `fork-focused-core-01`: **26 passed**, retaining all 23 integrated descendant/
  notification cases plus three fork-boundary cases. Actual next requests, preview
  and replay preserve adopted baseline/visible history, exclude retired notices,
  retain post-reset copied notices, and admit new fork updates. Replay first clears
  the fork projection/cutoff and advances the parent's reset to distinguish the
  recorded fact from current parent state.
- `fork-affected-core-01`: **548 passed, zero failures/skips, 15 named files**,
  including unchanged native fork/projector/instruction/runner tests and U19/U20
  controls. `fork-affected-server-01`: **27 passed**, four existing direct-control/
  admission/form/create files. `fork-affected-client-01`: **58 passed**, existing
  Promise/Effect clients. `fork-schema-events-01`: **8 passed**, including optional
  field omission and compatibility with existing version-2 facts.
- Core, Schema, Protocol, Server and Client package typechecks pass in the respective
  `fork-types-*-01` runs. `fork-generate-01` regenerates the actual affected Effect
  durable-log and Promise fork-event types. `fork-check-generated-01` regenerates
  successfully, then exits **1** against the historical snapshot index's intended
  uncommitted U19/U20/U21 differences. That remains a coordinator-owned clean-index
  gate; neither index is changed by this correction.

This correction preserves the integrated descendant/notification owners and shared
U21 work. It adds no security or native-fork-policy expansion, staging, commits,
installed/live qualification, or additional root/full-native gate.

### U21 bounded independent-Shell outcome correction (#4)

`u21/fix-shell-outcome-result.md` records the exact changes and receipts. Two new
cases create a real independent native Shell with selected Session metadata and
no Job or active Session execution, holding its actual spawner Scope finalizer
with Deferred gates. `shell-outcome-red-01` fails both cases solely because the
returned `interrupted` flag is false: the original `quiescence_failed` and
`quiescence_timeout` reasons are already correct. `shell-outcome-green-01` passes
both after recording Shell selection before stop/closure waits. The failure case
also observes the original native finalizer defect through the retained closure
gate; timeout uses TestClock's existing five-second deadline. Both assert no reset
event, unchanged baseline/nonzero cutoff/visible history, no additional provider
request, and restored admission.

- `shell-outcome-focused-core-01`: **28 passed, zero failures, 372 assertions**,
  retaining all descendant/notification and fork-boundary cases.
- `shell-outcome-affected-core-01`: **281 passed, 19 inherited skips, zero failures,
  2088 assertions across 12 named files**. Existing native execution/coordinator,
  Job/resource/Shell suites and U19/U20 controls remain unchanged.
- `shell-outcome-affected-server-01`: **25 passed, zero failures, 227 assertions
  across three existing direct-control/admission/form files**.
- Core and Server package typechecks pass in `shell-outcome-types-core-01` and
  `shell-outcome-types-server-01`.

Only the control-only Shell hook, reload reporting, its regression tests and this
guide change. Public Protocol/events/HTTP schemas do not change, so Client
regeneration is not required for #4. Earlier generated-index limitations and
coordinator-owned integration gates remain recorded above.

### Authoritative U21 integration verification

Nine review lenses and independent validation found four functional gaps. All four
were corrected with native-path regressions: actual ordinary-child closure, exact
descendant notification parking, replay-stable bounded fork retirement, and truthful
Shell interruption on failed/timed-out closure. External cross-model review was
unavailable; the local adversarial fallback completed. Review does not introduce a
stronger authentication, permission, filesystem or security disposition.

A behavior-preserving simplification pass applied four small improvements: reuse
the native Option conversion, share the identical observational fiber gate between
its two retaining owners, restore the ordinary no-cutoff history fast path, and
discard unused settlement result arrays. Both ownership registrations and all
failure/interruption ordering remain intact. No broader lifecycle rewrite was made.

The coordinator verified the final integrated source under fresh isolated roots:

| Check | Observed result | Receipt label |
|---|---|---|
| Core affected suites, including all 28 final U21 cases | **1033 passed, 20 inherited skips, zero failures**, 51 files | `host-final-core-01` |
| Server controls and affected routes | **44 passed, zero failures**, 13 files | `host-final-server-01` |
| Unchanged Promise/Effect Client suites | **58 passed, zero failures**, two files | `host-final-client-01` |
| Schema event/fork compatibility inventory | **8 passed, zero failures**, one file | `host-final-schema-02` |
| Literal `bun run check:generated` | **Passed**, regeneration matches candidate bytes | `host-check-generated-01` |
| Root `bun run check` | **Passed**, all **36** typecheck tasks successful; **1488** inherited lint advisories, zero errors | `host-root-check-01` |
| Pinned formatting of simplification paths | **Passed** | `host-simplify-format-02` |

The generation check used an explicit private candidate index containing only the
four intended generated output files over the snapshot baseline; default snapshot
and canonical indexes were preserved. Final source equality includes those outputs.
The initial coordinator Schema command (`host-final-schema-01`) selected no actual
test run and is excluded from evidence; the direct `bun test` invocation above ran
all eight tests. A nonexistent optional history-test pattern in the first focused
simplification command is likewise excluded from coverage; final affected selection
contains only existing named files. An initial formatting check identified a
formatter-only ternary layout, corrected before the final checks.

Final receipts report no timeout or remaining child handles. Canonical/snapshot
equality and whitespace checks pass. Installed/compiled/managed-client qualification
remains with its later owners; source and HTTP fixture success does not claim live
adoption or authorize publication.

## U35: guarded selected exact-Location reload

U35 implements **R11/R15/R16, F4, AE10 and KTD3/KTD8**, against clean child
`49f584bf2c5e2283b876dd90bddb546060076eb5` on `mkchad-v1-2`.
`behavior_changed: true`. This is isolated source/native-owner/HTTP evidence;
installed qualification and client presentation remain later work. The settled
trusted-operator security disposition is unchanged: ordinary native optional shared
authentication, request-selected context, permissions and validation apply. Identity
is targeting, not a new principal, ACL or directory-confinement boundary.

### Direct API and admission order

`@opencode/core/mkchad-location-reload` exports `MkChadLocationReload.Service`
and its process-global `node`. `reload(input: MkChadControls.ReloadLocationInput)`
accepts `{ sessionID: Session.ID, expectedLocation: Location.Ref }`. Missing Sessions
fail with native `Session.NotFoundError`; unexpected pre-disposal read defects
propagate. Schema owns only browser-safe input/result definitions.

The operation acquires the selected Session lease, derives its exact durable Location,
compares the expected directory **and workspace identity**, then acquires compatible
exact-Location ownership. It drains earlier short registration claims, rechecks
durable placement, and inspects every resident Session through U19's aggregate
reader. Active/retrying execution, unresolved durable execution claims, Jobs,
queued/steered input, permissions/Forms and unknown observations refuse before
disposal. Whole-target native permission/Form counts and Shell running/closing
owner counts additionally cover interactions and processes not attributed to a
resident Session. Eligibility does not load transcript or interaction bodies.
Unsupported workspace observation retains U19's unknown/blocking disposition.
Another worktree of the same Project remains usable, including active execution.

`MkChadAdmission.withLocationReload(location, effect)` uses U19's ordering and
restoration, additionally ordering native global-Form registration against U35.
`globalForm(location, effect)` drains earlier registration into a visible blocker
and refuses new global creation only during this reload. Ordinary U19/U20/U21
Session/Location controls retain their prior global-Form escape hatch. Native HTTP
global creation acquires that short claim before selecting a graph. Actual Core
`Form.create` also claims global registration through cache insertion and Created
publication, using its captured native Location and Database owner. This covers
direct `Form.ask` and both MCP elicitation modes, whose installed SDK callbacks
invoke the captured Form service outside HTTP routing. `Form.ask` waits for its
answer **after** registration releases its claim. `Form.locationNode` wires those
owners into native Instance graphs; standalone unlocated Form layers retain their
native behavior. Session Form creation retains its earlier admission behavior.
Core callers receive typed `MkChadControls.InProgress`; HTTP uses the existing 400
`InvalidRequestError`/`control_in_progress` mapping. MCP maps only that refusal to
an Error with `MkChad location control in progress`, preserving the SDK's existing
request-error transport rather than returning a cancellation result or retrying.
Reads/replies/cancellation remain
available and normal routing/validation is preserved. Native moves and direct
directory/context controls share the same ordering; no inbound placement commits
or new work starts through the reload fence.

### Actual native closure, readiness and bounded outcomes

`LocationServiceMap.invalidateForControl(locations, ref)` is a separate narrow
native lifecycle seam. Before detaching routing it installs a map-owned exact-ref
acquisition gate and pins the actual ready RcMap entry. Native `get`, `contextEffect`
and `contextEffectOption` wait interruptibly on that gate; ordinary reads, including
`GET /api/location`, cannot start a replacement while old closure is unsettled or
expose it before activation settles. Other refs retain ordinary acquisition behavior.
The owning transition uses the native RcMap directly after successful old closure.

The pin prevents the last departing borrower from becoming the first Scope closer
during invalidation/shutdown. The transition awaits that entry's **actual first
`Scope.close`**, preserving its failure, and releases the pin in guaranteed cleanup.
A second `Scope.close` returns immediately even while the first one's finalizers
are unfinished; it is never used as a join or proof of successful disposal. Only
successful old Scope closure permits replacement acquisition, and native `Plugin.awaitActivation`
must settle before completion. Native plugin setup failures remain inventory facts
under native policy; this adds no stricter plugin-success criterion. Actual native
disposal/bootstrap failure is reported rather than treated as readiness. No cached
target bootstraps once; an already-acquiring target refuses as unavailable.

Before disposal, this U35 transition irreversibly retires the pinned graph's
captured Shell owner through `Shell.retireForControl()`. Native Shell preparation
still holds no admission claim while awaiting `create.before` or the optional
`before` callback. If that preparation resumes after successful replacement and
admission restoration, the old owner returns the existing typed
`MkChadControls.InProgress` (`scope: "location"`) **inside final `controls.work`
registration, before spawn**, without creating a command, output file or process.
There is no automatic retry; an explicit normal create through the fresh owner
uses native behavior. Ordinary Scope finalization and native global reload do not
set this U35 retirement state; ordinary preparation and cancellation are unchanged.

The native **all-Location `LocationServiceMap.reload` / `POST /api/location/reload`**
stays separately named, unguarded compatibility behavior. Its existing generator
body and handler retain their invalidation/bootstrap and shutdown/continuation
semantics. A narrow caller-context exemption bypasses only U35 acquisition gates;
it is consumed before lookup so replacement graphs cannot inherit the exemption.
Ordinary validation is unchanged. U35 adds no
global-reload hardening, native conformance/security gate or durable operation ledger.

One native service-owned fiber owns the transition and its admission fences. Caller
interruption or response loss does not release them during native disposal/bootstrap.
Observation has a **ten-second bound**, including U19's five-second admission-drain
bound. If a native finalizer or bootstrap is still unsettled, the caller receives
uncertainty; the owner continues the same transition and retains exact admission
and the acquisition gate until terminality. This is not an automatic second mutation. An indefinitely
unsettled native owner remains fenced and uncertain, never falsely restored/ready.
Ordinary inspection shows that fence; it is not a causal operation receipt.

`MkChadControls.ReloadLocationResult` distinguishes:

- `refused`, reason `stale_context`, `blocked` or `control_in_progress`: before disposal.
- `completed`: actual old-owner closure and replacement activation, after synchronous
  uninterruptible admission restoration.
- `recovery_failed`: actual terminal lifecycle failure, with admission restored and
  no successful-replacement claim. Original failure Causes are logged.
- `uncertain`: lifecycle/admission restoration cannot be confirmed within the bound.

Persisted Session identity, history, placement, instruction baselines, unrelated
Locations and the shared server are preserved. The control generates no prompt,
model-visible tool call or provider request. Exact reads can reconcile current state
after a lost response, but cannot establish causality; never automatically resend
the mutation. A later explicit invocation is a new operation.

### Transport and generated clients

**POST `/api/location/reload-selected`**, payload `{ sessionID }`, returns
`{ data: ReloadLocationResult }`. The existing request-selected Location ref supplies
`expectedLocation` without booting it before eligibility. Query
`location[directory]`, native directory header/default selection and authentication
retain native behavior. Stale request-selected context refuses rather than substituting
the Project's primary directory. Missing Session and malformed JSON retain native
404/400 responses. `handlers/mkchad-location-reload.ts` forwards decoded input once
and translates only the native missing-Session error.

Generated Promise/Effect APIs expose
`client.location.reloadSelected({ sessionID, location: { directory } })` and unwrap
`data`. Standard generation produced the four changed outputs; none was hand-edited.
Client runtime dependencies remain Schema/Protocol, with no Core/Server imports.

### Evidence and remaining integration gates

Receipts and complete output are under
`/tmp/mkchad-v1/opencode-v2-port/u35/runs/<label>/`. Every executable check used the
provided `u35/run.py`, authorized Bun 1.4.2, fresh HOME/all XDG/cache/tmp/service roots
and explicit `OPENCODE_DB`, serially in the sole U19 snapshot. The full handback is
`/tmp/mkchad-v1/opencode-v2-port/u35/result.md`.

New tests use real Location graphs, native plugin activation/finalizers, database
events, real gated execution and Shell processes, Deferred readiness and TestClock.
They cover retained old borrowers, cold bootstrap, stale directory/workspace,
resident active/retrying/pending work and unknown observations, whole-owner Forms
and opaque Shell metadata, native disposer/bootstrap failure, acquiring/activation
gates, caller interruption/deadline, admission restoration, both directions of
context/move races, U20 markerless Project bindings, other-worktree execution and
generated-client loss before dispatch/after completion with one dispatch/no retry.

The initial `native-closure-red-01` fails the required actual-old-closure assertion
after ordinary invalidation; the separate U35 seam fixes that gap. A subsequent
`global-form-red-01` observes HTTP 200 creation during actual old-owner closure.
An initial generic Form claim broke two existing U20 escape-hatch assertions;
the U35-specific claim fixes that regression without changing those tests.
Earlier native tests and the native global reload's invalidation/bootstrap logic
remain unchanged.

The table below records initial U35 verification. The bounded lifecycle follow-up
after it supersedes the old acquisition/closure evidence and test totals.

| Check | Observed result | Receipt label |
|---|---|---|
| Focused U35 Core, custom runner | **30 passed, zero failures**, 206 assertions | `core-focused-final-01` |
| Affected Core, including unchanged U19/U20/U21 and native Location/config/execution/resource suites | **641 passed, 19 inherited skips, zero failures**, 27 files | `core-affected-final-01` |
| Affected Server, including all eight new U35 HTTP/client cases and unchanged earlier controls/forms | **52 passed, zero failures**, 14 files | `server-affected-final-02` |
| Unchanged Promise/Effect Client suites | **58 passed, zero failures**, two files | `client-affected-01` |
| Core / Server package typechecks | **Passed** | `core-types-final-01`, `server-types-final-01` |
| Schema / Protocol / Client package typechecks | **Passed** | `schema-types-01`, `protocol-types-01`, `client-types-01` |
| Pinned changed-file oxlint / Prettier 3.6.2 | **Zero warnings/errors / passed** | `lint-changed-01`, `format-check-final-01` |

The 19 skips are inherited native platform/tool/UID guards, not U35 proof; no new
U35 test is skipped. The first affected Core argv included a nonexistent
`session-inbox.test.ts` filter; it supplied no coverage and is absent from the final
27-existing-file selection. Native prompt/inbox behavior is exercised by the
unchanged `session-prompt.test.ts`. Existing configuration and supervisor reload
tests ran unchanged; no new test of native global reload was introduced.

#### Bounded lifecycle follow-up: findings #1 and #2

`fix-lifecycle-read-red-02` issues the actual ordinary `GET /api/location` through
the native router/middleware while an old graph finalizer is held. Before the fix,
that read inserts a new RcMap entry before old closure (`expected false`, `received
true`). `fix-lifecycle-read-green-01` passes with no entry/build, pending HTTP and
direct context readers, interruptible HTTP waiting, then one replacement and HTTP
200 after release. The native activation case additionally holds ordinary
`contextEffect`/`contextEffectOption` readers despite a completed replacement build.

`fix-lifecycle-borrower-red-01` releases the last actual reader during a held native
shutdown listener. Both cases fail with old Scope `Closed` instead of `Open`: the
reader started the first close. The pin fixes that ordering. Three cases then hold
an actual graph finalizer and prove no replacement, confirmed completion or admission
restoration before settlement. Successful first closure yields `completed`; failing
first closure yields `recovery_failed` with no replacement, even though a later
`Scope.close` succeeds. The deadline case returns `uncertain`, retains both gates
and interrupts a waiting reader before eventual settlement/restoration.

Final follow-up evidence, in the same isolated runner/snapshot:

| Check | Observed result | Receipt label |
|---|---|---|
| Initial borrower pin proof | **3 passed, zero failures**, 60 assertions | `fix-lifecycle-borrower-green-01` |
| Final affected Core, including U35 and unchanged native/control tests | **644 passed, 19 inherited skips, zero failures**, 4357 assertions, 27 files | `fix-lifecycle-core-affected-01` |
| Final affected Server, including actual read route and unchanged global-Form escape/reply tests | **53 passed, zero failures**, 488 assertions, 14 files | `fix-lifecycle-server-affected-01` |
| Final Core / Server package typechecks | **Passed** | `fix-lifecycle-core-types-final-01`, `fix-lifecycle-server-types-final-01` |
| Four changed TS files, pinned oxlint / Prettier 3.6.2 | **Zero warnings/errors / passed** | `fix-lifecycle-lint-01`, `fix-lifecycle-format-check-01` |

The follow-up changes only the native acquisition seam, U35 lifecycle seam, the two
U35 test files and this documentation. The existing native tests are unchanged.
Protocol/HttpApi/Schema/generated outputs are unchanged by this follow-up, so no
new generation is required. Full exact commands, source/index preservation evidence
and dispositions are in `/tmp/mkchad-v1/opencode-v2-port/u35/fix-lifecycle-result.md`.

#### Bounded Form follow-up: findings #4 and #5

Both findings were reproduced before their respective production edits, serially.
`fix-forms-4-red-02` fails all four focused cases: native direct registration does
not participate in the five-second drain, and late direct/schema-MCP/URL-MCP asks
publish Created after the actual whole-Location count has computed zero. The MCP
cases use a real stdio SDK peer and the installed `elicitation/create` callback;
they do not wrap producers in an artificial admission claim.

After the Core registration fix, holding native Created publication makes U35
honor its existing five-second drain bound. Once publication is released, a reload
refuses `blocked` while the unanswered Form stays pending and replyable, proving
the answer wait does not retain the claim. Late asks instead refuse before Created;
the real callback reports the existing request error, and the exact reload completes
with no newly created/cancelled interaction. `fix-forms-4-green-02` passes all four.
An intermediate run exposed an empty native error message; the bounded MCP refusal
translation above fixes it without changing any other MCP failure policy.

`fix-forms-5-red-01` holds actual earlier global registration in an already-ready
graph while an eligible U20 directory change runs: the move is refused instead of
completed. Excluding `claim.globalForm` from ordinary `observe().claims` fixes it.
`fix-forms-5-green-01` completes the move before registration is released, observes
zero ordinary claims, and then answers the surviving global Form. The unchanged
U20 HTTP cases also still create/get/cancel global Forms through both an already-held
Session fence and an already-held ordinary Location fence.

| Check | Observed result | Receipt label |
|---|---|---|
| Focused U35/admission/native Form | **54 passed, zero failures**, 366 assertions, three files | `fix-forms-focused-01` |
| Affected Core, including integrated lifecycle gates and unchanged U19/U20/U21, native Location/config/resource/MCP tests | **728 passed, 19 inherited skips, zero failures**, 4785 assertions, 29 files | `fix-forms-core-affected-01` |
| Affected Server, including unchanged U20 global escape/reply/cancel and U35 HTTP/lifecycle cases | **53 passed, zero failures**, 488 assertions, 14 files | `fix-forms-server-affected-01` |
| Core / Server package typechecks | **Passed** | `fix-forms-core-types-final-01`, `fix-forms-server-types-final-01` |

Five new U35 cases and one stdio fixture were added; pre-existing tests remain
unchanged. The integrated lifecycle pin/acquisition implementation and Server
lifecycle tests are byte-preserved. No Protocol/HttpApi/event/Schema/generated
contract changes are made by this follow-up, so no new generation is required.
Full commands, intermediate dispositions, changed paths and preservation evidence
are in `/tmp/mkchad-v1/opencode-v2-port/u35/fix-forms-result.md`.

#### Bounded Shell follow-up: finding #3

`fix-retired-shell-red-01` holds the actual old graph's `create.before` hook with
Deferred, completes the exact reload and observes restored admission before
releasing preparation. The delayed request then incorrectly spawns once, publishes
Created and writes both output capture and command marker files. The hook is
registered in the actual old entry Scope; disposing its registration does not
cancel its already-awaited callback.

`fix-retired-shell-green-03` passes after the U35-only retirement check. It observes
typed Location refusal, zero spawner calls/events/files and empty old/new command
lists. An explicit fresh-owner retry then executes once, exits zero, and supports
normal get/output with the expected file contents; provider requests remain zero.

| Check | Observed result | Receipt label |
|---|---|---|
| Focused U35/admission/native Form | **55 passed, zero failures**, 386 assertions | `fix-retired-shell-focused-01` |
| Affected Core, including integrated lifecycle/Form/MCP and unchanged native regressions | **729 passed, 19 inherited skips, zero failures**, 4805 assertions, 29 files | `fix-retired-shell-core-affected-01` |
| Existing Server reload/control/admission/Form suites | **34 passed, zero failures**, 294 assertions, four files | `fix-retired-shell-server-affected-01` |
| Core / Server package typechecks | **Passed** | `fix-retired-shell-core-types-01`, `fix-retired-shell-server-types-01` |

Only Shell, the U35 lifecycle seam, one added U35 test and this guide change in this
follow-up. Existing lifecycle pin/acquisition and native Form/MCP ordering fixes
are preserved, as are ordinary native preparation/cancellation and global reload.
No public Protocol/HttpApi/event change requires generation. Exact attempts, paths
and preservation evidence are in
`/tmp/mkchad-v1/opencode-v2-port/u35/fix-retired-shell-result.md`.

Standard `generate-01` succeeds. `check-generated-01` regenerates successfully but
exits 1 at its historical snapshot-index comparison, which includes intended
U19/U20/U21/U35 output differences. This worker result is not a passing literal
candidate-index gate; completed coordinator gates are recorded below. No service
was launched and no installed/live claim follows from source qualification.

### Authoritative U35 integration verification

The nine-lens review and independent validator confirmed five ordering defects.
All five are fixed and verified: exact-ref readers wait for old closure/replacement
activation; the control pins the native entry to own the first Scope close; delayed
Shell preparation refuses through the old retired owner; native MCP/direct/HTTP
global Forms share U35 registration ordering; and those reload-only claims remain
outside ordinary Session activity. External cross-model review was unavailable;
the local adversarial fallback completed. The supported native security stance and
separately named unguarded all-Location reload remain unchanged.

The coordinator ran the final integrated checks serially in the sole prepared
snapshot, each with fresh startup roots and exact-owned teardown:

| Check | Observed result | Receipt label |
|---|---|---|
| Affected Core and retained U19–U21 regression coverage | **1292 passed, 20 inherited skips, zero failures**, 59 files | `host-final-core-01` |
| Server direct controls, lifecycle, Form and existing route coverage | **53 passed, zero failures**, 14 files | `host-final-server-01` |
| Existing Promise/Effect Client suites | **58 passed, zero failures**, two files | `host-final-client-01` |
| Literal `bun run check:generated` | **Passed**, generated bytes unchanged | `host-check-generated-01` |
| Root `bun run check` | **Passed**, all **36** typecheck tasks successful; **1488** inherited lint advisories, zero errors | `host-root-check-01` |

The generator check used an explicit private candidate index over the snapshot
baseline containing only the four intended generated files. Regeneration matched
those bytes without modifying the canonical or default snapshot index. Final
canonical/snapshot equality includes the generated outputs and new native MCP
stdio fixture. Existing tests remain unchanged. Final receipts report no timeout
or remaining child handles, and whitespace checks pass. This is source/service/HTTP
qualification; installed/compiled/UI/plugin/private-data/live acceptance remains
with the later declared owners and does not follow from these checks.

## U22: shared exact repair, direct controls and CE child presentation

U22 implements the Client/App/TUI source boundary for R11–R16/F4 and the CE child
presentation portion of F2. It adds no Core/Server/Protocol mutation contract,
authentication, authorization, directory policy or credential transport. All
mutations use the existing generated APIs and their closed typed outcomes.

### Shared Client repair

`data.session.reconcile(sessionID: string, options?: { after?: object }): Promise<SessionInfo>` belongs to the
existing native Client store. It waits for ordinary metadata/family/message fills
and an already-running older-page load, then performs one trailing exact metadata
and latest-message/activity reads. Concurrent equivalent repairs share the same Promise.
An ordinary predecessor cannot replace an already-loaded transcript after repair
has taken ownership. Successful repair retains older pages/cursors, optimistic
admissions and concurrent native events; unaffected fetched fields remain fresh.
All reads must succeed before publication. Read failure preserves the existing
timeline, and API replacement/disposal rejects publication. It performs no prompt,
tool, provider request, mutation retry or stream/service replacement.

The returned Session is the live-merged record published to the store, including
placement changes observed during the reads. Transcript repair uses overlap IDs
and native list order, retaining loaded prefixes and their older-page cursors even
when creation timestamps coincide or disagree with durable order. Observed revert
and cancellation removals suppress stale fetched rows without deleting subsequent
native or optimistic admissions. Assistant tool parts merge by native call ID;
text/reasoning use native part positions, so live progress preserves its fields
without discarding a fetched sibling completion. A family fill still registers
children while exact repair protects loaded parent metadata; family requests made
during repair wait for it and then fill descendants. Terminal/viewed invalidation
and sync demands after read dispatch coalesce into one trailing exact observational
refresh, preserving loaded history through that refresh as well.

The optional local `after` token identifies a confirmed control response. A repair
for that token cannot join a forced read started before that response; it queues a
trailing exact read. Calls queued before that trailing read begins coalesce. The
token is never serialized and is not an operation receipt or mutation authority.
Web controls and the TUI reconciliation handle supply a fresh token after control
completion so an overlapping observational re-sync cannot mask the changed state.

The native App status menu exposes **Re-sync session**, inspection, selected
context reload, directory change and guarded selected-Location reload. The pinned
v2 header had no retained v1 server-status popover, so U22 supplies a native Menu
in that header/status area and the narrow-screen native controls row. Dialogs load
lazily and use native focus, theme, store and feedback components. Control lifetime
belongs to the Session route above directory-scoped view replacement. Inspection
supplies durable placement, counts, activity, pending categories and directory
choices; neither editor cwd nor Project primary substitutes for the selected
Session's directory. Directory mutation sends that inspected `expectedSource`.
Location reload sends that inspected exact `location.directory`.

Feedback distinguishes no-op, refusal before mutation, precommit/reset failure,
confirmed completion, recovery failure, uncertainty/response loss, and confirmed
server mutation followed by failed local repair. No-op plus failed repair has its
own truthful feedback. Lost responses are never resent or converted into success
by later reads. Re-sync/inspection are explicit observational recovery actions.
Server/route/selection replacement suppresses stale feedback and routing.
Each control dialog has an explicit native dialog ID. Dismissal/disposal ends its
local inspection/state updates and closure, while an already-dispatched action
still settles through the route-owned control/feedback owner. A late completion
cannot close a successor dialog or replace its draft.

Directory repair hydrates the exact ID outside filtered lists and lets native
Location providers follow its durable placement. History/drafts remain in their
native owners. Only this explicit control carries native follow intent and one
native virtualizer offset through directory-scoped view replacement; ordinary
timeline, keymap, Form and navigation semantics remain unchanged. The status menu
returns focus without scrolling the underlying transcript.

### Pending interaction recovery

The shared Client merges live question/Form and permission admissions and settlements
received during a pending-request read over that read's HTTP snapshot. An older
response therefore cannot hide a newly pending request or revive one already answered
or cancelled. This also applies to Location-scoped global Forms. Read failures remain
retryable and do not replay answers or tool execution.

While connected, the App hydrates the selected Session's descendant tree and lists
both pending Forms and permissions for each descendant, even when only the parent tab
is open. This recovers interactions whose admission events were missed, including
nested children not previously loaded by that client. Replies still target the actual
owning child Session through native APIs.

The initial native tracked-child tests kept questions and permissions pending through
one hour without the server-wide inactivity observer. They therefore did not rule out
that observer cancelling a wait. The isolated touch/mobile CE navigation probe passed
without a renderer change. Subsequent supplied examples identified the interrupted
tool's generic error card: its underlined description links to the actual child, but
it has no normal child-navigation arrow. No renderer change is included here.

Initial client-recovery verification on branch `session-interactions` passed 264 Client
tests, 188 affected native Core tests, 752 App unit tests, 168 App browser-condition
tests and 17 production-build browser cases. Client/Core/App package typechecks passed.
The existing cold-session benchmark recorded first-correct/stable observations of
625.2/703.0 ms before and 521.3/594.8 ms after, with no wrong-destination samples;
these single samples are not a statistical performance claim. Core runtime was
unchanged in that changeset, so the full Core suite was not repeated. The root check
still fails in unchanged console-app dependencies, and App `typecheck:e2e` retains
the four previously documented native diagnostics. Neither failing gate is counted
as passed.
Isolated command receipts remain under
`/tmp/mkchad-v1/opencode-v2-port/context-limits/runs/interactions-*`.

### Interaction waits and inactivity eviction

The server-wide `LocationActivity` observer retains its default 60-minute inactivity
window and one-minute sweep. Each sweep now treats pending native Forms and permissions
as activity, retaining their owning Location and the Session's entire ancestor chain,
including ancestors in different Locations. Location-scoped global and non-Session
Forms also retain their owner. Inspection borrows only already-ready cached graphs;
it neither starts a Location build nor waits for an in-progress build.

Interaction admissions and settlements refresh the owning Location's activity window.
While an interaction remains pending, sweeps refresh its Location and ancestors so
time spent awaiting input does not consume their inactivity allowance. Once the
interaction settles, genuinely idle Locations are again eligible for eviction.
Expired executions without pending human interactions still interrupt and settle
before graph eviction; work admitted during cleanup retains the native graph.
Explicit user interruption, rejection, dismissal, reload and shutdown keep their
native settlement/cancellation behavior. This is not persistence of pending input
across a server restart or a general exemption for long-running silent work.

With the observer installed, regression tests first reproduced cancellation of both
native tracked-child question and permission waits. The updated tests keep both
waiting for two simulated hours and complete after an answer. Lifecycle regressions
also cover multi-Location child/parent/grandparent retention, answer/rejection/dismissal,
explicit interruption, remaining idle cleanup, and global/non-Session Forms. Supplied
exports' roughly one-hour stall is consistent with the old inactivity policy, but
those exports do not record its interruption reason and do not prove that cause.

Inactivity-fix verification passed all 298 affected tests across 11 files, then the
full Core runner passed 6,982 tests with 39 existing skips and zero failures across
278 files. Core package typechecking passed. The root check passed lint with zero
errors (1,596 advisory warnings), then stopped in unchanged Desktop code because
referenced App declaration outputs were missing (`TS6305`, with cascading type
errors). It is not a passing repository-wide typecheck. The earlier console-app
dependency and App e2e diagnostics remain separate recorded limitations. No public
Protocol/HttpApi contract changed, so generated clients were not regenerated.

These source changes are isolated from the separate port checkout and live service.
They do not qualify a release or deployment. Isolated verification receipts are under
`/tmp/mkchad-v1/opencode-v2-port/context-limits/runs/inactivity-*`.

### Narrow TUI adapter API

`Plugin.Context.mkchad` is optional on older/stock hosts. U23 must require it before
offering these operations. `captureSession()` returns undefined outside a selected
Session, otherwise `{ sessionID, client, current, reconcile }`:

- `client` is the generated client captured from the native connection owner.
- `current()` checks the captured Session/API/activation lifetime. Check it before
  dispatch after an asynchronous inspection/dialog and before feedback.
- `reconcile()` forces the shared Client repair, refreshes native Location data,
  and follows the exact selected Session's durable directory. It returns
  `{type: "completed", session}`, `{type: "stale"}`, or `{type: "failed", cause}`.
  A stale result changes no successor routing; failure preserves the transcript.
  Activation liveness is checked inside the host at asynchronous continuations,
  including before Location hydration/routing and completion/failure reporting.
  If durable placement changes during Location hydration, reconciliation returns
  stale without routing the obsolete directory; native selected-Session effects
  continue following the shared record.

This is read reconciliation, not an operation receipt or an arbitrary cache-write
API. Capture before one direct mutation dispatch; report confirmed mutation plus
failed repair separately, and never retry a mutation after loss. The standalone
U23 plugin and MkChad U24 host are independently owned later units.

### CE labels and native child cards

`mkchadChild` is a display-only shared projection. It reads actual U8 native
`sessionID/status` and U11 `role/instance` preparing/settling/result metadata.
Requested labels are the missing-metadata fallback; an omitted instance uses the
native tool-call ID, matching U11's default. Legacy `sessionId` records
remain navigable and are marked migrated. It never guesses a child from output or
titles. Web and TUI render `ce_task` through native child cards/navigation and
native grouping/detail policy. Running, failed, cancelled and completed display
states can use the loaded child's native outcome/activity. Visible completion,
migration, role labels and navigation confer no serving or cleanup authority.
Actual serving and retirement remain with U8/U11/U12's correlated native owners.

Tracked native dispatch now records an internal durable `session.tool.child.linked`
fact at child binding, before progress and child admission. Projection adds the exact
child `sessionID` to the running parent tool's metadata. Browser reloads and reconnects
can therefore restore a running CE card's navigation without waiting for terminal
completion. New children and continuations use the canonical parent assistant/tool
correlation; neither titles nor output text select the destination. Ordinary progress
remains ephemeral, terminal events remain self-contained, and this display fact grants
no dispatch, serving, settlement or cleanup authority. Ordinary untracked native calls
are unchanged.

This is not a backfill: running tasks started before the updated host recorded their
link still depend on live progress until completion supplies terminal metadata. Source
regressions cover a real CE invocation waiting on a child question (new and continuing
children) and replay of the navigation fact without a progress event. Source verification
does not deploy the change or repair existing live session data.

Child-link verification passes 83 affected Core tests, eight Schema manifest tests,
all 264 Client tests, Core/Schema/Client typechecks, and real Client generation plus
the candidate-index `check:generated` gate. The full Core run reports 6,985 passed,
39 existing skips and one failure: the unchanged Git object-packing fixture ran out
of `/tmp` inodes. Root lint reports zero errors and 1,596 advisory warnings; root
typechecking stops at the previously recorded Console App `@solidjs/start` dependency
diagnostics. Neither broad gate is counted as passing. Receipts are under
`/tmp/mkchad-v1/opencode-v2-port/child-link-recovery/runs/`. No browser or installed
candidate qualification was run for this source-only correction.

The operator subsequently requested committing this correction and starting
`v2.0.26-mkchad.4` publication with those local limitations disclosed. The release
workflow's native x64/ARM64 package and installed-smoke gates remain unchanged;
this request is not a claim that they have passed or that live state was updated.

### Evidence boundary

The complete U22 handback is
`/tmp/mkchad-v1/opencode-v2-port/u22/result.md`; immutable command receipts and full
logs are under its `runs/<label>/`. Execution uses the sole U19 source/dependency
snapshot and U22's clean HOME/XDG/cache/tmp/service/DB wrapper with authorized Bun
1.4.2. Chromium is task-local. Production-build browser fixtures and production
OpenTUI fixtures exercise the changed controls/cards and navigation, without a
paid provider or live state. The existing production timeline benchmark has a
before/after comparison; no new performance gate is added.

The bounded Client review-fix handback is
`/tmp/mkchad-v1/opencode-v2-port/u22/fix-client-result.md`. Its native-store/generated-client
regressions cover page ordering, concurrent placement, trailing terminal/viewed
reads, family composition, post-revert admissions and independent assistant parts.
This follow-up has Client source/test/type evidence only; it does not add browser
or installed qualification to the earlier U22 evidence.

The bounded UI review-fix handback is
`/tmp/mkchad-v1/opencode-v2-port/u22/fix-ui-result.md`. It records native generated-Client
move/hydration tests, actual plugin-context activation cleanup, and the existing
production-build browser keeper's event-before-directory-response and late-dialog
completion schedules. Its source/fixture evidence is not installed qualification.

New feature copy follows the owning packages' English-source-only workflow and
existing runtime fallback. No non-English translation or native-speaker review is
claimed, and no locale/parity assertion is weakened. Generated server contracts
are unchanged; consumer checks, rather than hand-edited generated output, cover
the direct calls. These are source/native-fixture/browser results, not compiled
installed-package, real external CE-serving, live-adoption or release qualification.
The coordinator owns final root checks, installed integration and commits.

### U22 authoritative source closeout

Nine read-only review lenses and one independent eight-finding validation batch
identified introduced repair/lifetime defects. The bounded Client and UI follow-ups
fixed all eight with proof-first regressions; original failing attempts, review
findings and correction receipts remain in the task evidence. The cross-model pass
could not attest this host's serving family, so the adversarial lens ran locally;
no cross-model corroboration is claimed. No security disposition was added.

The coordinator reran the affected checks serially on matching canonical/snapshot
bytes. Labels below resolve to `u22/runs/<label>/command.json` and `output.log`:

| Gate | Final result | Label |
| --- | --- | --- |
| Shared Client repair/data/inbox/connection/pagination and generated consumers | **163 passed, zero failures**, 12 files | `host-client` |
| TUI repair, real activation cleanup, child cards/navigation, native plugin/session/editor consumers | **109 passed, zero failures**, 12 files | `host-tui` |
| App controls/timeline/resolution/language/native locale | **50 passed, zero failures**, 7 files | `host-app` |
| Native Session UI suite | **249 passed, zero failures** | `host-session-ui` |
| Native Plugin suite | **9 passed, zero failures** | `host-plugin` |
| Native UI locale suite | **19 passed, zero failures** | `host-ui-locale` |
| Native App browser-condition suite | **168 passed, zero failures**, 38 files | `host-app-browser-native` |
| Production-build Chromium: desktop/narrow direct controls, event-before-response directory move/history/draft/viewport/CE navigation, late dialog completion, exact re-sync and native prepend anchoring | **5 passed**, one worker, retries zero | `host-browser` |
| Repository `bun run check` | **36/36 typecheck tasks passed; lint zero errors** | `host-root-check` |

The root lint reports **1589 advisory warnings**, versus the recorded pre-U22
1488; the successful check is not a warning-free claim. No unrelated warning
cleanup or stricter validation was introduced. No public Protocol/Server contract
changed, so generated output was not changed or regenerated.

The separate App `bun run typecheck:e2e` remains **failed with four native
diagnostics**: `e2e/performance/terminals/probe.ts:61`,
`e2e/performance/timeline/session-timeline-stream-probe.ts:148` and
`e2e/regression/timeline-stream.spec.ts:1822,1825`. `host-e2e-baseline` restored
pre-U22 source bytes within the sole disposable snapshot, reproduced the same
four diagnostics, then restored and checked the U22 candidate bytes. Its zero exit
means successful classification; the underlying native typecheck still exited 2.
The final UI correction's `fix-ui-e2e-types-final` reports those same four errors
and none in changed files. The MkChad-only boundary leaves those unchanged-native
fixes outside this changeset; the failing gate has not been weakened or relabelled.

Desktop and 390×844 dialog screenshots from `host-browser` were inspected. The
existing production timeline benchmark comparison remains the one recorded in
`result.md`: first-correct 541.2→549.8 ms, stable 616.1→647.9 ms, no wrong-destination
samples. This is one before/after observation, not a statistical no-regression
claim; the bounded review fixes did not change the timeline hot path.

Final source equality, all run outcomes (including expected reds), review
dispositions and remaining limits are recorded in
`/tmp/mkchad-v1/opencode-v2-port/u22/host-final-audit.json`. Final authoritative
receipts report no supervisor timeout or remaining child handles. These results
qualify U22 at the source/native-fixture/browser boundary only; U23/U24 consumers,
installed/compiled packaging, real external serving and live adoption retain
their declared later gates.

## U28 native migration-preservation prerequisite

This narrow R19 prerequisite changes **Bun V1 transcript migration for managed
MkChad Apps**. `V1Migration.run` selects it from the existing `App.Metadata.version`
containing `-mkchad.`. Server forwards `options.app` to the migration layer as well
as its application graph; compiled CLI already supplies its full build version in
those options. The suffix selects behavior, not provenance or capability admission.
Ordinary native versions (including the default unknown/local identity) retain the
pinned migration profile. Node's migration entrypoint remains a no-op.

The pure `transformSession` boundary accepts optional `mkchad: true`, raw
`legacyPermission` JSON and `legacyFileContext` for focused callers. The latter
contains the **original** session `directory` and nullable `path`, plus candidate
`roots` captured from its original project's `worktree` and `sandboxes`. Runtime
captures projects on a fresh migration before synthetic global-project insertion
or auxiliary import,
then reads permissions and placement from the original legacy `session` row after
schema bootstrap, rather than the intentionally cleared `session_v2.permission`.
It neither changes old schema migrations nor
imports credentials/configuration through a new path. No Protocol/HttpApi or
shared Schema contract changes are introduced.

### Explicit transformations

- **Routed subtasks:** a subtask-only user becomes a native System history notice
  at the original message ID and time. Its visible JSON records the part ID, full
  prompt, description, agent, optional model and command. Mixed user messages retain
  their ordinary text/attachments and include those records in source part-ID order.
  These records say “history only; not scheduled.” Subtask assistants are retained
  using the existing native assistant/tool-state conversion, including interrupted
  pending tools; no task result or execution is invented.
- **Unpaired, unfinished or failed compaction:** the request becomes a System
  history notice with its original identity and full compaction-part JSON. It says
  “not completed”; any unfinished/failed summary assistant is retained separately.
  It is neither a completed checkpoint nor an inbox item. The existing successful
  request/summary collapse remains a completed checkpoint only with actual completed,
  non-error summary evidence. Its original request and summary identities/parts are
  accounted for in the metadata below.
- **External attachments:** native `Prompt.FileAttachment` requires actual base64
  data. Rather than fabricate bytes, the user history contains a recorded-reference
  JSON object with the exact original URL (including query/fragment), MIME, filename,
  part ID and complete optional file/symbol/resource source. This preserves the
  reference as visible history, not as a newly materialized v2 file attachment.
  No external file is read and no URI is fetched. Embedded data URLs retain native
  base64 conversion. External **bytes remain unproven** until the operator's declared
  U28 input capture and reconciliation; the recorded reference is not byte acceptance.
- **Source accounting:** projected messages carry inert `metadata.mkchadV1` with
  original message/part IDs and decoded source message/part records. Synthetic
  splitting retains the native deterministic extra ID and adjacency, with both
  outputs referring to their original source. Completed compactions account for
  their paired summary there. This is history metadata, not routing authority,
  a replay prefix, or recoverable work. It duplicates source payloads in the
  projection and must receive the same transcript privacy treatment.
- **Revert:** a current-schema message boundary is retained only when that exact
  message has a visible output. Supported snapshot/files fields retain their
  current-schema references; this does not capture snapshot bytes or apply a revert.
  An empty legacy `diff: ""` represents no changed-file patch and is omitted while
  preserving the exact message boundary and snapshot. Nonempty diffs remain refused.
- **Session permissions:** ordered legacy `{permission, pattern, action}` rules
  become `{action, resource, effect}` without sorting. Literal `bash` maps to
  `shell`, `task` to `subagent`; other supported literal actions and `*` retain their
  spelling. Patterns and allow/deny/ask effects remain exact, including empty lists.
  A literal `todowrite` **deny** is retained under that same action name and in the
  same position. The removed tool is not reintroduced and the rule is not transferred
  to `edit`, `patch` or another operation; `todowrite` allow/ask remains refused.
  Resource patterns consisting entirely of one or more `*` characters are universal
  under the native matcher and require no source-coordinate context. Null/absent
  permissions, empty rulesets, and rules for other literal actions likewise do not
  require file context. Scoped rules whose action is `read`, `edit` or `*` require
  exactly one captured absolute root for which the legacy slash-normalized
  `relative(root, original.directory)` equals the original non-null `session.path`.
  That identified base must equal the retained Session Location directory. This
  supports a same-base sandbox even when the project's canonical worktree differs;
  it does not infer a base by walking backwards from a possibly stale session path
  or from assistant-message paths, current Git discovery or a fallback project.
  Patterns are never prefix-stripped/rebased and rule order is never changed.
  Even at an equal base, scoped patterns must start with a literal relative first
  path segment other than `.`/`..`, without `*`, `?` or `:` in that segment (for
  example `private/*`, `private/**`, `.config/*`, `.env`). Native matching is anchored:
  such patterns cannot match the root's changed empty-versus-dot resource or any
  external relative-escape/absolute resource. Wildcards in later segments remain
  unchanged. Leading wildcards, root/parent prefixes, absolute paths and drive
  prefixes are refused rather than presumed equivalent: equal bases alone do not
  align v1's relative external resources with v2's absolute ones.
  Native last-match evaluation and configured/saved permission policy remain owners.

### Refusal, restart and evidence limits

Managed migration refuses malformed/orphan source rows, cross-session source rows,
outputs invalid under existing current message schemas, compaction requests with
additional mixed parts or missing/nonpreceding tail references, and malformed
permission JSON. It also refuses permission actions `write`, `patch`, `apply_patch`,
`todowrite` allow/ask, and nontrivial action wildcard expressions: collapsing retired
actions or rewriting wildcard matching would not establish equivalent policy.
Scoped `read`/`edit`/`*` rules also refuse when the source file-resource base is
unknown (missing/null/inconsistent source path, missing source project/root,
unsupported host path spelling or no unique corroborating root) or differs from
the retained Location. In particular `/repo/subdir` with source base `/repo` is
refused, even if a particular prefix rewrite looks plausible. Equal-base scoped
patterns outside the literal-first-segment subset likewise refuse with an
unproven external/root-coordinate reason. Universal rules
remain supported in that session without guessing wildcard equivalence. This is
a managed migration preservation/refusal boundary; native FileAccess resources,
permission policy and ordinary native callers are unchanged.
On a partial migration (an existing sessions-phase cursor/state), project rows may
already contain synthetic or auxiliary data. There is no original-root journal in
the native state, so runtime does **not** treat those rows as authoritative file
context on retry. Preflight checks all original legacy session permissions,
including rows already behind the cursor: any scoped file rule is explicitly
refused as an unknown base before further mutation or completion. Restore the
retained original input set before retrying that case.
Null/absent, empty, universal and other-action rules still use native cursor recovery.

All part-level reverts are refused: current runtime commit operates on whole
messages even though its compatibility schema can store a part ID. Nonempty legacy `diff`,
unknown/unrepresentable revert fields, and missing/collapsed message boundaries
are also refused rather than cleared. Diagnostics identify the session and reason
without echoing transcript/permission payloads.

Fresh-run refusal fails the current session transaction and cursor update;
partial-run permission preflight refusal leaves its existing cursor untouched. The existing
migration layer exposes `status: "error"`, never a completed marker for that run.
Earlier committed sessions and initial native event clearing remain committed.
The existing cursor, reserved watermark and optional-event-tail conventions are
unchanged. Migration creates no inbox/pending items or execution claims. A database
already marked migrated is **not repaired**: restore the complete retained originals
before candidate retry. Auxiliary-source preflight/collision accounting and complete
rollback capture remain with the parent U28 rehearsal.

Focused real-SQLite tests cover these transformations, native-schema decoding,
ordered effective permissions, actual FileAccess-produced nested/root/sandbox
resources and scoped-coordinate refusal, refusal/rollback/status/retry, concurrent run calls,
and file-backed close/reopen with stable history and no queued work. A production
route-startup test covers managed profile selection and an unchanged ordinary-native
control through the authenticated migration/history APIs. Existing native migration
assertions are preserved. Task receipts and red/green details live in
`/tmp/mkchad-v1/opencode-v2-port/u28/native-preservation/result.md`.
Finding #2 correction receipts and exact supported/refused coordinate semantics
are recorded in the sibling `fix-permissions-result.md`.

The implementation leaf handback is source/focused evidence. Coordinator
verification and installed preservation are recorded below; earlier U22 compiled
binaries do not contain this fix. Complete U28 reconciliation/restore, private
migration and live adoption are not established by this prerequisite.

### Managed visible-history consumer correction (finding #1)

The production Session UI timeline and TUI notice presenters expose `System.text`
for inert System messages carrying `metadata.mkchadV1`. The existing short
description remains the heading; the recorded body is always readable beneath it,
wraps without truncating its JSON, and is selectable as plain text. This includes
the subtask-only and incomplete-compaction records above. The marker does not
create a task card, child navigation, scheduling, resume or execution controls.
Ordinary native System notices and synthetic completion notices retain their
existing presentation. The body displays recorded data verbatim; it adds no new
UI copy, translation or count-sensitive labels.

The shared synthetic consumer fixture is captured from actual managed
`transformSession` output, including duplicated source-accounting metadata. Tests
inspect the production-rendered body rather than raw API JSON or metadata
substrings: the Session UI notice browser keeper checks both complete bodies,
wrapping, placement and selection with managed/native controls; the TUI regression
checks real transcript frames and selection with the same controls. Existing native
notice regressions remain unchanged. Receipts, proof-first failures, package types,
the existing production timeline benchmark comparison and evidence limits are in
`/tmp/mkchad-v1/opencode-v2-port/u28/native-preservation/fix-visible-history-result.md`.
These consumer/source and isolated browser/OpenTUI fixtures do not establish
installed managed migration or complete U28 acceptance; the host owns those gates.

### Authoritative preservation-prerequisite verification

Coordinator acceptance passed 182 affected Core tests across six files, 13 Server
tests, 70 existing timeline unit tests, 21 affected TUI tests and five production
notice browser cases. The canonical root check passed all 36 typecheck tasks and
reported zero lint errors with 1,589 retained advisory warnings. No public
Protocol/HttpApi or generated contract changed. The independent review's two
validated findings (permission resource coordinates and hidden notice bodies) were
fixed with recorded real-producer/red-before-fix evidence; narrow coverage
suggestions remain separate. Cross-model attestation was unavailable, so local
adversarial review covered that lens without claiming cross-model corroboration.

A source-matched compiled-Bun Linux x64 package was built with embedded web assets
and installed offline. Package SHA-256 is
`e3fd906ccf1d3c2ec6bd4254f9e8a919306b4918832c774fcb5a3a260f62262c`;
actual installed executable SHA-256 is
`f39f71915310c115fc828dcb3797cf2a28165ea6ea4d545c8bda8178fd8e99ce`.
The installed server migrated a fresh source-derived v1 fixture and independently
matched all four expected visible SQL/API outputs, complete recorded source
payloads/references, supported message revert, equivalent universal permission,
and reserved watermark without adding queued work. A second actual process launch
preserved the entire SQL inventory and the session/history API values unchanged.
The empty instruction baseline remained empty; no nonempty-baseline or later-event
proof is inferred. Original declared fixture inputs and sidecar absences remain
retained and hash-accounted.

Receipts live beneath `/tmp/mkchad-v1/opencode-v2-port/u28/runs/host-np-*-final`,
`host-u28-preservation-build-01` and `np-installed-host-acceptance-01`. Earlier
installed attempts retain a corrected pagination/field fixture failure and an
inode-exhaustion failure, neither counted as passing evidence. Completed task-local
transpiler caches alone were retired to recover inode capacity; sources,
dependencies, build outputs, fixtures and receipts were preserved.

This proves installed migration/API/reopen for the stated synthetic absent-auxiliary
fixture, plus source/browser/OpenTUI presentation. It does not establish installed
web/TUI rendering, external attachment bytes, auxiliary overlap handling, later
event/transfer/move stability, complete exact-v1 restore, either-architecture release
qualification, private-data migration or live adoption. Parent U28 owns its remaining
acceptance ledger and recovery cases. This documentation-only closeout follows the
measured build and does not require another unchanged-code build.
