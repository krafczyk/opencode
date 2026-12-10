import { expect } from "bun:test"
import path from "node:path"
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { OpenCode } from "@opencode/client"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { migrations } from "@opencode/core/database/migration.gen"
import { V1Migration } from "@opencode/core/database/v1-migration"
import { aiClient } from "@opencode/core/effect/app-node-platform"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { SessionCompaction } from "@opencode/core/session/compaction"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionHistory } from "@opencode/core/session/history"
import { SessionMessage } from "@opencode/core/session/message"
import { Instructions } from "@opencode/core/instructions/index"
import { Context, Effect, Layer, Schedule } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { it } from "../../core/test/lib/effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { createRoutes } from "../src/routes"
import { ServerFetch } from "../src/fetch"
import { seedHistory, summaryClient, summaryModel } from "../../core/test/fixture/migration"

for (const format of ["legacy", "released"] as const)
  // Seeding replays the real migration registry as durable SQLite transactions on the data volume.
  it.live(`Bun ${format} history survives authenticated Client reads, native compaction and candidate reopen`, () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const filename = path.join(tmp.path, "synthetic.sqlite")
      yield* seedHistory(filename, tmp.path, format)
      const requests: string[] = []
      yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(
            createRoutes(
              {
                password: "u18-fixture",
                app: { version: "2.4.5-mkchad.1" },
                database: { path: filename },
                config: { directory: tmp.path, project: false },
                models: { fetch: false },
                fs: { filewatcher: false },
              },
              () => [],
              [aiClient.replace(summaryClient(requests))],
            ).pipe(Layer.provideMerge(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 }))),
          )
          yield* V1Migration.status().pipe(
            Effect.provideContext(context),
            Effect.filterOrFail((status) => status.status === "completed"),
            Effect.retry(Schedule.spaced("1 millis")),
            Effect.timeout("5 seconds"),
          )
          const server = Context.get(context, HttpServer.HttpServer)
          yield* server
            .serve(Context.get(context, HttpRouter.HttpRouter).asHttpEffect())
            .pipe(Effect.provideContext(context))
          const baseUrl = HttpServer.formatAddress(server.address)
          const api = OpenCode.make({ baseUrl, headers: { authorization: `Basic ${btoa("opencode:u18-fixture")}` } })
          const unauthorized = yield* Effect.promise(() => fetch(`${baseUrl}/api/session/ses_history`))
          expect(unauthorized.status).toBe(401)
          const session = yield* Effect.promise(() => api.session.get({ sessionID: "ses_history" }))
          const messages = yield* Effect.promise(() => api.message.list({ sessionID: session.id, order: "asc" }))
          expect(messages.data.map((message) => message.id)).toEqual([
            "msg_user",
            "msg_answer",
            "msg_compact",
            "msg_continue",
          ])
          expect(messages.data[0]).toMatchObject({
            text: "Original prompt",
            files: [{ data: "aGk=", name: "inline.txt" }],
          })
          expect(messages.data[1]).toMatchObject({ content: [{ type: "text", text: "Original answer" }] })
          expect(messages.data[2]).toMatchObject({
            summary: "Historical summary",
            metadata: { recent: "[User]: Original prompt\n\n[Assistant]: Original answer" },
          })
          const database = Context.get(context, Database.Service)
          const selected = yield* Context.get(context, Session.Service).get(Session.ID.make(session.id))
          const baseline = yield* database.db.get("SELECT * FROM instruction_state WHERE session_id = 'ses_history'")
          expect(baseline).toEqual(
            format === "legacy"
              ? undefined
              : {
                  session_id: "ses_history",
                  epoch_start: 0,
                  through_seq: 0,
                  initial_values: JSON.stringify({ "fixture/baseline": "a".repeat(64) }),
                  current_values: JSON.stringify({ "fixture/baseline": "a".repeat(64) }),
                },
          )
          const locations = Context.get(context, LocationServiceMap.Service)
          yield* Effect.gen(function* () {
            const compaction = yield* SessionCompaction.Service
            const bus = yield* Bus.Service
            const inputID = SessionMessage.ID.make("msg_new_compact")
            const history = yield* SessionHistory.load(database.db, selected.id, "latest")
            expect(history.map((message) => message.id)).toEqual([
              SessionMessage.ID.make("msg_compact"),
              SessionMessage.ID.make("msg_continue"),
            ])
            yield* bus.publish(SessionEvent.Compaction.Started, { sessionID: selected.id, reason: "manual", inputID })
            expect(
              yield* compaction.compact({
                reason: "manual",
                inputID,
                context: {
                  session: selected,
                  messages: history,
                  model: summaryModel,
                  agent: { id: Agent.defaultID, info: Agent.Info.default(Agent.defaultID) },
                  initial: [{ key: Instructions.Key.make("fixture/baseline"), text: "frozen historical baseline" }],
                  tools: { definitions: [], execute: () => Effect.die(new Error("No tools during compaction")) },
                },
              }),
            ).toEqual({ status: "completed" })
          }).pipe(Effect.provide(locations.get(selected.location)), Effect.provideContext(context))
          expect(requests).toHaveLength(1)
          expect(requests[0]).toContain("Historical summary")
          expect(requests[0]).toContain("Continue after migration")
          const after = yield* Effect.promise(() => api.message.list({ sessionID: session.id, order: "asc" }))
          expect(after.data.slice(0, 4)).toEqual(messages.data)
          expect(after.data[4]).toMatchObject({
            id: "msg_new_compact",
            type: "compaction",
            status: "completed",
            summary: "## Objective\n- continued summary",
          })
          if (format === "released")
            expect(
              yield* database.db.get("SELECT current_values FROM instruction_state WHERE session_id = 'ses_history'"),
            ).toEqual({ current_values: JSON.stringify({ "fixture/baseline": "a".repeat(64) }) })
        }),
      )
      yield* Effect.scoped(
        Effect.gen(function* () {
          const reopened = yield* ServerFetch.makeWithContext({
            app: { version: "2.4.5-mkchad.1" },
            database: { path: filename },
            config: { directory: tmp.path, project: false },
            models: { fetch: false },
            fs: { filewatcher: false },
          })
          const database = Context.get(reopened.context, Database.Service)
          expect(yield* V1Migration.status().pipe(Effect.provideContext(reopened.context))).toEqual({
            status: "completed",
          })
          expect(
            yield* database.db.all("SELECT id FROM session_message WHERE session_id = 'ses_history' ORDER BY seq"),
          ).toEqual([
            { id: "msg_user" },
            { id: "msg_answer" },
            { id: "msg_compact" },
            { id: "msg_continue" },
            { id: "msg_new_compact" },
          ])
          expect(yield* database.db.get("SELECT COUNT(*) AS count FROM migration")).toEqual({
            count: migrations.length,
          })
          expect(yield* database.db.get("SELECT value FROM kv WHERE key = 'migration.v1-v2'")).toEqual({
            value: '{"phase":"completed"}',
          })
          if (format === "released") {
            expect(
              yield* database.db.get("SELECT current_values FROM instruction_state WHERE session_id = 'ses_history'"),
            ).toEqual({ current_values: JSON.stringify({ "fixture/baseline": "a".repeat(64) }) })
            expect(yield* database.db.get("SELECT value FROM instruction_blob")).toEqual({
              value: '"frozen historical baseline"',
            })
            expect(
              yield* database.db.get("SELECT time_created, time_updated FROM kv WHERE key = 'migration.v1-v2'"),
            ).toEqual({ time_created: 91, time_updated: 92 })
            expect(yield* database.db.get("SELECT id FROM event WHERE id = 'event_native'")).toEqual({
              id: "event_native",
            })
          }
        }),
      )
    }),
    { timeout: 30_000 },
  )
