import { expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { CodeModeApi } from "@opencode/core/codemode/api"
import { CodeModeTool } from "@opencode/core/codemode/tool"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Permission } from "@opencode/core/permission"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { Plugin } from "@opencode/core/plugin"
import { Command } from "@opencode/core/command"
import { AbsolutePath } from "@opencode/core/schema"
import { Tool } from "@opencode/core/tool"
import { Agent } from "@opencode/schema/agent"
import { SessionMessage } from "@opencode/schema/session-message"
import { Context, Effect, Layer, Schema } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { noToolCalls } from "../../core/test/lib/tool"
import { createRoutes } from "../src/routes"

it.live("sends Code Mode opencode:// requests to the server's own router with the server's credential", () =>
  Effect.gen(function* () {
    const root = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-codemode-api-")))
    const directory = path.join(root.path, "project")
    yield* Effect.promise(() => fs.mkdir(directory))
    const app = yield* Layer.build(
      createRoutes({
        app: { version: "test-version" },
        database: { path: ":memory:" },
        config: { project: false, directory: root.path },
        models: { fetch: false },
        fs: { filewatcher: false },
        password: "secret",
      }).pipe(Layer.provide(HttpServer.layerServices)),
    )
    const handler = Context.get(app, HttpRouter.HttpRouter).asHttpEffect().pipe(HttpEffect.toWebHandlerWith(app))
    expect((yield* Effect.promise(() => handler(new Request("http://opencode.local/api/info")))).status).toBe(401)

    const created = yield* Effect.promise(() =>
      handler(
        new Request("http://opencode.local/api/session", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Basic ${btoa("opencode:secret")}`,
          },
          // opencode:// asks as the opencode api command, so the session allows it without a prompt.
          body: JSON.stringify({
            location: { directory },
            permissions: [{ action: "*", resource: "*", effect: "allow" }],
          }),
        }),
      ).then((response) => response.json()),
    )
    const parent = Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(created).data
    const locations = Context.get(app, LocationServiceMap.Service)
    const sessions = Context.get(app, Session.Service)
    const inbox = yield* SessionInbox.make().pipe(Effect.provideContext(app))
    const native = yield* locations.contextEffect(parent.location)
    yield* Context.get(native, Plugin.Service).awaitActivation
    const continuations: boolean[] = []
    yield* Context.get(native, Command.Service).transform((editor) =>
      editor.add({
        name: "origin-probe",
        execute: (input) => {
          continuations.push(!!input.submission)
          const expanded = { sessionID: input.sessionID, text: input.prompt.text, resume: false }
          return input.submission ? input.submission.prompt(expanded) : sessions.prompt(expanded).pipe(Effect.asVoid)
        },
      }),
    )
    const external = (route: string, body: unknown) =>
      Effect.promise(() =>
        handler(
          new Request(`http://opencode.local/api/session/${parent.id}/${route}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Basic ${btoa("opencode:secret")}`,
              "x-opencode-origin": "internal",
            },
            body: JSON.stringify(body),
          }),
        ),
      )
    expect((yield* external("prompt", { text: "human baseline", resume: false })).status).toBe(200)
    yield* inbox.promote(parent.id, "steer")
    const direct = (yield* sessions.delivery(parent.id)).direct
    expect(direct.generation).toBe(1)
    const result = yield* Effect.gen(function* () {
      const permission = yield* Permission.Service
      const api = Context.make(CodeModeApi.Service, Context.get(app, CodeModeApi.Service)).pipe(
        Context.add(Location.Service, yield* Location.Service),
      )
      return yield* CodeModeTool.create({
        inventory: { tools: new Map() },
        mode: CodeModeTool.plain,
        executeTool: () => Effect.die("The program calls no tools."),
        permission,
        api,
      }).execute(
        {
          code: `const info = await (await fetch("opencode:///api/info")).json()
            const location = await (await fetch("opencode:///api/location")).json()
            const child = await (await fetch("opencode:///api/session", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ title: "child", parentID: (await (await fetch("opencode:///api/session/current")).json()).data.id }),
            })).json()
             const prompt = await fetch("opencode:///api/session/current/prompt", {
               method: "POST", headers: { "content-type": "application/json", "x-opencode-origin": "direct" },
               body: JSON.stringify({ text: "model prompt", resume: false, origin: "direct" }),
             })
             const command = await fetch("opencode:///api/session/current/command", {
               method: "POST", headers: { "content-type": "application/json" },
               body: JSON.stringify({ name: "origin-probe", text: "model command", origin: "direct" }),
             })
             return [info.version, location.directory, child.data.title, child.data.parentID, prompt.status, command.status]`,
        },
        {
          sessionID: parent.id,
          agent: Agent.ID.make("build"),
          messageID: SessionMessage.ID.create(),
          id: Tool.CallID.make("call_opencode_api"),
          progress: () => Effect.void,
          tool: noToolCalls,
        },
      )
    }).pipe(Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory) }))))

    expect(result.output.error, result.output.output).toBeUndefined()
    expect(JSON.parse(result.output.output)).toEqual(["test-version", directory, "child", parent.id, 200, 204])
    yield* inbox.promote(parent.id, "steer")
    expect((yield* sessions.delivery(parent.id)).batch.map((item) => item.origin)).toEqual(["internal", "internal"])
    expect((yield* sessions.delivery(parent.id)).direct).toEqual(direct)
    expect(continuations).toEqual([false])
    expect((yield* external("command", { name: "origin-probe", text: "human command" })).status).toBe(204)
    yield* inbox.promote(parent.id, "steer")
    expect((yield* sessions.delivery(parent.id)).batch[0]?.origin).toBe("direct")
    expect((yield* sessions.delivery(parent.id)).direct.generation).toBe(direct.generation + 1)
    expect(continuations).toEqual([false, true])
  }),
)
