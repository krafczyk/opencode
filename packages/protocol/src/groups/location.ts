import { Location } from "@opencode/schema/location"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import { Session } from "@opencode/schema/session"
import { Context, Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, OpenApi } from "effect/http-api"
import { ServiceUnavailableError, SessionNotFoundError } from "../errors.js"

export const LocationQuery = Schema.Struct({
  location: Schema.optional(
    Schema.Struct({
      directory: Schema.optional(Schema.String).annotate({ description: "Absolute path of the directory." }),
    }),
  ).annotateKey({
    description:
      "Location to run the request in, sent as location[directory]. Omit to use the server's default location.",
  }),
}).annotate({ identifier: "LocationQuery" })

export const locationQueryOpenApi = OpenApi.annotations({
  transform: (operation) => {
    const parameters = operation.parameters
    if (!Array.isArray(parameters)) return operation
    return {
      ...operation,
      parameters: parameters.map((parameter) =>
        parameter?.name === "location" && parameter?.in === "query"
          ? { ...parameter, style: "deepObject", explode: true }
          : parameter,
      ),
    }
  },
})

// Middleware is applied per endpoint: neither reload may boot the caller's
// Location before its own selection/idle checks.
export const makeLocationGroup = <LocationId extends HttpApiMiddleware.AnyId, LocationService>(
  locationMiddleware: Context.Key<LocationId, LocationService>,
) =>
  HttpApiGroup.make("server.location")
    .add(
      HttpApiEndpoint.get("location.get", "/api/location", {
        query: LocationQuery,
        success: Location.PublicInfo,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "location.get",
            summary: "Get location",
            description: "Resolve the requested location or the server default location.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.post("location.reloadSelected", "/api/location/reload-selected", {
        query: LocationQuery,
        payload: Schema.Struct({ sessionID: Session.ID }),
        success: Schema.Struct({ data: MkChadControls.ReloadLocationResult }),
        error: SessionNotFoundError,
      })
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "location.reloadSelected",
            summary: "Guarded selected Location reload",
            description:
              "Derive the selected Session's durable exact Location and refuse stale request-selected context, resident work or unknown default/private owners before disposal. Join old native Scope closure and construct replacement graphs; asynchronous plugin loading stays lazy. Preserve history, baseline, placement, other Locations and the server. Confirmed completed/recovery_failed outcomes follow admission restoration. The released ten-second total observation deadline, including admission, or response loss is uncertain: never automatically retry; reconcile only the original exact target. The service retains admission/routing while cleanup or construction is unresolved. No prompt or provider request is created. Uses native authentication and request context, not object authorization. No durable operation receipt is supplied.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.post("location.reload", "/api/location/reload", {
        success: HttpApiSchema.NoContent,
        error: ServiceUnavailableError,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "location.reload",
          summary: "Reload configuration",
          description:
            "Shut down and rebuild every loaded location. Pending permissions and forms are cancelled; running sessions continue with fresh services at the next step boundary. Emits location.shutdown for client recovery and responds once all replacement builds settle.",
        }),
      ),
    )
    .annotateMerge(OpenApi.annotations({ title: "location" }))
