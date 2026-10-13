/** Installed-only qualification plugin. Uses the compiled host's public Promise
 * APIs and native registry, never imports source Core. Private Unix controls bind
 * trusted synthetic fixture data; no CE consumer routing policy is implemented.
 */
import { Plugin } from "@opencode/plugin"
import { Schema } from "effect"
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { createHash, randomUUID } from "node:crypto"

const root = "__U8_ROOT__"
const observations = root + "/observations.jsonl"
function record(kind, value) {
  appendFileSync(observations, JSON.stringify({ kind, value }) + "\n", { mode: 0o600 })
}

export default Plugin.define({
  id: "mkchad.u8.installed-proof",
  async setup(ctx) {
    const key = createHash("sha256").update(ctx.location.directory).digest("hex").slice(0, 8)
    let settings = {}
    let registration
    const correlations = []
    record("activation", { version: ctx.app.version, location: ctx.location, key })
    await ctx.session.hook("title", (event) => {
      event.result = "U8 deterministic"
    })
    await ctx.session.hook("context", async (event) => {
      record("context", {
        sessionID: event.sessionID,
        agent: event.agent,
        model: event.model,
        delivery: await ctx.mkchad.delivery({ sessionID: event.sessionID }),
        tools: Object.keys(event.tools),
        messages: event.messages,
      })
    })
    await ctx.session.hook("http.request", (event) => {
      if (event.kind === "primary") event.request.headers.set("x-u8-session", event.sessionID)
    })
    await ctx.session.hook("prompt", (event) =>
      record("preparation", { sessionID: event.sessionID, messageID: event.messageID }),
    )
    await ctx.permission.hook("evaluate", (event) => record("permission", event))
    await ctx.tool.hook("execute.after", (event) => record("tool-result", event))
    await ctx.command.transform((editor) =>
      editor.add({
        name: "u8-expand",
        description: "Synthetic installed command continuation",
        async execute(invocation) {
          record("command", { sessionID: invocation.sessionID })
          await invocation.submission.prompt({
            sessionID: invocation.sessionID,
            text: "U8 COMMAND expanded",
            resume: false,
          })
        },
      }),
    )
    async function install(codemode = false) {
      await registration?.dispose()
      registration = await ctx.tool.transform((editor) => {
        const native = editor.get("subagent")
        if (!native) throw new Error("installed native Subagent missing")
        const execute = ctx.mkchad.trackSubagent(native.execute, async (context) => {
          const delivery = await ctx.mkchad.delivery({ sessionID: context.sessionID })
          const selected = settings.nested && context.sessionID !== settings.nested.parentSessionID ? {} : settings
          const requestID = selected.requestID ?? context.sessionID + ":" + context.id
          correlations.push({
            parentSessionID: context.sessionID,
            messageID: context.messageID,
            toolCallID: context.id,
            requestID,
          })
          record("binding", correlations.at(-1))
          return {
            requestID,
            request: { fixture: true, scratch: selected.scratch ?? "none" },
            delivery: { epoch: delivery.epoch, generation: delivery.generation },
            ...(delivery.direct.generation
              ? { direct: { epoch: delivery.epoch, generation: delivery.direct.generation } }
              : {}),
            ...(selected.child ? { child: selected.child } : {}),
          }
        })
        editor.add({
          ...native,
          name: "ce_task",
          options: { codemode },
          execute: async (input, context) => {
            record("progress-before", { id: context.id })
            await context.progress({ title: "U8 awaited progress", metadata: { fixture: true } })
            record("progress-after", { id: context.id })
            const result = await execute(input, context)
            if (settings.loseResponse) {
              record("discarded-native-result", { sessionID: context.sessionID, id: context.id, result })
              throw new Error("U8 fixture discarded native result after execution")
            }
            return result
          },
        })
        editor.add({
          name: "ce_task_prepare",
          options: { codemode },
          description: "Read actual host delivery facts",
          input: Schema.Struct({}),
          output: Schema.Unknown,
          execute: async (_, context) => ({ output: await ctx.mkchad.delivery({ sessionID: context.sessionID }) }),
        })
      })
    }
    await install()
    const socket = root + "/ctl-" + key + "-" + randomUUID().slice(0, 6) + ".sock"
    const server = Bun.serve({
      unix: socket,
      async fetch(request) {
        try {
          const input = await request.json()
          let result
          if (input.action === "ready") result = { ready: true }
          if (input.action === "bind") {
            settings = input.settings
            await install(input.codemode)
            result = { bound: true }
          }
          if (input.action === "delivery") result = await ctx.mkchad.delivery({ sessionID: input.sessionID })
          if (input.action === "environment") result = await ctx.mkchad.environment(input.input)
          if (input.action === "synthetic") result = await ctx.session.synthetic(input.input)
          if (input.action === "internal") result = await ctx.session.prompt(input.input)
          if (input.action === "correlations") result = correlations
          if (input.action === "observe") result = await ctx.mkchad.observeSubagent(input.reference)
          if (input.action === "reconcile") result = await ctx.mkchad.reconcileSubagent(input.correlation)
          if (input.action === "retire") result = await ctx.mkchad.retireSubagent(input.reference)
          if (input.action === "dispose") {
            await registration.dispose()
            result = { disposed: true }
          }
          if (input.action === "registry")
            result = (await ctx.tool.list()).map((tool) => ({ name: tool.name, options: tool.options }))
          if (result === undefined) throw new Error("unknown fixture control")
          return Response.json(result)
        } catch (error) {
          return Response.json({ error: String(error) }, { status: 409 })
        }
      },
    })
    mkdirSync(root + "/activations", { recursive: true, mode: 0o700 })
    writeFileSync(root + "/activations/" + key + ".json", JSON.stringify({ socket, directory: ctx.location.directory }))
    return () => {
      record("unload", { key })
      server.stop(true)
    }
  },
})
