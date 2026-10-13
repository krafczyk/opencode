import { describe, expect } from "bun:test"
import { Cause, Effect, Exit, Schema } from "effect"
import type { Context } from "@opencode/plugin/promise/plugin"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { Plugin } from "@opencode/core/plugin"
import { Session } from "@opencode/core/session"
import { Permission } from "@opencode/core/permission"
import { Tool } from "@opencode/core/tool"
import { PluginTestLayer } from "./fixture"
import { testEffect } from "../lib/effect"
import { executeTool, toolIdentity } from "../lib/tool"

const it = testEffect(PluginTestLayer)

describe("MkChad host environment", () => {
  it.live("reads effective session snapshots and replaces without losing inherited values", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const sessions = yield* Session.Service
      const parents: Session.ID[] = []
      const reads: Readonly<Record<string, string>>[] = []
      let environment: Context["mkchad"]["environment"] | undefined
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.mkchad-environment",
            async setup(ctx) {
              environment = ctx.mkchad.environment
              const parent = await ctx.session.create({ title: "Environment parent" })
              const child = await ctx.session.create({ parentID: parent.id })
              parents.push(Session.ID.make(parent.id), Session.ID.make(child.id))
              const inherited = await environment({ sessionID: parent.id })
              expect(inherited.PATH).toBeDefined()
              const updated = await environment({
                sessionID: parent.id,
                variables: { ...inherited, MKCHAD_SCRATCH: "/synthetic-parent" },
              })
              expect(updated.PATH).toBe(inherited.PATH)
              reads.push(await environment({ sessionID: child.id }))
              reads.push(await environment({ sessionID: parent.id }))
              await environment({ sessionID: child.id, variables: { ONLY_CHILD: "yes" } })
              reads.push(await environment({ sessionID: child.id }))
              await expect(environment({ sessionID: Session.ID.make("ses_missing") })).rejects.toBeDefined()
              // Native plugin JavaScript can supply malformed values despite its TypeScript declaration.
              // @ts-expect-error exercise the unknown-value host boundary
              await expect(environment({ sessionID: parent.id, variables: { BAD: 42 } })).rejects.toBeDefined()
              expect(await environment({ sessionID: parent.id })).toEqual(updated)
              Object.assign(updated, { MKCHAD_SCRATCH: "mutated-result" })
              expect((await environment({ sessionID: parent.id })).MKCHAD_SCRATCH).toBe("/synthetic-parent")
              await expect(environment({ sessionID: "invalid-id" })).rejects.toBeDefined()
            },
          }),
          revision: "1",
        },
      ])
      yield* plugins.awaitActivation
      expect((yield* plugins.list())[0]?.state).toEqual({ status: "active" })
      expect(reads[0]?.MKCHAD_SCRATCH).toBeUndefined()
      expect(reads[1]?.MKCHAD_SCRATCH).toBe("/synthetic-parent")
      expect(reads[2]).toEqual({ ONLY_CHILD: "yes" })
      expect(yield* sessions.environment({ sessionID: parents[1]! })).toEqual({ ONLY_CHILD: "yes" })
      yield* plugins.activate([])
      if (!environment) return yield* Effect.die("Environment accessor not captured")
      const closed = environment
      yield* Effect.promise(async () => {
        await expect(closed({ sessionID: parents[0]! })).rejects.toBeDefined()
      })
      yield* plugins.activate([
        {
          ...fromPromise({
            id: "test.mkchad-environment",
            async setup(ctx) {
              const inherited = await ctx.mkchad.environment({ sessionID: parents[0]! })
              expect(inherited.MKCHAD_SCRATCH).toBe("/synthetic-parent")
              await Promise.all([
                ctx.mkchad.environment({ sessionID: parents[0]!, variables: { ...inherited, RELOADED: "yes" } }),
                ctx.mkchad.environment({ sessionID: parents[1]!, variables: { ONLY_CHILD: "concurrent" } }),
              ])
            },
          }),
          revision: "2",
        },
      ])
      expect((yield* plugins.list())[0]?.state).toEqual({ status: "active" })
      expect((yield* sessions.environment({ sessionID: parents[0]! }))?.RELOADED).toBe("yes")
      expect(yield* sessions.environment({ sessionID: parents[1]! })).toEqual({ ONLY_CHILD: "concurrent" })
    }),
  )

  it.live("preserves captured native typed failure, decline defects and interruption through Promise wrappers", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const registry = yield* Tool.Service
      const decline = new Permission.DeclinedError()
      yield* plugins.activate([
        {
          id: "test.native-failures",
          revision: "1",
          effect: (ctx) =>
            ctx.tool
              .transform((editor) => {
                for (const name of ["typed", "decline", "interrupt"])
                  editor.add({
                    name,
                    options: { codemode: false },
                    description: "Synthetic native failure",
                    input: Schema.Struct({}),
                    execute: () =>
                      name === "typed"
                        ? Effect.fail(new Tool.Error({ message: "native typed failure" }))
                        : name === "decline"
                          ? Effect.die(decline)
                          : Effect.interrupt,
                  })
              })
              .pipe(Effect.asVoid),
        },
        {
          ...fromPromise({
            id: "test.promise-failures",
            async setup(ctx) {
              await ctx.tool.transform((editor) => {
                for (const name of ["typed", "decline", "interrupt"])
                  editor.update(name, (tool) => {
                    const execute = tool.execute
                    tool.execute = async (input, context) => execute(input, context)
                  })
                editor.add({
                  name: "rejection",
                  options: { codemode: false },
                  description: "Synthetic Promise failure",
                  input: Schema.Struct({}),
                  execute: async () => {
                    throw new Error("ordinary Promise rejection")
                  },
                })
              })
            },
          }),
          revision: "1",
        },
      ])
      const execute = (name: string) =>
        executeTool(registry, {
          sessionID: Session.ID.make("ses_native_failures"),
          ...toolIdentity,
          call: { type: "tool-call", id: `call-${name}`, name, input: {} },
        })
      expect(yield* execute("typed")).toMatchObject({
        status: "error",
        error: { type: "tool.execution", message: "native typed failure" },
      })
      const declined = yield* execute("decline").pipe(Effect.exit)
      expect(Exit.isFailure(declined)).toBe(true)
      if (Exit.isFailure(declined)) {
        expect(Cause.hasDies(declined.cause)).toBe(true)
        expect(Cause.squash(declined.cause)).toBe(decline)
      }
      const interrupted = yield* execute("interrupt").pipe(Effect.exit)
      expect(Exit.isFailure(interrupted)).toBe(true)
      if (Exit.isFailure(interrupted)) expect(Cause.hasInterruptsOnly(interrupted.cause)).toBe(true)
      const rejected = yield* execute("rejection").pipe(Effect.exit)
      expect(Exit.isFailure(rejected)).toBe(true)
      if (Exit.isFailure(rejected)) {
        expect(Cause.hasDies(rejected.cause)).toBe(true)
        expect(Cause.pretty(rejected.cause)).toContain("ordinary Promise rejection")
      }
    }),
  )
})
