# session/inspect

## GET /api/session/{sessionID}/inspect

Read authoritative placement and privacy-safe aggregate counts/activity without transcript bodies, registration, execution or provider requests. Local activity is observational, not a mutation lease.

Returns: `{ data: MkChadControls.Inspection }`

## Types

- `MkChadControls.Control`: `{ activity: "idle" | "active" | "unknown"; control: "none" | "session" | "location"; claims: number; jobs: number; pendingInputs: { queue, steer }; pendingInteractions: { permission, form } }`
- `MkChadControls.Inspection`: `{ session: { id, location }; project: { id, primaryDirectory }; location: { classification, root }; directories: { directory, classification }[]; counts: { userPrompts, completedAssistantResponses }; control: MkChadControls.Control }`
