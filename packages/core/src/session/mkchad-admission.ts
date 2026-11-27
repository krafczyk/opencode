/** Process-local MkChad fences and short admission claims, independent of execution services. */
export * as MkChadAdmission from "./mkchad-admission.js"

import { Context, Deferred, Effect, Option, Semaphore } from "effect"
import { eq } from "drizzle-orm"
import { MkChadControls } from "@opencode/schema/mkchad-controls"
import type { Location } from "@opencode/schema/location"
import type { Session } from "@opencode/schema/session"
import { AbsolutePath } from "@opencode/schema/schema"
import type { Database } from "../database/database.js"
import { LocationServiceMap } from "../location-service-map.js"
import { SessionTable } from "./sql.js"

/** A native admission target; destination additionally reserves inbound placement before discovery/persistence. */
export type Target =
  | { readonly sessionID: Session.ID; readonly destination?: Location.Ref }
  | { readonly location: Location.Ref; readonly sessionID?: Session.ID }
type Placement = { readonly sessionID?: Session.ID; readonly locations: readonly string[] }
type Claim = Placement & { readonly done: Deferred.Deferred<void>; readonly globalForm: boolean }
type Fence = Placement & {
  readonly scope: "session" | "location"
  readonly done: Deferred.Deferred<void>
  readonly reload: boolean
}
class Ownership extends Context.Service<
  Ownership,
  { readonly claims: readonly Claim[]; readonly fences: readonly Fence[] }
>()("@opencode/MkChadAdmission/Ownership") {}
const registries = new WeakMap<Database.Interface["db"], ReturnType<typeof create>>()

/** Return the shared registry for this native database owner. No work, execution, or persistence starts here. */
export function make(db: Database.Interface["db"]) {
  const existing = registries.get(db)
  if (existing) return existing
  const registry = create(db)
  registries.set(db, registry)
  return registry
}

function key(location: Location.Ref) {
  const canonical = LocationServiceMap.canonical(location)
  return JSON.stringify([canonical.workspaceID ?? null, canonical.directory])
}

function overlaps(a: Placement, b: Placement) {
  if (a.sessionID !== undefined && b.sessionID !== undefined) return a.sessionID === b.sessionID
  return a.locations.some((location) => b.locations.includes(location))
}

function create(db: Database.Interface["db"]) {
  const mutex = Semaphore.makeUnsafe(1)
  const claims = new Set<Claim>()
  const fences = new Set<Fence>()
  const placement = Effect.fnUntraced(function* (target: Target) {
    const row = target.sessionID
      ? yield* db
          .select({ directory: SessionTable.directory, workspaceID: SessionTable.workspace_id })
          .from(SessionTable)
          .where(eq(SessionTable.id, target.sessionID))
          .get()
          .pipe(Effect.orDie)
      : undefined
    return {
      sessionID: target.sessionID,
      locations: [
        ...(row
          ? [key({ directory: AbsolutePath.make(row.directory), workspaceID: row.workspaceID ?? undefined })]
          : []),
        ...("location" in target ? [key(target.location)] : []),
        ...("destination" in target && target.destination ? [key(target.destination)] : []),
      ],
    }
  })
  const ownership = Effect.serviceOption(Ownership).pipe(
    Effect.map((value) => (value._tag === "Some" ? value.value : { claims: [], fences: [] })),
  )
  const refused = (target: Placement, owned: Effect.Success<typeof ownership>, globalForm = false) => {
    const fence = [...fences].find(
      (fence) =>
        overlaps(fence, target) &&
        (!globalForm || fence.reload) &&
        !owned.fences.includes(fence) &&
        !owned.claims.some((claim) => claims.has(claim) && overlaps(claim, fence)),
    )
    return fence ? Effect.fail(new MkChadControls.InProgress({ scope: fence.scope })) : Effect.void
  }

  /** Run a native admission transition after reserving its fresh durable placement. Errors/interruption release the claim; nested owners can finish through a newly closed fence. Never wrap execution completion waits. */
  const work = <A, E, R>(
    target: Target,
    effect: Effect.Effect<A, E, R>,
    globalForm = false,
  ): Effect.Effect<A, E | MkChadControls.InProgress, R> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const owned = yield* ownership
        const claim = yield* mutex.withPermit(
          Effect.gen(function* () {
            const located = yield* placement(target)
            yield* refused(located, owned, globalForm)
            const claim = { ...located, globalForm, done: Deferred.makeUnsafe<void>() }
            claims.add(claim)
            return claim
          }),
        )
        return yield* restore(
          effect.pipe(Effect.provideService(Ownership, { ...owned, claims: [...owned.claims, claim] })),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              claims.delete(claim)
              Deferred.doneUnsafe(claim.done, Effect.void)
            }),
          ),
        )
      }),
    )

  const control = <A, E, R>(target: Target, scope: Fence["scope"], effect: Effect.Effect<A, E, R>, reload = false) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const owned = yield* ownership
        const acquired = yield* mutex.withPermit(
          Effect.gen(function* () {
            const located = yield* placement(target)
            const conflict = [...fences].find((fence) => overlaps(fence, located) && !owned.fences.includes(fence))
            if (conflict) return yield* new MkChadControls.InProgress({ scope: conflict.scope })
            const fence = { ...located, scope, reload, done: Deferred.makeUnsafe<void>() }
            fences.add(fence)
            return { fence }
          }),
        )
        const awaitClaims: Effect.Effect<void> = Effect.suspend(() => {
          const pending = [...claims].filter(
            (claim) => overlaps(claim, acquired.fence) && (!claim.globalForm || acquired.fence.reload),
          )
          return pending.length === 0
            ? Effect.void
            : Effect.forEach(pending, (claim) => Deferred.await(claim.done), { discard: true }).pipe(
                Effect.andThen(awaitClaims),
              )
        })
        return yield* restore(
          awaitClaims.pipe(
            Effect.timeoutOption("5 seconds"),
            Effect.flatMap((result) =>
              Option.isNone(result) ? Effect.fail(new MkChadControls.InProgress({ scope })) : Effect.void,
            ),
            Effect.andThen(
              mutex.withPermit(
                Effect.gen(function* () {
                  const latest = yield* placement(target)
                  const conflict = [...fences].find(
                    (fence) => fence !== acquired.fence && !owned.fences.includes(fence) && overlaps(fence, latest),
                  )
                  if (conflict) return yield* new MkChadControls.InProgress({ scope: conflict.scope })
                  acquired.fence.locations = latest.locations
                }),
              ),
            ),
            Effect.andThen(effect),
            Effect.provideService(Ownership, { ...owned, fences: [...owned.fences, acquired.fence] }),
          ),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              fences.delete(acquired.fence)
              Deferred.doneUnsafe(acquired.fence.done, Effect.void)
            }),
          ),
        )
      }),
    )

  return {
    work: <A, E, R>(target: Target, effect: Effect.Effect<A, E, R>) => work(target, effect),
    /** Register a native global Form under its exact Location. Only U35 reload fences drain/refuse this claim; ordinary Session/Location controls preserve the native global-Form escape hatch. Results/errors/interruption release the claim. No graph, Form or provider work starts here. */
    globalForm: <A, E, R>(location: Location.Ref, effect: Effect.Effect<A, E, R>) => work({ location }, effect, true),
    /** Wait interruptibly for conflicting controls at the target's fresh placement to release. Grants no claim or bypass: callers must retry ordinary admission and handle another InProgress race. Completion owners must hand off their current resource gate before waiting, so a draining control never waits for its own release. */
    whenOpen: (target: Target) =>
      mutex
        .withPermit(
          Effect.gen(function* () {
            const located = yield* placement(target)
            return [...fences].filter((fence) => overlaps(fence, located)).map((fence) => fence.done)
          }),
        )
        .pipe(Effect.flatMap((pending) => Effect.forEach(pending, Deferred.await, { discard: true }))),
    /** Fence one session even while execution is active; await preceding short claims for at most five seconds, then run the control. Timeout refuses InProgress; all exits restore admission. Does not interrupt or reset anything itself. */
    withSession: <A, E, R>(sessionID: Session.ID, effect: Effect.Effect<A, E, R>) =>
      control({ sessionID }, "session", effect),
    /** Fence only this exact Location, resident sessions and inbound placement; another worktree of the same Project proceeds. Always restore on exit. */
    withLocation: <A, E, R>(location: Location.Ref, effect: Effect.Effect<A, E, R>) =>
      control({ location }, "location", effect),
    /** U35 exact-Location ownership, additionally ordering native global-Form registration before inspection/disposal. Other admission and synchronous restoration match withLocation; earlier U19/U20/U21 controls retain their global-Form behavior. */
    withLocationReload: <A, E, R>(location: Location.Ref, effect: Effect.Effect<A, E, R>) =>
      control({ location }, "location", effect, true),
    /** Observe ordinary Session claims/control without waiting, waking, or acquiring a lease. Reload-only global-Form claims are excluded; U35 explicitly drains them and counts whole-Location Forms. */
    observe: (sessionID: Session.ID, location: Location.Ref) =>
      Effect.sync(() => {
        const target = { sessionID, locations: [key(location)] }
        return {
          control: [...fences].find((fence) => overlaps(fence, target))?.scope ?? ("none" as const),
          claims: [...claims].filter((claim) => !claim.globalForm && overlaps(claim, target)).length,
        }
      }),
  }
}
