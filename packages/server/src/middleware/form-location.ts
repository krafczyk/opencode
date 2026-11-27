import { Instance } from "@opencode/core/instance/service"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Session } from "@opencode/core/session"
import { Database } from "@opencode/core/database/database"
import { MkChadAdmission } from "@opencode/core/session/mkchad-admission"
import { LocationNotFoundError, InvalidRequestError, SessionNotFoundError } from "@opencode/protocol/errors"
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest } from "effect/http"
import { HttpApiMiddleware } from "effect/http-api"
import { locationErrors, requestRef, sessionInfo, type LocationServices } from "../location"
import { controlInProgress } from "../handlers/mkchad-admission-error"

/**
 * Select the native Form owner. Session form creation claims fresh placement through
 * registration and maps active MkChad fences to HTTP 400. Global creation claims
 * only against U35 reload fences before graph selection, preserving its escape
 * hatch for other controls. Reads/settlement retain native routing.
 */
export class FormLocationMiddleware extends HttpApiMiddleware.Service<
  FormLocationMiddleware,
  { provides: LocationServices }
>()("@opencode/HttpApiFormLocation", {
  error: [InvalidRequestError, SessionNotFoundError, LocationNotFoundError],
}) {}

/** Build Session form routing from native services; placement and Form failures keep their existing HTTP mappings. */
export const formLocationLayer = Layer.effect(
  FormLocationMiddleware,
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const instances = yield* Instance.Service
    const locations = yield* LocationServiceMap.Service
    const admission = MkChadAdmission.make((yield* Database.Service).db)

    return FormLocationMiddleware.of((effect) =>
      Effect.gen(function* () {
        const route = yield* HttpRouter.RouteContext
        if (route.params.sessionID === "global") {
          // Temporary MCP elicitation escape hatch. This is still Location-scoped; it only bypasses
          // the session row lookup because some MCP elicitations cannot currently be attributed to
          // a real session. Keep this undocumented and remove once elicitations carry session ownership.
          const request = yield* HttpServerRequest.HttpServerRequest
          const ref = requestRef(request)
          const located = effect.pipe(Effect.provide(locations.get(ref)), locationErrors)
          if (request.method !== "POST" || route.params.formID !== undefined) return yield* located
          return yield* admission
            .globalForm(ref, located)
            .pipe(Effect.catchTag("MkChadControls.InProgress", controlInProgress))
        }

        const located = Effect.gen(function* () {
          const session = yield* sessionInfo(sessions, route.params.sessionID)
          return yield* effect.pipe(instances.provide(session), locationErrors)
        })
        const request = yield* HttpServerRequest.HttpServerRequest
        if (request.method !== "POST" || route.params.formID !== undefined) return yield* located

        const sessionID = yield* Schema.decodeUnknownEffect(Session.ID)(route.params.sessionID).pipe(
          Effect.mapError(() => new InvalidRequestError({ message: "Invalid session ID", field: "sessionID" })),
        )
        return yield* sessions
          .withAdmission({ sessionID }, located)
          .pipe(Effect.catchTag("MkChadControls.InProgress", controlInProgress))
      }),
    )
  }),
)
