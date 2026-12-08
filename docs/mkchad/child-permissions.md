# Trusted native child permissions

Core tracking accepts `SubagentJob.Binding.child.permissions` as an ordered native
`Permission.Ruleset`: `{ action: string, resource: string, effect: "allow" | "deny" | "ask" }`.
The trusted consumer derives these rules; model tool arguments and arbitrary
metadata cannot supply them. The tracking boundary validates and detaches the
rules, rejecting malformed and unsupported fields rather than dropping them.

- Omission preserves native parent Session-rule inheritance and continuation.
- `[]` supplies no Session rules for a new child, leaving its native agent rules
  effective. It is not the same snapshot as absent rules.
- Explicit rules replace the new child's inherited Session rules without changing
  the parent. Native ordered last-match behavior remains unchanged.
- Explicit continuation rules must structurally match the existing child's rules,
  including array order (not object property insertion order). Known mismatch fails
  with `Tool.Error` before dispatch. The leaf rechecks a fresh record after
  acquiring child ownership; either comparison precedes model/agent/environment
  changes, progress and input admission. A later refusal retains native failed-Job
  cleanup semantics.

The native leaf still authorizes the parent `subagent` action when registered as
an alias such as `ce_task`, checks agent/depth and owns child execution. Child
resource authorization, including `external_directory`, remains native. No subset
policy, blanket parent authorization or scratch ownership is introduced.

Both `@opencode/plugin/effect/mkchad` and `@opencode/plugin/promise/mkchad` export
the shared `SubagentChild` input type and canonical `Permission` contract. These
types alone do **not** advertise a plugin-host capability. U7 implements optional
Effect/Promise `trackSubagent`, `observeSubagent`, `reconcileSubagent` and
`retireSubagent` forwarding, with `subagentPermissions: true` and
`subagentScratch: true` when the real native tracking owner is present. The optional
hook owner separately exposes `projectText`; missing owners leave their methods
and flags absent. The normal native result, background handle and
failure/interruption behavior are retained.

See the [plugin host contracts](plugin-host.md) for forwarding and qualification
boundaries. Local isolated source-host consumer qualification is not compiled
installed-distribution qualification or a full-port claim.
