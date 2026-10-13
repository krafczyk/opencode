/** Native prompt-reference bridge: preserve text and produce canonical typed attachments behind native read permission boundaries. */
export * as PromptReference from "./prompt-reference.js"

import { PromptInput } from "@opencode/schema/prompt-input"
import { FSUtil } from "@opencode/util/fs-util"
import { Context, Effect, Layer } from "effect"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Agent } from "../agent.js"
import { FileAccess } from "../file-access.js"
import type { Tool } from "../tool.js"
import { Location } from "../location.js"
import { LocationServiceMap } from "../location-service-map.js"
import { AbsolutePath } from "../schema.js"
import { Node } from "@opencode/util/effect/app-node"
import type { LayerNode } from "@opencode/util/effect/layer-node"

/** Narrow host-native child placement/prompt preparation; no tool registration or execution ownership. */
export interface Interface {
  /** Validate an optional implicit-local directory and continuing placement, authorize external cwd and file reads with canonical Tool context, then return native Location/PromptInput. Relative references use the selected Location; attachment schemes use native URL normalization. No child, admission, environment mutation or model work occurs; resolution/permission failures propagate. */
  readonly prepare: (input: {
    readonly parent: Location.Ref
    readonly existing?: Location.Ref
    readonly directory?: string
    readonly prompt: PromptInput.Prompt
    readonly references?: boolean
    readonly context: Tool.Context
  }) => Effect.Effect<{ readonly location: Location.Ref; readonly prompt: PromptInput.Prompt }, unknown>
}

/** Global cross-Location preparation owner. Captures the native Location service map without exposing its recursive service graph to plugin requirements. */
export class Service extends Context.Service<Service, Interface>()("@opencode/PromptReference") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const locations = yield* LocationServiceMap.Service
    return Service.of({
      prepare: Effect.fn("PromptReference.prepare")(function* (input) {
        const directory =
          input.directory === undefined
            ? (input.existing?.directory ?? input.parent.directory)
            : AbsolutePath.make(FileAccess.resolvePath(input.parent.directory, input.directory))
        if (input.directory !== undefined) {
          if (input.parent.workspaceID !== undefined || input.existing?.workspaceID !== undefined)
            return yield* Effect.fail(new Error("Tracked child directory requires implicit-local placement"))
          const stat = yield* fs.stat(directory)
          if (stat.type !== "Directory" || (input.existing && input.existing.directory !== directory))
            return yield* Effect.fail(new Error("Child directory must exist and match a continuing child's placement"))
          yield* Effect.gen(function* () {
            const access = yield* FileAccess.Service
            yield* access.authorizeExternal(
              [yield* access.resolve({ path: directory, kind: "directory" })],
              input.context,
            )
          }).pipe(Effect.provide(locations.get(input.parent)))
        }
        const location = Location.Ref.make({
          directory,
          workspaceID: input.existing?.workspaceID ?? input.parent.workspaceID,
        })
        const prompt = yield* resolve(input.prompt, input.context, input.references).pipe(
          Effect.provide(locations.get(location)),
          Effect.provideService(FSUtil.Service, fs),
        )
        return { location, prompt }
      }),
    })
  }),
)

/** Native owner node; no alternate runtime, durable state or authority reconstruction. */
export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer,
  deps: [FSUtil.node, LocationServiceMap.node],
})

/** Resolve @path, @"spaced path", @'spaced path' and @agent in a canonical Location. Existing paths take precedence over agents, unknown mentions remain literal. Attachments with a URL-normalized file: scheme and discovered paths require native FileAccess read/external-directory approval using the parent Tool context before SessionPrompt reads bytes; query/hash are excluded from authorization paths. Original attachment URIs retain native materialization, malformed/unsupported URI and data size/decoding/image checks at admission. Returns unchanged text and typed files/agents; never chooses an execution agent or grants origin. Expected resolution/permission errors propagate; defects and interruption are preserved. */
export const resolve = Effect.fn("PromptReference.resolve")(function* (
  input: PromptInput.Prompt,
  context: Tool.Context,
  references = false,
) {
  const fs = yield* FSUtil.Service
  const access = yield* FileAccess.Service
  const agents = yield* Agent.Service
  const files = [...(input.files ?? [])]
  const selected = [...(input.agents ?? [])]
  for (const file of files) {
    const url = URL.parse(file.uri)
    if (url?.protocol !== "file:") continue
    url.search = ""
    url.hash = ""
    yield* access.authorizeRead(yield* Effect.try(() => fileURLToPath(url)), context)
  }
  for (const match of references ? input.text.matchAll(/(?:^|\s)@(?:"([^"]+)"|'([^']+)'|([^\s"']+))/gu) : []) {
    const value = match[1] ?? match[2] ?? match[3]!
    const start = match.index + match[0].indexOf("@")
    const mention = {
      start,
      end: match.index + match[0].length,
      text: input.text.slice(start, match.index + match[0].length),
    }
    const target = yield* access.resolve({ path: value })
    const stat = yield* fs
      .stat(target.absolute)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined))
    if (stat?.type === "File" || stat?.type === "Directory") {
      yield* access.authorizeRead(target.absolute, context)
      files.push({ uri: pathToFileURL(target.absolute).href, mention })
      continue
    }
    const agent = yield* agents.resolve(value)
    if (agent) selected.push({ name: agent.id, mention })
  }
  return { text: input.text, files: files.length ? files : undefined, agents: selected.length ? selected : undefined }
})
