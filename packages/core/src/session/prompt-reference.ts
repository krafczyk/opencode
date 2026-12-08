/** Native typed prompt references; preparation never creates or admits child work. */
export * as PromptReference from "./prompt-reference.js"

import { PromptInput } from "@opencode/schema/prompt-input"
import { Node } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import { Context, Effect, Layer } from "effect"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Agent } from "../agent.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { Location } from "../location.js"
import { AbsolutePath } from "../schema.js"
import { LocationServiceMap } from "../location-service-map.js"
import type { Tool } from "../tool.js"
import { AttachmentError } from "./error.js"

/** Bounded bridge to selected native placement, without execution ownership. */
export interface Interface {
  /** Validate a trusted local directory relative to the parent, requesting canonical parent external-directory approval. Continuations must already match. Returns the selected Location; missing/non-directory/non-local/mismatched placement fails before mutation or admission. Omission preserves native placement. */
  readonly placement: (input: {
    readonly parent: Location.Ref
    readonly existing?: Location.Ref
    readonly directory?: string
    readonly context: Tool.Context
  }) => Effect.Effect<Location.Ref, unknown>
  /** Resolve in an existing child's Location, or the parent's for a new child. Parent canonical Tool identity requests native read/external approval. Returns unchanged text and typed attachments; resolution/permission failures propagate, without catching defects, declines or interruption. No mutation, progress, admission or model work occurs. */
  readonly prepare: (input: {
    readonly parent: Location.Ref
    readonly existing?: Location.Ref
    readonly prompt: PromptInput.Prompt
    readonly references?: boolean
    readonly context: Tool.Context
  }) => Effect.Effect<PromptInput.Prompt, unknown>
}

/** Global native bridge; Location-specific authorization and resolution retain their native services. */
export class Service extends Context.Service<Service, Interface>()("@opencode/PromptReference") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    const fs = yield* FSUtil.Service
    return Service.of({
      placement: Effect.fn("PromptReference.placement")(function* (input) {
        if (input.directory === undefined) return input.existing ?? input.parent
        if (input.parent.workspaceID !== undefined || input.existing?.workspaceID !== undefined)
          return yield* Effect.fail(new Error("Child directory requires implicit-local placement"))
        const directory = AbsolutePath.make(FileAccess.resolvePath(input.parent.directory, input.directory))
        if (input.existing && input.existing.directory !== directory)
          return yield* Effect.fail(new Error("Child directory must match the continuing Session"))
        if ((yield* fs.stat(directory)).type !== "Directory")
          return yield* Effect.fail(new Error("Child directory must be an existing directory"))
        yield* Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const selected = yield* access.resolve({ path: directory, kind: "directory" })
          if (!selected.environment.local)
            return yield* Effect.fail(new Error("Child directory requires a local environment"))
          yield* access.authorizeExternal([selected], input.context)
        }).pipe(
          Effect.provideService(Environment.CurrentWorkingDirectory, undefined),
          Effect.provide(locations.get(input.parent)),
        )
        return Location.Ref.make({ directory })
      }),
      prepare: (input) =>
        resolve(input.prompt, input.context, input.references).pipe(
          // The caller's session cwd must not redirect a continuing child's references.
          Effect.provideService(Environment.CurrentWorkingDirectory, undefined),
          Effect.provide(locations.get(input.existing ?? input.parent)),
        ),
    })
  }),
)

/** Capture the service map without booting a recursive Location during global construction. */
export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer,
  deps: [LocationServiceMap.node, FSUtil.node],
})

/** Resolve optional @path, quoted paths and @agent mentions, preserving text/offsets and explicit attachments/skills. Existing files/directories precede agents; unknown mentions remain literal. URL-normalized file attachments require native read/external approval (query/hash excluded only from authorization). Native Session.prompt retains malformed/unsupported URI and byte normalization errors. Non-local file targets refuse because native attachment materialization reads host files; they never silently read a same-named host path. Expected failures propagate; defects, interruption and native declines are not converted. */
export const resolve = Effect.fn("PromptReference.resolve")(function* (
  input: PromptInput.Prompt,
  context: Tool.Context,
  references = false,
) {
  const access = yield* FileAccess.Service
  const agents = yield* Agent.Service
  const files = [...(input.files ?? [])]
  const selected = [...(input.agents ?? [])]
  for (const file of files) {
    const url = URL.parse(file.uri)
    if (url?.protocol !== "file:") continue
    url.search = ""
    url.hash = ""
    const target = yield* access.authorizeRead(
      yield* Effect.try({
        try: () => fileURLToPath(url),
        catch: () => new AttachmentError({ uri: file.uri, message: `Invalid file URI: ${file.uri}` }),
      }),
      context,
    )
    if (!target.environment.local)
      return yield* new AttachmentError({ uri: file.uri, message: "Native prompt attachments require local files" })
  }
  for (const match of references ? input.text.matchAll(/(?:^|\s)@(?:"([^"]+)"|'([^']+)'|([^\s"']+))/gu) : []) {
    const value = match[1] ?? match[2] ?? match[3]
    if (value === undefined) continue
    const start = match.index + match[0].indexOf("@")
    const mention = {
      start,
      end: match.index + match[0].length,
      text: input.text.slice(start, match.index + match[0].length),
    }
    const target = yield* access.resolve({ path: value })
    const type = yield* Environment.typeFollowing(target.environment.files, target.absolute).pipe(
      Effect.catchTag("Environment.NotFound", () => Effect.undefined),
    )
    if (type === "file" || type === "directory") {
      yield* access.authorizeRead(value, context)
      if (!target.environment.local)
        return yield* new AttachmentError({ uri: value, message: "Native prompt attachments require local files" })
      files.push({ uri: pathToFileURL(target.absolute).href, mention })
      continue
    }
    const agent = yield* agents.resolve(value)
    if (agent) selected.push({ name: agent.id, mention })
  }
  return { ...input, files: files.length ? files : undefined, agents: selected.length ? selected : undefined }
})
