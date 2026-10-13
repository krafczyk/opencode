/** Privately install one exact local U8 tarball and run the installed managed-TLS proof.
 * Required argv: tarball, frozen identity JSON, read-only MkChad checkout, existing
 * Node executable and npm script; optional sixth arg selects the task-only
 * no-op-interrupt or release-write negative control. Throws on installation/proof failure; preserves
 * all logs and roots and stops only owned child handles. No dependency downloads.
 */
import path from "node:path"
import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import { createFixture } from "./fixture"

const [tarball, identity, mkchad, node, npm, negative] = process.argv.slice(2)
if (negative && !["no-op-interrupt", "release-write"].includes(negative)) throw new Error("unknown negative control")
if (![tarball, identity, mkchad, node, npm].every((value) => value && path.isAbsolute(value)))
  throw new Error("usage: qualify-u8.ts ABS_TARBALL ABS_IDENTITY ABS_MKCHAD ABS_NODE ABS_NPM")
const source = await Bun.file(identity).json()
if (!/^[a-f0-9]{40}$/.test(source.baselineCommit) || !/^[a-f0-9]{40}$/.test(source.snapshotTree))
  throw new Error("exact frozen source identity required")
await using fixture = await createFixture(`/data1/matthew/mkchad-v1-v2/u8/q-${randomUUID().slice(0, 8)}`)
console.log("installed U8 evidence:", fixture.root)
const install = path.join(fixture.root, "install")
await mkdir(install, { mode: 0o700 })
const installer = fixture.spawn([
  node,
  npm,
  "install",
  "--offline",
  "--ignore-scripts",
  "--no-audit",
  "--no-fund",
  "--prefix",
  install,
  tarball,
])
if ((await installer.wait({ timeoutMs: 60_000 })) !== 0) throw new Error("private offline installation failed")
const executable = path.join(install, "node_modules/.bin/opencode")
const manifest = await Bun.file(path.join(install, "node_modules/opencode-ai/package.json")).json()
const binarySha256 = Bun.SHA256.hash(await Bun.file(executable).arrayBuffer(), "hex")
if (manifest.mkchad.binarySha256 !== binarySha256) throw new Error("installed binary checksum mismatch")
await Bun.write(
  path.join(fixture.root, "installed-identity.json"),
  JSON.stringify(
    {
      baselineCommit: source.baselineCommit,
      snapshotTree: source.snapshotTree,
      identity,
      tarball,
      tarballSha256: Bun.SHA256.hash(await Bun.file(tarball).arrayBuffer(), "hex"),
      executable,
      binarySha256,
      manifest,
      supervisor: { bun: Bun.version, revision: Bun.revision },
    },
    null,
    2,
  ) + "\n",
)
const proof = fixture.spawn([
  "/usr/bin/python3",
  path.join(import.meta.dir, "installed-u8.py"),
  "--native",
  executable,
  "--sha256",
  binarySha256,
  "--mkchad",
  mkchad,
  "--receipt",
  path.join(fixture.root, "installed-identity.json"),
  ...(negative ? ["--negative-control", negative] : []),
])
const deadline = Date.now() + 240_000
while (proof.running() && Date.now() < deadline) await Bun.sleep(25)
if ((await proof.wait({ timeoutMs: 1000 })) !== 0) throw new Error("installed managed-TLS qualification failed")
console.log(await Bun.file(proof.stdout).text())
