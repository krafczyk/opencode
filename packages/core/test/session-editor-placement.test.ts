import { expect } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionSubmission } from "@opencode/core/session/submission"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Bus } from "@opencode/core/bus"
import { AbsolutePath } from "@opencode/schema/schema"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Session.node, Bus.node, LocationServiceMap.node]), [
    Global.node.replace(tempGlobalLayer),
    offlineModels,
    SessionExecution.node.replace(SessionExecution.noopLayer),
  ]),
)

for (const branch of ["prompt", "command", "shell"] as const) {
  it.live(`native ${branch} rechecks editor placement after awaited preparation`, () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const bus = yield* Bus.Service
      const locations = yield* LocationServiceMap.Service
      const source = yield* tmpdirScoped()
      const destination = yield* tmpdirScoped()
      const session = yield* sessions.create({ location: { directory: AbsolutePath.make(source.path) } })
      const native = yield* locations.contextEffect(session.location)
      const plugins = Context.get(native, Plugin.Service)
      yield* plugins.awaitActivation
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const wait = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
      const hooks = Context.get(native, PluginHooks.Service)
      if (branch === "prompt") yield* hooks.register("session", "prompt", () => wait)
      if (branch === "shell") yield* hooks.register("shell", "create.before", () => wait)
      if (branch === "command")
        yield* plugins.activate([
          {
            id: "editor.placement",
            revision: "1",
            effect: (ctx) =>
              ctx.command
                .transform((editor) =>
                  editor.add({
                    name: "held",
                    execute: (input) =>
                      Effect.gen(function* () {
                        yield* wait
                        if (!input.submission) return yield* Effect.die("missing native continuation")
                        yield* input.submission.prompt({
                          sessionID: session.id,
                          text: "expanded editor context",
                          resume: false,
                        })
                      }),
                  }),
                )
                .pipe(Effect.asVoid),
          },
        ])
      const expectedPlacement = { projectID: session.projectID, directory: session.location.directory }
      const work =
        branch === "shell"
          ? sessions.shell({ sessionID: session.id, command: "printf editor-shell", expectedPlacement })
          : branch === "command"
            ? sessions.userCommand({
                sessionID: session.id,
                command: "held",
                text: "editor command",
                expectedPlacement,
              })
            : sessions.userPrompt({ sessionID: session.id, text: "editor prompt", resume: false, expectedPlacement })
      const running = yield* work.pipe(Effect.forkScoped)
      yield* Effect.gen(function* () {
        yield* Deferred.await(entered)
        // Exercise the real placement projection under the same native ordering as movement.
        yield* SessionInbox.serialized(
          session.id,
          bus.publish(SessionEvent.Moved, {
            sessionID: session.id,
            projectID: session.projectID,
            location: { directory: AbsolutePath.make(destination.path) },
          }),
        )
        const messages = yield* sessions.messages({ sessionID: session.id })
        yield* Deferred.succeed(release, undefined)
        const result = yield* Fiber.join(running).pipe(Effect.exit)
        expect(Exit.isFailure(result)).toBe(true)
        if (Exit.isFailure(result)) {
          if (branch === "command")
            expect(Cause.squash(result.cause)).toMatchObject({
              _tag: "Command.ExecutionError",
              message: "Submission ownership conflict or unavailable",
            })
          else expect(Cause.squash(result.cause)).toBeInstanceOf(SessionSubmission.Conflict)
        }
        expect(yield* sessions.inbox(session.id)).toEqual([])
        expect(yield* sessions.messages({ sessionID: session.id })).toEqual(messages)
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    }),
  )
}
