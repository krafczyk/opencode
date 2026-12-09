import { describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { access, chmod, constants, mkdir, readdir, rename } from "node:fs/promises"
import { stripVTControlCharacters } from "node:util"
import { createFixture } from "../../../script/mkchad/fixture"

const root = process.env.MKCHAD_FIXTURE_TEST_ROOT
const bun = process.execPath
const fresh = () => createFixture(path.join(root!, `test-${randomUUID()}`))

test("rejects adjacent or noncanonical fixture roots before filesystem access", async () => {
  for (const root of [
    "/tmp/mkchad-v1/opencode-v2-port/u30/no",
    "/tmp/mkchad-v1/opencode-v2-port/u1/no",
    "/tmp/mkchad-v1/opencode-v2-port/u3/../no",
    "relative/no",
  ])
    await expect(createFixture(root)).rejects.toThrow("isolation")
})

describe.skipIf(!root)("MkChad isolated execution (requires MKCHAD_FIXTURE_TEST_ROOT)", () => {
  test("permits the declared fixture task", async () => {
    await using fixture = await fresh()
    expect(fixture.env.HOME).toStartWith(root! + "/")
  })
  test("admits only the authorized data root and refuses wrong executable/source before spawn", async () => {
    await using fixture = await fresh()
    expect(fixture.env.OPENCODE_DB).toStartWith(fixture.root + "/")
    for (const candidate of [
      "/data1/matthew/mkchad-v1-v2/u80/no",
      "/data1/matthew/mkchad-v1-v2/u7/no",
      "/data1/matthew/mkchad-v1-v2/u8",
      "/data1/matthew/mkchad-v1-v2/u8/../no",
      "/data1/matthew/mkchad-v1-v2/u8//no",
    ]) {
      await expect(createFixture(candidate)).rejects.toThrow("isolation")
      await expect(fixture.serve(candidate, { commit: "0".repeat(40), tree: "0".repeat(40) })).rejects.toThrow(
        "isolation",
      )
    }
    await expect(fixture.serve(fixture.root + "/absent", { commit: "version-only", tree: "" })).rejects.toThrow(
      "exact source",
    )
    expect((await fixture.evidence()).processes).toEqual([])
  })
  test("refuses missing isolation and inherited defaults before spawning", async () => {
    await using fixture = await fresh()
    for (const key of [
      "HOME",
      "XDG_CONFIG_HOME",
      "XDG_DATA_HOME",
      "XDG_STATE_HOME",
      "XDG_CACHE_HOME",
      "XDG_RUNTIME_DIR",
      "XDG_CONFIG_DIRS",
      "XDG_DATA_DIRS",
      "TMPDIR",
      "OPENCODE_DB",
      "BUN_INSTALL_CACHE_DIR",
      "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
      "npm_config_userconfig",
      "npm_config_globalconfig",
    ]) {
      const env = { ...fixture.env }
      delete env[key]
      expect(() => fixture.spawn([bun, "-e", 'throw new Error("must not start")'], { env })).toThrow("isolation")
    }
    expect(() =>
      fixture.spawn([bun, "-e", "process.exit(0)"], { env: { ...fixture.env, HOME: "/home/live" } }),
    ).toThrow("isolation")
    expect(() =>
      fixture.spawn([bun, "-e", "process.exit(0)"], { env: { ...fixture.env, OPENAI_API_KEY: "inherited-secret" } }),
    ).toThrow("isolation")
    expect((await fixture.evidence()).processes).toHaveLength(0)
    await expect(createFixture(fixture.root)).rejects.toThrow()
  })

  test.each(["latest", "local", "new-channel"])(
    "actual pinned startup paths stay isolated on channel %s",
    async (channel) => {
      await using fixture = await fresh()
      const global = path.resolve(import.meta.dir, "../../util/src/global.ts")
      const database = path.resolve(import.meta.dir, "../src/database-path.ts")
      const child = fixture.spawn([
        bun,
        "--define",
        `OPENCODE_CHANNEL:${JSON.stringify(channel)}`,
        "-e",
        `
      const { Global } = await import(${JSON.stringify(global)});
      const { databasePath } = await import(${JSON.stringify(database)});
      console.log(JSON.stringify({ paths: Global.Path, db: databasePath(Global.Path.data), env: process.env }));
    `,
      ])
      expect(await child.wait()).toBe(0)
      const output = JSON.parse(await Bun.file(child.stdout).text())
      for (const value of Object.values(output.paths)) expect(value).toStartWith(fixture.root + "/")
      expect(output.db).toBe(fixture.env.OPENCODE_DB)
      expect(output.env.OPENCODE_PASSWORD).toBe(fixture.env.OPENCODE_PASSWORD)
      expect(output.env.OPENAI_API_KEY).toBeUndefined()
      expect(output.env.OPENCODE_CONFIG_CONTENT).toBeUndefined()
      expect(output.env.OTEL_EXPORTER_OTLP_HEADERS).toBeUndefined()
      expect((await fixture.evidence()).inputs).toContain(
        path.join(fixture.env.XDG_DATA_HOME!, "opencode/opencode-next.db"),
      )
      expect((await fixture.evidence()).inputs).toContain(fixture.env.OPENCODE_DB + "-wal")
    },
  )

  test("records startup failure and bounds timeout without touching another process", async () => {
    await using fixture = await fresh()
    await using other = await fresh()
    const unrelated = other.spawn([bun, "-e", "setInterval(() => {}, 1000)"])
    const failed = fixture.spawn([bun, "-e", 'console.error("partial-startup"); process.exit(23)'])
    expect(await failed.wait()).toBe(23)
    const hanging = fixture.spawn([
      bun,
      "-e",
      'process.on("SIGTERM", () => {}); console.log("started"); setInterval(() => {}, 1000)',
    ])
    await expect(hanging.wait({ timeoutMs: 150 })).rejects.toThrow("timeout")
    expect(await Bun.file(failed.stderr).text()).toContain("partial-startup")
    expect(await Bun.file(hanging.stdout).text()).toContain("started")
    expect(unrelated.running()).toBe(true)
    await hanging.stop()
    expect(hanging.running()).toBe(false)
    const evidence = await fixture.evidence()
    expect(evidence.processes.find((item) => item.pid === failed.pid)?.exitCode).toBe(23)
    expect(evidence.processes.find((item) => item.pid === hanging.pid)?.reason).toBe("timeout")
    await Bun.write(
      path.join(fixture.root, "evidence.json"),
      JSON.stringify({ schemaVersion: 99, processes: [{ pid: unrelated.pid }] }),
    )
    await fixture.close()
    expect(unrelated.running()).toBe(true)
  })

  test("interruption retains evidence, teardown is idempotent and does not resume stale PIDs", async () => {
    const fixture = await fresh()
    const child = fixture.spawn([bun, "-e", 'console.log("partial"); setInterval(() => {}, 1000)'])
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    await expect(child.wait({ signal: controller.signal })).rejects.toThrow("interrupted")
    await Promise.all([fixture.close(), fixture.close()])
    expect(child.running()).toBe(false)
    expect(await Bun.file(child.stdout).text()).toContain("partial")
    expect((await fixture.evidence()).processes[0].reason).toBe("interrupted")
    expect(await Bun.file(path.join(fixture.root, "evidence.json")).exists()).toBe(true)
    expect(() => fixture.spawn([bun, "-e", "process.exit(0)"])).toThrow("closed")
    await expect(createFixture(fixture.root)).rejects.toThrow()
  })

  test("an evidence-write failure still tears down the owned child and retains earlier evidence", async () => {
    const fixture = await fresh()
    const child = fixture.spawn([bun, "-e", 'console.log("partial"); setInterval(() => {}, 1000)'])
    await rename(path.join(fixture.root, "evidence.json"), path.join(fixture.root, "partial-evidence.json"))
    await mkdir(path.join(fixture.root, "evidence.json"))
    await expect(fixture.close()).rejects.toThrow()
    expect(child.running()).toBe(false)
    expect(await Bun.file(path.join(fixture.root, "partial-evidence.json")).exists()).toBe(true)
    expect((await fixture.evidence()).processes[0].exitCode).toBeDefined()
  })

  test("local provider is authenticated, deterministic and has no application-health impersonation", async () => {
    await using fixture = await fresh()
    const url = fixture.env.MKCHAD_FIXTURE_PROVIDER_URL!
    expect((await fetch(url + "/api/info")).status).toBe(404)
    expect((await fetch(url + "/v1/chat/completions", { method: "POST", body: "{}" })).status).toBe(401)
    const request = () =>
      fetch(url + "/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer mkchad-synthetic-provider-key", "Content-Type": "application/json" },
        body: JSON.stringify({ model: "chat", messages: [{ role: "user", content: "hello" }], stream: true }),
      }).then((response) => response.text())
    const first = await request()
    expect(first).toBe(await request())
    expect(first).toContain("MkChad fixture response.")
    expect(first).toContain("[DONE]")
    expect(
      (
        await fetch(url + "/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: "Bearer mkchad-synthetic-provider-key" },
          body: "broken",
        })
      ).status,
    ).toBe(400)
  })

  test("serve startup failure, timeout and abort preserve partial evidence without service recovery", async () => {
    await using fixture = await fresh()
    const source = { commit: "0".repeat(40), tree: "0".repeat(40) }
    const helper = path.join(fixture.root, "startup-helper")
    await Bun.write(helper, '#!/bin/sh\nprintf "partial failure\\n" >&2\nexit 7\n')
    await chmod(helper, 0o700)
    await expect(fixture.serve(helper, source)).rejects.toThrow("startup failed")
    await Bun.write(helper, `#!${bun}\nconsole.log("partial startup"); setInterval(() => {}, 1000)\n`)
    await expect(fixture.serve(helper, source, { timeoutMs: 150 })).rejects.toThrow("startup timeout")
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    await expect(fixture.serve(helper, source, { signal: controller.signal })).rejects.toThrow("interrupted")
    const evidence = await fixture.evidence()
    expect(evidence.processes).toHaveLength(3)
    expect(evidence.processes.every((item) => item.exitCode !== undefined)).toBe(true)
    expect(evidence.readiness).toBeUndefined()
    expect(await Bun.file(evidence.processes[0].stderr).text()).toContain("partial failure")
    expect(await Bun.file(evidence.processes[1].stdout).text()).toContain("partial startup")
    expect(() => fixture.spawn([path.join(fixture.root, "missing-executable")])).toThrow()
    expect((await fixture.evidence()).processes.at(-1)?.reason).toBe("spawn-failed")
  })

  test("fixture creation strips arbitrary inherited credentials and startup overrides", async () => {
    await using fixture = await fresh()
    const module = path.resolve(import.meta.dir, "../../../script/mkchad/fixture.ts")
    await using child = Bun.spawn(
      [
        bun,
        "-e",
        `
      const { createFixture } = await import(${JSON.stringify(module)});
      await using fixture = await createFixture(${JSON.stringify(path.join(root!, `inheritance-${randomUUID()}`))});
      const child = fixture.spawn([${JSON.stringify(bun)}, "-e", "console.log(JSON.stringify(process.env))"]);
      await child.wait();
      console.log(await Bun.file(child.stdout).text());
    `,
      ],
      {
        cwd: fixture.env.PWD,
        env: {
          ...fixture.env,
          OPENAI_API_KEY: "synthetic-inherited-marker",
          UNDECLARED_PROVIDER_SECRET: "synthetic-inherited-marker",
          OPENCODE_CONFIG_CONTENT: "synthetic-inherited-marker",
          OPENCODE_PASSWORD: "synthetic-inherited-marker",
        },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 5000,
      },
    )
    const stdout = await new Response(child.stdout).text()
    expect(await child.exited).toBe(0)
    expect(stdout).not.toContain("synthetic-inherited-marker")
  })

  test.each(["wrong-pid", "anonymous"])("refuses unproven application readiness: %s", async (mode) => {
    await using fixture = await fresh()
    const helper = path.join(fixture.root, "readiness-helper")
    await Bun.write(
      helper,
      `#!${bun}
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
        if (${JSON.stringify(mode)} === "wrong-pid" && !request.headers.has("authorization")) return new Response(null, { status: 401 });
        return Response.json({ pid: process.pid + (${JSON.stringify(mode)} === "wrong-pid" ? 1 : 0), version: "helper-only", paths: { tmp: process.env.TMPDIR + "/opencode" } });
      }});
      console.log("server listening on " + server.url.toString());
    `,
    )
    await chmod(helper, 0o700)
    await expect(fixture.serve(helper, { commit: "0".repeat(40), tree: "0".repeat(40) })).rejects.toThrow(
      mode === "wrong-pid" ? "identity/path mismatch" : "require authentication",
    )
    const evidence = await fixture.evidence()
    expect(evidence.readiness).toBeUndefined()
    expect(evidence.processes).toHaveLength(1)
    expect(evidence.processes[0].exitCode).toBeDefined()
  })
})

const native = process.env.MKCHAD_FIXTURE_EXECUTABLE
test.skipIf(!root || !native)(
  "installed native serve and explicit client use authenticated /api/info without service discovery (requires MKCHAD_FIXTURE_TEST_ROOT and MKCHAD_FIXTURE_EXECUTABLE)",
  async () => {
    expect(path.isAbsolute(native!), "MKCHAD_FIXTURE_EXECUTABLE must be an absolute artifact path").toBe(true)
    await access(native!, constants.X_OK)
    expect(process.env.MKCHAD_FIXTURE_COMMIT, "MKCHAD_FIXTURE_COMMIT must be the full build commit").toMatch(
      /^[a-f0-9]{40}$/,
    )
    expect(process.env.MKCHAD_FIXTURE_TREE, "MKCHAD_FIXTURE_TREE must be the full build tree").toMatch(/^[a-f0-9]{40}$/)
    await using fixture = await fresh()
    const server = await fixture.serve(native!, {
      commit: process.env.MKCHAD_FIXTURE_COMMIT ?? "",
      tree: process.env.MKCHAD_FIXTURE_TREE ?? "",
    })
    expect(server.info.pid).toBe(server.process.pid)
    expect(server.tuiArgs).toEqual(["--server", server.url])
    expect((await fetch(server.url + "/api/info")).status).toBe(401)
    const client = fixture.spawn([native!, "auth", "list", "--format", "json", ...server.tuiArgs])
    expect(await client.wait({ timeoutMs: 15_000 })).toBe(0)
    expect(JSON.parse(await Bun.file(client.stdout).text())).toBeArray()
    const run = fixture.spawn([
      native!,
      "run",
      "hello",
      "--model",
      "fixture/chat",
      "--format",
      "json",
      ...server.tuiArgs,
    ])
    expect(await run.wait({ timeoutMs: 15_000 })).toBe(0)
    expect(await Bun.file(run.stdout).text()).toContain("MkChad fixture response.")
    const tui = fixture.spawn([native!, ...server.tuiArgs], { terminal: true })
    const deadline = Date.now() + 10_000
    while (
      tui.running() &&
      Date.now() < deadline &&
      !stripVTControlCharacters(await Bun.file(tui.stdout).text()).includes("Ask anything")
    )
      await Bun.sleep(25)
    expect(stripVTControlCharacters(await Bun.file(tui.stdout).text())).toContain("Ask anything")
    expect(tui.running()).toBe(true)
    tui.write("\u0003")
    await tui.wait({ timeoutMs: 3000 })
    for (const directory of [
      path.join(fixture.env.XDG_CONFIG_HOME!, "opencode"),
      path.join(fixture.env.XDG_STATE_HOME!, "opencode"),
    ]) {
      expect((await readdir(directory)).filter((name) => name.startsWith("service"))).toEqual([])
    }
    expect((await fixture.evidence()).artifact?.sha256).toMatch(/^[a-f0-9]{64}$/)
  },
  45_000,
)
