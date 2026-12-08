# location

## GET /api/location

Resolve the requested location or the server default location.

Returns: `Location.PublicInfo`

## POST /api/location/reload-selected

Derive the selected Session's durable exact Location and refuse stale request-selected context, resident work or unknown default/private owners before disposal. Join old native Scope closure and construct replacement graphs; asynchronous plugin loading stays lazy. Preserve history, baseline, placement, other Locations and the server. Confirmed completed/recovery_failed outcomes follow admission restoration. The released ten-second total observation deadline, including admission, or response loss is uncertain: never automatically retry; reconcile only the original exact target. The service retains admission/routing while cleanup or construction is unresolved. No prompt or provider request is created. Uses native authentication and request context, not object authorization. No durable operation receipt is supplied.

Body:
- `sessionID: string`

Returns: `{ data: MkChadControls.ReloadLocationResult }`

## POST /api/location/reload

Shut down and rebuild every loaded location. Pending permissions and forms are cancelled; running sessions continue with fresh services at the next step boundary. Emits location.shutdown for client recovery and responds once all replacement builds settle.

Returns: nothing

## Types

- `Location.PublicInfo`: `{ directory: string; project: { id, directory, canonical } }`
- `MkChadControls.ReloadLocationResult`: `{ type: "completed" } | { type: "refused"; reason: "stale_context" | "blocked" | "control_in_progress" } | { type: "recovery_failed" } | { type: "uncertain" }`
