import { describe, expect, test } from "bun:test"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { createFixture } from "../../../script/mkchad/fixture"

const root = process.env.MKCHAD_FIXTURE_TEST_ROOT
const version = "2.4.5-mkchad.0"

describe.skipIf(!root)("MkChad updater qualification (requires MKCHAD_FIXTURE_TEST_ROOT)", () => {
  test("managed background, TUI and direct updater surfaces refuse before network or install detection", async () => {
    await using fixture = await createFixture(path.join(root!, `u3-update-${randomUUID()}`))
    const updater = path.resolve(import.meta.dir, "../src/services/updater.ts")
    const child = fixture.spawn([
      process.execPath,
      "--cwd",
      path.resolve(import.meta.dir, ".."),
      "--define",
      `OPENCODE_VERSION=${JSON.stringify(version)}`,
      "--define",
      'OPENCODE_CHANNEL="mkchad"',
      "-e",
      `
    delete process.env.OPENCODE_DISABLE_AUTOUPDATE;
    const { Effect } = await import("effect");
    const { NodeServices } = await import("@effect/platform-node");
    const { LayerNode } = await import("@opencode/util/effect/layer-node");
    const { Global } = await import("@opencode/util/global");
    const { AppProcess } = await import("@opencode/util/process");
    const { EffectFlock } = await import("@opencode/util/effect-flock");
    const { Updater } = await import(${JSON.stringify(updater)});
    const requests = [];
    globalThis.fetch = Object.assign(async (url) => { requests.push(String(url)); throw new Error("unexpected network"); }, { preconnect: fetch.preconnect });
    await Effect.runPromise(Effect.gen(function* () {
      const service = yield* Updater.Service.pipe(Effect.provide(Updater.layer),
        Effect.provide(LayerNode.compile(EffectFlock.node)),
        Effect.provide(LayerNode.compile(AppProcess.node)),
        Effect.provide(LayerNode.compile(Global.node)));
      const run = yield* service.run(() => { throw new Error("install callback"); });
      const check = yield* service.check();
      const errors = [];
      for (const effect of [service.latest(), service.apply("2.4.6"), ...Updater.methods.flatMap(m => [service.latest(m), service.upgrade(m, "2.4.6")])]) {
        errors.push(yield* effect.pipe(Effect.match({ onFailure: e => e.message, onSuccess: () => "unexpected success" })));
      }
      const method = yield* service.method();
      const managed = yield* service.managed();
      const removals = Updater.methods.map(m => service.removal(m));
      console.log(JSON.stringify({ run, check, errors, requests, method, managed, removals, methods: Updater.methods }));
    }).pipe(Effect.provide(NodeServices.layer)));
  `,
    ])
    expect(await child.wait({ timeoutMs: 15_000 })).toBe(0)
    const result = JSON.parse((await Bun.file(child.stdout).text()).trim().split("\n").at(-1)!)
    expect(result.run).toBeUndefined()
    expect(result.check).toMatchObject({ type: "unavailable", message: expect.stringContaining("MkChad manages") })
    expect(result.errors).toHaveLength(2 + 2 * result.methods.length)
    expect(result.errors.every((message: string) => message.includes("MkChad manages"))).toBe(true)
    expect(result.requests).toEqual([])
    expect(result.method).toBeUndefined()
    expect(result.managed).toBeUndefined()
    expect(result.removals.every((removal: unknown) => removal === null)).toBe(true)
  })

  test.each([[], [version], ["2.0.27", "--method", "npm"], ["v2.0.27", "--method", "curl"]].map((args) => ({ args })))(
    "managed upgrade CLI refuses $args before calling its updater",
    async ({ args }) => {
      await using fixture = await createFixture(path.join(root!, `u3-upgrade-${randomUUID()}`))
      const child = fixture.spawn([
        process.execPath,
        "--define",
        `OPENCODE_VERSION=${JSON.stringify(version)}`,
        path.resolve(import.meta.dir, "fixture/upgrade.ts"),
        ...args,
      ])
      expect(await child.wait({ timeoutMs: 15_000 })).not.toBe(0)
      const output = (await Bun.file(child.stdout).text()) + (await Bun.file(child.stderr).text())
      expect(output).toContain("MkChad manages")
      expect(output).not.toContain("EVENT ")
    },
  )
})
