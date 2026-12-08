/** Process-local cooperative admission ordering, independent of execution and authorization. */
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

/** Native admission target. Explicit location/destination also reserves inbound placement before discovery/persistence. reloadOnly identifies independent-Form publication that conflicts only with an exact Location-reload fence; it grants no ownership or authorization. */
export type Target =
  | { readonly sessionID: Session.ID; readonly destination?: Location.Ref }
  | { readonly location: Location.Ref; readonly sessionID?: Session.ID; readonly reloadOnly?: boolean }
type Placement = {
  readonly sessionID?: Session.ID
  locations: readonly string[]
  readonly reloadOnly?: boolean
  readonly reload?: boolean
}
type Claim = Placement & { readonly done: Deferred.Deferred<void> }
type Fence = Claim & { readonly scope: "session" | "location" }
class Ownership extends Context.Service<
  Ownership,
  { readonly claims: readonly Claim[]; readonly fences: readonly Fence[] }
>()("@opencode/MkChadAdmission/Ownership") {}
const registries = new WeakMap<Database.Interface["db"], ReturnType<typeof create>>()

/** Capture only the current private admission context for a native owner's asynchronous admission handoff. The returned provider grants no new ownership: released claims stop bypassing fences. Never serialize or accept this value over HTTP. */
export const inherit = Effect.serviceOption(Ownership).pipe(
  Effect.map(
    (owned) =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Option.isSome(owned) ? effect.pipe(Effect.provideService(Ownership, owned.value)) : effect,
  ),
)

/** Share one registry per native database owner. Does not start work, acquire execution ownership or persist anything. */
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
  if ((a.reloadOnly && !b.reload) || (b.reloadOnly && !a.reload)) return false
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
      reloadOnly: "reloadOnly" in target ? target.reloadOnly : undefined,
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
    Effect.map((value) => (Option.isSome(value) ? value.value : { claims: [], fences: [] })),
  )

  /** Reserve a short native admission transition at fresh placement. Nested work of an earlier live claim may finish through a new fence. Failure/interruption releases the claim; never wrap execution completion waits. */
  const work = <A, E, R>(target: Target, effect: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const owned = yield* ownership
        const claim = yield* mutex.withPermit(
          Effect.gen(function* () {
            const located = yield* placement(target)
            const conflict = [...fences].find(
              (fence) =>
                overlaps(fence, located) &&
                !owned.fences.includes(fence) &&
                !owned.claims.some((claim) => claims.has(claim) && overlaps(claim, fence)),
            )
            if (conflict) return yield* new MkChadControls.InProgress({ scope: conflict.scope })
            const claim = { ...located, done: Deferred.makeUnsafe<void>() }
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
        const fence = yield* mutex.withPermit(
          Effect.gen(function* () {
            const located = yield* placement(target)
            const conflict = [...fences].find((fence) => overlaps(fence, located) && !owned.fences.includes(fence))
            if (conflict) return yield* new MkChadControls.InProgress({ scope: conflict.scope })
            const fence = { ...located, scope, reload, done: Deferred.makeUnsafe<void>() }
            fences.add(fence)
            return fence
          }),
        )
        const awaitClaims: Effect.Effect<void> = Effect.suspend(() => {
          const pending = [...claims].filter((claim) => overlaps(claim, fence))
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
                    (other) => other !== fence && !owned.fences.includes(other) && overlaps(other, latest),
                  )
                  if (conflict) return yield* new MkChadControls.InProgress({ scope: conflict.scope })
                  fence.locations = latest.locations
                }),
              ),
            ),
            Effect.andThen(effect),
            Effect.provideService(Ownership, { ...owned, fences: [...owned.fences, fence] }),
          ),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              fences.delete(fence)
              Deferred.doneUnsafe(fence.done, Effect.void)
            }),
          ),
        )
      }),
    )

  return {
    work,
    /** Fence one Session, drain earlier short claims within five seconds, then run the owning control. All exits restore admission; timeout/conflict fails InProgress. Does not interrupt/reset work itself. */
    withSession: <A, E, R>(sessionID: Session.ID, effect: Effect.Effect<A, E, R>) =>
      control({ sessionID }, "session", effect),
    /** Fence only the exact canonical Location, including resident Sessions and inbound placement. Other worktrees proceed. Same timeout/error/restoration contract as withSession. */
    withLocation: <A, E, R>(location: Location.Ref, effect: Effect.Effect<A, E, R>) =>
      control({ location }, "location", effect),
    /** Exact Location reload also fences independent global-Form registration. Other Session/directory controls retain their existing independent-Form policy. Same deadline/error/restoration contract as withLocation. */
    withLocationReload: <A, E, R>(location: Location.Ref, effect: Effect.Effect<A, E, R>) =>
      control({ location }, "location", effect, true),
    /** Short native independent-Form registration claim. Only an exact Location-reload fence conflicts; never includes the answer wait or changes Session/directory-control policy. */
    globalForm: <A, E, R>(location: Location.Ref, effect: Effect.Effect<A, E, R>) =>
      work({ location, reloadOnly: true }, effect),
    /** Wait for current conflicting fences, granting no claim/bypass. Completion owners release their resource gate before waiting, then retry ordinary admission on every race. */
    whenOpen: (target: Target) =>
      mutex
        .withPermit(
          placement(target).pipe(
            Effect.map((located) => [...fences].filter((fence) => overlaps(fence, located)).map((fence) => fence.done)),
          ),
        )
        .pipe(Effect.flatMap((pending) => Effect.forEach(pending, Deferred.await, { discard: true }))),
    /** Read privacy-safe local ownership without waiting, booting a Location or acquiring a lease. */
    observe: (sessionID: Session.ID, location: Location.Ref) =>
      Effect.sync(() => {
        const target = { sessionID, locations: [key(location)] }
        return {
          control: [...fences].find((fence) => overlaps(fence, target))?.scope ?? ("none" as const),
          claims: [...claims].filter((claim) => overlaps(claim, target)).length,
        }
      }),
  }
}
