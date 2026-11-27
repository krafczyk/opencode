/** Global native Session API. Controlled user entries add host-local submission ownership;
 * optional captured placement fences targeting, never authentication/authorization.
 * Ordinary internal calls never confer direct origin.
 */
export * as Session from "./session.js"
export * from "./session/schema.js"

import { Effect, Layer, Schema, Context, Stream } from "effect"
import { LLMClient } from "@opencode/ai"
import { ListAnchor } from "@opencode/schema/session"
import { and, desc, eq } from "drizzle-orm"
import { Project } from "./project.js"
import { Model } from "@opencode/schema/model"
import { Location } from "./location.js"
import type { FileSystem } from "./filesystem.js"
import { SessionMessage } from "./session/message.js"
import { PromptInput } from "@opencode/schema/prompt-input"
import { Bus } from "./bus.js"
import { Instance } from "./instance/service.js"
import { Database } from "./database/database.js"
import { SessionProjector } from "./session/projector.js"
import { SessionMessageTable } from "./session/sql.js"
import { SessionSchema } from "./session/schema.js"
import { RelativePath } from "./schema.js"
import { Agent } from "@opencode/schema/agent"
import type { Permission } from "@opencode/schema/permission"
import { App } from "./app.js"
import { Slug } from "./util/slug.js"
import path from "path"
import { SessionRunner } from "./session/runner/index.js"
import { SessionStore } from "./session/store.js"
import { SessionExecution } from "./session/execution.js"
import {
  AttachmentError,
  BusyError,
  CompactionConflictError,
  ForkEmptyError,
  InboxConflictError,
  MessageDecodeError,
  MessageNotFoundError,
  NotFoundError,
  PromptConflictError,
  SkillNotFoundError,
  SyntheticConflictError,
} from "./session/error.js"
import { Node } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { SessionEvent } from "./session/event.js"
import { SessionInbox } from "./session/inbox.js"
import { InstructionState } from "./session/instruction-state.js"
import { SessionGenerate } from "./session/generate.js"
import { SessionCommand } from "./session/command.js"
import {
  SessionMove,
  DestinationNotFoundError,
  DestinationNotDirectoryError,
  DestinationUnavailableError,
} from "./session/move.js"
import { SessionModelTransport } from "./session/model-transport.js"
import { llmClient } from "./effect/app-node-platform.js"
import { Snapshot } from "./snapshot.js"
import { Session } from "./session/session.js"
import { MkChadAdmission } from "./session/mkchad-admission.js"
import type { MkChadControls } from "@opencode/schema/mkchad-controls"
import { SessionDiff, TurnRangeError } from "./session/diff.js"
import { LocationServiceMap } from "./location-service-map.js"
import { FSUtil } from "@opencode/util/fs-util"
import type { EventLog } from "@opencode/schema/event-log"
import type { FileDiff } from "@opencode/schema/file-diff"
import { Job } from "./job.js"
import type { Command } from "./command.js"
import { SessionEnvironment } from "./session/environment.js"
import { InstructionEntry } from "./session/instruction-entry.js"
import { SessionSubmission } from "./session/submission.js"
import type { DeliverySnapshot } from "@opencode/plugin/effect/mkchad"
import type { ExpectedPlacement } from "@opencode/schema/session"

// get project -> project.locations
//
// get all sessions
//

// - by project
//   - by subpath
// - by workspace (home is special)

export { ListAnchor }

export const ListInput = SessionStore.ListInput
export type ListInput = SessionStore.ListInput

type CreateBaseInput = {
  id?: SessionSchema.ID
  title?: string
  agent?: Agent.ID
  model?: Model.Ref
  metadata?: SessionSchema.Metadata
  permissions?: Permission.Ruleset
}
type CreateInput = CreateBaseInput &
  (
    | { location: Location.Ref; parentID?: never; childLocation?: never }
    | { parentID: SessionSchema.ID; location?: never; childLocation?: Location.Ref }
  )

type CompactInput = Parameters<Session.Handle["compact"]>[0] & { sessionID: SessionSchema.ID }

type ForkInput = {
  sessionID: SessionSchema.ID
  before?: SessionMessage.ID
}

export {
  AttachmentError,
  BusyError,
  CompactionConflictError,
  InboxConflictError,
  MessageDecodeError,
  MessageNotFoundError,
  NotFoundError,
  PromptConflictError,
  SkillNotFoundError,
  SyntheticConflictError,
}
type InboxItemRef = { readonly sessionID: SessionSchema.ID; readonly inboxID: SessionMessage.ID }

export { DestinationNotFoundError, DestinationNotDirectoryError, DestinationUnavailableError }
export { TurnRangeError }

export interface Interface {
  /** Host-only native admission boundary for tool dispatch registration. Reserves fresh Session/optional destination placement until the supplied short Effect registers durable or locally visible work; never wrap completion waits. InProgress refuses before effects; other results/errors pass through. No ownership value is accepted from request payloads. */
  readonly withAdmission: <A, E, R>(
    target: MkChadAdmission.Target,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | MkChadControls.InProgress, R>
  /** Host-only interruptible wait for conflicting controls at fresh native placement. Grants no admission; native completion observers hand off their resource gate before waiting, then retry ordinary synthetic admission on every InProgress race. No execution or persistence occurs. */
  readonly whenAdmissionOpen: (target: MkChadAdmission.Target) => Effect.Effect<void>
  /**
   * Host-controlled authenticated user-submission entry. Same native input and
   * result as prompt, with server-owned origin; children remain internal. Optional
   * request identity binds the original payload before reconciliation; conflicts,
   * unknown retries and lost/restarted ownership fail with SubmissionConflict.
   * Every submission captures the Session epoch before preparation and refuses a
   * removed/recreated owner at final admission, even without request identity.
   * JSON origin/generation fields never establish authority. May admit and wake.
   */
  readonly userPrompt: Interface["prompt"]
  /** Host-controlled command entry with opt-in strict identity and one-use expansion fenced to the exact Session epoch, optional expectedPlacement and callback lifetime, including after preparation. Shares command's MkChad preparation/callback claim. Native callback errors propagate; identical retries never rerun callbacks. */
  readonly userCommand: Interface["command"]
  /** Read detached latest ordered native batch and retained direct-bearing batch/cursor for an existing Session. Their generations are distinct; fails NotFoundError, never wakes or reconstructs authority. */
  readonly delivery: (sessionID: SessionSchema.ID) => Effect.Effect<DeliverySnapshot, NotFoundError>
  readonly list: (input?: ListInput) => Effect.Effect<{
    readonly data: SessionSchema.Info[]
  }>
  /** Create/adopt a native Session. Parent children inherit placement, metadata and permissions unless explicitly overridden by this host input; optional host-only childLocation selects placement at creation without waking or moving work. Project/subpath honor committed exact-Location markerless bindings, with native resolution otherwise. Ordinary location remains exclusive with parentID. Projection shares admission ordering with deletion; observer notification runs interruptibly outside the lock/claim. Returns projected Info; missing parent fails NotFoundError, and a conflicting MkChad fence fails InProgress before destination persistence or creation. childLocation is not a wire field. */
  readonly create: (input: CreateInput) => Effect.Effect<SessionSchema.Info, NotFoundError | MkChadControls.InProgress>
  /** Fork projected history through the latest message or before input.before into a new Session at the source placement. Adopts the parent's newest instruction values and snapshots its explicit-control retirement cutoff, capped to the copied prefix on projection without rewriting visible history. Returns projected Info; missing/empty history retains native errors, and a MkChad fence refuses InProgress before publication. Database/projection defects propagate. */
  readonly fork: (
    input: ForkInput,
  ) => Effect.Effect<
    SessionSchema.Info,
    NotFoundError | MessageNotFoundError | ForkEmptyError | MkChadControls.InProgress
  >
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<SessionSchema.Info, NotFoundError>
  /**
   * Read or replace an existing session's complete process-local environment
   * snapshot. `variables` is a string map; omission reads without mutation.
   * Returns the snapshot or undefined for native host-environment inheritance.
   * Fails with NotFoundError for an unknown session. No wakeup or durable write.
   */
  readonly environment: (input: {
    readonly sessionID: SessionSchema.ID
    readonly variables?: SessionEnvironment.Variables
  }) => Effect.Effect<SessionEnvironment.Variables | undefined, NotFoundError>
  readonly view: (input: { sessionID: SessionSchema.ID; idle: number }) => Effect.Effect<void, NotFoundError>
  /** Interrupt/await native execution, remove children and commit deletion. Submission authority/cached replies invalidate in the serialized deletion boundary before interruptible observers run outside the lock/claim. Unknown Session fails NotFoundError; a MkChad fence refuses InProgress before interruption/deletion. Interruption before deletion preserves ownership. */
  readonly remove: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | MkChadControls.InProgress>
  readonly messages: (
    input: SessionStore.MessagesInput,
  ) => Effect.Effect<SessionMessage.Info[], NotFoundError | MessageDecodeError>
  readonly message: (input: {
    sessionID: SessionSchema.ID
    messageID: SessionMessage.ID
  }) => Effect.Effect<SessionMessage.Info | undefined>
  readonly context: (
    sessionID: SessionSchema.ID,
  ) => Effect.Effect<SessionMessage.Info[], NotFoundError | MessageDecodeError>
  /** Structured diffs of the files changed by a turn or range of turns; see `SessionDiff.turn`. */
  readonly diff: (input: {
    readonly sessionID: SessionSchema.ID
    readonly from?: SessionMessage.ID
    readonly to?: SessionMessage.ID
    readonly context?: number
  }) => Effect.Effect<
    readonly FileDiff.Info[],
    NotFoundError | MessageNotFoundError | TurnRangeError | Snapshot.Error | FileSystem.DirectoryNotFoundError
  >
  /**
   * Durable admitted session work not yet visible in projected history,
   * ordered by admission. Includes unpromoted user and synthetic inputs and
   * unhandled compaction barriers.
   */
  readonly inbox: (sessionID: SessionSchema.ID) => Effect.Effect<SessionInbox.Info[], NotFoundError>
  readonly cancelInbox: (input: InboxItemRef) => Effect.Effect<void, NotFoundError | InboxConflictError>
  readonly steerInbox: (input: InboxItemRef) => Effect.Effect<void, NotFoundError | InboxConflictError>
  readonly queueInbox: (input: InboxItemRef) => Effect.Effect<void, NotFoundError | InboxConflictError>
  /**
   * Durable, ordered session log read. Replays durable session bus after
   * the exclusive `after` cursor, emits a `Synced` marker at the captured
   * replay watermark, then continues live when `follow` is set.
   * The marker's seq may exceed the last emitted event because other durable
   * bus share the aggregate's sequence space.
   */
  readonly log: (input: {
    sessionID: SessionSchema.ID
    after?: number
    follow?: boolean
  }) => Stream.Stream<SessionEvent.DurableEvent | EventLog.Synced, NotFoundError>
  readonly switchAgent: (input: { sessionID: SessionSchema.ID; agent: Agent.ID }) => Effect.Effect<void, NotFoundError>
  readonly switchModel: (input: { sessionID: SessionSchema.ID; model: Model.Ref }) => Effect.Effect<void, NotFoundError>
  readonly rename: (input: { sessionID: SessionSchema.ID; title: string }) => Effect.Effect<void, NotFoundError>
  readonly setMetadata: (input: {
    sessionID: SessionSchema.ID
    metadata: SessionSchema.Metadata
  }) => Effect.Effect<void, NotFoundError>
  readonly setPermissions: (input: {
    sessionID: SessionSchema.ID
    permissions: Permission.Ruleset
  }) => Effect.Effect<void, NotFoundError>
  readonly move: SessionMove.Interface["move"]
  /**
   * Admit internal native user input. Unowned matching IDs retain native first
   * admission wins; optional request identity enables strict equivalence before
   * reconciliation and fails with SubmissionConflict on conflict/unknown retry.
   * Returns native admitted User, may wake unless resume=false, never grants direct
   * provenance. Owned message IDs refuse unowned reuse after cancellation and
   * reservations acquired during preparation, before reconciliation/revert/admission.
   * Removed/recreated Session epochs fail with SubmissionConflict after preparation,
   * independently of optional strict identity; same-epoch first admission wins.
   * Optional expectedPlacement compares captured project/directory with fresh
   * implicit-local placement before preparation and final serialized admission;
   * mismatch fails SubmissionConflict without admitting or waking. It supplies
   * targeting only. Omission preserves native and strict retry behavior.
   */
  readonly prompt: (
    input: Parameters<Session.Handle["prompt"]>[0] & {
      sessionID: SessionSchema.ID
      request?: SessionSubmission.Request
    },
  ) => ReturnType<Session.Handle["prompt"]>
  /** Generates text from current Session context without admitting input or mutating history. */
  readonly generate: (input: {
    sessionID: SessionSchema.ID
    prompt: string
  }) => Effect.Effect<string, NotFoundError | SessionGenerate.Error>
  /** Execute an internal native command. Optional identity is strict but confers no direct-input authority.
   * expectedPlacement fences initial callback admission after activation and native
   * one-use expansion after preparation; mismatch fails SubmissionConflict (or the
   * native Command.ExecutionError when raised inside a callback). Omission follows
   * the Session as usual; native authorization and callback ownership are unchanged.
   * MkChad admission reserves activation, template interpolation and the callback
   * through native input/local-work registration, releasing on every callback exit.
   * A conflicting control refuses InProgress before preparation; earlier callbacks
   * drain before control entry. This returns after the callback, not provider completion;
   * native wait/resume completion remains a separate operation outside this claim.
   */
  readonly command: (input: {
    sessionID: SessionSchema.ID
    command: string
    text: string
    files?: PromptInput.Prompt["files"]
    agents?: PromptInput.Prompt["agents"]
    skills?: PromptInput.Prompt["skills"]
    delivery?: SessionInbox.Delivery
    request?: SessionSubmission.Request
    expectedPlacement?: ExpectedPlacement
  }) => Effect.Effect<
    void,
    | NotFoundError
    | Command.NotFoundError
    | Command.ExecutionError
    | FileSystem.DirectoryNotFoundError
    | SessionSubmission.Conflict
    | MkChadControls.InProgress
  >
  /** Start a native server-owned shell and join its result. expectedPlacement, when
   * supplied, checks fresh placement before setup and at native create admission
   * after hooks, failing SubmissionConflict before launch. A disconnected/bounded
   * caller does not cancel admitted shell execution or completion recording.
   */
  readonly shell: (
    input: Parameters<Session.Handle["shell"]>[0] & { sessionID: SessionSchema.ID },
  ) => ReturnType<Session.Handle["shell"]>
  readonly skill: (
    input: Parameters<Session.Handle["skill"]>[0] & { sessionID: SessionSchema.ID },
  ) => ReturnType<Session.Handle["skill"]>
  readonly compact: (
    input: CompactInput,
  ) => Effect.Effect<SessionInbox.Compaction, NotFoundError | CompactionConflictError | MkChadControls.InProgress>
  readonly wait: (id: SessionSchema.ID) => Effect.Effect<void, NotFoundError>
  readonly active: Effect.Effect<ReadonlySet<SessionSchema.ID>>
  readonly background: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | MkChadControls.InProgress>
  readonly resume: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | SessionRunner.RunError>
  readonly interrupt: (sessionID: SessionSchema.ID, options?: { readonly resume?: boolean }) => Effect.Effect<boolean>
  /** Admit native synthetic context. Optional expectedPlacement checks fresh
   * project/directory under admission serialization; mismatch is SyntheticConflictError.
   * Omission preserves native behavior. May wake unless resume=false; grants no direct origin.
   */
  readonly synthetic: (
    input: Parameters<Session.Handle["synthetic"]>[0] & { sessionID: SessionSchema.ID },
  ) => ReturnType<Session.Handle["synthetic"]>
  readonly revert: {
    readonly stage: (input: {
      sessionID: SessionSchema.ID
      messageID: SessionMessage.ID
      files?: boolean
    }) => Effect.Effect<
      SessionSchema.Revert,
      NotFoundError | MessageNotFoundError | BusyError | Snapshot.Error | FileSystem.DirectoryNotFoundError
    >
    readonly clear: (
      sessionID: SessionSchema.ID,
    ) => Effect.Effect<void, NotFoundError | BusyError | Snapshot.Error | FileSystem.DirectoryNotFoundError>
    readonly commit: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | BusyError>
  }
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Session") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const app = yield* App.Metadata
    const database = yield* Database.Service
    const db = database.db
    const bus = yield* Bus.Service
    const resolveLocation = yield* Location.resolver
    const execution = yield* SessionExecution.Service
    const llm = yield* LLMClient.Service
    const transport = yield* SessionModelTransport.Service
    const store = yield* SessionStore.Service
    const instances = yield* Instance.Service
    const moves = yield* SessionMove.Service
    const jobs = yield* Job.Service
    const environments = yield* SessionEnvironment.Service
    const locations = yield* LocationServiceMap.Service
    const sessions = yield* Session.make()
    const submissions = SessionSubmission.make(db)
    const controls = MkChadAdmission.make(db)
    const prompt = (input: Parameters<Interface["prompt"]>[0], entry: "server" | "internal") => {
      const { request, ...payload } = structuredClone(input)
      const original = structuredClone({ ...payload, delivery: payload.delivery ?? "steer" })
      return submissions.run(
        request,
        original,
        entry,
        "prompt",
        sessions.forSession(payload.sessionID).prompt(payload, {
          origin: entry === "server" ? "direct" : "internal",
          original,
          requestID: request?.id,
          strict: !!request,
        }),
      )
    }
    const command = (input: Parameters<Interface["command"]>[0], entry: "server" | "internal") => {
      const { request, ...payload } = structuredClone(input)
      const original = structuredClone({ ...payload, delivery: payload.delivery ?? "steer" })
      return submissions.run(
        request,
        original,
        entry,
        "command",
        controls.work(
          { sessionID: payload.sessionID },
          Effect.gen(function* () {
            const { session, epoch } = yield* SessionInbox.serialized(
              payload.sessionID,
              Effect.gen(function* () {
                const session = yield* result.get(payload.sessionID)
                yield* SessionSubmission.checkPlacement(session, payload.expectedPlacement)
                return { session, epoch: submissions.read(payload.sessionID).epoch }
              }),
            )
            let active = true
            let used = false
            const submission: Command.Invocation["submission"] =
              entry === "server" && !session.parentID
                ? {
                    prompt: (expanded) =>
                      Effect.suspend(() => {
                        if (
                          !active ||
                          used ||
                          !submissions.available(request?.id) ||
                          epoch !== submissions.read(payload.sessionID).epoch ||
                          expanded.sessionID !== payload.sessionID ||
                          (expanded.delivery ?? payload.delivery ?? "steer") !== (payload.delivery ?? "steer")
                        )
                          return SessionSubmission.conflict()
                        used = true
                        return sessions
                          .forSession(payload.sessionID)
                          .prompt(
                            { ...expanded, delivery: payload.delivery, expectedPlacement: payload.expectedPlacement },
                            {
                              origin: "direct",
                              original,
                              requestID: request?.id,
                              strict: !!request,
                              epoch,
                              active: () => active,
                            },
                          )
                          .pipe(Effect.asVoid)
                      }),
                  }
                : undefined
            const validate = SessionInbox.serialized(
              payload.sessionID,
              result.get(payload.sessionID).pipe(
                Effect.tap((session) => SessionSubmission.checkPlacement(session, payload.expectedPlacement)),
                Effect.asVoid,
              ),
            )
            return yield* SessionCommand.execute({
              ...payload,
              session,
              submission,
              validate: payload.expectedPlacement ? validate : undefined,
            }).pipe(
              Effect.provideService(Instance.Service, instances),
              Effect.ensuring(
                Effect.sync(() => {
                  active = false
                }),
              ),
            )
          }),
        ),
      )
    }
    const isDurableSessionEvent = Schema.is(SessionEvent.Durable)

    const result = Service.of({
      withAdmission: controls.work,
      whenAdmissionOpen: controls.whenOpen,
      userPrompt: (input) => prompt(input, "server"),
      userCommand: (input) => command(input, "server"),
      delivery: (sessionID) =>
        SessionInbox.serialized(
          sessionID,
          sessions
            .forSession(sessionID)
            .get()
            .pipe(Effect.map(() => submissions.read(sessionID))),
        ),
      create: Effect.fn("Session.create")(function* (input) {
        const sessionID = input.id ?? SessionSchema.ID.create()
        const recorded = yield* store.get(sessionID)
        if (recorded) return recorded
        const parent = input.parentID ? yield* store.get(input.parentID) : undefined
        if (input.parentID && parent === undefined) return yield* new NotFoundError({ sessionID: input.parentID })
        const location = input.childLocation ?? parent?.location ?? input.location
        if (location === undefined)
          return yield* Effect.die(new Error("Session.create requires either location or an existing parentID"))
        let notification = Effect.void
        const create = Effect.gen(function* () {
          const project = yield* resolveLocation(location)
          const created = yield* SessionInbox.serialized(
            sessionID,
            Effect.gen(function* () {
              const current = yield* store.get(sessionID)
              if (current) return current
              const projected = yield* bus
                .publish(
                  SessionEvent.Created,
                  {
                    sessionID,
                    slug: Slug.create(),
                    version: app.version,
                    projectID: project.id,
                    parentID: input.parentID,
                    location,
                    subpath: RelativePath.make(
                      path.relative(project.directory, location.directory).replaceAll("\\", "/"),
                    ),
                    title: input.title,
                    agent: input.agent,
                    // Children inherit metadata and permissions the way they inherit
                    // location, so host policies that read them treat the family uniformly.
                    metadata: input.metadata ?? parent?.metadata,
                    permissions: input.permissions ?? parent?.permissions,
                    model: input.model
                      ? {
                          id: Model.ID.make(input.model.id),
                          providerID: input.model.providerID,
                          variant: input.model.variant,
                        }
                      : undefined,
                  },
                  {
                    location,
                    deferNotification: (effect) => {
                      notification = effect
                    },
                  },
                )
                .pipe(
                  Effect.as({ type: "created" } as const),
                  Effect.catchDefect((defect) => {
                    if (!(defect instanceof SessionProjector.SessionAlreadyProjected)) {
                      return Effect.die(defect)
                    }
                    // Concurrent creation lost the projection race. The existing Session identity wins.
                    return store
                      .get(sessionID)
                      .pipe(
                        Effect.flatMap((session) =>
                          session ? Effect.succeed({ type: "existing", session } as const) : Effect.die(defect),
                        ),
                      )
                  }),
                )
              if (projected.type === "existing") return projected.session
              // TODO: Restore recorded sessions onto replacement synchronized workspaces in a future API slice.
              return yield* result.get(sessionID).pipe(Effect.orDie)
            }).pipe(Effect.uninterruptible),
          )
          return created
        })
        const created = yield* controls.work(
          { sessionID, location },
          parent ? controls.work({ sessionID: parent.id }, create) : create,
        )
        yield* notification
        return created
      }),
      fork: Effect.fn("Session.fork")(function* (input) {
        return yield* controls.work(
          { sessionID: input.sessionID },
          Effect.gen(function* () {
            const parent = yield* result.get(input.sessionID)
            const boundary = yield* db
              .select({ id: SessionMessageTable.id })
              .from(SessionMessageTable)
              .where(
                and(
                  eq(SessionMessageTable.session_id, input.sessionID),
                  input.before ? eq(SessionMessageTable.id, input.before) : undefined,
                ),
              )
              .orderBy(desc(SessionMessageTable.seq))
              .limit(1)
              .get()
              .pipe(Effect.orDie)
            if (!boundary && input.before)
              return yield* new MessageNotFoundError({
                sessionID: input.sessionID,
                messageID: input.before,
              })
            if (!boundary) return yield* new ForkEmptyError({ sessionID: input.sessionID })
            const sessionID = SessionSchema.ID.create()
            const inherited = yield* db
              .transaction(() =>
                Effect.all({
                  instructions: InstructionState.current(db, parent.id),
                  instructionEntries: InstructionEntry.snapshot(db, parent.id),
                  instructionControlCutoff: InstructionState.controlCutoff(db, parent.id).pipe(
                    Effect.map((cutoff) => (cutoff > 0 ? cutoff : undefined)),
                  ),
                }),
              )
              .pipe(Effect.orDie)
            // The fork adopts the parent's newest instruction values rather than the
            // values in effect at the boundary; copied history may contain frozen
            // instruction-update text the initial baseline already reflects.
            yield* bus.publish(SessionEvent.Forked, {
              sessionID,
              parentID: parent.id,
              boundary: { type: input.before ? "before" : "through", messageID: boundary.id },
              ...inherited,
            })
            return yield* result.get(sessionID).pipe(Effect.orDie)
          }),
        )
      }),
      get: (sessionID) => sessions.forSession(sessionID).get(),
      environment: Effect.fn("Session.environment")(function* (input) {
        yield* result.get(input.sessionID)
        if (input.variables !== undefined) yield* environments.set(input.sessionID, input.variables)
        return yield* environments.get(input.sessionID)
      }),
      view: (input) => sessions.forSession(input.sessionID).view(input),
      remove: Effect.fn("Session.remove")(function* (sessionID) {
        let notification = Effect.void
        yield* controls.work(
          { sessionID },
          Effect.gen(function* () {
            yield* result.get(sessionID)
            yield* execution.interrupt(sessionID)
            yield* execution.awaitIdle(sessionID)
            yield* transport.close(sessionID)
            const children = yield* result.list({ parentID: sessionID })
            yield* Effect.forEach(children.data, (child) => result.remove(child.id), { concurrency: 1, discard: true })
            yield* environments.clear(sessionID)
            yield* SessionInbox.serialized(
              sessionID,
              Effect.gen(function* () {
                yield* bus.publish(
                  SessionEvent.Deleted,
                  { sessionID },
                  {
                    deferNotification: (effect) => {
                      notification = effect
                    },
                  },
                )
                submissions.removed(sessionID)
                yield* bus.remove(sessionID)
              }).pipe(Effect.uninterruptible),
            )
          }),
        )
        yield* notification
      }),
      list: Effect.fn("Session.list")(function* (input) {
        return { data: yield* store.list(input) }
      }),
      messages: Effect.fn("Session.messages")(function* (input) {
        yield* result.get(input.sessionID)
        return yield* store.messages(input)
      }),
      message: (input) => sessions.forSession(input.sessionID).message(input.messageID),
      context: Effect.fn("Session.context")(function* (sessionID) {
        yield* result.get(sessionID)
        return yield* store.context(sessionID)
      }),
      diff: Effect.fn("Session.diff")(function* (input) {
        const session = yield* result.get(input.sessionID)
        const active = yield* execution.isActive(input.sessionID)
        return yield* SessionDiff.turn(db, locations, {
          session,
          active,
          from: input.from,
          to: input.to,
          context: input.context,
        })
      }),
      inbox: (sessionID) => sessions.forSession(sessionID).inbox(),
      cancelInbox: (input) => sessions.forSession(input.sessionID).cancelInbox(input.inboxID),
      steerInbox: (input) => sessions.forSession(input.sessionID).steerInbox(input.inboxID),
      queueInbox: (input) => sessions.forSession(input.sessionID).queueInbox(input.inboxID),
      log: (input) =>
        Stream.unwrap(
          result
            .get(input.sessionID)
            .pipe(Effect.as(bus.log({ aggregateID: input.sessionID, after: input.after, follow: input.follow }))),
        ).pipe(
          Stream.filter(
            (item): item is SessionEvent.DurableEvent | EventLog.Synced =>
              Bus.isSynced(item) || isDurableSessionEvent(item),
          ),
        ),
      prompt: (input) => prompt(input, "internal"),
      generate: Effect.fn("Session.generate")(function* (input) {
        const session = yield* result.get(input.sessionID)
        return yield* SessionGenerate.generate({ session, prompt: input.prompt }).pipe(
          Effect.provideService(Instance.Service, instances),
          Effect.provideService(Database.Service, database),
          Effect.provideService(LLMClient.Service, llm),
        )
      }),
      command: (input) => command(input, "internal"),
      shell: (input) => sessions.forSession(input.sessionID).shell(input),
      skill: (input) => sessions.forSession(input.sessionID).skill(input),
      switchAgent: (input) => sessions.forSession(input.sessionID).switchAgent(input),
      switchModel: (input) => sessions.forSession(input.sessionID).switchModel(input),
      rename: (input) => sessions.forSession(input.sessionID).rename(input),
      setMetadata: (input) => sessions.forSession(input.sessionID).setMetadata(input),
      setPermissions: (input) => sessions.forSession(input.sessionID).setPermissions(input),
      move: moves.move,
      compact: (input) => sessions.forSession(input.sessionID).compact(input),
      wait: (sessionID) => sessions.forSession(sessionID).wait(),
      active: execution.active,
      background: Effect.fn("Session.background")(function* (sessionID) {
        yield* result.get(sessionID)
        const backgrounded = yield* jobs.backgroundAll({ sessionID })
        if (backgrounded.length === 0) return
        yield* result
          .synthetic({
            sessionID,
            text: [
              "User requested that active blocking work be moved to the background.",
              "",
              "Backgrounded work:",
              ...backgrounded.map((job) => `- ${job.type}: ${job.title && job.title.length > 0 ? job.title : job.id}`),
              "",
              "The backgrounded work is still unfinished. Move on to other work if you can. If there is nothing else useful to do, finish your response. Do not wait, sleep, poll, or report the backgrounded work as complete until a later completion notification is added to the conversation.",
            ].join("\n"),
          })
          .pipe(Effect.catchTag("Session.SyntheticConflictError", Effect.die))
      }),
      resume: (sessionID) => sessions.forSession(sessionID).resume(),
      synthetic: (input) => sessions.forSession(input.sessionID).synthetic(input),
      interrupt: (sessionID, options) => sessions.forSession(sessionID).interrupt(options),
      revert: {
        stage: (input) => sessions.forSession(input.sessionID).revert.stage(input),
        clear: (sessionID) => sessions.forSession(sessionID).revert.clear(),
        commit: (sessionID) => sessions.forSession(sessionID).revert.commit(),
      },
    })

    return result
  }),
)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer,
  deps: [
    Job.node,
    SessionEnvironment.node,
    Database.node,
    Bus.node,
    Project.node,
    SessionExecution.node,
    SessionModelTransport.node,
    llmClient,
    SessionStore.node,
    Instance.node,
    SessionInbox.node,
    SessionMove.node,
    SessionProjector.node,
    LocationServiceMap.node,
    FSUtil.node,
    App.node,
  ],
})
