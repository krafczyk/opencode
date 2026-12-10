/**
 * Disposable pinned-v2 execution fixture. Imports only host primitives, never
 * OpenCode startup modules. Environment isolation precedes every child import.
 * This is a qualification harness, not a sandbox for arbitrary commands.
 */
import path from "node:path"
import { mkdir, readFile } from "node:fs/promises"
import { appendFileSync, closeSync, openSync, writeFileSync } from "node:fs"
import { createHash, randomBytes } from "node:crypto"

const tasks = [
  "/tmp/mkchad-v1/opencode-v2-port/u2",
  "/tmp/mkchad-v1/opencode-v2-port/u3",
  "/data1/matthew/mkchad-v1-v2/u8",
  "/data1/matthew/mkchad-v1-v2/v245/fixtures",
  "/data1/matthew/mkchad-v1-v2/v245/build",
  "/data1/matthew/mkchad-v1-v2/v251/fixtures",
  "/data1/matthew/mkchad-v1-v2/v251/build",
]

/** Recorded owned child identity and retained logs; never authority to signal a PID after restart. */
export type ProcessEvidence = {
  command: string[]
  pid?: number
  stdout: string
  stderr: string
  artifact?: SourceIdentity & { sha256: string }
  exitCode?: number
  reason?: "spawn-failed" | "timeout" | "interrupted" | "closed" | "stopped" | "teardown-timeout"
}

/** Caller-supplied full lowercase Git commit/tree hashes of the build source, separate from the measured executable SHA-256. */
export type SourceIdentity = { commit: string; tree: string }

/** Observational fixture evidence. Contains only synthetic/local inputs; does not establish managed capability parity. */
export type FixtureEvidence = {
  root: string
  inputs: string[]
  processes: ProcessEvidence[]
  artifact?: SourceIdentity & { executable: string; sha256: string; bun: string }
  readiness?: { url: string; pid: number; version: string }
}

/**
 * Create a new, exclusive absolute root beneath a declared U2/U3 task directory
 * or an explicitly authorized U8/v2.4.5/v2.5.1 data-volume task directory.
 * Returns an async-disposable fixture with a frozen clean environment, local
 * deterministic provider, owned child handles and retained evidence.json/logs.
 * Throws on existing/out-of-scope roots or filesystem failures. Never reads the
 * caller's environment or credentials and never removes fixture paths.
 */
export async function createFixture(root: string) {
  if (!path.isAbsolute(root) || path.resolve(root) !== root || !tasks.some((task) => root.startsWith(task + "/")))
    throw new Error("fixture isolation requires a new absolute declared task root")
  await mkdir(root, { mode: 0o700 })
  const directories = {
    HOME: "home",
    OPENCODE_TEST_HOME: "home",
    XDG_CONFIG_HOME: "config",
    XDG_DATA_HOME: "data",
    XDG_STATE_HOME: "state",
    XDG_CACHE_HOME: "cache",
    XDG_RUNTIME_DIR: "runtime",
    XDG_CONFIG_DIRS: "config-dirs",
    XDG_DATA_DIRS: "data-dirs",
    TMPDIR: "tmp",
    TMP: "tmp",
    TEMP: "tmp",
    BUN_INSTALL: "bun",
    BUN_INSTALL_CACHE_DIR: "cache/bun-install",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "cache/bun-transpiler",
    npm_config_cache: "cache/npm",
    OPENCODE_CONFIG_DIR: "config/opencode",
  }
  await Promise.all(
    [...new Set([...Object.values(directories), "data/opencode", "state/opencode", "project", "logs", "bin"])].map(
      (directory) => mkdir(path.join(root, directory), { recursive: true, mode: 0o700 }),
    ),
  )
  await Bun.write(
    path.join(root, "config/opencode/opencode.json"),
    Bun.file(path.join(import.meta.dir, "../../packages/cli/test/fixtures/mkchad-v2/opencode.json")),
  )
  await Bun.write(path.join(root, "config/npm-user.conf"), "")
  await Bun.write(path.join(root, "config/npm-global.conf"), "")
  await Bun.write(path.join(root, "models.json"), "{}\n")
  const provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== "/v1/chat/completions") return new Response(null, { status: 404 })
      if (request.headers.get("authorization") !== "Bearer mkchad-synthetic-provider-key")
        return new Response(null, { status: 401 })
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const body: unknown = await request.json().catch(() => undefined)
      if (!body || typeof body !== "object" || !("model" in body) || body.model !== "chat")
        return new Response(null, { status: 400 })
      const base = { id: "chatcmpl-mkchad-fixture", created: 1, model: "chat" }
      const usage = { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 }
      if (!("stream" in body) || body.stream !== true)
        return Response.json({
          ...base,
          object: "chat.completion",
          choices: [
            { index: 0, message: { role: "assistant", content: "MkChad fixture response." }, finish_reason: "stop" },
          ],
          usage,
        })
      const frames = [
        {
          ...base,
          object: "chat.completion.chunk",
          choices: [
            { index: 0, delta: { role: "assistant", content: "MkChad fixture response." }, finish_reason: null },
          ],
        },
        { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
      ]
      return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") + "data: [DONE]\n\n", {
        headers: { "Content-Type": "text/event-stream" },
      })
    },
  })
  const env: Readonly<Record<string, string>> = Object.freeze({
    ...Object.fromEntries(Object.entries(directories).map(([key, directory]) => [key, path.join(root, directory)])),
    PATH: "/usr/sbin:/usr/bin:/bin",
    SHELL: "/bin/sh",
    LANG: "C.UTF-8",
    TERM: "xterm-256color",
    PWD: path.join(root, "project"),
    npm_config_userconfig: path.join(root, "config/npm-user.conf"),
    npm_config_globalconfig: path.join(root, "config/npm-global.conf"),
    npm_config_prefix: path.join(root, "bin"),
    OPENCODE_DB: path.join(root, "data/opencode/fixture.db"),
    OPENCODE_CONFIG: path.join(root, "config/opencode/opencode.json"),
    OPENCODE_PASSWORD: randomBytes(32).toString("base64url"),
    OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_MODELS_PATH: path.join(root, "models.json"),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_FILEWATCHER: "1",
    OPENCODE_DISABLE_FFF: "1",
    MKCHAD_FIXTURE_PROVIDER_URL: provider.url.toString().replace(/\/$/, ""),
  })
  const record: FixtureEvidence = {
    root,
    inputs: [
      ...Object.values(directories).map((directory) => path.join(root, directory)),
      env.OPENCODE_CONFIG,
      env.OPENCODE_MODELS_PATH,
      env.npm_config_userconfig,
      env.npm_config_globalconfig,
      ...[env.OPENCODE_DB, path.join(root, "data/opencode/opencode-next.db")].flatMap((file) => [
        file,
        file + "-wal",
        file + "-shm",
        file + "-journal",
      ]),
      path.join(root, "data/opencode/auth.json"),
      path.join(root, "home/.claude"),
      path.join(root, "home/.agents"),
      path.join(root, "config/opencode/cli.json"),
      path.join(root, "config/opencode/tui.json"),
      path.join(root, "state/opencode/kv.json"),
      path.join(root, "config/opencode/service*.json"),
      path.join(root, "state/opencode/service*.json"),
    ],
    processes: [],
  }
  const save = () =>
    writeFileSync(path.join(root, "evidence.json"), JSON.stringify(record, null, 2) + "\n", { mode: 0o600 })
  const children: { stop: (reason?: ProcessEvidence["reason"]) => Promise<void> }[] = []
  let closed: Promise<void> | undefined
  try {
    save()
  } catch (error) {
    provider.stop(true)
    throw error
  }

  /**
   * Spawn an explicit command (string argv) in the isolated project, with file-backed
   * stdout/stderr (terminal mode combines them in stdout at 120x40). Optional
   * terminal:true attaches an owned Bun PTY. Optional env must exactly equal fixture.env; missing, overridden
   * or inherited fields throw before startup. Spawn errors retain partial evidence.
   * The returned handle owns bounded wait/stop; there is no PID-based recovery.
   */
  function spawn(command: string[], options: { env?: Readonly<Record<string, string>>; terminal?: boolean } = {}) {
    if (closed) throw new Error("fixture closed")
    const candidate = options.env ?? env
    if (
      Object.keys(candidate).length !== Object.keys(env).length ||
      Object.entries(env).some(([key, value]) => candidate[key] !== value)
    )
      throw new Error("fixture isolation environment missing, overridden or inherited")
    const item: ProcessEvidence = {
      command: [...command],
      stdout: path.join(root, `logs/${record.processes.length}.stdout`),
      stderr: path.join(root, `logs/${record.processes.length}.stderr`),
      ...(record.artifact?.executable === command[0]
        ? { artifact: { commit: record.artifact.commit, tree: record.artifact.tree, sha256: record.artifact.sha256 } }
        : {}),
    }
    record.processes.push(item)
    save()
    const stdout = openSync(item.stdout, "wx", 0o600)
    const stderr = openSync(item.stderr, "wx", 0o600)
    const child = (() => {
      try {
        return Bun.spawn(command, {
          cwd: env.PWD,
          env: candidate,
          stdin: "ignore",
          stdout,
          stderr,
          ...(options.terminal
            ? {
                terminal: {
                  cols: 120,
                  rows: 40,
                  data(_terminal, data) {
                    appendFileSync(item.stdout, data)
                  },
                },
              }
            : {}),
        })
      } catch (error) {
        item.reason = "spawn-failed"
        save()
        throw error
      } finally {
        closeSync(stdout)
        closeSync(stderr)
      }
    })()
    item.pid = child.pid
    const exited = child.exited.then((code) => {
      child.terminal?.close()
      item.exitCode = code
      save()
      return code
    })
    let stopping: Promise<void> | undefined
    const handle = {
      pid: child.pid,
      stdout: item.stdout,
      stderr: item.stderr,
      /** Send a string to this child's owned PTY. Returns accepted bytes; throws for non-terminal or closed handles. */
      write(data: string) {
        if (!child.terminal || child.terminal.closed) throw new Error("fixture terminal unavailable")
        return child.terminal.write(data)
      },
      /** Observe the retained child handle; performs no discovery, signaling or recovery. */
      running: () => child.exitCode === null && child.signalCode === null,
      /** Stop only this live child handle, TERM then KILL with two 500ms bounds. Idempotent; throws if exit cannot be proven. Logs/paths remain. */
      stop(reason: ProcessEvidence["reason"] = "stopped") {
        if (stopping) return stopping
        stopping = (async () => {
          item.reason ??= reason
          try {
            if (!handle.running()) return
            child.kill("SIGTERM")
            if (await settled(exited, 500)) return
            if (handle.running()) child.kill("SIGKILL")
            if (await settled(exited, 500)) return
            item.reason = "teardown-timeout"
            throw new Error("fixture teardown timeout; owned evidence retained")
          } finally {
            save()
          }
        })()
        return stopping
      },
      /** Wait up to timeoutMs (default 10s, max 60s), or AbortSignal interruption. Returns exit code; on timeout/abort stops this child then throws, retaining partial evidence. */
      async wait(options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
        const deadline = Date.now() + bounded(options.timeoutMs ?? 10_000)
        while (handle.running()) {
          const reason = options.signal?.aborted ? "interrupted" : Date.now() >= deadline ? "timeout" : undefined
          if (reason) {
            await handle.stop(reason)
            throw new Error(`fixture ${reason}; evidence retained`)
          }
          await settled(exited, Math.min(25, Math.max(1, deadline - Date.now())))
        }
        return exited
      },
    }
    children.push(handle)
    save()
    return handle
  }

  /** Stop all in-memory owned handles and the local provider. Idempotent; preserves paths and errors, never adopts serialized evidence or deletes files. */
  function close() {
    if (closed) return closed
    closed = (async () => {
      provider.stop(true)
      const results = await Promise.allSettled(children.map((child) => child.stop("closed")))
      save()
      const failure = results.find((result) => result.status === "rejected")
      if (failure?.status === "rejected") throw failure.reason
    })()
    return closed
  }

  return {
    root,
    env,
    spawn,
    close,
    /** Return an observational copy of local evidence; no state discovery, repair, signaling or startup. */
    async evidence(): Promise<FixtureEvidence> {
      return structuredClone(record)
    },
    /** Async disposal stops owned handles; retains logs, database inputs and evidence on success/failure/interruption. */
    [Symbol.asyncDispose]: close,
    /**
     * Start a native executable beneath a declared task directory using foreground serve on
     * loopback port 0. SourceIdentity is caller build provenance, not inferred
     * from version. Records measured SHA-256. Waits at most timeoutMs (default
     * 30s, max 60s) for authenticated /api/info matching the child PID and tmp root,
     * and verifies anonymous refusal. Returns info, URL, child and explicit TUI
     * --server args. On startup failure/timeout/abort stops only the owned child
     * and throws; never uses native service registry, replacement or recovery.
     */
    async serve(
      executable: string,
      source: SourceIdentity,
      options: { timeoutMs?: number; signal?: AbortSignal } = {},
    ) {
      if (
        !path.isAbsolute(executable) ||
        path.resolve(executable) !== executable ||
        !tasks.some((task) => executable.startsWith(task + "/"))
      )
        throw new Error("fixture isolation requires an executable beneath a declared task root")
      if (![source.commit, source.tree].every((value) => /^[a-f0-9]{40}$/.test(value)))
        throw new Error("fixture requires exact source commit and tree")
      const deadline = Date.now() + bounded(options.timeoutMs ?? 30_000)
      if (options.signal?.aborted) throw new Error("fixture interrupted before startup")
      record.readiness = undefined
      record.artifact = {
        ...source,
        executable,
        sha256: createHash("sha256")
          .update(await readFile(executable))
          .digest("hex"),
        bun: Bun.version,
      }
      save()
      const child = spawn([executable, "serve", "--hostname", "127.0.0.1", "--port", "0"])
      try {
        while (child.running() && Date.now() < deadline && !options.signal?.aborted) {
          const match = /server listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(await Bun.file(child.stdout).text())
          if (!match) {
            await Bun.sleep(25)
            continue
          }
          const url = match[1]
          const signal = AbortSignal.any([
            AbortSignal.timeout(Math.min(1000, Math.max(1, deadline - Date.now()))),
            ...(options.signal ? [options.signal] : []),
          ])
          const response = await fetch(url + "/api/info", {
            headers: { Authorization: `Basic ${Buffer.from(`opencode:${env.OPENCODE_PASSWORD}`).toString("base64")}` },
            signal,
          }).catch(() => undefined)
          if (!response?.ok) {
            await Bun.sleep(25)
            continue
          }
          const info: unknown = await response.json()
          if (
            !info ||
            typeof info !== "object" ||
            !("pid" in info) ||
            info.pid !== child.pid ||
            !("version" in info) ||
            typeof info.version !== "string" ||
            !("paths" in info) ||
            !info.paths ||
            typeof info.paths !== "object" ||
            !("tmp" in info.paths) ||
            info.paths.tmp !== path.join(root, "tmp/opencode")
          )
            throw new Error("fixture readiness identity/path mismatch")
          const anonymous = await fetch(url + "/api/info", { signal })
          if (anonymous.status !== 401) throw new Error("fixture endpoint did not require authentication")
          record.readiness = { url, pid: child.pid, version: info.version }
          save()
          return {
            url,
            info: { ...record.readiness, paths: { tmp: info.paths.tmp } },
            process: child,
            tuiArgs: ["--server", url],
          }
        }
        if (options.signal?.aborted) throw new Error("fixture interrupted")
        if (child.running()) throw new Error("fixture startup timeout")
        throw new Error("fixture startup failed")
      } catch (error) {
        await child.stop(options.signal?.aborted ? "interrupted" : Date.now() >= deadline ? "timeout" : "stopped")
        throw error
      }
    },
  }
}

function bounded(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > 60_000) throw new Error("fixture timeout must be 1..60000ms")
  return value
}

async function settled(exited: Promise<number>, timeout: number) {
  const pending = Promise.withResolvers<false>()
  const timer = setTimeout(() => pending.resolve(false), timeout)
  try {
    return await Promise.race([exited.then(() => true), pending.promise])
  } finally {
    clearTimeout(timer)
  }
}
