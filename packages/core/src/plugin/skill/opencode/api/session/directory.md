# session/directory

## POST /api/session/{sessionID}/directory

Under Session and source/destination admission fences, verify expectedSource and existing same-project destination, then atomically register its root, change placement and reset only the selected instruction baseline. No worktrees, Projects, prompts or provider requests are created; native queued move is separate. Returns authoritative Session in completed/noop, refused or precommit_failed after admission restoration. Missing Session is not-found. Native authentication and permissions remain unchanged. Notification/response loss is uncertain: read the original exact Session, never automatically retry mutation. No durable operation receipt or deduplication is supplied.

Body:
- `expectedSource: string`
- `destination: string`

Returns: `{ data: MkChadControls.ChangeDirectoryResult }`

## Types

- `MkChadControls.ChangeDirectoryResult`: `{ type: "completed"; session: Session.Info } | { type: "noop"; session: Session.Info } | { type: "refused"; reason: "stale_source" | "blocked" | "missing_directory" | "not_directory" | "not_git" | "origin_missing" | "origin_mismatch" } | { type: "precommit_failed" }`
- `Session.Info`: `{ id, parentID, fork, projectID, agent, model, cost, tokens, outcome, time, title, location, subpath, metadata, permissions, revert }`
