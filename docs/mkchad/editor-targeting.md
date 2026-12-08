# Exact-target editor relay

The Server relays an operation to **one registered active UI surface**. It does
not select the first/latest tab by directory, edit a draft itself, submit a prompt,
execute a native command, or start provider work. An explicitly paired TUI consumes
the relay through its actual mounted native surface; the Server remains relay-only.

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

| Operation  | JSON input                      | Result / effect                                                                 |
| ---------- | ------------------------------- | ------------------------------------------------------------------------------- |
| `register` | `{ registration }`              | `ready` plus target, or `refused`; allocates a lease only                       |
| `resolve`  | `{ targetID? , launchID? }`     | `ready` plus target, `target-required`, `stale`, or `refused`; observational    |
| `action`   | `{ id, target, action, ttlMs }` | Reserves one exact invocation; `accepted` is not UI completion                  |
| `claim`    | `{ target }`                    | `{ state: "ready" \| "stale", actions }`; at most one action; renews live lease |
| `ack`      | `{ id, target, state }`         | Settles only an exact claimed invocation with a completion state                |
| `status`   | `{ id, target }`                | Observes retained outcome without dispatching work                              |
| `close`    | `{ target }`                    | Idempotent exact invalidation; never closes a Session/service                   |

The closed action set is:

- `{ type: "append", text }`: 1–65536 characters, edit only, **never submits**.
- `{ type: "submit" }`: explicit native composer submission.
- `{ type: "command", command }`: explicitly selected reachable native keymap
  command, including permission/form/review UI commands. Its effects belong to
  that native command, which may submit if deliberately selected.
- `{ type: "selection", sessionID }`: navigate to a canonical Session in the
  same Location/project; cross-placement selection refuses.

The consuming TUI refuses append/submit without an editable mounted composer,
check its actual target at the action boundary, and honor the remaining deadline.
Claimed actions carry `expiresAt` in server Unix milliseconds. The relay does not
implement these UI actions and has no direct-prompt fallback.

## Pairing the native TUI

Start with `opencode --server <explicit-url> --session <existing-id>
--editor-launch <owning-launch-id>` (one command line). The launch ID must satisfy
the correlation schema. Missing explicit server/Session targeting, or a Session
that does not exist, fails rather than starting an implicit service or creating a
Session for pairing. Normal, unpaired TUI launches do not register editor targets.

The active keyed Session UI owns registration, not the process's first tab. A
Session switch, placement change, composer remount, permission/Form replacement
or disposal revokes the captured target immediately and rotates tab/generation.
Replacement registration follows the predecessor's bounded execution/ack/close
tail. Permission and Form surfaces accept only reachable native commands, never
composer append/submit. Selection freshly loads and checks the destination's
native placement before navigation. Append does not move a project or Session.

Submission uses the real composer, preserving native attachments, model/agent
selection, request identity and queue/steer delivery. Editor submission waits for
native admission, not provider completion; native commands acknowledge dispatch
only. Delayed selection/admission rechecks the mounted target and deadline. Lost
register/claim/ack responses stop that generation, display recovery guidance, and
never replay mutation. Already admitted work is not cancelled by UI disposal.

### Native input placement precondition

Prompt, command, synthetic and Shell inputs accept optional
`expectedPlacement: { projectID, directory }`, where `projectID` is the captured
Project ID and `directory` is the captured absolute Location directory. The native
owner checks fresh **implicit-local** Session placement before preparation and
again at final admission/dispatch: prompt after attachment/hooks, command after
activation before its callback (and through direct prompt expansion), Shell after
its hooks immediately before process dispatch. Synthetic admission has one serialized
boundary. A different project/directory or explicit workspace refuses with HTTP 409
before admitting new input or dispatching work. This is targeting, not authorization.

Editor-origin composer submissions carry the captured relay target's placement
through prompt, command, editor-context synthetic and Shell calls. Local target
and deadline checks alone cannot detect a server move whose event is delayed.
Omitting the precondition preserves normal Session-ID-following behavior. Replaying
an already-admitted user/synthetic durable ID retains its first admission, including
after delivery or a move; optional strict request identities retain their existing
exact-payload replay/conflict contract. Rejection never automatically resends work.

## Trusted child placement

Host-selected `SubagentChild.directory`, `environment`, `files`, `agents` and
`resolveReferences` are trusted binding inputs, never model arguments or metadata.
Directory selection validates an existing local directory and uses native parent
external-directory approval. Relative references resolve there, not at a prior
Location or inherited parent cwd. Explicit attachments keep native missing-file,
URI, size and normalization failures; unknown mentions remain literal. A missing
explicit file may leave the native empty failed child, but admits no input.

A continuation must already match the selected directory before agent/model or
environment mutation, progress or admission. New-child environment overlays merge
the parent snapshot; continuation overlays merge its own snapshot, using defined
ambient values only when the selected snapshot is absent. Maps are independent:
neither parent nor `process.env` is replaced. Exact scratch temporary-key leases
and their execution view/restoration remain separately owned by native resources.
No directory allocation/deletion or new cleanup authority is introduced.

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
