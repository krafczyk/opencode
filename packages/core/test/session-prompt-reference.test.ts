import { expect } from "bun:test"
import { Cause, Context, Effect, Exit, Layer } from "effect"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Environment } from "@opencode/core/environment/index"
import { AbsolutePath } from "@opencode/core/schema"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Plugin } from "@opencode/core/plugin"
import { PromptReference } from "@opencode/core/session/prompt-reference"
import { trackedFixture, trackedIt, trackedLayer } from "./fixture/subagent"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

trackedIt.live("native references preserve quoted offsets, directories, file precedence and explicit attachments", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const references = yield* PromptReference.Service
    const directory = fixture.parent.location.directory
    yield* Effect.promise(() => Bun.write(path.join(directory, "reviewer"), "file wins over agent"))
    yield* Effect.promise(() => Bun.write(path.join(directory, "quoted file.txt"), "quoted bytes"))
    yield* Effect.promise(() => Bun.write(path.join(directory, "folder", "child.txt"), "directory entry"))
    const text = "inspect @reviewer @\"quoted file.txt\" @'quoted file.txt' @folder @explore @unknown"
    const explicit = { uri: "data:text/plain;base64,ZXhwbGljaXQ=", name: "explicit" }
    const prompt = yield* references.prepare({
      parent: fixture.parent.location,
      context: fixture.rawContext,
      references: true,
      prompt: { text, files: [explicit] },
    })
    expect(prompt.text).toBe(text)
    expect(prompt.files?.[0]).toEqual(explicit)
    expect(prompt.files?.slice(1).map((file) => file.mention?.text)).toEqual([
      "@reviewer",
      '@"quoted file.txt"',
      "@'quoted file.txt'",
      "@folder",
    ])
    expect(prompt.agents?.map((agent) => agent.name)).toEqual(["explore"])
    for (const attachment of [...(prompt.files ?? []), ...(prompt.agents ?? [])]) {
      const mention = attachment.mention
      if (mention) expect(text.slice(mention.start, mention.end)).toBe(mention.text)
    }
    const admitted = yield* fixture.sessions.prompt({ sessionID: fixture.parent.id, ...prompt, resume: false })
    expect(admitted.payload.files?.map((file) => Buffer.from(file.data, "base64").toString())).toEqual([
      "explicit",
      "file wins over agent",
      "quoted bytes",
      "quoted bytes",
      "child.txt",
    ])
    expect(admitted.payload.files?.at(-1)?.mime).toBe("application/x-directory")
  }),
)

trackedIt.live("reference preparation uses the continuing child's Location, not parent Location or ambient cwd", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const destination = yield* tmpdirScoped()
    const references = yield* PromptReference.Service
    yield* Effect.promise(() =>
      Bun.write(path.join(fixture.parent.location.directory, "same.txt"), "wrong parent bytes"),
    )
    yield* Effect.promise(() => Bun.write(path.join(destination.path, "same.txt"), "correct child bytes"))
    const existing = { directory: AbsolutePath.make(destination.path) }
    const native = yield* fixture.locations.contextEffect(existing)
    const plugins = Context.get(native, Plugin.Service)
    yield* plugins.awaitActivation
    const requests: string[] = []
    const hooks = Context.get(native, PluginHooks.Service)
    yield* hooks.register("permission", "evaluate", (event) =>
      Effect.sync(() => {
        if (event.action !== "read") return
        requests.push(event.action)
        expect(event.sessionID).toBe(fixture.parent.id)
        expect(event.source).toEqual({
          type: "tool",
          messageID: fixture.rawContext.messageID,
          id: fixture.rawContext.id,
        })
      }),
    )
    const prompt = yield* references
      .prepare({
        parent: fixture.parent.location,
        existing,
        context: fixture.rawContext,
        references: true,
        prompt: { text: "@same.txt" },
      })
      .pipe(
        Effect.provideService(Environment.CurrentWorkingDirectory, {
          absolute: fixture.parent.location.directory,
          environment: Context.get(native, Environment.Service),
        }),
      )
    expect(prompt.files?.[0].uri).toBe(pathToFileURL(path.join(destination.path, "same.txt")).href)
    expect(requests).toEqual(["read"])
  }),
)

trackedIt.live("explicit normalized file URI approval precedes native range materialization", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const references = yield* PromptReference.Service
    const file = path.join(fixture.parent.location.directory, "range.txt")
    yield* Effect.promise(() => Bun.write(file, "first\nsecond\nthird"))
    const requests: string[] = []
    yield* fixture.hooks.register("permission", "evaluate", (event) =>
      Effect.sync(() => {
        if (event.action === "read") requests.push(...event.resources)
      }),
    )
    const uri = pathToFileURL(file).href.replace("file:", "FiLe:") + "?start=2&end=2#fragment"
    const prompt = yield* references.prepare({
      parent: fixture.parent.location,
      context: fixture.rawContext,
      prompt: { text: "explicit", files: [{ uri }] },
    })
    expect(requests).toEqual(["range.txt"])
    expect(prompt.files?.[0].uri).toBe(uri)
    const admitted = yield* fixture.sessions.prompt({ sessionID: fixture.parent.id, ...prompt, resume: false })
    expect(Buffer.from(admitted.payload.files?.[0].data ?? "", "base64").toString()).toBe("second")
  }),
)

for (const uri of [
  "not a URI",
  "https://invalid.example/file",
  "data:text/plain;base64,invalid",
  "file:///missing-native-reference",
  "file://%invalid",
])
  trackedIt.live(`native explicit attachment failure never admits input (${uri})`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const references = yield* PromptReference.Service
      const before = yield* fixture.sessions.inbox(fixture.parent.id)
      const exit = yield* references
        .prepare({
          parent: fixture.parent.location,
          context: fixture.rawContext,
          prompt: { text: "bad explicit", files: [{ uri }] },
        })
        .pipe(
          Effect.flatMap((prompt) =>
            fixture.sessions.prompt({ sessionID: fixture.parent.id, ...prompt, resume: false }),
          ),
          Effect.exit,
        )
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "Session.AttachmentError" })
      expect(yield* fixture.sessions.inbox(fixture.parent.id)).toEqual(before)
    }),
  )

trackedIt.live("unknown references stay literal and disabled expansion retains ordinary text", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const references = yield* PromptReference.Service
    yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "present.txt"), "not expanded"))
    for (const referencesEnabled of [false, true]) {
      const text = referencesEnabled ? "@missing-reference" : "@present.txt @reviewer"
      expect(
        yield* references.prepare({
          parent: fixture.parent.location,
          context: fixture.rawContext,
          references: referencesEnabled,
          prompt: { text },
        }),
      ).toEqual({ text, files: undefined, agents: undefined })
    }
  }),
)

testEffect(
  trackedLayer([
    Environment.node.replace(
      Layer.effect(
        Environment.Service,
        Effect.sync(() =>
          Environment.make(Environment.localID, Environment.makeMemoryDriver(), { local: false, path: path.posix }),
        ),
      ),
    ),
  ]),
).live("non-local references refuse host materialization instead of reading a same-named host file", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const references = yield* PromptReference.Service
    const native = yield* fixture.locations.contextEffect(fixture.parent.location)
    const environment = Context.get(native, Environment.Service)
    const file = path.join(fixture.parent.location.directory, "remote.txt")
    yield* environment.files.mkdir(fixture.parent.location.directory)
    yield* environment.files.write(file, new TextEncoder().encode("remote bytes"))
    yield* Effect.promise(() => Bun.write(file, "wrong host bytes"))
    const exit = yield* references
      .prepare({
        parent: fixture.parent.location,
        context: fixture.rawContext,
        references: true,
        prompt: { text: "@remote.txt" },
      })
      .pipe(Effect.exit)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit))
      expect(Cause.squash(exit.cause)).toMatchObject({
        _tag: "Session.AttachmentError",
        message: "Native prompt attachments require local files",
      })
    expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toEqual([])
  }),
)
