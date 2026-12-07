import { describe, expect } from "bun:test"
import { Command } from "@opencode/core/command"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Session } from "@opencode/schema/session"
import { Effect } from "effect"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(Command.node))

describe("Command", () => {
  it.effect("registers and executes callback commands", () =>
    Effect.gen(function* () {
      const command = yield* Command.Service
      const calls: Command.Invocation[] = []
      yield* command.transform((editor) => {
        editor.add({
          name: "goal",
          description: "Manage the session goal",
          execute: (input) => Effect.sync(() => calls.push(input)),
        })
      })

      expect(yield* command.get("goal")).toEqual(
        Command.Info.make({ name: "goal", description: "Manage the session goal" }),
      )
      const invocation = {
        sessionID: Session.ID.make("ses_test"),
        prompt: { text: "ship it", files: [{ uri: "file:///tmp/plan.md" }] },
        delivery: "steer" as const,
      }
      yield* command.execute({ name: "goal", invocation })
      expect(calls).toEqual([invocation])
    }),
  )

  it.effect("replaces commands with later definitions", () =>
    Effect.gen(function* () {
      const command = yield* Command.Service
      yield* command.transform((editor) => {
        editor.add({ name: "goal", description: "First", execute: () => Effect.void })
        editor.add({ name: "goal", description: "Second", execute: () => Effect.void })
      })

      expect(yield* command.list()).toEqual([Command.Info.make({ name: "goal", description: "Second" })])
    }),
  )

  it.effect("checks presence at the current transform position on reload and disposal", () =>
    Effect.gen(function* () {
      const command = yield* Command.Service
      const calls: string[] = []
      const preceding: Command.Definition[] = []
      const prior = { name: "ce-work", description: "Prior", execute: () => Effect.sync(() => calls.push("prior")) }
      const fallback = { name: "ce-work", description: "Fallback", execute: () => Effect.sync(() => calls.push("fallback")) }
      const first = yield* command.transform((editor) => preceding.forEach((definition) => editor.add(definition)))
      const preserving = yield* command.transform((editor) => {
        expect(editor.has("missing")).toBe(false)
        expect(editor.has("later")).toBe(false)
        if (editor.has("ce-work")) return
        editor.add(fallback)
        expect(editor.has("ce-work")).toBe(true)
      })
      yield* command.transform((editor) => editor.add({ name: "later", execute: () => Effect.void }))
      const invocation = { sessionID: Session.ID.make("ses_lookup"), prompt: { text: "" }, delivery: "steer" as const }
      yield* command.execute({ name: "ce-work", invocation })
      preceding.push(prior)
      yield* command.reload()
      expect((yield* command.get("ce-work"))?.description).toBe("Prior")
      yield* command.execute({ name: "ce-work", invocation })
      expect(calls).toEqual(["fallback", "prior"])

      preceding.length = 0
      yield* command.reload()
      yield* command.execute({ name: "ce-work", invocation })
      preceding.push(prior)
      yield* command.reload()
      yield* preserving.dispose
      yield* command.execute({ name: "ce-work", invocation })
      expect(calls).toEqual(["fallback", "prior", "fallback", "prior"])
      yield* first.dispose
      expect(yield* command.get("ce-work")).toBeUndefined()
    }),
  )

  it.effect("returns callback error messages without stack traces", () =>
    Effect.gen(function* () {
      const command = yield* Command.Service
      yield* command.transform((editor) => {
        editor.add({
          name: "fail",
          execute: () => Effect.fail(new Error("command failed")),
        })
      })

      const error = yield* command
        .execute({
          name: "fail",
          invocation: {
            sessionID: Session.ID.make("ses_test"),
            prompt: { text: "" },
            delivery: "steer",
          },
        })
        .pipe(Effect.flip)
      expect(error).toMatchObject({ _tag: "Command.ExecutionError", message: "command failed" })
    }),
  )
})
