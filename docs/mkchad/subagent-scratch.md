# Native child scratch lifetime

Core owns this contract. U7 provides optional public Effect/Promise forwarding
through the [plugin host](plugin-host.md). Synthetic native-owner verification
and local isolated source-host consumer qualification do not qualify a compiled
installed distribution or establish a full-port claim.

Core's trusted `SubagentJob.Binding.child.scratch` accepts an absolute
`directory` string. It is not a model tool argument or metadata authority.
The consumer owns directory allocation and deletion. Native code does neither.
Public Effect/Promise child input types share this field. With the real native
tracking owner present, both APIs expose `trackSubagent`, `observeSubagent`,
`reconcileSubagent` and `retireSubagent`, with `subagentPermissions: true` and
`subagentScratch: true`. The optional hook owner separately exposes `projectText`.
Missing owners leave their methods/flags absent; types alone do not advertise
support. See the [forwarding and qualification contracts](plugin-host.md).

After native authorization and continuation-rule checks, the exact exclusive
child Scope acquires `TMPDIR`, `TMP` and `TEMP` before progress or prompt
admission. A new scratch child starts from its parent's effective environment;
continuations keep their own baseline. New ordinary native descendants inherit
only the temporary overlay, fenced by the inherited native resource generation.
This is not general child environment/placement forwarding (U9).

Local Shell creation reads `SessionEnvironment.getForExecution(sessionID)` in the
executing caller's Effect context. The inherited exact `NativeResources`
generation sees its overlay. Independent direct resumes remain admitted normally,
but their Shells see the unscoped temporary baseline, not an earlier attempt's
active or failed-closure overlay. This view preserves current unrelated values,
new explicit temporary values and explicit snapshot clearing; it never mutates the
shared snapshot, closes resources or releases a lease. Nested scratch restores
each explicitly defined new-child `environment.TMPDIR`, `TMP` or `TEMP` value
(including an empty string) before falling back to the unscoped ancestor baseline,
not its temporary directory. Continuations restore their own persistent overlay.
A persistent value equal to the child's scratch directory remains an alias and
reports `retained`, never a fabricated release.

`SessionEnvironment.get()` and `Session.environment` remain observational current
snapshots, including active/retained overlays. They are neither execution views
nor cleanup authority. Remote Shell environment selection is unchanged.

Scratch-enabled admission and drain resources close inside the child lifetime.
Restoration then requires successful exact descendant/background resource gates,
including actual Shell process/output finalizers, before successor ownership is
released for the tracked child. Independent descendant resumes do not join or
settle the previous generation. Terminal assistant output, cancellation acknowledgement, visible Shell
exit and notification acknowledgement are not closure. Failed closure retains
the overlay and blocks incompatible child dispatch; it cannot settle or retire
the exact attempt. Ordinary non-scratch admission keeps its native Job lifetime.

Restoration changes only still-owned temporary keys. Unrelated snapshot updates,
new explicit values and explicit snapshot clearing survive. Originally absent
keys are removed, not replaced with a full earlier Session snapshot. A temporary
path already present in the persistent baseline remains `retained`, never a
deletion receipt. Persistent environment replacement and `process.env` are not
changed by this opt-in contract.

Exact detached observations optionally include:

```ts
scratch: {
  directory: string
  environment: "unapplied" | "active" | "released" | "retained"
}
```

- `unapplied`: this reservation never acquired its overlay.
- `active`: its native Scope still owns the temporary keys.
- `released`: exact closure succeeded and restoration left no effective owned
  temporary key aliasing the directory.
- `retained`: closure failed/interrupted, or a restored persistent value still
  aliases the directory. Cleanup is not permitted by this fact.

Only **exact settled + released**, together with independent consumer directory
ownership, supports cleanup followed by native retirement. An `unapplied`
reservation additionally needs the consumer's own allocation/non-use proof.
Unknown, missing, retired, other-host or restarted references prove nothing.
Plugin unload cannot cancel consumed native ownership or invent release facts;
restart loses process-local tracking authority rather than recreating it from
history. Native permission, depth, reference, progress and serving owners remain
authoritative; physical-provider identity remains unverified.
