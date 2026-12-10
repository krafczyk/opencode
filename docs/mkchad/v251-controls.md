# Native TUI control adapters on OpenCode 2.5.1

The published `2.5.1-mkchad.1` executable does not expose the native
`Context.mkchad.captureSession` interface required by `opencode-project-reload`.
Its shared plugin-context factory omitted that interface, so the plugin loads
but refuses its five direct actions. Changing the plugin's version metadata
alone cannot repair that release.

## Restored host interface

The TUI plugin SDK again exports `MkchadReconciliation` and the optional
`Context.mkchad` property. The shared native plugin host supplies it through
`createMkchadReconciliation`, using the existing Client cache, selected Session,
generated API, Location routing and editor reconnection. It adds no alternate
cache, transport, control implementation or mutation replay.

`captureSession()` returns undefined outside an active selected Session.
Otherwise it captures that Session and client before inspection or dispatch.
Selection, API replacement, plugin deactivation, activation cleanup and host
disposal revoke the handle. A later activation of the same plugin ID cannot
revive an old capture.

`reconcile()` performs forced Session/history and authoritative Location reads.
It can refresh the original cache after an already-dispatched operation, but a
stale handle cannot route or publish feedback for a successor. Its completed,
stale or failed read result never establishes whether a lost mutation committed.
Stock or older hosts without this interface remain unsupported by the adapter.

## Qualification and adoption boundary

Focused regressions exercise the shared native plugin-context factory, active
Session capture, read-only reconciliation and revocation. The external adapter's
generated-Client and native-TUI fixtures must run against this fixed 2.5.1
source, not merely accept a `2.5.1` label while importing an older checkout.

The fix requires a newly built executable. Existing release tags, installed
packages and live services are not changed by source implementation or tests.
Keep published source/archive/binary pins coherent until a corrected release
is explicitly published and selected. A local candidate's installed smoke
evidence does not qualify the existing `.1` release or another architecture.

Source verification uses the existing isolated `v251/run.py` supervisor and
manifest-pinned Bun 1.4.4. The six new host regressions fail before the fix.
After restoration, the focused group passes 27 tests and its neighboring
keymap/native-resource/control/editor group passes 16. The full TUI suite passes
1,837 tests with two existing skips and zero failures. TUI `typecheck:tsc` and
canonical root `check` pass, including all 40 workspace typechecks; existing
unrelated lint warnings remain. These receipts are under
`runs/reload251-host-*` in the v251 task directory.
