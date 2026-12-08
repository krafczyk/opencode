import path from "node:path"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { TestAI } from "@opencode/ai/testing"
import { LanguageModel, StreamEvent } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/internal/protocols"
import { EffectDrizzleSqlite } from "@opencode/core/database/drizzle"
import { DatabaseMigration } from "@opencode/core/database/migration"
import { migrations } from "@opencode/core/database/migration.gen"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { Global } from "@opencode/util/global"
import { Effect, Stream } from "effect"
import { sql } from "drizzle-orm"

/** Offline summary transport recording actual requests; it never opens a provider connection. */
export const summaryClient = (requests: string[]) =>
  TestAI.layer({
    generate: () => Effect.die(new Error("unused")),
    stream: (request) => {
      requests.push(JSON.stringify(request))
      return Stream.make(
        StreamEvent.textDelta({ id: "summary", text: "## Objective\n- continued summary" }),
        StreamEvent.finish({ reason: "stop" }),
      )
    },
  })

/** Synthetic resolved model used only with the offline summary transport. */
export const summaryModel = SessionRunnerModel.resolved(
  LanguageModel.make({
    id: "test",
    provider: "test",
    api: OpenAIChat.api.with({ baseURL: "https://unused.invalid", metadataKey: "test" }),
  }),
  {
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    cost: [],
    limit: { context: 200_000, output: 32_000 },
  },
)

/**
 * Creates a synthetic pre-split or released-schema database using the actual migration
 * registry cutoffs at c0f406d553. Inserts no credentials or execution claims. Closes
 * its SQLite connection before returning; the caller owns the filename/directory.
 */
export const seedHistory = (filename: string, directory: string, format: "legacy" | "released") =>
  Effect.gen(function* () {
    const db = yield* EffectDrizzleSqlite.makeWithDefaults()
    yield* DatabaseMigration.applyOnly(
      db,
      migrations.filter(
        (migration) =>
          migration.id <=
          (format === "legacy"
            ? "20260622202450_simplify_session_input"
            : "20261007190000_azure_cli_external_credential"),
      ),
    )
    yield* db.run(
      sql`INSERT INTO project (id, worktree, sandboxes, time_created, time_updated) VALUES ('fixture', ${directory}, '[]', 1, 2)`,
    )
    yield* db.run(
      sql`INSERT INTO ${sql.identifier(format === "legacy" ? "session" : "session_v2")} (id, project_id, slug, directory, title, version, time_created, time_updated) VALUES ('ses_history', 'fixture', 'history', ${directory}, 'Synthetic history', ${format === "legacy" ? "1" : "2.0.26-mkchad.1"}, 1, 2)`,
    )
    if (format === "released") {
      const rows = [
        {
          id: "msg_user",
          type: "user",
          data: {
            text: "Original prompt",
            files: [{ data: "aGk=", mime: "text/plain", name: "inline.txt", source: { type: "inline" } }],
            time: { created: 1 },
          },
        },
        {
          id: "msg_answer",
          type: "assistant",
          data: {
            agent: "build",
            model: { providerID: "test", id: "test" },
            content: [{ type: "text", text: "Original answer", state: { signature: "retained" } }],
            time: { created: 2, completed: 3 },
          },
        },
        {
          id: "msg_compact",
          type: "compaction",
          data: {
            status: "completed",
            reason: "manual",
            summary: "Historical summary",
            recent: "[User]: Original prompt\n\n[Assistant]: Original answer",
            time: { created: 4 },
          },
        },
        { id: "msg_continue", type: "user", data: { text: "Continue after migration", time: { created: 5 } } },
      ]
      yield* Effect.forEach(rows, (row, seq) =>
        db.run(
          sql`INSERT INTO session_message VALUES (${row.id}, 'ses_history', ${row.type}, ${seq}, ${seq + 1}, ${seq + 1}, ${JSON.stringify(row.data)})`,
        ),
      )
      yield* db.run(sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES ('ses_history', 3)`)
      // A completed released import has this durable marker. Obsolete V1 tables
      // may remain beside canonical V2 history, but must never trigger replay.
      yield* db.run(sql`INSERT INTO kv VALUES ('migration.v1-v2', '{"phase":"completed"}', 91, 92)`)
      yield* db.run(
        sql`INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES ('event_native', 'ses_history', 3, 1, 'session.renamed.1', '{"title":"Synthetic history"}')`,
      )
      yield* db.run(sql`INSERT INTO instruction_blob VALUES (${"a".repeat(64)}, '"frozen historical baseline"')`)
      yield* db.run(
        sql`INSERT INTO instruction_state VALUES ('ses_history', 0, 0, ${JSON.stringify({ "fixture/baseline": "a".repeat(64) })}, ${JSON.stringify({ "fixture/baseline": "a".repeat(64) })})`,
      )
      return
    }
    yield* Effect.forEach(
      [
        { id: "msg_user", created: 1 },
        { id: "msg_compact", created: 4 },
        { id: "msg_continue", created: 6 },
      ],
      (user) =>
        db.run(
          sql`INSERT INTO message VALUES (${user.id}, 'ses_history', ${user.created}, ${user.created}, ${JSON.stringify({ role: "user", time: { created: user.created }, agent: "build", model: { providerID: "test", modelID: "test" } })})`,
        ),
    )
    yield* Effect.forEach(
      [
        { id: "msg_answer", parentID: "msg_user", time: 2 },
        { id: "msg_summary", parentID: "msg_compact", time: 5 },
      ],
      (answer) =>
        db.run(
          sql`INSERT INTO message VALUES (${answer.id}, 'ses_history', ${answer.time}, ${answer.time + 1}, ${JSON.stringify({ role: "assistant", summary: answer.id === "msg_summary", parentID: answer.parentID, agent: "build", mode: "build", modelID: "test", providerID: "test", path: { cwd: directory, root: directory }, cost: 0, tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: answer.time, completed: answer.time + 1 } })})`,
        ),
    )
    yield* Effect.forEach(
      [
        { id: "prt_1", message: "msg_user", data: { type: "text", text: "Original prompt" } },
        {
          id: "prt_2",
          message: "msg_user",
          data: { type: "file", mime: "text/plain", filename: "inline.txt", url: "data:text/plain;base64,aGk=" },
        },
        { id: "prt_3", message: "msg_answer", data: { type: "text", text: "Original answer" } },
        { id: "prt_4", message: "msg_compact", data: { type: "compaction", auto: false, tail_start_id: "msg_user" } },
        { id: "prt_5", message: "msg_summary", data: { type: "text", text: "Historical summary" } },
        { id: "prt_6", message: "msg_continue", data: { type: "text", text: "Continue after migration" } },
      ],
      (part) =>
        db.run(
          sql`INSERT INTO part VALUES (${part.id}, ${part.message}, 'ses_history', 1, 2, ${JSON.stringify(part.data)})`,
        ),
    )
  }).pipe(
    Effect.provide(SqliteClient.layer({ filename, disableWAL: true })),
    Effect.provideService(Global.Service, Global.make({ data: path.dirname(filename) })),
    Effect.scoped,
  )
