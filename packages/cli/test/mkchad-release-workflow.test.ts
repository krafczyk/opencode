import { expect, test } from "bun:test"
import path from "node:path"
import { tmpdir } from "../../core/test/fixture/tmpdir"

const workflow = Bun.YAML.parse(
  await Bun.file(new URL("../../../.github/workflows/mkchad-release.yml", import.meta.url)).text(),
) as { jobs: { publish: { steps: { name: string; run?: string }[] } } }
const script = workflow.jobs.publish.steps.find((step) => step.name === "Create a complete draft release")!.run!

// The release workflow runs Bash on Linux; Windows does not provide this shell contract.
test.skipIf(process.platform === "win32").each([
  { name: "verified tag", actual: "a".repeat(40), fetch: "0", succeeds: true },
  { name: "changed tag", actual: "b".repeat(40), fetch: "0", succeeds: false },
  { name: "unavailable remote", actual: "a".repeat(40), fetch: "1", succeeds: false },
])("draft creation uses only the existing tag: $name", async (input) => {
  await using directory = await tmpdir("mkchad-release-workflow-")
  const record = path.join(directory.path, "arguments")
  const assets = path.join(directory.path, "assets")
  const x64 = "opencode-ai-2.4.5-mkchad.1-linux-x64.tgz"
  const arm64 = "opencode-ai-2.4.5-mkchad.1-linux-arm64.tgz"
  const command = script
    .replaceAll("${{ steps.assets.outputs.directory }}", assets)
    .replaceAll("${{ steps.assets.outputs.x64 }}", x64)
    .replaceAll("${{ steps.assets.outputs.arm64 }}", arm64)
  const result = Bun.spawnSync(
    [
      "bash",
      "-c",
      `git() {
        case "$1" in
          fetch) return "$FETCH_STATUS" ;;
          rev-parse) printf '%s\\n' "$ACTUAL_COMMIT" ;;
          *) return 99 ;;
        esac
      }
      gh() { printf '%s\\0' "$@" > "$GH_ARGUMENTS"; }
      ${command}`,
    ],
    {
      env: {
        ...process.env,
        GH_ARGUMENTS: record,
        FETCH_STATUS: input.fetch,
        ACTUAL_COMMIT: input.actual,
        COMMIT: "a".repeat(40),
        TAG: "v2.4.5-mkchad.1",
        GITHUB_REPOSITORY: "fixture/opencode",
      },
    },
  )
  if (!input.succeeds) {
    expect(result.exitCode).not.toBe(0)
    expect(await Bun.file(record).exists()).toBe(false)
    return
  }
  expect(result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
  expect((await Bun.file(record).text()).split("\0").slice(0, -1)).toEqual([
    "release",
    "create",
    "v2.4.5-mkchad.1",
    path.join(assets, x64),
    path.join(assets, arm64),
    path.join(assets, "SHA256SUMS"),
    "--draft",
    "--title",
    "v2.4.5-mkchad.1",
    "--verify-tag",
    "--repo",
    "fixture/opencode",
  ])
})
