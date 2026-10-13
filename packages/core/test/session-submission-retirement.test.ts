import { describe, expect } from "bun:test"
import { Cause, Effect, Exit } from "effect"
import { Session } from "@opencode/core/session"
import { SessionSubmission } from "@opencode/core/session/submission"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AbsolutePath } from "@opencode/core/schema"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Session.node, Database.node]), [
    Global.node.replace(tempGlobalLayer),
    offlineModels,
  ]),
)

describe("strict submission retirement capacity", () => {
  it.live(
    "reclaims removed Session result slots while durable identities continue refusing replay",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped()
        const sessions = yield* Session.Service
        const database = yield* Database.Service
        const owner = yield* sessions.create({ location: { directory: AbsolutePath.make(dir.path) } })
        const submissions = SessionSubmission.make(database.db)
        let callbacks = 0
        const run = (id: string, sessionID: Session.ID, retry = false) =>
          submissions.run(
            { id, retry },
            { sessionID, text: id },
            "server",
            "command",
            Effect.sync(() => callbacks++),
          )
        yield* Effect.forEach(Array.from({ length: 4096 }), (_, index) => run(`capacity-${index}`, owner.id))
        const full = yield* run("before-removal", owner.id).pipe(Effect.exit)
        expect(Exit.isFailure(full)).toBe(true)
        expect(callbacks).toBe(4096)
        yield* sessions.remove(owner.id)
        yield* sessions.create({ id: owner.id, location: owner.location })
        yield* run("after-removal", owner.id)
        expect(callbacks).toBe(4097)
        for (const retry of [false, true]) {
          const refused = yield* run("capacity-0", owner.id, retry).pipe(Effect.exit)
          expect(Exit.isFailure(refused)).toBe(true)
          if (Exit.isFailure(refused)) expect(Cause.squash(refused.cause)).toBeInstanceOf(SessionSubmission.Conflict)
        }
        expect(callbacks).toBe(4097)
      }),
    30_000,
  )
})
