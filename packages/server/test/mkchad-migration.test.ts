import { expect } from "bun:test"
import { Context, Effect, Layer, Schedule } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { Database } from "@opencode/core/database/database"
import { V1Migration } from "@opencode/core/database/v1-migration"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

for (const managed of [true, false])
  it.live(
    `U28 route startup selects ${managed ? "managed preservation" : "ordinary native migration"} from App identity`,
    () =>
      Effect.gen(function* () {
        const database = Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))
        const initial = yield* Layer.build(database)
        const { db } = Context.get(initial, Database.Service)
        yield* db.run(
          "INSERT INTO project (id, worktree, time_created, time_updated, sandboxes) VALUES ('global', '/tmp/test', 1, 2, '[]')",
        )
        yield* db.run(
          "INSERT INTO session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated) VALUES ('ses_test', 'global', 'test', '/tmp/test', 'Test', '1', 1, 2)",
        )
        yield* db.run("CREATE TABLE session AS SELECT * FROM session_v2")
        yield* db.run("DELETE FROM session_v2")
        yield* db.run(
          "CREATE TABLE message (id text, session_id text, time_created integer, time_updated integer, data text)",
        )
        yield* db.run(
          "CREATE TABLE part (id text, message_id text, session_id text, time_created integer, time_updated integer, data text)",
        )
        yield* db.run(
          `INSERT INTO message VALUES ('msg_u28_route', 'ses_test', 10, 11, '{"role":"user","agent":"build","model":{"providerID":"unused","modelID":"unused"},"time":{"created":10}}')`,
        )
        yield* db.run(
          `INSERT INTO part VALUES ('prt_u28_route', 'msg_u28_route', 'ses_test', 10, 11, '{"type":"subtask","prompt":"retained routed prompt","description":"Recorded","agent":"review"}')`,
        )
        const context = yield* Layer.build(
          createRoutes(
            {
              app: { version: managed ? "2.0.26-mkchad.1" : "2.0.26", channel: "test" },
              password: "u28-synthetic-only",
              models: { fetch: false },
              config: { project: false, content: "{}" },
              fs: { filewatcher: false, fff: false },
            },
            () => [],
            [Global.node.replace(tempGlobalLayer), Database.node.replace(Layer.succeed(Database.Service, { db }))],
          ).pipe(Layer.provide(HttpServer.layerServices)),
        )
        yield* V1Migration.status().pipe(
          Effect.provideService(Database.Service, { db }),
          Effect.filterOrFail((status) => status.status === "completed" || status.status === "error"),
          Effect.retry(Schedule.spaced("10 millis")),
        )
        const handler = Context.get(context, HttpRouter.HttpRouter)
          .asHttpEffect()
          .pipe(HttpEffect.toWebHandlerWith(context))
        const status = yield* Effect.promise(() =>
          handler(
            new Request("http://opencode.local/api/experimental/migration/v1", {
              headers: { authorization: `Basic ${btoa("opencode:u28-synthetic-only")}` },
            }),
          ),
        )
        expect(status.status).toBe(200)
        expect(yield* Effect.promise(() => status.json())).toEqual({ status: "completed" })
        const history = yield* Effect.promise(() =>
          handler(
            new Request("http://opencode.local/api/session/ses_test/message", {
              headers: { authorization: `Basic ${btoa("opencode:u28-synthetic-only")}` },
            }),
          ),
        )
        expect(history.status).toBe(200)
        const visible = yield* Effect.promise(() => history.text())
        if (managed) expect(visible).toContain("retained routed prompt")
        else expect(JSON.parse(visible)).toMatchObject({ data: [] })
        const rows = yield* db.all<{ id: string; type: string; data: string }>(
          "SELECT id, type, data FROM session_message ORDER BY seq",
        )
        expect(rows.map((row) => [row.id, row.type])).toEqual(managed ? [["msg_u28_route", "system"]] : [])
        if (managed) expect(rows[0].data).toContain("retained routed prompt")
        expect(yield* db.all("SELECT * FROM session_inbox")).toEqual([])
        expect(yield* db.all("SELECT * FROM session_pending")).toEqual([])
      }),
  )
