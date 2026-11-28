/** R1/R20/R22 opt-in installed qualification; execution profile and timing remain explicit. */
import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "node:os"
import { stripVTControlCharacters } from "node:util"
import { OpenCode } from "@opencode/client"
import { AppArchive } from "../src/app-archive"
import { brotliDecompressSync } from "node:zlib"
import { checkCompatibility, source } from "../src/mkchad-provenance"

function smokeTiming(value = "1") {
  const scale = Number(value)
  if (!Number.isFinite(scale) || scale < 1 || scale > 10)
    throw new Error("MKCHAD_SMOKE_TIMEOUT_SCALE must be a finite number in 1..10")
  return { scale, deadline: (ms: number) => Math.ceil(ms * scale) }
}

const timing = smokeTiming(process.env.MKCHAD_SMOKE_TIMEOUT_SCALE)
const executionProfile = process.env.MKCHAD_SMOKE_EXECUTION_PROFILE ?? "direct-native"
if (!["direct-native", "docker-emulated-arm64"].includes(executionProfile))
  throw new Error("Unsupported MKCHAD_SMOKE_EXECUTION_PROFILE")
const updaterTestTimeout = timing.deadline(executionProfile === "docker-emulated-arm64" ? 20_000 : 5000)

test.each(["", "0", "-1", "10.1", "NaN", "Infinity", "invalid"])("smoke timing refuses %j", (value) => {
  expect(() => smokeTiming(value)).toThrow("finite number in 1..10")
})

test("smoke timing preserves defaults and scales bounded emulation deadlines", () => {
  expect(smokeTiming().deadline(1000)).toBe(1000)
  expect(smokeTiming("4").deadline(1000)).toBe(4000)
  expect(smokeTiming("1.5").deadline(30)).toBe(45)
  expect(smokeTiming("10").deadline(180_000)).toBe(1_800_000)
})

function embeddedPtyOutput<T extends { text: string }>(snapshot: T) {
  return snapshot.text.includes("U29_EMBEDDED_PTY") ? snapshot : undefined
}

test.each(["", "unrelated terminal output"])(
  "embedded PTY output rejects metadata-only sentinel with text %j",
  (text) => {
    const snapshot = { info: { args: ["-c", "printf U29_EMBEDDED_PTY; exec cat"] }, text }
    expect(embeddedPtyOutput(snapshot)).toBeUndefined()
  },
)

test("embedded PTY output accepts the sentinel in terminal text", () => {
  const snapshot = { info: { args: [] }, text: "before U29_EMBEDDED_PTY after" }
  expect(embeddedPtyOutput(snapshot)).toBe(snapshot)
})

test(
  "all managed updater entrypoints refuse before acquiring installation services",
  async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        "--define",
        'OPENCODE_VERSION="2.0.26-mkchad.1"',
        "-e",
        `
    const { Effect } = await import("effect");
    const { Updater } = await import("./src/services/updater.ts");
    delete process.env.OPENCODE_DISABLE_AUTOUPDATE;
    globalThis.fetch = Object.assign(() => { throw new Error("unexpected network"); }, { preconnect: fetch.preconnect });
    await Effect.runPromise(Effect.gen(function* () {
      const service = yield* Updater.Service;
      const run = yield* service.run(() => { throw new Error("unexpected install callback"); });
      const check = yield* service.check();
      const method = yield* service.method();
      const errors = [];
      for (const action of [service.apply("9.9.9"), service.latest(), ...Updater.methods.flatMap(method =>
        [service.latest(method), service.upgrade(method, "9.9.9")])]) {
        errors.push(yield* action.pipe(Effect.match({ onFailure: error => error.message, onSuccess: () => "unexpected success" })));
      }
      console.log(JSON.stringify({ run, check, method, errors, removal: Updater.methods.map(method => service.removal(method) ?? null) }));
    }).pipe(Effect.provide(Updater.layer)));
  `,
      ],
      { cwd: path.resolve(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" },
    )
    const timer = setTimeout(() => child.kill("SIGKILL"), timing.deadline(15_000))
    try {
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(code).toBe(0)
      const result = JSON.parse(stdout.trim())
      expect(result.run).toBeUndefined()
      expect(result.method).toBeUndefined()
      expect(result.check).toMatchObject({ type: "unavailable", message: expect.stringContaining("MkChad manages") })
      expect(result.removal).toEqual(Array(7).fill(null))
      expect(result.errors).toHaveLength(16)
      expect(result.errors.every((message: string) => message.includes("MkChad manages"))).toBe(true)
    } finally {
      clearTimeout(timer)
      if (child.exitCode === null) child.kill("SIGKILL")
      await child.exited
    }
  },
  updaterTestTimeout,
)

test("release workflow admits the v2 source and qualifies native U3 layouts before upload", async () => {
  const workflow = await Bun.file(path.resolve(import.meta.dir, "../../../.github/workflows/mkchad-release.yml")).text()
  expect(workflow).toContain("refs/heads/mkchad-v1-2:refs/remotes/origin/mkchad-v1-2")
  expect(workflow).toContain('git merge-base --is-ancestor "$tag_commit" origin/mkchad-v1-2')
  expect(workflow).not.toContain("working-directory: packages/opencode")
  expect(workflow).toContain('--build-dir "dist/cli-$TARGET"')
  expect(workflow).toContain("test/mkchad-package-smoke.test.ts")
  expect(workflow).toContain("MKCHAD_SMOKE_SHA256")
  expect(workflow).toContain("MKCHAD_SMOKE_TARGET")
  expect(workflow).toContain("runner: ubuntu-24.04-arm")
  expect(workflow).toContain("if: needs.validate.outputs.publish == 'true'")
  expect(workflow).toContain('"$immutable" == "true"')
  expect(workflow).toContain('cmp -- "$ASSET_DIR/SHA256SUMS" "$published_dir/SHA256SUMS"')
})

const tarball = process.env.MKCHAD_SMOKE_TARBALL
async function installed() {
  const root = process.env.MKCHAD_SMOKE_ROOT ?? (await fs.mkdtemp(path.join(tmpdir(), "mkchad-package-smoke-")))
  if (process.env.MKCHAD_SMOKE_ROOT) await fs.mkdir(root)
  const children: ReturnType<typeof Bun.spawn>[] = []
  const evidence: Record<string, unknown> = {
    root,
    status: "running",
    tarball,
    executionProfile,
    timeoutScale: timing.scale,
    measuredPlatform: process.platform,
    measuredArch: process.arch,
  }
  const save = () => Bun.write(path.join(root, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n")
  const hash = async (file: string) => Bun.SHA256.hash(await Bun.file(file).arrayBuffer(), "hex")
  const required = (name: string) => {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is required for installed qualification`)
    return value
  }
  const env: Record<string, string> = {
    PATH: `${path.dirname(process.execPath)}:/usr/sbin:/usr/bin:/bin`,
    LANG: "C.UTF-8",
    TERM: "xterm-256color",
    SHELL: "/bin/sh",
    OPENCODE_PASSWORD: crypto.randomUUID(),
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
    OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    OPENCODE_DISABLE_FILEWATCHER: "1",
    OPENCODE_DISABLE_FFF: "1",
    DISABLE_TELEMETRY: "1",
  }
  for (const [key, suffix] of Object.entries({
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
    BUN_INSTALL_CACHE_DIR: "cache/bun",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "cache/transpiler",
    npm_config_cache: "cache/npm",
    npm_config_prefix: "prefix",
    OPENCODE_CONFIG_DIR: "config/opencode",
    OPENCODE_SERVICE_DIR: "service",
  })) {
    env[key] = path.join(root, suffix)
    await fs.mkdir(env[key]!, { recursive: true })
  }
  env.OPENCODE_DB = path.join(root, "data/fixture.db")
  for (const key of ["npm_config_userconfig", "npm_config_globalconfig"]) {
    env[key] = path.join(root, key)
    await Bun.write(env[key]!, "")
  }
  const project = path.join(root, "project")
  await fs.mkdir(project)
  env.PWD = project
  env.OPENCODE_MODELS_PATH = path.join(root, "models.json")
  await Bun.write(env.OPENCODE_MODELS_PATH, "{}")
  env.OPENCODE_CONFIG = path.join(env.OPENCODE_CONFIG_DIR!, "opencode.json")
  env.MKCHAD_FIXTURE_PROVIDER_URL = "http://127.0.0.1:9"
  const config = await Bun.file(path.join(import.meta.dir, "fixtures/mkchad-v2/opencode.json")).json()
  await Bun.write(env.OPENCODE_CONFIG, JSON.stringify({ ...config, plugins: [] }))
  const spawn = (argv: string[]) => {
    const id = children.length
    const child = Bun.spawn(argv, {
      cwd: project,
      env,
      stdout: Bun.file(path.join(root, `${id}.stdout`)),
      stderr: Bun.file(path.join(root, `${id}.stderr`)),
    })
    children.push(child)
    return { child, stdout: path.join(root, `${id}.stdout`), stderr: path.join(root, `${id}.stderr`) }
  }
  const wait = async (child: ReturnType<typeof Bun.spawn>, ms = 15_000) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, timing.deadline(ms))
    try {
      const code = await child.exited
      if (timedOut) throw new Error(`Owned command exceeded ${ms}ms`)
      return code
    } finally {
      clearTimeout(timer)
    }
  }
  const until = async <T>(label: string, read: () => Promise<T | undefined>, ms = 15_000): Promise<T> => {
    const end = Date.now() + timing.deadline(ms)
    while (Date.now() < end) {
      const value = await read()
      if (value !== undefined) return value
      await Bun.sleep(timing.deadline(30))
    }
    throw new Error(`Timed out: ${label}`)
  }
  try {
    evidence.sourceCommit = required("MKCHAD_SMOKE_COMMIT")
    evidence.sourceTree = required("MKCHAD_SMOKE_TREE")
    expect(evidence.sourceCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(evidence.sourceTree).toMatch(/^[0-9a-f]{40}$/)
    const target = required("MKCHAD_SMOKE_TARGET")
    if (process.platform !== "linux" || `linux-${process.arch}` !== target)
      throw new Error(`Unavailable native runner for ${target}; measured ${process.platform}-${process.arch}`)
    evidence.target = target
    evidence.tarballSha256 = await hash(tarball!)
    expect(evidence.tarballSha256).toBe(required("MKCHAD_SMOKE_SHA256"))
    const install = spawn([
      required("MKCHAD_SMOKE_NODE"),
      required("MKCHAD_SMOKE_NPM"),
      "install",
      "--offline",
      "--global",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefix",
      env.npm_config_prefix!,
      tarball!,
    ])
    expect(await wait(install.child, 60_000)).toBe(0)
    const executable = path.join(env.npm_config_prefix!, "bin/opencode")
    const manifest = await Bun.file(
      path.join(env.npm_config_prefix!, "lib/node_modules/opencode-ai/package.json"),
    ).json()
    evidence.manifest = manifest
    evidence.executable = executable
    expect(manifest.cpu).toEqual([process.arch])
    expect(manifest.libc).toEqual(["glibc"])
    expect(checkCompatibility(source, manifest.mkchad, source.capabilities)).toEqual({ compatible: true })
    const binarySha256 = await hash(executable)
    const requireExecutable = async (selected: string) => {
      if ((await hash(selected)) !== binarySha256) throw new Error("Selected executable digest mismatch")
    }
    evidence.binarySha256 = binarySha256
    expect(binarySha256).toBe(manifest.mkchad.binarySha256)
    const version = spawn([executable, "--version"])
    expect(await wait(version.child)).toBe(0)
    expect((await Bun.file(version.stdout).text()).trim()).toBe(`opencode v${manifest.version}`)

    // R1/AE2: PATH shadowing is an explicit failed selection, never a version fallback.
    const shadow = path.join(root, "old-bin")
    await fs.mkdir(shadow)
    if (process.env.MKCHAD_SMOKE_SHADOW)
      await fs.symlink(required("MKCHAD_SMOKE_SHADOW"), path.join(shadow, "opencode"))
    else {
      await Bun.write(path.join(shadow, "opencode"), "#!/bin/sh\nprintf 'opencode v1.18.35-mkchad.2\\n'\n")
      await fs.chmod(path.join(shadow, "opencode"), 0o755)
    }
    const selected = Bun.which("opencode", { PATH: `${shadow}:${path.dirname(executable)}:${env.PATH}` })!
    await expect(requireExecutable(selected)).rejects.toThrow("Selected executable digest mismatch")
    evidence.shadowRefused = { selected, actualSha256: await hash(selected), expectedSha256: binarySha256 }
    // A cooperative replacement in the writable prefix must fail the same selection gate.
    const entrypoint = await fs.readlink(executable)
    await fs.unlink(executable)
    try {
      await fs.symlink(selected, executable)
      await expect(requireExecutable(executable)).rejects.toThrow("Selected executable digest mismatch")
      evidence.prefixReplacementRefused = true
    } finally {
      await fs.unlink(executable)
      await fs.symlink(entrypoint, executable)
    }
    await requireExecutable(executable)

    const marker = path.join(root, "native-capabilities.json")
    const plugin = path.join(root, "native-plugin")
    await fs.mkdir(plugin)
    await Bun.write(
      path.join(plugin, "package.json"),
      JSON.stringify({ name: "u29-package-smoke", type: "module", exports: "./index.js" }),
    )
    await Bun.write(
      path.join(plugin, "index.js"),
      `
      import { Plugin } from "@opencode/plugin";
      import { writeFileSync } from "node:fs";
      export default Plugin.define({ id: "u29-package-smoke", setup(ctx) {
        writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ version: ctx.app.version,
          subagentPermissions: ctx.mkchad?.subagentPermissions, subagentScratch: ctx.mkchad?.subagentScratch,
          delivery: typeof ctx.mkchad?.delivery, trackSubagent: typeof ctx.mkchad?.trackSubagent,
          projectText: typeof ctx.mkchad?.projectText }));
      } });`,
    )
    await Bun.write(env.OPENCODE_CONFIG, JSON.stringify({ ...config, plugins: [plugin] }))
    const server = spawn([executable, "serve", "--hostname", "127.0.0.1", "--port", "0"])
    const url = await until(
      "foreground listening",
      async () => /server listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(await Bun.file(server.stdout).text())?.[1],
      30_000,
    )
    const headers = { Authorization: `Basic ${Buffer.from(`opencode:${env.OPENCODE_PASSWORD}`).toString("base64")}` }
    const info = await until(
      "authenticated readiness",
      async () => {
        const response = await fetch(url + "/api/info", {
          headers,
          signal: AbortSignal.timeout(timing.deadline(1000)),
        }).catch(() => undefined)
        return response?.ok ? response.json() : undefined
      },
      30_000,
    )
    evidence.serverInfo = info
    expect(info.pid).toBe(server.child.pid)
    expect(info.version).toBe(manifest.version)
    expect(info.capabilities.persistentPty).toBe(true)
    expect((await fetch(url + "/api/info", { signal: AbortSignal.timeout(timing.deadline(1000)) })).status).toBe(401)
    const client = OpenCode.make({
      baseUrl: url,
      headers,
      fetch: Object.assign(
        (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(timing.deadline(5000)) }),
        { preconnect: fetch.preconnect },
      ),
    })
    const session = await client.session.create({ title: "U29 package", location: { directory: project } })
    const inspected = await client.session.inspect({ sessionID: session.id })
    expect(inspected.session.id).toBe(session.id)
    expect((await client.session.reloadContext({ sessionID: session.id })).type).toBe("idle_complete")
    await client.location.get({ location: { directory: project } })
    const capabilities = await until("native plugin activation", async () =>
      (await Bun.file(marker).exists()) ? Bun.file(marker).json() : undefined,
    )
    expect(capabilities).toEqual({
      version: manifest.version,
      subagentPermissions: true,
      subagentScratch: true,
      delivery: "function",
      trackSubagent: "function",
      projectText: "function",
    })
    evidence.nativeCapabilities = capabilities

    const archive = await Bun.file(required("MKCHAD_SMOKE_WEB")).bytes()
    expect(Bun.SHA256.hash(archive, "hex")).toBe(manifest.mkchad.webSha256)
    const assets = AppArchive.decode(archive)
    const html = await fetch(url + "/", { headers, signal: AbortSignal.timeout(timing.deadline(5000)) })
    expect(html.status).toBe(200)
    const text = await html.text()
    expect(text).toBe(brotliDecompressSync(assets["index.html"]!).toString())
    const script = /src="([^\"]+\.js)"/.exec(text)?.[1]
    expect(script).toBeDefined()
    const web = await fetch(new URL(script!, url), { headers, signal: AbortSignal.timeout(timing.deadline(5000)) })
    expect(web.status).toBe(200)
    const webBytes = new Uint8Array(await web.arrayBuffer())
    expect(webBytes).toEqual(new Uint8Array(brotliDecompressSync(assets[script!.replace(/^\//, "")]!)))
    evidence.web = { archiveSha256: manifest.mkchad.webSha256, script, scriptSha256: Bun.SHA256.hash(webBytes, "hex") }

    const terminal = await client.experimental.persistentPty.create({
      sessionID: session.id,
      command: "/bin/sh",
      args: ["-c", "printf U29_EMBEDDED_PTY; exec cat"],
      cwd: project,
      title: "U29",
      env: {},
    })
    try {
      const snapshot = await until("embedded helper output", async () => {
        const value = await client.experimental.persistentPty.snapshot({ ptyID: terminal.id })
        return embeddedPtyOutput(value)
      })
      const helper = path.join(
        env.XDG_CACHE_HOME!,
        "opencode/bin/opencode-pty",
        `${manifest.mkchad.pty.version}-${manifest.mkchad.pty.sha256.slice(0, 16)}`,
        "opencode-pty",
      )
      expect(await hash(helper)).toBe(manifest.mkchad.pty.sha256)
      evidence.helper = { path: helper, sha256: await hash(helper), snapshot }
    } finally {
      await client.experimental.persistentPty.remove({ ptyID: terminal.id })
      await client.experimental.persistentPty.shutdown()
    }

    const tuiMarker = path.join(root, "tui-capabilities.json")
    const tuiPlugin = path.join(root, "tui-plugin")
    await fs.mkdir(tuiPlugin)
    await Bun.write(
      path.join(tuiPlugin, "package.json"),
      JSON.stringify({ name: "u29-tui-smoke", type: "module", exports: { "./tui": "./tui.js" } }),
    )
    await Bun.write(
      path.join(tuiPlugin, "tui.js"),
      `
      import { writeFileSync } from "node:fs";
      export default { id: "u29-tui-smoke", setup(ctx) {
        writeFileSync(${JSON.stringify(tuiMarker)}, JSON.stringify({ captureSession: typeof ctx.mkchad?.captureSession,
          inspect: typeof ctx.client.session.inspect, reloadContext: typeof ctx.client.session.reloadContext,
          changeDirectory: typeof ctx.client.session.changeDirectory, reloadSelected: typeof ctx.client.location.reloadSelected }));
      } };`,
    )
    await Bun.write(
      path.join(env.OPENCODE_CONFIG_DIR!, "cli.json"),
      JSON.stringify({ animations: false, plugins: [tuiPlugin] }),
    )
    let screen = ""
    const tui = Bun.spawn([executable, project, "--server", url, "--session", session.id], {
      cwd: project,
      env,
      terminal: {
        cols: 120,
        rows: 40,
        data(_terminal, data) {
          screen += new TextDecoder().decode(data)
        },
      },
    })
    children.push(tui)
    try {
      await until("native selected-Session TUI render", async () => {
        const text = stripVTControlCharacters(screen)
        return text.includes("U29 package") && text.includes("Deterministic fixture chat") ? true : undefined
      })
      const tuiCapabilities = await Bun.file(tuiMarker).json()
      expect(tuiCapabilities).toEqual({
        captureSession: "function",
        inspect: "function",
        reloadContext: "function",
        changeDirectory: "function",
        reloadSelected: "function",
      })
      evidence.tui = { capabilities: tuiCapabilities, explicitServer: url }
      tui.kill("SIGTERM")
      await wait(tui, 3000)
    } finally {
      if (tui.exitCode === null && tui.signalCode === null) tui.kill("SIGKILL")
      await tui.exited
      tui.terminal?.close()
      await Bun.write(path.join(root, "tui.log"), screen)
    }
    for (const args of [
      [],
      [manifest.version],
      ...["curl", "npm", "pnpm", "bun", "yarn", "vp", "brew"].map((method) => ["9.9.9", "--method", method]),
    ]) {
      const refused = spawn([executable, "upgrade", ...args])
      expect(await wait(refused.child)).not.toBe(0)
      expect((await Bun.file(refused.stdout).text()) + (await Bun.file(refused.stderr).text())).toContain(
        "MkChad manages",
      )
    }
    expect(await hash(executable)).toBe(binarySha256)
    expect(await Bun.file(path.join(env.HOME!, ".opencode/bin/opencode")).exists()).toBe(false)
    evidence.status = "passed"
  } catch (error) {
    evidence.status = "failed"
    evidence.error = String(error)
    throw error
  } finally {
    const teardownErrors: string[] = []
    for (const child of children.toReversed()) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM")
      await wait(child, 2000).catch((error) => {
        evidence.status = "failed"
        teardownErrors.push(String(error))
      })
    }
    evidence.teardownErrors = teardownErrors
    evidence.children = await Promise.all(
      children.map(async (child) => ({ pid: child.pid, exit: await child.exited, signal: child.signalCode })),
    )
    await save()
    console.log(`U29 installed evidence: ${root}/evidence.json`)
    expect(teardownErrors).toEqual([])
  }
}

test.skipIf(!tarball)(
  "native installed package preserves identity, embedded web/helpers and replacement refusal",
  installed,
  timing.deadline(180_000),
)
