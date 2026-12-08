/** Process-local per-key busy-period owner, coalesced wakeups and exclusive UUID resource lifetime. No durable or clustered ownership is inferred. */
export * as SessionRunCoordinator from "./run-coordinator.js"

import { withoutParentSpan } from "@opencode/util/observability/tracing"
import { Deferred, Effect, Exit, Fiber, FiberSet, Scope } from "effect"
import type { Promotable } from "./inbox.js"
import { randomUUID } from "node:crypto"
import { NativeResources } from "./native-resources.js"

/** Exact busy-period handle. Completion preserves the native Exit; resources observes the actual resource-scope closure, failing with its native Cause when closure fails. Only success proves closure; neither read starts successors. */
export interface Owned<E> {
  readonly generation: string
  readonly completion: Effect.Effect<void, E>
  readonly resources: Effect.Effect<void>
  /** Accept interruption only if this exact execution is still owned. Never interrupts a same-key successor. */
  readonly interrupt: Effect.Effect<boolean>
  /** Interrupt this exact execution as host shutdown, preserving the native implicit shutdown reason. Never interrupts a successor; resource closure is still independently observed. */
  readonly shutdown: Effect.Effect<boolean>
}

/** Serializes execution for each key while allowing different keys to run concurrently. */
export interface Coordinator<Key, E, Reason = never> {
  /** Snapshots keys with an execution owned by this coordinator. */
  readonly active: Effect.Effect<ReadonlySet<Key>>
  /** Snapshots keys genuinely draining: owned and not stopping. Settlement windows are excluded. */
  readonly draining: Effect.Effect<ReadonlySet<Key>>
  /** Checks ownership for one key, including cleanup and terminal settlement. */
  readonly isActive: (key: Key) => Effect.Effect<boolean>
  /**
   * Starts an execution while idle, or joins the active execution and returns its exit.
   * `continued` starts it inside an interrupted turn instead of at fresh work.
   * An inherited native attempt joins a stopping execution's exact Exit without
   * starting a successor; stopped attempts are interrupted before work.
   * Optional register reserves only the new synchronous start and may fail with
   * AdmissionError before effects. Waiting for completion never holds that reservation.
   */
  readonly run: <AdmissionError = never>(
    key: Key,
    options?: { readonly continued?: boolean },
    register?: <A>(transition: Effect.Effect<A>) => Effect.Effect<A, AdmissionError>,
  ) => Effect.Effect<void, E | AdmissionError>
  /** Start an exclusive busy period or refuse active ownership with undefined. The caller's drain decorator runs under its own resource Scope. */
  readonly startOwned: (
    key: Key,
    decorate?: (drain: Effect.Effect<void, E, Scope.Scope>, generation: string) => Effect.Effect<void, E, Scope.Scope>,
  ) => Effect.Effect<Owned<E> | undefined>
  /** Rings the doorbell: an idle key starts an execution; an active one drains again before settling. Inherited native attempt ownership follows notification-triggered descendants. Failed/interrupted attempts cannot automatically wake continuations; ordinary/new external wakes retain native semantics. */
  readonly wake: (key: Key, scope?: Promotable) => Effect.Effect<void>
  /**
   * Stops the active execution and clears its doorbell. No-op when idle. Resolves once the
   * interruption is accepted, not when cleanup settles: the execution fiber finishes its
   * finalizers and settled hook on its own time. Returns whether an active execution was
   * interrupted.
   */
  readonly interrupt: (key: Key, reason?: Reason) => Effect.Effect<boolean>
  /** Why the key's execution is being stopped, once `interrupt` stopped it; undefined for teardown or when running. */
  readonly interruption: (key: Key) => Reason | undefined
  /** Resolves once no execution is active for the key. Returns immediately when already idle and never starts work. */
  readonly awaitIdle: (key: Key) => Effect.Effect<void>
  /** Join exact drain resource/lifecycle gates under an external admission fence. Failed closure remains observable after idle; unlike awaitIdle it cannot turn failed resource cleanup into success. Does not interrupt or start work. */
  readonly awaitResources: (key: Key) => Effect.Effect<void>
}

/**
 * One execution is a busy period for one key: one fiber that drains from the first wake
 * until the key would stay idle. `pendingWake` is the doorbell: work recorded during the
 * execution rings it with the scope that work needs, and the execution loop drains again
 * instead of ending. The doorbell closes the gap between a drain's last eligibility check
 * and the idle transition, since those cannot be one atomic step. `done` resolves joiners
 * with this execution's exit.
 */
type Execution<E, Reason> = {
  readonly generation: string
  readonly resources: Deferred.Deferred<void>
  readonly done: Deferred.Deferred<void, E>
  readonly nativeOwner?: NativeResources.Owner
  owner?: Fiber.Fiber<void>
  scope: Promotable
  pendingWake?: Promotable
  pendingOwner?: NativeResources.Owner
  stopping: boolean
  interruptionReason?: Reason
}

/**
 * ```text
 *              wake | run
 *      idle ──────────────▶ execution (one fiber)
 *                             drain ⟲ doorbell rung mid-drain
 *                             │ exit (settled hook runs)
 *      doorbell quiet ◀───────┴───────▶ doorbell rung
 *      idle, waiters get exit          successor execution,
 *                                      waiters get this exit
 * ```
 * `options` supplies the native drain/lifecycle callbacks and optional explicit
 * owned-interruption reason. Returns a process-local coordinator requiring the
 * owner's Scope. Each busy period gets a UUID and its own resource Scope; finalizer
 * closure precedes lifecycle settlement and waiter release. Drain failures retain
 * their Exit; failed resource closure fails the resource-completion gate rather
 * than granting settlement or stranding an observer indefinitely. The tracked root
 * waits its native resource gates before checking the doorbell; inherited descendant
 * execution/resource gates are retained by that same attempt without another executor.
 * Inherited ownership covers lifecycle hooks and report delivery too, so notifications
 * from a stopped attempt cannot restart its root; external admissions stay independent.
 * Different keys run concurrently; same-key work is serialized/coalesced. No
 * durable ownership or process-restart receipt is created.
 */
export const make = <Key, E, Reason = never>(options: {
  /** Reason attached to explicit exact-handle cancellation; Scope shutdown still retains its ordinary implicit reason. */
  readonly ownedInterruptionReason?: Reason
  readonly drain: (
    key: Key,
    force: boolean,
    scope: Promotable,
    continued: boolean,
  ) => Effect.Effect<void, E, Scope.Scope>
  /** Runs once when a process-local busy period begins, before its first drain. */
  readonly started?: (key: Key) => Effect.Effect<void>
  /**
   * Runs in the execution fiber for every exit, including interruption, after the final
   * drain and before the execution settles (waiters resolve after it completes).
   */
  readonly settled?: (key: Key, exit: Exit.Exit<void, E>, reason?: Reason) => Effect.Effect<void>
}): Effect.Effect<Coordinator<Key, E, Reason>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const executions = new Map<Key, Execution<E, Reason>>()
    const unclosed = new Map<Key, Set<Execution<E, Reason>>>()
    const fork = yield* FiberSet.makeRuntime<never, void, never>().pipe(withoutParentSpan)

    const loop = (
      key: Key,
      execution: Execution<E, Reason>,
      force: boolean,
      continued: boolean,
    ): Effect.Effect<void, E, Scope.Scope> =>
      Effect.suspend(() => options.drain(key, force, execution.scope, continued)).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const owner = yield* Effect.serviceOption(NativeResources.Service)
            if (owner._tag === "Some" && owner.value.generation === execution.generation) yield* owner.value.await
          }),
        ),
        Effect.andThen(
          Effect.suspend(() => {
            if (execution.stopping || execution.pendingWake === undefined) return Effect.void
            execution.scope = execution.pendingWake
            execution.pendingWake = undefined
            execution.pendingOwner = undefined
            // Trampoline so drains that complete synchronously cannot grow the stack.
            return Effect.yieldNow.pipe(Effect.andThen(loop(key, execution, false, false)))
          }),
        ),
      )

    const start = (
      key: Key,
      force: boolean,
      scope: Promotable,
      decorate?: Parameters<Coordinator<Key, E, Reason>["startOwned"]>[1],
      nativeOwner?: NativeResources.Owner,
      continued = false,
    ) => {
      const execution: Execution<E, Reason> = {
        generation: randomUUID(),
        resources: Deferred.makeUnsafe<void>(),
        done: Deferred.makeUnsafe<void, E>(),
        scope,
        stopping: false,
        nativeOwner,
      }
      if (nativeOwner)
        nativeOwner.retain(
          Deferred.await(execution.resources).pipe(
            Effect.andThen(Deferred.await(execution.done).pipe(Effect.ignoreCause)),
          ),
        )
      executions.set(key, execution)
      const retained = unclosed.get(key) ?? new Set<Execution<E, Reason>>()
      retained.add(execution)
      unclosed.set(key, retained)
      // The leading yield lets `owner` be assigned before the drain can settle, and keeps
      // failing self-waking executions from growing the stack across successor starts.
      // Drains start one tick after wake; callers observe progress through events or run.
      let resources: Scope.Closeable | undefined
      const lifecycle = Effect.yieldNow.pipe(
        Effect.andThen(Effect.uninterruptible(options.started?.(key) ?? Effect.void)),
        Effect.andThen(
          Effect.gen(function* () {
            const resourceScope = yield* Scope.make()
            resources = resourceScope
            const drain = loop(key, execution, force, continued)
            const owned = decorate ? decorate(drain, execution.generation) : drain
            yield* owned.pipe(Effect.provideService(Scope.Scope, resourceScope))
          }),
        ),
        Effect.onExit((exit) =>
          // Cancellation can beat the initial yield, before any drain resources exist.
          Effect.gen(function* () {
            const closed = yield* (resources ? Scope.close(resources, exit) : Effect.void).pipe(Effect.exit)
            yield* Deferred.done(execution.resources, closed)
            return yield* closed
          }).pipe(Effect.uninterruptible),
        ),
        Effect.onExit((exit) =>
          Effect.sync(() => {
            execution.owner = undefined
          }).pipe(Effect.andThen(options.settled?.(key, exit, execution.interruptionReason) ?? Effect.void)),
        ),
        Effect.onExit((exit) => Effect.sync(() => settle(key, execution, exit))),
        Effect.onExit(() =>
          Effect.gen(function* () {
            const closed = yield* Deferred.await(execution.resources).pipe(Effect.exit)
            if (Exit.isFailure(closed)) return
            retained.delete(execution)
            if (retained.size === 0) unclosed.delete(key)
          }),
        ),
        Effect.exit,
        Effect.asVoid,
      )
      execution.owner = fork(
        nativeOwner ? lifecycle.pipe(Effect.provideService(NativeResources.Service, nativeOwner)) : lifecycle,
      )
      return execution
    }

    // A doorbell that survives the execution loop (rung after the loop decided to end, or
    // during failure or interruption cleanup) starts a fresh execution for the remaining work.
    const settle = (key: Key, execution: Execution<E, Reason>, exit: Exit.Exit<void, E>) => {
      if (execution.pendingWake && !execution.pendingOwner?.stopped()) {
        start(key, false, execution.pendingWake, undefined, execution.pendingOwner)
      } else executions.delete(key)
      Deferred.doneUnsafe(execution.done, exit)
    }

    const isActive = (key: Key) => Effect.sync(() => executions.has(key))

    const run = <AdmissionError = never>(
      key: Key,
      runOptions?: { readonly continued?: boolean },
      register?: <A>(transition: Effect.Effect<A>) => Effect.Effect<A, AdmissionError>,
    ): Effect.Effect<void, E | AdmissionError> =>
      Effect.gen(function* () {
        const owner = yield* Effect.serviceOption(NativeResources.Service)
        if (owner._tag === "Some" && owner.value.stopped()) return yield* Effect.interrupt
        const execution = executions.get(key)
        if (execution !== undefined) {
          if (
            owner._tag === "Some" &&
            owner.value.generation !== execution.generation &&
            owner.value !== execution.nativeOwner
          )
            owner.value.retain(Effect.die("Native execution ownership could not be established"))
          // Ordinary run requests wait out a stopping or already-drained execution and run fresh;
          // inherited attempts must not turn that interruption into another drain.
          if ((execution.stopping || execution.owner === undefined) && owner._tag === "None")
            return yield* Deferred.await(execution.done).pipe(
              Effect.ignoreCause,
              Effect.andThen(run(key, runOptions, register)),
            )
          return yield* Deferred.await(execution.done)
        }
        // Registration may yield to placement/claims. Recheck inside its reserved
        // synchronous transition so another resume or a stopped owner cannot win
        // that gap and then be overwritten by a second start.
        const transition = Effect.suspend(() => {
          if (owner._tag === "Some" && owner.value.stopped()) return Effect.interrupt
          return Effect.succeed(
            executions.get(key) ??
              start(
                key,
                true,
                "input",
                undefined,
                owner._tag === "Some" ? owner.value : undefined,
                runOptions?.continued,
              ),
          )
        })
        const admitted = yield* register ? register(transition) : transition
        if (
          owner._tag === "Some" &&
          owner.value.generation !== admitted.generation &&
          owner.value !== admitted.nativeOwner
        )
          owner.value.retain(Effect.die("Native execution ownership could not be established"))
        if ((admitted.stopping || admitted.owner === undefined) && owner._tag === "None")
          return yield* Deferred.await(admitted.done).pipe(
            Effect.ignoreCause,
            Effect.andThen(run(key, runOptions, register)),
          )
        return yield* Deferred.await(admitted.done)
      })

    const wake = (key: Key, scope: Promotable = "input") =>
      Effect.gen(function* () {
        const owner = yield* Effect.serviceOption(NativeResources.Service)
        if (owner._tag === "Some" && owner.value.stopped()) return
        const execution = executions.get(key)
        if (execution !== undefined) {
          if (
            owner._tag === "Some" &&
            owner.value.generation !== execution.generation &&
            owner.value !== execution.nativeOwner
          )
            owner.value.retain(Effect.die("Native execution ownership could not be established"))
          // Coalesced wakes keep the widest scope: "input" subsumes "steer".
          const inherited = owner._tag === "Some" ? owner.value : undefined
          execution.pendingOwner =
            execution.pendingWake === undefined || execution.pendingOwner === inherited ? inherited : undefined
          execution.pendingWake = execution.pendingWake === "input" ? "input" : scope
          return
        }
        start(key, false, scope, undefined, owner._tag === "Some" ? owner.value : undefined)
      })

    const interrupt = (key: Key, reason?: Reason): Effect.Effect<boolean> =>
      Effect.sync(() => {
        const execution = executions.get(key)
        if (execution === undefined || execution.stopping) return false
        if (execution.owner === undefined) {
          // Settlement window: the owner exited but the settled hook has not finished. The
          // terminal outcome is already decided, so no reason attaches — but the interrupt
          // still claims the recorded wakes so settle does not start a dead-intent successor.
          execution.pendingWake = undefined
          execution.pendingOwner = undefined
          return false
        }
        execution.stopping = true
        // Wakes recorded so far belong to the interrupted intent; the interrupt claims them.
        // Wakes arriving during cleanup are new admissions and restart normally at settle.
        execution.pendingWake = undefined
        execution.pendingOwner = undefined
        execution.interruptionReason = reason
        // Fire and forget: nobody benefits from waiting out cleanup here, and callers like
        // the interrupt endpoint must acknowledge immediately even when finalizers are slow.
        fork(Fiber.interrupt(execution.owner))
        return true
      })

    // One execution's `done` already spans coalesced continuations; re-check after it
    // settles to cover a successor execution started by a late doorbell.
    const awaitIdle = (key: Key): Effect.Effect<void> =>
      Effect.suspend(() => {
        const execution = executions.get(key)
        if (execution === undefined) return Effect.void
        return Deferred.await(execution.done).pipe(Effect.ignoreCause, Effect.andThen(awaitIdle(key)))
      })

    const interruption = (key: Key) => executions.get(key)?.interruptionReason

    const draining = Effect.sync(
      () =>
        new Set(
          [...executions.entries()].flatMap(([key, execution]) =>
            execution.owner !== undefined && !execution.stopping ? [key] : [],
          ),
        ),
    )

    return {
      active: Effect.sync(() => new Set(executions.keys())),
      draining,
      isActive,
      run,
      startOwned: (key, decorate) =>
        Effect.sync(() => {
          if (executions.has(key)) return undefined
          const execution = start(key, true, "input", decorate)
          return {
            generation: execution.generation,
            completion: Deferred.await(execution.done),
            resources: Deferred.await(execution.resources),
            interrupt: Effect.suspend(() =>
              executions.get(key) === execution
                ? interrupt(key, options.ownedInterruptionReason)
                : Effect.succeed(false),
            ),
            shutdown: Effect.suspend(() =>
              executions.get(key) === execution ? interrupt(key) : Effect.succeed(false),
            ),
          }
        }),
      wake,
      interrupt,
      interruption,
      awaitIdle,
      awaitResources: (key) =>
        Effect.suspend(() =>
          Effect.forEach(
            [...(unclosed.get(key) ?? [])],
            (execution) =>
              Deferred.await(execution.resources).pipe(
                Effect.andThen(Deferred.await(execution.done).pipe(Effect.ignoreCause)),
              ),
            { discard: true },
          ),
        ),
    }
  })
