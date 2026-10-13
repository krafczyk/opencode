/** Installed Effect-plugin fixture: hold real shell-acquisition and Job-admission finalizers.
 * Task gate environment or explicit nested-leaf input selects these hooks. The resource owner,
 * process execution and completion remain native; no status/settlement is mocked.
 */
import { Plugin } from "@opencode/plugin/effect"
import { Effect, Scope } from "effect"

export default Plugin.define({
  id: "mkchad.u8.actual-finalizer",
  effect: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.session.hook("prompt", (event) =>
        Effect.gen(function* () {
          const match = event.prompt.text.match(/U8 NESTED LEAF (\S+)/)
          if (!match) return
          const gate = match[1]
          const scope = yield* Effect.serviceOption(Scope.Scope)
          if (scope._tag === "None") return yield* Effect.die("U8 native Job admission Scope unavailable")
          yield* Effect.addFinalizer(() =>
            Effect.promise(async () => {
              await Bun.write(gate + "/entered", "actual Job admission finalizer entered")
              const deadline = Date.now() + 40_000
              for (const [release, marker] of [
                ["release", "releasing"],
                ["finish", "closed"],
              ]) {
                while (!(await Bun.file(gate + "/" + release).exists())) {
                  if (Date.now() >= deadline) throw new Error("U8 native Job finalizer gate deadline")
                  await Bun.sleep(10)
                }
                await Bun.write(gate + "/" + marker, "actual Job finalizer " + marker)
              }
            }),
          ).pipe(Effect.provideService(Scope.Scope, scope.value))
          yield* Effect.promise(() =>
            Bun.write(
              gate + "/acquired.json",
              JSON.stringify({
                sessionID: event.sessionID,
                messageID: event.messageID,
                location: ctx.location,
              }),
            ),
          )
        }),
      )
      yield* ctx.shell
        .hook("create.before", (event) =>
          Effect.gen(function* () {
            if (!event.env.CE_FINALIZER_GATE) return
            const scope = yield* Effect.serviceOption(Scope.Scope)
            if (scope._tag === "None") return yield* Effect.die("U8 native shell Scope unavailable")
            yield* Effect.addFinalizer(() =>
              Effect.promise(async () => {
                const gate = event.env.CE_FINALIZER_GATE
                await Bun.write(gate + "/entered", "native finalizer entered")
                const deadline = Date.now() + 40_000
                while (!(await Bun.file(gate + "/release").exists())) {
                  if (Date.now() >= deadline) throw new Error("U8 native finalizer gate deadline")
                  await Bun.sleep(10)
                }
                await Bun.write(gate + "/closed", "native finalizer closed")
              }),
            ).pipe(Effect.provideService(Scope.Scope, scope.value))
          }),
        )
        .pipe(Effect.asVoid)
    }),
})
