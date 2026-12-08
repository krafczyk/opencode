# session/command

## POST /api/session/{sessionID}/command

Execute an authenticated user command callback. Most commands send a prompt, returning before the agent finishes. Optional request binds a bounded strict identity before callback execution; identical retries reuse its result without repeated side effects, conflicts/unknown retries return 409. Optional expectedPlacement checks fresh implicit-local project/directory before preparation and callback dispatch, and through direct prompt expansion; stale placement returns 409, omission follows the Session ID. Overlapping scoped controls return 400 InvalidRequestError with kind=control_in_progress. Expansion provenance requires the explicit one-use callback continuation; children and model-authored Code Mode router calls remain internal. Restart refuses retained identities.

Body:
- `name: string`
- `text: string` The command's arguments.
- `files?: PromptInput.FileAttachment[]`
- `agents?: Prompt.AgentAttachment[]`
- `skills?: PromptInput.SkillAttachment[]`
- `expectedPlacement?: Session.ExpectedPlacement`
- `delivery?: "steer" | "queue"` steer delivers before the agent's next model call, even mid-work. queue waits until the agent finishes its current work, then delivers one queued item at a time. Sending defaults to steer.
- `request?: { id: string; retry?: boolean }`

Returns: nothing

## Types

- `Prompt.AgentAttachment`: `{ name: string; mention?: Prompt.Mention }` An agent @-mentioned in the prompt, such as @explore, to suggest the model use it. Only the @name in text reaches the model; this records which agent it names and doesn't change the session's own agent.
- `Prompt.FileSource`: `{ type: "inline" } | { type: "uri"; uri: string }`
- `Prompt.Mention`: `{ start: number; end: number; text: string }`
- `PromptInput.FileAttachment`: `{ uri: string; source?: Prompt.FileSource; name?: string; description?: string; mention?: Prompt.Mention }`
- `PromptInput.SkillAttachment`: `{ id: string; mention?: Prompt.Mention }`
- `Session.ExpectedPlacement`: `{ projectID: string; directory: string }` Optional captured editor project/directory precondition, checked against fresh implicit-local Session placement before preparation and final admission/dispatch. Mismatch refuses with conflict; omission follows the Session ID and durable-ID retries retain first admission. Targeting only, not authentication or authorization.
