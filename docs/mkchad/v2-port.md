# MkChad pinned-v2 source boundary (U1)

> Historical 2.0.26 port record. The current branch's source and verification
> boundary is [the v2.4.5 port](v245-port.md). Evidence below does not qualify
> the new upstream base.

This document establishes **source provenance and a testable compatibility
policy seam** for R1, R8, R20 and R22. It does not qualify an installed candidate,
claim retained fork parity, or authorize publication, migration of private data,
paid-provider checks, or live activation.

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
U3/U29 adapt it**: it still targets removed `packages/opencode` paths. Do not
trigger it for the candidate. Native artifacts, direct installation, full
managed identity, checksums, immutable release binding and update refusal are
pending U3/U29–U33 qualification, not U1 accomplishments.

## Reconciled fork dispositions and implementation owners

The retained [`.1` release notes](../releases/1.18.35-mkchad.1.md) enumerate the
fork contract; [`.2` notes](../releases/1.18.35-mkchad.2.md) add the configurable
V1 ceiling and explicitly leave then-existing V2 behavior unchanged. Their
historical test results are not transferable to this architecture. The following
mapping also covers the customization subjects in preserved v1 history.

- **Managed distribution and releases — U3, U29–U33 (pending):** managed
  version, direct tarballs, embedded web, upgrade refusal, release branch
  admission, source/tag verification and immutability hardening. Preserve
  historical workflow and notes; adapt packaging/verification before use.
- **Plugin admission — U3, U9, U29 (pending):** upstream-baseline admission
  with full managed diagnostics (`efe0077d59`, `ca4153b49e`); a managed suffix
  alone is not a capability identity.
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

Use clean HOME, XDG config/data/state/cache/runtime roots, temporary/cache/service
roots, and explicit `OPENCODE_DB` beneath
`/tmp/mkchad-v1/opencode-v2-port/` until U2 supplies the fixture. Keep credentials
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
