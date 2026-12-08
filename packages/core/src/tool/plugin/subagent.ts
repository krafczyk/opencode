/** Native background subagent leaf. Trusted child placement, typed references and ordered rules validate under canonical parent approval before mutation/progress/admission; continuation must already match the freshly owned child. New-child environment overlays inherit parent snapshots; continuation uses its own. Native scratch preparation remains separate. Dispatch rechecks placement after permission waits; omission preserves native behavior. Parent authorization, agent/depth checks and Job ownership are unchanged. */
export * as SubagentTool from "./subagent.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Effect, Predicate, Schema } from "effect"
import { isDeepStrictEqual } from "node:util"
import { Agent } from "../../agent.js"
import { Config } from "../../config.js"
import { Job } from "../../job.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { SessionSchema } from "../../session/schema.js"
import { SubagentDepth } from "../../session/subagent-depth.js"
import { SubagentJob } from "../../session/subagent-job.js"
import { PromptReference } from "../../session/prompt-reference.js"

export const name = "subagent"

const backgroundResult = (sessionID: SessionSchema.ID) => ({
  sessionID,
  status: "running" as const,
  output: [
    `The subagent is working in the background (sessionID: ${sessionID}). You will receive a <background-result kind="subagent"> message when it goes idle, and again after each later round of work.`,
    "DO NOT sleep, poll, proactively check on its progress, or duplicate this subagent's work.",
    "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
    "To send it follow-ups or change its instructions while it runs, call subagent again with this sessionID.",
  ].join("\n"),
})

export const Input = Schema.Struct({
  agent: Schema.String.annotate({
    description:
      "The type of specialized agent to use for this task. If the user asks for a subagent by a name that is not one of the available subagents, they most likely mean a model: pick a suitable agent and pass the name through the model parameter instead.",
  }),
  description: Schema.String.annotate({ description: "A short 3-5 word label for the task, displayed to the user" }),
  prompt: Schema.String.annotate({ description: "The task for the subagent to perform" }),
  model: Schema.optionalKey(Schema.String).annotate({
    description:
      'NEVER set this unless the user explicitly asks for a particular model or variant. It must be a chat model; image and decision models can\'t run subagents. The value is written as "providerID/modelID", or "providerID/modelID#variant" to include a variant. Do not guess the ID: look the model up with the models tool, filtering to your own provider first.',
  }),
  sessionID: Schema.optionalKey(SessionSchema.ID).annotate({
    description: "Send a follow-up to an existing subagent, running or finished. Omit to start a new one.",
  }),
})

export const Output = Schema.Struct({
  sessionID: SessionSchema.ID,
  status: Schema.Literal("running"),
  output: Schema.String,
})
export const description = [
  "Spawns an agent in a child session to work on the specified task.",
  'Subagents always run in the background: the call returns immediately with a sessionID, and you receive a `<background-result kind="subagent">` message each time the child goes idle, including after later work.',
  "Keep working on non-overlapping tasks, or briefly tell the user what you launched and end your response. Do not sleep, poll, or proactively check on the child's progress.",
  "New child sessions start with fresh context, so include all relevant context and instructions when you don't pass a sessionID.",
  "Pass the returned sessionID to continue that specific child conversation. A follow-up to a running child joins its current run.",
].join("\n")

export const Plugin = {
  id: "opencode.tool.subagent",
  effect: Effect.fn("SubagentTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const jobs = yield* Job.Service
    const agents = yield* Agent.Service
    const config = yield* Config.Service
    const permission = yield* Permission.Service
    const models = yield* Model.Service
    const subagents = yield* SubagentJob.Service
    const references = yield* PromptReference.Service

    const resolveModel = (input: string) => resolveModelRef(models, input)

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: SubagentJob.nativeExecutor((input: typeof Input.Type, context) =>
            Effect.gen(function* () {
              yield* sessions
                .withAdmission({ sessionID: context.sessionID }, Effect.void)
                .pipe(Effect.mapError((error) => new ToolFailure({ message: "Session control in progress", error })))
              const parent = yield* sessions
                .get(context.sessionID)
                .pipe(
                  Effect.mapError(
                    (error) => new ToolFailure({ message: `Parent session not found: ${context.sessionID}`, error }),
                  ),
                )
              const limit = yield* SubagentDepth.reached(parent, sessions, config).pipe(
                Effect.mapError(
                  (error) => new ToolFailure({ message: `Parent session not found: ${error.sessionID}`, error }),
                ),
              )
              if (limit !== undefined)
                return yield* new ToolFailure({
                  message: `Subagent depth limit reached (${limit}). Increase "experimental.subagent_depth" to allow nested subagents.`,
                })
              const agent = yield* agents.resolve(input.agent)
              if (agent === undefined) return yield* new ToolFailure({ message: `Unknown agent: ${input.agent}` })
              if (agent.mode === "primary")
                return yield* new ToolFailure({ message: `Agent ${input.agent} cannot run as a subagent` })
              yield* permission
                .assert({
                  action: name,
                  resources: [agent.id],
                  save: [agent.id],
                  ...Permission.invocation(context),
                })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: `Subagent denied: ${agent.id}`, error })))

              const previous =
                input.sessionID === undefined
                  ? undefined
                  : yield* sessions
                      .get(input.sessionID)
                      .pipe(
                        Effect.mapError(
                          (error) =>
                            new ToolFailure({ message: `Subagent session not found: ${input.sessionID}`, error }),
                        ),
                      )
              if (previous !== undefined && previous.parentID !== context.sessionID)
                return yield* new ToolFailure({
                  message: `Session ${previous.id} is not a child of the current session`,
                })
              const options = yield* SubagentJob.childInput(context)
              if (!childPermissionsMatch(previous, options?.permissions))
                return yield* new ToolFailure({
                  message: "Subagent child permissions do not match the existing session",
                })
              const override = input.model === undefined ? undefined : yield* resolveModel(input.model)
              const location = yield* references
                .placement({
                  parent: parent.location,
                  existing: previous?.location,
                  directory: options?.directory,
                  context,
                })
                .pipe(
                  Effect.mapError((error) => new ToolFailure({ message: "Failed to prepare child placement", error })),
                )
              const text =
                previous === undefined
                  ? ["You are a subagent spawned by another session.", input.prompt].join("\n")
                  : input.prompt
              const prompt =
                options?.resolveReferences || options?.files?.length || options?.agents?.length
                  ? yield* references
                      .prepare({
                        parent: parent.location,
                        existing: location,
                        prompt: { text, files: options.files, agents: options.agents },
                        references: options.resolveReferences,
                        context,
                      })
                      .pipe(
                        Effect.mapError(
                          (error) => new ToolFailure({ message: "Failed to prepare subagent references", error }),
                        ),
                      )
                  : { text }
              const childID = previous?.id ?? SessionSchema.ID.create()
              const recovery = {
                kind: "subagent" as const,
                parentSessionID: context.sessionID,
                childSessionID: childID,
                agent: agent.name,
                description: input.description,
              }
              const dispatch = subagents.dispatch(context, recovery, (inputID, own, prepare) =>
                Effect.gen(function* () {
                  // Acquire existing-child ownership before mutating it; a new child's UUID is private until progress.
                  if (previous) yield* own
                  const existing =
                    previous === undefined || options === undefined
                      ? previous
                      : yield* sessions
                          .get(previous.id)
                          .pipe(
                            Effect.mapError(
                              (error) =>
                                new ToolFailure({ message: `Subagent session not found: ${previous.id}`, error }),
                            ),
                          )
                  if (!childPermissionsMatch(existing, options?.permissions))
                    return yield* new ToolFailure({
                      message: "Subagent child permissions do not match the existing session",
                    })
                  if (options !== undefined) {
                    const placement =
                      existing ??
                      (yield* sessions
                        .get(parent.id)
                        .pipe(
                          Effect.mapError(
                            (error) => new ToolFailure({ message: `Parent session not found: ${parent.id}`, error }),
                          ),
                        ))
                    if (!isDeepStrictEqual(placement.location, (previous ?? parent).location))
                      return yield* new ToolFailure({
                        message: "Subagent Location changed during reference preparation",
                      })
                    if (
                      existing &&
                      (existing.location.directory !== location.directory ||
                        existing.location.workspaceID !== location.workspaceID)
                    )
                      return yield* new ToolFailure({ message: "Continuing child placement changed" })
                  }
                  // Continuing with a different agent switches the child, mirroring create semantics
                  // where an explicit model wins over the agent's configured model, which wins over the inherited one.
                  if (existing !== undefined) {
                    const switched = existing.agent !== agent.id
                    const model = override ?? (switched ? agent.model : undefined)
                    yield* Effect.all([
                      switched ? sessions.switchAgent({ sessionID: existing.id, agent: agent.id }) : Effect.void,
                      model === undefined ? Effect.void : sessions.switchModel({ sessionID: existing.id, model }),
                    ]).pipe(
                      Effect.mapError(
                        (error) =>
                          new ToolFailure({ message: `Failed to switch subagent session: ${existing.id}`, error }),
                      ),
                    )
                  }

                  const model = override ?? agent.model ?? parent.model
                  const child =
                    existing ??
                    (yield* sessions
                      .create({
                        id: childID,
                        parentID: context.sessionID,
                        ...(options?.directory === undefined ? {} : { childLocation: location }),
                        title: input.description,
                        agent: agent.id,
                        model,
                        ...(options?.permissions === undefined ? {} : { permissions: options.permissions }),
                      })
                      .pipe(
                        Effect.mapError(
                          (error) =>
                            new ToolFailure({ message: `Parent session not found: ${context.sessionID}`, error }),
                        ),
                      ))

                  if (options?.environment !== undefined)
                    yield* sessions
                      .overlayEnvironment({
                        sessionID: child.id,
                        parentID: parent.id,
                        newChild: !existing,
                        variables: options.environment,
                      })
                      .pipe(
                        Effect.mapError(
                          (error) => new ToolFailure({ message: "Failed to overlay child environment", error }),
                        ),
                      )
                  if (!existing) yield* own
                  yield* prepare(existing === undefined)
                  // A child that is not draining yet must be admitted without waking: the job's resume
                  // owns the start, so the period cannot run before its boundary is registered.
                  const running =
                    existing !== undefined &&
                    ((yield* sessions.active).has(existing.id) || (yield* jobs.get(existing.id))?.status === "running")
                  yield* context.progress({ sessionID: child.id, status: "running" })

                  yield* sessions
                    .prompt({
                      sessionID: child.id,
                      ...(inputID === undefined ? {} : { id: inputID }),
                      ...prompt,
                      ...(running && inputID === undefined ? {} : { resume: false }),
                    })
                    .pipe(
                      Effect.mapError(
                        (error) => new ToolFailure({ message: `Failed to prompt subagent: ${child.id}`, error }),
                      ),
                    )
                }),
              )
              yield* sessions
                .withAdmission(
                  { sessionID: context.sessionID, destination: location },
                  sessions.withAdmission({ sessionID: childID, location }, dispatch),
                )
                .pipe(Effect.mapError((error) => new ToolFailure({ message: "Failed to admit subagent", error })))
              return backgroundResult(childID)
            }).pipe(
              Effect.map((output) => ({
                output,
                content: output.output,
                metadata: { sessionID: output.sessionID, status: output.status },
              })),
            ),
          ),
        }),
      )
      .pipe(Effect.orDie)

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.sync(() => {
        if (event.tool !== name || !Predicate.isObject(event.input)) return
        if (event.input.model !== "" && event.input.sessionID !== "") return
        const input = { ...event.input }
        if (input.model === "") delete input.model
        if (input.sessionID === "") delete input.sessionID
        event.input = input
      }),
    )

    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const tool = event.tools[name]
        if (!tool) return
        const selected = yield* agents.resolve(event.agent)
        if (!selected) return
        const available = (yield* agents.list())
          .filter(
            (agent) =>
              agent.mode !== "primary" &&
              !agent.hidden &&
              Permission.evaluate(name, agent.id, selected.permissions).effect !== "deny",
          )
          .toSorted((a, b) => a.id.localeCompare(b.id))
        if (available.length === 0) return
        tool.description = [
          tool.description,
          "",
          "Available subagents:",
          ...available.map(
            (agent) =>
              `- ${agent.id}: ${agent.description ?? "This subagent should only be called when explicitly requested."}`,
          ),
        ].join("\n")
      })
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
}

function childPermissionsMatch(existing: SessionSchema.Info | undefined, permissions: Permission.Ruleset | undefined) {
  return existing === undefined || permissions === undefined || isDeepStrictEqual(permissions, existing.permissions)
}

/** A model a caller named as "providerID/modelID" or "providerID/modelID#variant", checked to be an available chat model. */
export const resolveModelRef = Effect.fn("SubagentTool.resolveModel")(function* (
  models: Model.Interface,
  input: string,
) {
  const ref = yield* Effect.try({
    try: () => Model.Ref.parse(input),
    catch: () =>
      new ToolFailure({
        message: `Invalid model "${input}". Use "providerID/modelID" or "providerID/modelID#variant".`,
      }),
  })
  const model = (yield* models.available()).find((model) => model.providerID === ref.providerID && model.id === ref.id)
  if (model === undefined) {
    const other = (yield* models.available(["image", "video", "decision"])).find(
      (model) => model.providerID === ref.providerID && model.id === ref.id,
    )
    return yield* new ToolFailure({
      message: other
        ? `Model "${ref.providerID}/${ref.id}" is ${other.type === "image" ? "an image" : other.type === "video" ? "a video" : "a decision"} model; subagents need a chat model. Use the models tool to find one.`
        : `Model "${ref.providerID}/${ref.id}" is not available. Use the models tool to see what is available.`,
    })
  }
  if (ref.variant !== undefined && !model.variants.some((variant) => variant.id === ref.variant))
    return yield* new ToolFailure({
      message:
        model.variants.length === 0
          ? `Model "${ref.providerID}/${ref.id}" has no variants. Omit the variant.`
          : `Variant "${ref.variant}" is not available for "${ref.providerID}/${ref.id}". Available: ${model.variants.map((variant) => variant.id).join(", ")}.`,
    })
  return ref
})
