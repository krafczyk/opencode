import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Cause, Context, Effect, Exit, Layer } from "effect"
import { Database } from "@opencode/core/database/database"
import { sqliteLayer } from "@opencode/core/database/sqlite.bun"
import { Sqlite } from "@opencode/core/database/sqlite"
import { Global } from "@opencode/util/global"
import { migrations } from "@opencode/core/database/migration.gen"
import { tmpdir } from "./fixture/tmpdir"

const descriptors = (filename: string) =>
  process.platform !== "linux"
    ? undefined
    : readdirSync("/proc/self/fd").filter((fd) => {
        // Only inspect this test process's descriptors for the synthetic database.
        try {
          return readlinkSync(`/proc/self/fd/${fd}`) === filename
        } catch {
          return false
        }
      }).length

describe("sqlite.bun bootstrap contention", () => {
  for (const mode of ["short", "persistent"] as const) {
    test(`${mode} bootstrap lock`, async () => {
      await using tmp = await tmpdir("sqlite-bootstrap-")
      const sqlite = await import("bun:sqlite")
      const filename = join(tmp.path, "opencode.db")
      const holder = Bun.spawn({
        cmd: [process.execPath, join(import.meta.dir, "fixture/sqlite-bootstrap-lock.ts"), tmp.path, mode],
        env: process.env,
        stdout: "pipe",
        stderr: "pipe",
      })
      try {
        const deadline = Date.now() + 5000
        while (!existsSync(join(tmp.path, "held.json")) && Date.now() < deadline) await Bun.sleep(5)
        expect(existsSync(join(tmp.path, "held.json"))).toBe(true)
        const held = await Bun.file(join(tmp.path, "held.json")).json()
        expect(held.inTransaction).toBe(true)

        // This real probe pins the conflict to WAL setup, before migrations/writes.
        const probe = new sqlite.Database(filename)
        try {
          probe.run("PRAGMA busy_timeout = 0")
          expect(() => probe.run("PRAGMA journal_mode = WAL")).toThrow(
            expect.objectContaining({ code: "SQLITE_BUSY", errno: 5 }),
          )
        } finally {
          probe.close()
        }
        expect(descriptors(filename)).toBe(process.platform === "linux" ? 0 : undefined)

        const startedAt = Date.now()
        const opening = { at: 0 }
        const result = await Effect.runPromiseExit(
          Effect.gen(function* () {
            const context = yield* Layer.build(
              Database.layerFromClient.pipe(
                Layer.provideMerge(
                  sqliteLayer({
                    // Arm external release at the real constructor, not earlier async setup.
                    get filename() {
                      opening.at = Date.now()
                      writeFileSync(join(tmp.path, "opening"), "")
                      return filename
                    },
                  }),
                ),
              ),
            )
            const database = Context.get(context, Database.Service)
            expect(yield* database.db.get("PRAGMA journal_mode")).toEqual({ journal_mode: "wal" })
            expect(yield* database.db.get("PRAGMA busy_timeout")).toEqual({ timeout: 5000 })
            expect(yield* database.db.get("PRAGMA foreign_keys")).toEqual({ foreign_keys: 1 })
            expect(yield* database.db.get("SELECT count(*) AS count FROM migration")).toEqual({
              count: migrations.length,
            })
            return Context.get(context, Sqlite.Native) as InstanceType<typeof sqlite.Database>
          }).pipe(Effect.scoped, Effect.provideService(Global.Service, Global.make({ data: tmp.path }))),
        )
        const finishedAt = Date.now()
        const elapsed = finishedAt - startedAt
        expect(descriptors(filename)).toBe(process.platform === "linux" ? 0 : undefined)
        console.info(
          "sqlite bootstrap receipt",
          JSON.stringify({
            mode,
            heldAt: held.heldAt,
            startedAt,
            openingAt: opening.at,
            finishedAt,
            elapsed,
            result: result._tag,
            cause: Exit.isFailure(result) ? Cause.pretty(result.cause) : undefined,
          }),
        )

        if (mode === "short") {
          expect(Exit.isSuccess(result)).toBe(true)
          if (!Exit.isSuccess(result)) throw new Error("Expected successful bootstrap", { cause: result.cause })
          expect(() => result.value.query("SELECT 1")).toThrow()
          expect(await holder.exited).toBe(0)
          const released = await Bun.file(join(tmp.path, "released.json")).json()
          expect(released.reason).toBe("controlled")
          expect(held.heldAt).toBeLessThanOrEqual(opening.at)
          expect(opening.at).toBeGreaterThanOrEqual(startedAt)
          expect(released.openingAt).toBeGreaterThanOrEqual(opening.at)
          expect(released.releasedAt).toBeGreaterThan(opening.at)
          expect(finishedAt).toBeGreaterThanOrEqual(released.releasedAt)
          expect(elapsed).toBeGreaterThanOrEqual(700)
          expect(elapsed).toBeLessThan(10_000)
          console.info("sqlite lock release receipt", JSON.stringify(released))
          return
        }

        expect(Exit.isFailure(result)).toBe(true)
        if (!Exit.isFailure(result)) throw new Error("Expected bounded bootstrap refusal")
        expect(result.cause.reasons).toContainEqual(
          expect.objectContaining({
            _tag: "Die",
            defect: expect.objectContaining({ code: "SQLITE_BUSY", errno: 5 }),
          }),
        )
        expect(elapsed).toBeGreaterThanOrEqual(4500)
        expect(elapsed).toBeLessThan(10_000)
        expect(existsSync(join(tmp.path, "released.json"))).toBe(false)
      } finally {
        writeFileSync(join(tmp.path, "stop"), "")
        expect(await holder.exited).toBe(0)
        expect(await new Response(holder.stderr).text()).toBe("")
        expect((await Bun.file(join(tmp.path, "released.json")).json()).reason).not.toBe("watchdog")
      }
    }, 20_000)
  }
})
