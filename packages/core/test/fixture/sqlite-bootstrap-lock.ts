import { Database } from "bun:sqlite"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// A separate event loop must release the lock while Bun's synchronous open waits.
const [directory, mode] = process.argv.slice(2)
const native = new Database(join(directory, "opencode.db"))
native.run("CREATE TABLE _bootstrap_lock (id INTEGER PRIMARY KEY)")
native.run("PRAGMA journal_mode = DELETE")
native.run("BEGIN EXCLUSIVE")
const heldAt = Date.now()
writeFileSync(join(directory, "held.json"), JSON.stringify({ heldAt, inTransaction: native.inTransaction }))

let openingAt: number | undefined
let timer: ReturnType<typeof setTimeout> | undefined
const release = (reason: string) => {
  clearInterval(poll)
  clearTimeout(watchdog)
  clearTimeout(timer)
  native.run("ROLLBACK")
  native.close()
  writeFileSync(join(directory, "released.json"), JSON.stringify({ heldAt, openingAt, releasedAt: Date.now(), reason }))
}
const watchdog = setTimeout(() => release("watchdog"), 15_000)
const poll = setInterval(() => {
  if (existsSync(join(directory, "stop"))) return release("stop")
  if (openingAt !== undefined || !existsSync(join(directory, "opening"))) return
  openingAt = Date.now()
  if (mode === "short") timer = setTimeout(() => release("controlled"), 750)
}, 5)
