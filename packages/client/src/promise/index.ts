import type { OpenCode } from "./client.js"

export * from "./generated/index.js"
export { OpenCode } from "./client.js"
export type {
  AgentApi,
  CommandApi,
  ConfigApi,
  EventApi,
  IntegrationApi,
  ModelApi,
  MkchadEditorApi,
  PluginApi,
  ProviderApi,
  ReferenceApi,
  RpcApi,
  RpcCallOptions,
  RpcClient,
  RpcEventPayload,
  WebSearchApi,
  SessionApi,
  SkillApi,
} from "./api.js"
export type { EventSubscribeOutput as OpenCodeEvent } from "./generated/types.js"
export type OpenCodeClient = ReturnType<typeof OpenCode.make>
/** Canonical editor contract types; runtime Schema values are available from /effect. */
export type { MkchadEditor } from "@opencode/schema/mkchad-editor"
/** Canonical direct-control contracts; runtime Schema values are available from /effect. */
export type { MkChadControls } from "@opencode/schema/mkchad-controls"
