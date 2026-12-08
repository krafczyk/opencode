# Bun history compatibility

This is source-level compatibility, not approval to open or migrate deployed data.
Database/channel selection remains a separate operational question. Qualification
uses explicit, synthetic database paths, clean HOME/XDG/service roots and Bun 1.4.4.
Node and workerd select a no-op V1 importer and cannot qualify the Bun behavior.

## Separate storage paths

| Source                                                       | Owner and behavior                                                                                                                                                                                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Legacy `session` / `message` / `part`                        | Native schema migrations prepare the store; the Bun V1 importer projects each Session transactionally. Managed App versions containing `-mkchad.` select the preservation behavior below.                                             |
| Recognized previous V2 `session` / `session_message` lineage | The existing `20260730195856_optional_session_title` journal marker selects native in-place upgrades. Missing retired `session_context_epoch` is permitted at that branch; V1-only history in that lineage is refused.                |
| Released 2.0.26 `session_v2` history                         | Native schema upgrades and history decoders retain canonical messages and instruction state, including pre-2.1 inline assistant content and compaction recent text. This is not a V1 transcript replay.                               |
| Auxiliary `opencode-next.db`                                 | The existing read-only auxiliary importer retains its column compatibility and current-target precedence. This change does not add a general adapter for arbitrary old schemas or promise translation of retired context-epoch state. |
| Current store                                                | Completed migration markers prevent reimport. Reopening uses native journaled schema checks and retains history, instruction state and subsequent events.                                                                             |

An absent retired epoch table is not permission to guess missing journal entries.
Legacy V1 transcripts have no current instruction baseline to copy; the normal
instruction owner establishes one when execution next needs it. Existing current
`instruction_state` and its blobs remain native-owned.

## Managed legacy preservation

- Keep ordered user/assistant history and captured inline attachments. Retain
  routed/subtask requests and incomplete compactions as recorded history, never as
  newly scheduled work. A completed compaction keeps its native recent text.
- Record original message/part identities and raw source payloads under
  `metadata.mkchadV1`. External attachment references remain descriptive history;
  migration neither reads files nor fetches URLs to obtain uncaptured bytes.
- Preserve representable message-level reverts and snapshots. An empty legacy
  `diff` means no changed-file patch and is omitted. Nonempty or null diffs,
  unknown fields, part-level boundaries and missing visible message boundaries
  refuse rather than silently discard revert state. The original source revert
  is checked even when an older target projection already exists.
- Translate ordered, equivalent permission rules (`bash` to `shell`, `task` to
  `subagent`). A retired `todowrite` denial stays under that literal action; it
  never becomes an edit/patch grant. Retired grants/asks and non-equivalent action
  mappings refuse. Scoped file rules retain the released corroborated-root and
  anchored-pattern requirements; patterns are never rebased.
- Malformed or unrepresentable required history refuses the Session transaction.
  Original legacy rows remain intact. Import does not reconstruct CE direct-user,
  tracking, serving or resource-settlement authority from transcript metadata.

Ordinary, non-managed Apps retain upstream's existing V1 filtering behavior.
No public HTTP/schema contract or generated client changes are needed.

## Failure and retry

The existing SQLite owner provides locking, connection lifetime and transactions.
The importer keeps native serialization, initial stale-event clearing and its
durable descending Session cursor. A Session projection, aggregate update,
sequence watermark and cursor commit together. Interruption before initial commit
or during a Session transaction rolls that transaction back; retry retains source
attachments and does not duplicate prompts. Previously committed Sessions remain
committed. Initial stale-event clearing is its own transaction and is not undone
by a later Session refusal.

After a refusal, the last valid projection for that Session is retained. Retrying
unchanged invalid input still refuses; correcting synthetic input permits retry.
A partial managed migration cannot attest original roots for scoped file rules
and therefore refuses those rules instead of guessing. A completed store is not
automatically repaired or reimported. These are existing preservation boundaries,
not a new policy or a general rollback/recovery tool for deployed databases.

## Evidence boundary

Focused Bun tests cover preservation/refusal, interruption/retry, native previous
V2 lineage, supported concurrent initialization and the directly affected SQLite
connection owner. Synthetic integration fixtures use the historical migration
cutoffs `20260622202450_simplify_session_input` and
`20261007190000_azure_cli_external_credential` from release `c0f406d553`.
They execute the current implementations of that registry prefix; they are not
copies of a user's database or byte-identical historical database images.

Authenticated generated-Client reads over a loopback HTTP listener observe both
fixture formats. Native compaction is then driven directly against the imported
history with an offline test model, and the resulting store is closed and reopened.
This proves source integration, not a real-provider or full runner journey.
Compiled/installed x64 or ARM64 migration, crash/power-loss recovery, deployed
database selection and physical-device qualification remain separate open gates.
