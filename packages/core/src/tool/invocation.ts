/** In-process invocation context supplied only by the native Tool execution boundary. */
export * as ToolInvocation from "./invocation.js"
import { Context } from "effect"
import type { Tool } from "@opencode/schema/tool"

/** Canonical context and effective tool name; plugin JSON never supplies this service. */
export class Service extends Context.Service<Service, { readonly name: string; readonly context: Tool.Context }>()(
  "@opencode/ToolInvocation",
) {}
