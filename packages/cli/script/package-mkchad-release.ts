#!/usr/bin/env bun
/** Local direct-tarball packaging; never publishes or resolves remote releases. */
import fs from "node:fs/promises"
import path from "node:path"
import { parseArgs } from "node:util"
import { brotliDecompressSync } from "node:zlib"
import { AppArchive } from "../src/app-archive"
import { checkCompatibility, source } from "../src/mkchad-provenance"

const architectures = { "linux-x64": "x64", "linux-arm64": "arm64" } as const

/**
 * Derive the preserved opencode-ai direct npm manifest for a glibc Linux target.
 * @param input Target (linux-x64/linux-arm64) and full X.Y.Z-mkchad.N version.
 * @returns Private package metadata exposing only bin/opencode.
 * @throws Error for unsupported targets or malformed managed versions. No I/O.
 */
export function createManifest(input: { target: string; version: string }) {
  if (!Object.hasOwn(architectures, input.target))
    throw new Error(`unsupported target ${input.target}; expected linux-x64 or linux-arm64`)
  const cpu = architectures[input.target as keyof typeof architectures]
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-mkchad\.(?:0|[1-9]\d*)$/.test(input.version))
    throw new Error(`invalid MkChad version ${input.version}`)
  return {
    name: "opencode-ai",
    version: input.version,
    os: ["linux"],
    cpu: [cpu],
    libc: ["glibc"],
    bin: { opencode: "./bin/opencode" },
    files: ["bin/opencode"],
    private: true,
  }
}

/**
 * Validate a compiled CLI build and pack the preserved direct-install tarball.
 * @param input Build directory (cli-linux-*), output directory, glibc target and
 * full managed version. Build metadata must bind the binary and nonempty embedded
 * web archive to the pinned MkChad source. The payload must have a matching ELF64
 * little-endian architecture header; this is static validation, not native execution
 * or integrated-source attestation. This is local evidence, not remote trust.
 * @returns Absolute/relative tarball path, following the supplied output directory.
 * @throws Error on invalid metadata/payload, existing asset, filesystem/pack failure.
 * Creates output/staging directories; removes owned staging on completion/failure.
 * Publishes the local file atomically without replacing existing assets. Does not
 * execute the candidate, install packages, download, or publish remotely.
 */
export async function packageMkchadRelease(input: {
  buildDir: string
  outputDir: string
  target: string
  version: string
}) {
  const manifest = createManifest(input)
  const binary = path.join(input.buildDir, "bin/opencode")
  const info = await fs.stat(binary).catch(() => {
    throw new Error(`expected binary is absent: ${binary}`)
  })
  if (!info.isFile()) throw new Error(`expected binary is not a file: ${binary}`)
  if (!(info.mode & 0o111)) throw new Error(`expected binary is not executable: ${binary}`)
  const generated = await Bun.file(path.join(input.buildDir, "package.json")).json()
  if (generated.version !== input.version) throw new Error("generated version does not match managed version")
  if (
    generated.name !== `@opencode/cli-${input.target}` ||
    generated.os?.join(",") !== "linux" ||
    generated.cpu?.join(",") !== manifest.cpu.join(",") ||
    generated.libc?.join(",") !== "glibc"
  )
    throw new Error("generated target does not match glibc target")
  if (!checkCompatibility(source, generated.mkchad, source.capabilities).compatible)
    throw new Error("generated MkChad source identity is incompatible")
  const bytes = await Bun.file(binary).bytes()
  if (generated.mkchad.binarySha256 !== Bun.SHA256.hash(bytes, "hex"))
    throw new Error("generated binary checksum does not match")
  const header = Buffer.from(bytes.subarray(0, 64))
  if (
    header.length < 64 ||
    !header.subarray(0, 7).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])) ||
    header.readUInt16LE(18) !== (input.target === "linux-x64" ? 62 : 183)
  )
    throw new Error("generated ELF architecture does not match target")
  const archive = await Bun.file(path.join(input.buildDir, "app-archive.bin")).bytes()
  if (generated.mkchad.webSha256 !== Bun.SHA256.hash(archive, "hex"))
    throw new Error("generated web checksum does not match")
  const assets = AppArchive.decode(archive)
  if (!assets["index.html"]?.length || !Object.values(assets).every((asset) => asset.length > 0))
    throw new Error("generated web archive is empty or missing index.html")
  for (const asset of Object.values(assets)) brotliDecompressSync(asset)

  const asset = `opencode-ai-${input.version}-${input.target}.tgz`
  const tarball = path.join(input.outputDir, asset)
  await fs.mkdir(input.outputDir, { recursive: true })
  const staging = await fs.mkdtemp(path.join(input.outputDir, ".opencode-ai-"))
  try {
    await fs.mkdir(path.join(staging, "bin"))
    await fs.copyFile(binary, path.join(staging, "bin/opencode"))
    await fs.chmod(path.join(staging, "bin/opencode"), info.mode)
    await Bun.write(
      path.join(staging, "package.json"),
      JSON.stringify({ ...manifest, mkchad: generated.mkchad }, null, 2) + "\n",
    )
    const packed = Bun.spawn(
      [process.execPath, "pm", "pack", "--filename", path.join(staging, asset), "--ignore-scripts"],
      { cwd: staging, stdout: "pipe", stderr: "pipe" },
    )
    const [stdout, stderr, code] = await Promise.all([
      new Response(packed.stdout).text(),
      new Response(packed.stderr).text(),
      packed.exited,
    ])
    if (code !== 0) throw new Error(`failed to pack ${asset}: ${stderr.trim() || stdout.trim()}`)
    const contents = Bun.spawn(["tar", "-tzf", path.join(staging, asset)], { stdout: "pipe", stderr: "pipe" })
    const [files, error, exit] = await Promise.all([
      new Response(contents.stdout).text(),
      new Response(contents.stderr).text(),
      contents.exited,
    ])
    if (exit !== 0) throw new Error(`failed to inspect ${asset}: ${error.trim()}`)
    if (files.trim().split("\n").sort().join("\n") !== "package/bin/opencode\npackage/package.json")
      throw new Error(`unexpected packed contents for ${asset}`)
    await fs.link(path.join(staging, asset), tarball)
    return { tarball }
  } finally {
    await fs.rm(staging, { force: true, recursive: true })
  }
}

if (import.meta.main) {
  const values = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: {
      "build-dir": { type: "string" },
      "output-dir": { type: "string" },
      target: { type: "string" },
      version: { type: "string" },
    },
  }).values
  const option = (name: keyof typeof values) => {
    const value = values[name]
    if (!value) throw new Error(`--${name} is required`)
    return value
  }
  console.log(
    (
      await packageMkchadRelease({
        buildDir: option("build-dir"),
        outputDir: option("output-dir"),
        target: option("target"),
        version: option("version"),
      })
    ).tarball,
  )
}
