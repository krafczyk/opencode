import { afterEach, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "node:os"
import { brotliCompressSync } from "node:zlib"
import { createManifest, packageMkchadRelease } from "../script/package-mkchad-release"
import { AppArchive } from "../src/app-archive"
import { source } from "../src/mkchad-provenance"
import { createFixture } from "../../../script/mkchad/fixture"
import { randomUUID } from "node:crypto"
import { stripVTControlCharacters } from "node:util"

const directories: string[] = []
const version = "2.4.5-mkchad.0"
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => fs.rm(dir, { force: true, recursive: true })))
})

async function fixture(target = "linux-x64") {
  const root = await fs.mkdtemp(path.join(tmpdir(), "package-mkchad-release-"))
  directories.push(root)
  await fs.mkdir(path.join(root, "bin"))
  const binary = path.join(root, "bin/opencode")
  const header = Buffer.alloc(64)
  header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
  header.writeUInt16LE(target === "linux-x64" ? 62 : 183, 18)
  await Bun.write(binary, header)
  await fs.chmod(binary, 0o755)
  const archive = AppArchive.encode([["index.html", brotliCompressSync(Buffer.from("<html>fixture</html>"))]])
  await Bun.write(path.join(root, "app-archive.bin"), archive)
  const manifest = {
    name: `@opencode/cli-${target}`,
    version,
    os: ["linux"],
    cpu: [target.replace("linux-", "")],
    libc: ["glibc"],
    mkchad: {
      ...source,
      binarySha256: Bun.SHA256.hash(await Bun.file(binary).arrayBuffer(), "hex"),
      webSha256: Bun.SHA256.hash(archive, "hex"),
    },
  }
  await Bun.write(path.join(root, "package.json"), JSON.stringify(manifest))
  return { root, manifest, input: { buildDir: root, outputDir: path.join(root, "output"), target, version } }
}

test.each(["linux-x64", "linux-arm64"])("preserves direct glibc package and exact payload for %s", async (target) => {
  const data = await fixture(target)
  expect(createManifest(data.input)).toMatchObject({
    name: "opencode-ai",
    version,
    cpu: [target.slice(6)],
    libc: ["glibc"],
    bin: { opencode: "./bin/opencode" },
    private: true,
  })
  const result = await packageMkchadRelease(data.input)
  expect(path.basename(result.tarball)).toBe(`opencode-ai-${version}-${target}.tgz`)
  const tar = Bun.spawn(["tar", "-tzf", result.tarball], { stdout: "pipe" })
  expect((await new Response(tar.stdout).text()).trim().split("\n").sort()).toEqual([
    "package/bin/opencode",
    "package/package.json",
  ])
  expect(await tar.exited).toBe(0)
  const manifest = Bun.spawn(["tar", "-xOzf", result.tarball, "package/package.json"], { stdout: "pipe" })
  expect(JSON.parse(await new Response(manifest.stdout).text())).toMatchObject({ mkchad: data.manifest.mkchad })
  expect(await manifest.exited).toBe(0)
})

test("refuses unsupported targets and malformed managed labels", () => {
  for (const target of ["darwin-x64", "linux-x64-musl", "linux-ppc64", "__proto__", "constructor", "toString"])
    expect(() => createManifest({ target, version })).toThrow("unsupported target")
  for (const invalid of ["2.0.26", "2.0.26-mkchad.01", "2.0.26-mkchad.0-extra"])
    expect(() => createManifest({ target: "linux-x64", version: invalid })).toThrow("MkChad version")
})

test.each(["name", "version", "cpu", "libc", "family", "source", "identity", "binary", "web", "web-checksum"])(
  "refuses wrong inner %s without producing a package",
  async (field) => {
    const data = await fixture()
    const wrong = { ...data.manifest, mkchad: { ...data.manifest.mkchad } }
    if (field === "name") wrong.name = "opencode-linux-x64"
    if (field === "version") wrong.version = "2.0.26"
    if (field === "cpu") wrong.cpu = ["arm64"]
    if (field === "libc") wrong.libc = ["musl"]
    if (field === "family") wrong.mkchad.family = "upstream-v2"
    if (field === "source") wrong.mkchad.upstreamCommit = "0".repeat(40)
    if (field === "identity") wrong.mkchad.upstreamCommit = "891bb1b"
    if (field === "binary") await Bun.write(path.join(data.root, "bin/opencode"), "changed")
    if (field === "web") await fs.rm(path.join(data.root, "app-archive.bin"))
    if (field === "web-checksum")
      await Bun.write(
        path.join(data.root, "app-archive.bin"),
        AppArchive.encode([["index.html", brotliCompressSync(Buffer.from("<html>changed</html>"))]]),
      )
    await Bun.write(path.join(data.root, "package.json"), JSON.stringify(wrong))
    await expect(packageMkchadRelease(data.input)).rejects.toThrow()
    expect(await Bun.file(path.join(data.input.outputDir, `opencode-ai-${version}-linux-x64.tgz`)).exists()).toBe(false)
  },
)

test("rejects empty web archive and nonexecutable or absent binary", async () => {
  const data = await fixture()
  const archive = AppArchive.encode([])
  data.manifest.mkchad.webSha256 = Bun.SHA256.hash(archive, "hex")
  await Bun.write(path.join(data.root, "app-archive.bin"), archive)
  await Bun.write(path.join(data.root, "package.json"), JSON.stringify(data.manifest))
  await expect(packageMkchadRelease(data.input)).rejects.toThrow("web")
  await fs.chmod(path.join(data.root, "bin/opencode"), 0o644)
  await expect(packageMkchadRelease(data.input)).rejects.toThrow("executable")
  await fs.rm(path.join(data.root, "bin/opencode"))
  await expect(packageMkchadRelease(data.input)).rejects.toThrow("binary")
})

test("an existing reviewed tarball survives a failed second pack", async () => {
  const data = await fixture()
  const result = await packageMkchadRelease(data.input)
  const before = await Bun.file(result.tarball).bytes()
  await expect(packageMkchadRelease(data.input)).rejects.toThrow("EEXIST")
  expect(await Bun.file(result.tarball).bytes()).toEqual(before)
  expect((await fs.readdir(data.input.outputDir)).filter((name) => name.startsWith(".opencode-ai-"))).toEqual([])
})

// R20/AE2: matching metadata and checksums must not disguise a wrong native target.
test.each(["linux-x64", "linux-arm64"])("refuses wrong executable architecture for %s", async (target) => {
  const data = await fixture(target)
  const binary = path.join(data.root, "bin/opencode")
  const bytes = Buffer.from(await Bun.file(binary).bytes())
  bytes.writeUInt16LE(target === "linux-x64" ? 183 : 62, 18)
  await Bun.write(binary, bytes)
  data.manifest.mkchad.binarySha256 = Bun.SHA256.hash(bytes, "hex")
  await Bun.write(path.join(data.root, "package.json"), JSON.stringify(data.manifest))
  await expect(packageMkchadRelease(data.input)).rejects.toThrow("ELF architecture")
})

test("refuses a script masquerading as a compiled managed executable", async () => {
  const data = await fixture()
  const bytes = Buffer.from("#!/bin/sh\nexit 0\n")
  await Bun.write(path.join(data.root, "bin/opencode"), bytes)
  data.manifest.mkchad.binarySha256 = Bun.SHA256.hash(bytes, "hex")
  await Bun.write(path.join(data.root, "package.json"), JSON.stringify(data.manifest))
  await expect(packageMkchadRelease(data.input)).rejects.toThrow("ELF architecture")
})

const candidate = process.env.MKCHAD_PACKAGE_TARBALL
const task = process.env.MKCHAD_FIXTURE_TEST_ROOT
test.skipIf(!task || !candidate)(
  "installed direct candidate serves embedded web, native plugin, provider and explicit PTY TUI (requires MKCHAD_FIXTURE_TEST_ROOT and MKCHAD_PACKAGE_TARBALL)",
  async () => {
    for (const [name, file, mode] of [
      ["MKCHAD_PACKAGE_TARBALL", candidate, fs.constants.R_OK],
      ["MKCHAD_PACKAGE_NODE", process.env.MKCHAD_PACKAGE_NODE, fs.constants.X_OK],
      ["MKCHAD_PACKAGE_NPM", process.env.MKCHAD_PACKAGE_NPM, fs.constants.R_OK],
    ] as const) {
      expect(file, `${name} must name an existing prerequisite`).toBeTruthy()
      expect(path.isAbsolute(file!), `${name} must be an absolute path`).toBe(true)
      await fs.access(file!, mode)
    }
    expect(process.env.MKCHAD_FIXTURE_COMMIT, "MKCHAD_FIXTURE_COMMIT must be the full build commit").toMatch(
      /^[a-f0-9]{40}$/,
    )
    expect(process.env.MKCHAD_FIXTURE_TREE, "MKCHAD_FIXTURE_TREE must be the full build tree").toMatch(/^[a-f0-9]{40}$/)
    await using fixture = await createFixture(`${task}/installed-${randomUUID()}`)
    const install = path.join(fixture.root, "install")
    await fs.mkdir(install)
    const npm = fixture.spawn([
      process.env.MKCHAD_PACKAGE_NODE!,
      process.env.MKCHAD_PACKAGE_NPM!,
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefix",
      install,
      candidate!,
    ])
    expect(await npm.wait({ timeoutMs: 30_000 })).toBe(0)
    const executable = path.join(install, "node_modules/.bin/opencode")
    const reported = fixture.spawn([executable, "--version"])
    expect(await reported.wait()).toBe(0)
    expect((await Bun.file(reported.stdout).text()).trim()).toBe(`opencode v${version}`)
    const marker = path.join(fixture.root, "plugin-observed.json")
    const plugin = path.join(fixture.root, "native-plugin")
    await fs.mkdir(plugin)
    await Bun.write(
      path.join(plugin, "package.json"),
      JSON.stringify({ name: "mkchad-native-fixture", type: "module", exports: { ".": "./index.js" } }),
    )
    await Bun.write(
      path.join(plugin, "index.js"),
      `
    import { Plugin } from "@opencode/plugin";
    import { writeFileSync } from "node:fs";
    export default Plugin.define({ id: "mkchad-native-fixture", setup(ctx) {
      writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ version: ctx.app.version, location: ctx.location }));
    } });
  `,
    )
    const config = await Bun.file(fixture.env.OPENCODE_CONFIG!).json()
    await Bun.write(fixture.env.OPENCODE_CONFIG!, JSON.stringify({ ...config, plugins: [plugin] }))
    const server = await fixture.serve(executable, {
      commit: process.env.MKCHAD_FIXTURE_COMMIT ?? "",
      tree: process.env.MKCHAD_FIXTURE_TREE ?? "",
    })
    expect(server.info.version).toBe(version)
    const headers = {
      Authorization: `Basic ${Buffer.from(`opencode:${fixture.env.OPENCODE_PASSWORD}`).toString("base64")}`,
    }
    const web = await fetch(server.url + "/", { headers })
    expect(web.status).toBe(200)
    const html = await web.text()
    expect(html).toContain("<html")
    const script = /src="([^\"]+\.js)"/.exec(html)?.[1]
    expect(script).toBeDefined()
    const asset = await fetch(new URL(script!, server.url), { headers })
    expect(asset.status).toBe(200)
    expect((await asset.arrayBuffer()).byteLength).toBeGreaterThan(1000)
    const run = fixture.spawn([
      executable,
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
    expect(await Bun.file(marker).json()).toMatchObject({ version })
    const tui = fixture.spawn([executable, ...server.tuiArgs], { terminal: true })
    const deadline = Date.now() + 10_000
    while (
      tui.running() &&
      Date.now() < deadline &&
      !stripVTControlCharacters(await Bun.file(tui.stdout).text()).includes("Ask anything")
    )
      await Bun.sleep(25)
    expect(stripVTControlCharacters(await Bun.file(tui.stdout).text())).toContain("Ask anything")
    tui.write("\u0003")
    await tui.wait({ timeoutMs: 3000 })
    const before = Bun.SHA256.hash(await Bun.file(executable).arrayBuffer(), "hex")
    for (const args of [[], [version], ["2.0.27", "--method", "npm"], ["2.0.27", "--method", "curl"]]) {
      const refused = fixture.spawn([executable, "upgrade", ...args])
      expect(await refused.wait()).not.toBe(0)
      expect((await Bun.file(refused.stdout).text()) + (await Bun.file(refused.stderr).text())).toContain(
        "MkChad manages",
      )
    }
    expect(Bun.SHA256.hash(await Bun.file(executable).arrayBuffer(), "hex")).toBe(before)
    for (const dir of [
      path.join(fixture.env.XDG_CONFIG_HOME!, "opencode"),
      path.join(fixture.env.XDG_STATE_HOME!, "opencode"),
    ])
      expect((await fs.readdir(dir)).filter((name) => name.startsWith("service"))).toEqual([])
    expect(await Bun.file(path.join(fixture.env.HOME!, ".opencode/bin/opencode")).exists()).toBe(false)
    await Bun.write(
      path.join(fixture.root, "package-evidence.json"),
      JSON.stringify(
        {
          tarball: candidate,
          tarballSha256: Bun.SHA256.hash(await Bun.file(candidate!).arrayBuffer(), "hex"),
          installed: await Bun.file(path.join(install, "node_modules/opencode-ai/package.json")).json(),
          executableSha256: before,
          version: server.info.version,
          embeddedWeb: { script, status: asset.status },
          nativePlugin: await Bun.file(marker).json(),
        },
        null,
        2,
      ) + "\n",
    )
  },
  60_000,
)
