# Exact-target editor relay

The Server relays an operation to **one registered active UI surface**. It does
not select the first/latest tab by directory, edit a draft itself, submit a prompt,
execute a native command, or start provider work. TUI mounting/execution integration
is a separate port unit; this contract alone does not make a TUI consume actions.

## Identity and lifetime

All operations require the existing native server authentication and a Location
query (`location[directory]`). Client, tab, generation, launch and invocation IDs
are correlation, **not authorization**. Use no credentials in them.

Register `{ registration: { clientID, tabID, generation, sessionID, launchID? } }`.
IDs are nonempty strings of at most 128 characters; generation is a positive safe
integer. The Session must exist in the selected local Location/project. The server
returns `ready` with a complete `target`: server-issued `id`, `clientID`, `tabID`,
`generation`, `sessionID`, native `location.directory` and `projectID`. Capture and
send that entire value for later operations; do not rebuild it from current state.

There is one active surface per client. A replacement needs a never-reused tab ID
and a strictly increasing generation, and invalidates its predecessor and pending
work. A launch ID remains bound to its original client. On unmount, close the exact
target. Successful claims renew its five-second lease; after disconnect, a missed
lease invalidates it. Native Session placement is rechecked on register, resolve,
action and claim. A moved/deleted Session cannot redirect an old target elsewhere.

Resolve with **either** `{ targetID }` (explicit selected registration) or
`{ launchID }` (owning launcher correlation). Both selectors refuse. No selector
returns `target-required`, even with only one eligible surface. Missing/foreign
selection also returns `target-required`; an invalidated registration returns
`stale`. Bound startup polling yourself. Never resolve a replacement to retry
uncertain work.

## Operations

The released classification is retained: all are POST at
`/api/mkchad/editor/<operation>`, OpenAPI `mkchadEditor.<operation>`, available as
`client.mkchadEditor.<operation>` in generated Promise and Effect clients.

| Operation  | JSON input                    | Result / effect                                                             |
| ---------- | ----------------------------- | --------------------------------------------------------------------------- |
| `register` | `{ registration }`            | `ready` plus target, or `refused`; allocates a lease only                      |
| `resolve`  | `{ targetID? , launchID? }`    | `ready` plus target, `target-required`, `stale`, or `refused`; observational    |
| `action`   | `{ id, target, action, ttlMs }` | Reserves one exact invocation; `accepted` is not UI completion                 |
| `claim`    | `{ target }`                  | `{ state: "ready" \| "stale", actions }`; at most one action; renews live lease |
| `ack`      | `{ id, target, state }`        | Settles only an exact claimed invocation with a completion state              |
| `status`   | `{ id, target }`               | Observes retained outcome without dispatching work                           |
| `close`    | `{ target }`                  | Idempotent exact invalidation; never closes a Session/service                 |

The closed action set is:

- `{ type: "append", text }`: 1–65536 characters, edit only, **never submits**.
- `{ type: "submit" }`: explicit native composer submission.
- `{ type: "command", command }`: explicitly selected reachable native keymap
  command, including permission/form/review UI commands. Its effects belong to
  that native command, which may submit if deliberately selected.
- `{ type: "selection", sessionID }`: navigate to a canonical Session in the
  same Location/project; cross-placement selection refuses.

The consuming UI must refuse append/submit without an editable mounted composer,
check its actual target at the action boundary, and honor the remaining deadline.
Claimed actions carry `expiresAt` in server Unix milliseconds. The relay does not
implement these UI actions and has no direct-prompt fallback.

## Outcomes, failures and recovery

`accepted` means queued; `executing` means claimed. `completed` means UI-operation
completion/native admission, **not provider completion**. `acknowledged` means
native command dispatch only, not asynchronous command completion. Acknowledgment
also accepts `refused`, `stale`, `expired`, or `uncertain`.

An invocation ID binds once to its complete target/action/TTL. An identical repeat
observes its retained outcome without queueing again; conflicting reuse refuses.
Claims never redeliver, including after response loss. An empty claim does not
prove completion. Use the exact receipt with `status` after a lost response.
Wrong/unknown receipts and restart-lost history return `uncertain`. Do not blindly
resend mutations or switch targets. A late acknowledgment cannot overwrite a
settled or uncertain result.

TTL is 1–5000 ms from admission. Expired unclaimed actions become `expired`;
expired claimed actions become `uncertain`. Closing/replacing/disconnecting makes
queued work `stale` and unfinished claimed work `uncertain`. Outcomes/registration
fences are process-local, non-durable and not evicted for reuse: limits are 128
live / 1024 lifetime targets, 4096 retained invocations, and 16 outstanding actions
per target. Capacity refuses rather than evicting receipts. Terminal/claimed
records discard draft payloads while retaining correlation and a digest.

Malformed bodies/unknown action kinds fail through native schema validation
(HTTP 400); missing/invalid authentication uses native HTTP 401; unavailable
Locations use native Location errors. Decoded placement/ownership/capacity
refusals use the typed states above, not a new authentication policy. No operation
changes other tabs, Session history or persistent user data. This is isolated
source-contract coverage, not compiled/installed or full-port qualification.
