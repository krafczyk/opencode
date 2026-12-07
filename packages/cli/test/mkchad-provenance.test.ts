import { describe, expect, test } from "bun:test"
import { checkCompatibility, source } from "../src/mkchad-provenance"

const pin = "891bb1ba27226896e237752663fa4d9e5067ed1d"
const peer = {
  schemaVersion: 1,
  family: "mkchad-v2",
  upstreamCommit: pin,
  capabilities: ["mkchad.source-provenance.v1", "mkchad.compatibility-check.v1"],
}

describe("MkChad source provenance", () => {
  test("binds selected package identities to the exact source pin", async () => {
    const root = new URL("../../../", import.meta.url)
    const selected = [
      ["package.json", "workspace"],
      ["packages/cli/package.json", "cli"],
      ["packages/core/package.json", "core"],
      ["packages/client/package.json", "client"],
    ]
    for (const [file, component] of selected) {
      const manifest = await Bun.file(new URL(file, root)).json()
      expect(manifest.name).toBe(component === "workspace" ? "opencode" : `@opencode/${component}`)
      expect(manifest.version).toBe("2.4.5")
      expect(manifest.mkchad).toMatchObject({
        schemaVersion: 1,
        component,
        family: "mkchad-v2",
        upstreamCommit: pin,
      })
    }
    expect(source).toEqual({
      ...peer,
      component: "workspace",
      evidence: "source-only",
      preservedV1Commit: "6356184ac960c833dab7880edfac73c2d0c59935",
      preservedV1Version: "1.18.35-mkchad.2",
      preservedV1UpstreamCommit: "53d1eabb61e21162157817bf677da0a4ad3332e3",
    })
    expect(Object.isFrozen(source)).toBe(true)
    expect(Object.isFrozen(source.capabilities)).toBe(true)
  })

  test("keeps generated-client commands and the Bun migration boundary explicit", async () => {
    const root = new URL("../../../", import.meta.url)
    const manifest = await Bun.file(new URL("package.json", root)).json()
    const cli = await Bun.file(new URL("packages/cli/package.json", root)).json()
    const client = await Bun.file(new URL("packages/client/package.json", root)).json()
    const core = await Bun.file(new URL("packages/core/package.json", root)).json()
    expect(manifest.packageManager).toBe("bun@1.4.4")
    expect(cli.exports["./mkchad-provenance"]).toBe("./src/mkchad-provenance.ts")
    expect(cli.scripts["test:mkchad-provenance"]).toBe("bun test test/mkchad-provenance.test.ts")
    expect(client.scripts.generate).toBe("bun run script/generate.ts")
    expect(client.scripts["check:generated"]).toContain("bun run generate && git diff --exit-code")
    for (const component of ["core", "server"]) {
      expect(client.dependencies).not.toHaveProperty(`@opencode/${component}`)
    }
    expect(core.imports["#v1-migration"].bun).toBe("./src/database/v1-migration.bun.ts")
    expect(core.imports["#v1-migration"].node).toBe("./src/database/v1-migration.noop.ts")
  })
})

describe("MkChad compatibility boundary", () => {
  test("accepts a coherent pinned set with every required capability", () => {
    expect(checkCompatibility(peer, peer, source.capabilities)).toEqual({ compatible: true })
    expect(checkCompatibility(peer, { ...peer, capabilities: [...peer.capabilities, "future.optional"] }, [])).toEqual({
      compatible: true,
    })
  })

  test("refuses a missing capability on either side, including pending runtime ports", () => {
    expect(checkCompatibility({ ...peer, capabilities: [] }, peer, source.capabilities)).toEqual({
      compatible: false,
      reason: "missing-capability",
      side: "client",
    })
    expect(checkCompatibility(peer, { ...peer, capabilities: [] }, source.capabilities)).toEqual({
      compatible: false,
      reason: "missing-capability",
      side: "server",
    })
    expect(checkCompatibility(peer, peer, ["mkchad.managed-runtime.v1"])).toEqual({
      compatible: false,
      reason: "missing-capability",
      side: "client",
    })
  })

  test("refuses mixed v1/v2 in both directions without version inference", () => {
    const v1 = { ...peer, family: "mkchad-v1", version: "2.0.26" }
    expect(checkCompatibility(v1, peer, [])).toEqual({ compatible: false, reason: "mixed-family" })
    expect(checkCompatibility(peer, v1, [])).toEqual({ compatible: false, reason: "mixed-family" })
    expect(checkCompatibility(v1, v1, [])).toEqual({ compatible: false, reason: "unsupported-family" })
    const upstream = { ...peer, family: "upstream-v2" }
    expect(checkCompatibility(upstream, upstream, [])).toEqual({ compatible: false, reason: "unsupported-family" })
  })

  test("refuses another source even with identical versions and capabilities", () => {
    const other = { ...peer, upstreamCommit: "0".repeat(40), version: "2.0.26" }
    expect(checkCompatibility(other, peer, [])).toEqual({
      compatible: false,
      reason: "source-mismatch",
      side: "client",
    })
    expect(checkCompatibility(peer, other, [])).toEqual({
      compatible: false,
      reason: "source-mismatch",
      side: "server",
    })
  })

  test.each(
    [
      null,
      undefined,
      [],
      "2.0.26",
      { version: "2.0.26" },
      { ...peer, schemaVersion: 2 },
      { ...peer, family: "" },
      { ...peer, family: "x".repeat(65) },
      { ...peer, upstreamCommit: "4617210" },
      { ...peer, upstreamCommit: `${pin}\n` },
      { ...peer, upstreamCommit: pin.toUpperCase() },
      { ...peer, capabilities: "mkchad.compatibility-check.v1" },
      { ...peer, capabilities: [null] },
      { ...peer, capabilities: [""] },
      { ...peer, capabilities: ["x".repeat(129)] },
      { ...peer, capabilities: Array(65).fill("capability") },
    ].map((identity) => ({ identity })),
  )("returns a fixed bounded refusal for malformed identity %#", (malformed) => {
    expect(checkCompatibility(malformed.identity, peer, [])).toEqual({
      compatible: false,
      reason: "malformed-identity",
      side: "client",
    })
    expect(checkCompatibility(peer, malformed.identity, [])).toEqual({
      compatible: false,
      reason: "malformed-identity",
      side: "server",
    })
  })

  test("accepts the supported descriptor size boundary and never echoes peer data", () => {
    const boundary = { ...peer, capabilities: Array(64).fill("x".repeat(128)) }
    expect(checkCompatibility(boundary, boundary, [])).toEqual({ compatible: true })
    const result = checkCompatibility(peer, { ...peer, family: "private-peer-content" }, [])
    expect(JSON.stringify(result)).not.toContain("private-peer-content")
    expect(JSON.stringify(result).length).toBeLessThan(100)
  })
})
