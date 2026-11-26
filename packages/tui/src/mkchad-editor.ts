/** Narrow editor bridge on native generated transport and native UI callbacks.
 * A keyed active Session UI owns one registration. No broadcast, provider fallback,
 * automatic mutation retry or persisted client/tab authority is introduced.
 */
import type { OpenCodeClient } from "@opencode/client"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import { Schema } from "effect"
import type { Session } from "@opencode/schema/session"

/** Private native invocation context captured at editor dispatch. valid permanently
 * fences the source UI/TTL; expectedPlacement is targeting, never authorization.
 * signal and wait bound subscriber waits without cancelling admitted native work.
 * wait observes late rejection but never replays or resumes the underlying work.
 */
export type EditorInvocation = {
  readonly valid: () => boolean
  readonly expectedPlacement: Session.ExpectedPlacement
  readonly signal: AbortSignal
  readonly wait: <A>(work: Promise<A>) => Promise<A>
}

type Actions = {
  readonly current: () => MkchadEditor.Target | undefined
  readonly now?: () => number
  readonly append: (text: string) => boolean
  readonly submit: (valid: () => boolean, invocation: EditorInvocation) => Promise<boolean>
  readonly command: (id: string, invocation: EditorInvocation) => boolean
  readonly select: (sessionID: string, valid: () => boolean) => boolean | Promise<boolean>
}

/** Create an active-Session-UI-lifetime executor. Callbacks must invoke native UI operations;
 * async submit/selection must recheck valid immediately before every delayed side effect.
 * execute joins duplicate IDs, checks the whole captured target and TTL at the
 * actual callback boundary, and returns an honest UI result. Errors/timeouts after
 * entering native code are uncertain, never a signal to repeat submission. Native
 * commands receive their captured invocation even though acknowledgment is dispatch-only.
 */
export function createEditorExecutor(input: Actions) {
  const now = input.now ?? Date.now
  const results = new Map<string, Promise<MkchadEditor.Completion>>()
  const same = (target: MkchadEditor.Target) => {
    const current = input.current()
    return (
      current?.id === target.id &&
      current.clientID === target.clientID &&
      current.tabID === target.tabID &&
      current.generation === target.generation &&
      current.sessionID === target.sessionID &&
      current.projectID === target.projectID &&
      current.location.directory === target.location.directory
    )
  }
  return {
    /** Execute a decoded delivery through native callbacks once. Returns UI
     * completion/dispatch or a bounded fixed failure; it never retries or throws.
     */
    execute(delivery: MkchadEditor.Delivery): Promise<MkchadEditor.Completion> {
      const previous = results.get(delivery.id)
      if (previous) return previous
      if (results.size >= 4096) return Promise.resolve("refused")
      // Defer until the result slot exists, then validate immediately before
      // invoking UI code. Scheduled work cannot capture an earlier validity check.
      const result = Promise.resolve()
        .then(async (): Promise<MkchadEditor.Completion> => {
          if (delivery.expiresAt <= now()) return "expired"
          if (!same(delivery.target)) return "stale"
          const signal = AbortSignal.timeout(Math.max(1, delivery.expiresAt - now()))
          const valid = () => !signal.aborted && delivery.expiresAt > now() && same(delivery.target)
          const invocation: EditorInvocation = {
            valid,
            signal,
            expectedPlacement: { directory: delivery.target.location.directory, projectID: delivery.target.projectID },
            wait: (work) =>
              new Promise((resolve, reject) => {
                const abort = () => reject(signal.reason)
                signal.addEventListener("abort", abort, { once: true })
                work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
                if (signal.aborted) abort()
              }),
          }
          const action = delivery.action
          if (action.type === "append") return input.append(action.text) ? "completed" : "refused"
          if (action.type === "command") return input.command(action.command, invocation) ? "acknowledged" : "refused"
          return invocation.wait(
            Promise.resolve(
              action.type === "selection" ? input.select(action.sessionID, valid) : input.submit(valid, invocation),
            ).then((completed): MkchadEditor.Completion => {
              if (completed) return "completed"
              if (!same(delivery.target)) return "stale"
              if (delivery.expiresAt <= now()) return "expired"
              return "refused"
            }),
          )
        })
        .catch((): MkchadEditor.Completion => "uncertain")
      results.set(delivery.id, result)
      return result
    },
  }
}

/** Create one process-local client handoff owner, shared by its keyed Session UIs.
 * run revokes its predecessor synchronously and starts work only after that
 * predecessor's bounded bridge tail settles. Work must be a startEditorBridge
 * lifetime (TTL at most 5000 ms, then independent 1000 ms ack/close waits).
 * No receipt, execution authority or handoff state is persisted.
 */
export function createEditorLifecycle() {
  let tail = Promise.resolve()
  let stop: (() => void) | undefined
  return {
    /** Replace the active bridge. dispose must revoke execution immediately;
     * work owns bounded teardown and must settle after disposal. Returns its
     * completion promise; errors release ordering but never replay work.
     */
    run(work: () => Promise<void>, dispose: () => void) {
      stop?.()
      stop = dispose
      const result = tail.then(work)
      tail = result.catch(() => undefined)
      return result
    },
  }
}

/** Start one active Session UI's authenticated registration and serial claim loop.
 * registration and location must describe a native existing Session. current
 * returns the server-issued target only while the same UI/route/placement
 * remains mounted. A lost register/claim/ack response stops this generation; no
 * mutation is replayed. onFailure reports fixed actionable guidance. Returns an
 * idempotent disposer that permanently revokes execution. lifecycle is the Args
 * owner's per-client handoff: replacement registration waits for the predecessor's
 * bounded execution/ack/close tail, even when selection replaces the keyed Session.
 * Already-completed selection retains its independently bounded acknowledgment.
 * Transport subscriber waits are explicitly bounded even if fetch ignores abort;
 * unknown outcomes never authorize retry. Late registration is closed if observed.
 */
export function startEditorBridge(
  input: Actions & {
    readonly api: OpenCodeClient
    readonly registration: MkchadEditor.Registration
    readonly location: MkchadEditor.Target["location"]
    readonly registered: (target: MkchadEditor.Target) => void
    readonly onFailure: () => void
    readonly lifecycle?: ReturnType<typeof createEditorLifecycle>
  },
) {
  const abort = new AbortController()
  let closed = false
  const executor = createEditorExecutor({ ...input, current: () => (closed ? undefined : input.current()) })
  let target: MkchadEditor.Target | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = <A>(work: Promise<A>, signal: AbortSignal): Promise<A> =>
    new Promise((resolve, reject) => {
      const cancel = () => reject(signal.reason)
      signal.addEventListener("abort", cancel, { once: true })
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel))
      if (signal.aborted) cancel()
    })
  const request = <A>(send: (options: { signal: AbortSignal }) => Promise<A>, independent = false) => {
    const signal = independent ? AbortSignal.timeout(1000) : AbortSignal.any([abort.signal, AbortSignal.timeout(1000)])
    return wait(send({ signal }), signal)
  }
  const dispose = () => {
    if (closed) return
    closed = true
    abort.abort()
    clearTimeout(timer)
  }
  const run = async () => {
    if (closed) return
    try {
      const registration = input.api.mkchadEditor.register(
        { registration: input.registration, location: input.location },
        { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(1000)]) },
      )
      // A response observed after disposal still owns exact cleanup, but cannot
      // enable UI work or hold the successor's bounded handoff open.
      void registration.then(
        (result) => {
          if (!closed || result.state !== "ready" || target) return
          void request(
            (options) => input.api.mkchadEditor.close({ target: result.target, location: input.location }, options),
            true,
          ).catch(() => undefined)
        },
        () => undefined,
      )
      const result = await wait(registration, AbortSignal.any([abort.signal, AbortSignal.timeout(1000)]))
      if (result.state !== "ready") throw new Error("stale editor target")
      target = Schema.decodeUnknownSync(MkchadEditor.Target)(result.target)
      if (closed) return
      input.registered(target)
      if (!input.current()) throw new Error("stale editor target")
      while (!closed) {
        const result = await request((options) =>
          input.api.mkchadEditor.claim({ target: target!, location: input.location }, options),
        )
        if (closed) return
        if (result.state !== "ready") throw new Error("stale editor target")
        for (const delivery of result.actions) {
          const state = await executor.execute(Schema.decodeUnknownSync(MkchadEditor.Delivery)(delivery))
          // Selection may synchronously replace the keyed Session. Only this
          // exact result acknowledgment survives permanent local revocation.
          await request(
            (options) =>
              input.api.mkchadEditor.ack(
                { id: delivery.id, target: target!, state, location: input.location },
                options,
              ),
            true,
          )
          if (closed) return
        }
        await wait(
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 200)
          }),
          abort.signal,
        )
      }
    } catch {
      if (!closed) {
        dispose()
        input.onFailure()
      }
    } finally {
      dispose()
      if (target)
        await request(
          (options) => input.api.mkchadEditor.close({ target: target!, location: input.location }, options),
          true,
        ).catch(() => undefined)
    }
  }
  void (input.lifecycle ? input.lifecycle.run(run, dispose) : run())
  return dispose
}
