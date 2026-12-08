/** Exact-target relay consumer. Native UI callbacks own effects; transport loss never replays a mutation. */
import type { OpenCodeClient } from "@opencode/client"
import { MkchadEditor } from "@opencode/schema/mkchad-editor"
import type { Session } from "@opencode/schema/session"
import { Schema } from "effect"

/** Private native dispatch context. expectedPlacement carries the captured target's
 * project/directory to server admission even if move events are delayed. valid fences
 * local lifetime/deadline; wait bounds observation without cancelling/repeating admitted work.
 */
export type EditorInvocation = {
  readonly expectedPlacement: Session.ExpectedPlacement
  readonly valid: () => boolean
  readonly wait: <A>(work: Promise<A>) => Promise<A>
}

type Actions = {
  readonly current: () => MkchadEditor.Target | undefined
  readonly append: (text: string) => boolean
  readonly submit: (invocation: EditorInvocation) => Promise<boolean>
  readonly command: (id: string, invocation: EditorInvocation) => boolean
  readonly select: (sessionID: string, valid: () => boolean) => Promise<boolean>
}

function wait<A>(work: Promise<A>, signal: AbortSignal): Promise<A> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
    if (signal.aborted) abort()
  })
}

/** Execute decoded claims once through native callbacks. Complete captured target/deadline must match at dispatch; errors after entry are uncertain. Duplicate IDs join the first result; capacity refuses instead of evicting/reusing identities. No provider work or mutation retry is implemented here. */
export function createEditorExecutor(input: Actions) {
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
    /** Return UI/native-admission completion or command dispatch, not model completion. Never throws or resends work after loss. */
    execute(delivery: MkchadEditor.Delivery): Promise<MkchadEditor.Completion> {
      const previous = results.get(delivery.id)
      if (previous) return previous
      if (results.size >= 4096) return Promise.resolve("refused")
      const result = Promise.resolve()
        .then(async (): Promise<MkchadEditor.Completion> => {
          if (Date.now() >= delivery.expiresAt) return "expired"
          if (!same(delivery.target)) return "stale"
          const signal = AbortSignal.timeout(Math.max(1, delivery.expiresAt - Date.now()))
          const invocation: EditorInvocation = {
            expectedPlacement: { projectID: delivery.target.projectID, directory: delivery.target.location.directory },
            valid: () => !signal.aborted && Date.now() < delivery.expiresAt && same(delivery.target),
            wait: (work) => wait(work, signal),
          }
          const action = delivery.action
          if (action.type === "append") return input.append(action.text) ? "completed" : "refused"
          if (action.type === "command") return input.command(action.command, invocation) ? "acknowledged" : "refused"
          const completed = await invocation.wait(
            action.type === "submit" ? input.submit(invocation) : input.select(action.sessionID, invocation.valid),
          )
          if (completed) return "completed"
          if (!same(delivery.target)) return "stale"
          return Date.now() >= delivery.expiresAt ? "expired" : "refused"
        })
        .catch((): MkchadEditor.Completion => "uncertain")
      results.set(delivery.id, result)
      return result
    },
  }
}

/** Per-client serial handoff across keyed Session mounts. Revokes the predecessor synchronously; its bounded claim/action/ack/close tail settles before replacement registration. No authority is persisted. */
export function createEditorLifecycle() {
  let tail = Promise.resolve()
  let stop: (() => void) | undefined
  return {
    /** Start one bridge lifetime after revoking/joining the preceding one. Errors release ordering, not permission to replay work. */
    run(work: () => Promise<void>, dispose: () => void) {
      stop?.()
      stop = dispose
      const result = tail.then(work)
      tail = result.catch(() => undefined)
      return result
    },
  }
}

/** Register an actual mounted surface and serially claim/execute/ack on generated authenticated transport. current must revoke the complete identity on route/placement/surface changes. Any lost response stops the generation; onFailure provides recovery guidance. Disposer revokes locally immediately, closes only this exact target, and never cancels admitted native work. Subscriber waits are bounded even if transport ignores abort; late registration owns cleanup only. */
export function startEditorBridge(
  input: Actions & {
    readonly api: OpenCodeClient
    readonly registration: MkchadEditor.Registration
    readonly location: MkchadEditor.Target["location"]
    readonly lifecycle: ReturnType<typeof createEditorLifecycle>
    readonly registered: (target: MkchadEditor.Target) => void
    readonly onFailure: () => void
  },
) {
  const abort = new AbortController()
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const dispose = () => {
    if (closed) return
    closed = true
    abort.abort()
    clearTimeout(timer)
  }
  const request = <A>(send: (options: { signal: AbortSignal }) => Promise<A>, independent = false) => {
    const signal = independent ? AbortSignal.timeout(1000) : AbortSignal.any([abort.signal, AbortSignal.timeout(1000)])
    return wait(send({ signal }), signal)
  }
  const executor = createEditorExecutor({ ...input, current: () => (closed ? undefined : input.current()) })
  const run = async () => {
    if (closed) return
    let target: MkchadEditor.Target | undefined
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(1000)])
      const registration = input.api.mkchadEditor.register(
        { registration: input.registration, location: input.location },
        { signal },
      )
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
      const result = await wait(registration, signal)
      if (result.state !== "ready") throw new Error("Editor registration refused")
      const captured = Schema.decodeUnknownSync(MkchadEditor.Target)(result.target)
      target = captured
      if (closed) return
      input.registered(captured)
      if (!input.current()) throw new Error("Editor surface replaced")
      while (!closed) {
        const claim = await request((options) =>
          input.api.mkchadEditor.claim({ target: captured, location: input.location }, options),
        )
        if (closed) return
        if (claim.state !== "ready") throw new Error("Editor target stale")
        for (const action of claim.actions) {
          const delivery = Schema.decodeUnknownSync(MkchadEditor.Delivery)(action)
          const state = await executor.execute(delivery)
          await request(
            (options) =>
              input.api.mkchadEditor.ack(
                { id: delivery.id, target: captured, state, location: input.location },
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
      const captured = target
      if (captured)
        await request(
          (options) => input.api.mkchadEditor.close({ target: captured, location: input.location }, options),
          true,
        ).catch(() => undefined)
    }
  }
  void input.lifecycle.run(run, dispose)
  return dispose
}
