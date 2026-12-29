# MkChad v2.5.1 adaptation

The follow-up [native TUI control-adapter fix](v251-controls.md) restores the
plugin capture/reconciliation interface absent from the published
`2.5.1-mkchad.1` executable. The original adaptation evidence below remains
historical; it does not qualify that follow-up or relabel the `.1` artifact.

The subsequent [web mathematics correction](web-mathematics.md) restores
bracket-delimited equations absent from the `2.5.1-mkchad.2` web renderer.
It is not included in that published executable.

This branch rebases the 47 fork commits from `mkchad-2.4.5` at
`d0a061f056c0251d4d3bb06565b4781226361cf3` onto upstream tag `v2.5.1`,
`d98c6c183c72d0f9aa66108721b2a27c04936df2`. The original fork branch and
release remain unchanged.

## Scope and status

The history rebase, focused source checks and canonical root lint/typecheck pass.
Historical [2.4.5 qualification](v245-port.md) does not transfer to this branch.
No release suffix is selected and no distribution build, installation, production
migration or deployment has been performed.

The adaptation preserves native 2.5.1 behavior while retaining the existing
MkChad lifecycle, CE ownership, scoped controls, editor targeting, compaction
ceiling and history-preservation contracts. In particular:

- Plugin activation scopes wrap the new shared host factory.
- Ordinary resumes arriving during settlement still run fresh, while inherited
  resource ownership cannot turn interruption into an unowned successor.
- Session operations retain the new upstream direct-operation API, boundary
  instruction-state behavior and Code Mode REPL background bookkeeping.
- TUI reconciliation keeps a stable media wrapper without losing the new media
  preview controls or persisted attachment paths.
- Client revert handling retains upstream transcript-position cuts while
  recording pending-input changes during observational repair. A stale repair
  cannot infer ordering from queued or automation IDs. If the revert boundary
  is absent from a nonempty fetched page, repair rejects without publishing it;
  a later explicit resync can obtain the authoritative history.
- Generated conflicts are regenerated from Schema and Protocol, not manually
  merged. Client generation succeeds against the combined 2.5.1/MkChad API.
- New MCP App actions translate control-fenced permission admission into their
  existing `AppRefusedError` response before dispatch. This retains the upstream
  App refusal API rather than leaking an undeclared internal error.

## Isolated verification

The operator-approved task root is `/data1/matthew/mkchad-v1-v2/v251`. Its `run.py`
reuses the existing owned-child command supervisor with fresh HOME, XDG, service, temporary and
synthetic database roots for each command. It uses the existing Bun 1.4.4
executable at `/data1/matthew/mkchad-v1-v2/v245/tools/bun-linux-x64/bun`, not the
host's Bun 1.4.2. Dependencies use the upstream frozen lockfile with lifecycle
scripts disabled.

The initial dependency installation failed with `ENOSPC`: `/tmp` had only 16 free
inodes out of 1,048,576, despite 13 GiB of free space. Its isolated receipt is
`runs/install/command.json`; it exited 1 with owned-child teardown complete.
Only this attempt's incomplete dependency trees and Bun cache were removed;
source and diagnostic receipts remain.

The operator then approved moving the task to the data volume. Git's
cross-filesystem worktree move was unavailable, so the checkout was moved and
its worktree registration repaired; tracked/untracked status was compared before
and after and preserved. The frozen-lockfile dependency installation and Client
generation then passed. The initial Core check exposed six fixtures importing a
removed internal AI module; they now use the public ChatCompletions API. A retained
native-compaction runner scenario now uses the public OpenAI model factory.

`core-focused-adapted` passes 155 tests across seven files. `core-subsystem`
passes 762 with six existing skips across 16 further files, including the runner,
native resource lifetime, CE retirement/permissions/scratch, controls, history,
Shell and MCP App owners. The two new MCP refusal cases fail before the adapter
fix (`mcp-fence-red`) and pass in the subsystem run.

`client-subsystem` passes 158 tests across four files. The owning retained-message
read table now covers queued and automation revert IDs (both fail before the fix,
`client-revert-red`) and refusal of an absent boundary without resurrecting stale
history. These are deterministic source tests, not installed/browser proof.

Additional focused results:

| Receipt | Passing cases | Limits |
| --- | ---: | --- |
| `cli-focused` | 68 | Two installed-artifact opt-ins skipped; explicit approved fixture root used |
| `server-final-focused` | 29 | Authenticated controls/editor/delivery, synthetic migration/reopen and immediate neighbors |
| `tui-focused` | 27 | Selected controls, targeting, reconciliation and child projection |
| `app-focused` | 29 | Control state machine and background child projection; not mounted browser journeys |

The initial server run exposed one more removed AI import and two five-second
test deadlines. A diagnostic 30-second run passed. Temporary stage instrumentation
(`migration-stages`) showed the delay in historical database seeding, which replays
the real migration registry as durable SQLite transactions on the data volume;
the actual migration, reads, compaction and reopen completed normally. Only these
two integration cases now have a documented 30-second budget. No production
deadline, sleep, polling interval or database durability setting was weakened.
The temporary logging and ineffective keepalive experiment were removed.

`root-check` passes canonical `bun run check`: lint and all 40 workspace typecheck
tasks. Existing lint warnings remain, not a claim of zero repository diagnostics.
`gui-lint` passes `bun run lint:changed v2.5.1` with zero problems across all
24 changed GUI files. The large unrelated formatting diff in an inherited test
was removed; final focused directory/migration checks cover the resulting minimal
diff.

`client-generated-stability` and `protocol-generated-stability` pass their
canonical `check:generated` commands. `schema-contracts` passes 22 cases and
`protocol-contracts` passes its experimental-identifier case. `directory-final`
passes all 40 cases, `migration-final` passes both cases at their declared
budgets, and `core-types-final` passes after removing unrelated formatting.
The listed non-overlapping focused groups total 1,251 passing cases and eight
explicit skips; repeat/final confirmation runs are not added to that total.

This is source qualification only. The full upstream test suite,
mounted browser/PWA journeys, compiled/installed candidate, physical touch,
native ARM64 and real-provider/external-consumer qualification were not run for
2.5.1. No historical installed-runtime evidence is relabeled as current.

The original 2.4.5 checkout remains clean. The live service, user
credentials/history, parent gitlinks and deployment pins remain unchanged.
