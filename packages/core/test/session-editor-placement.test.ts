import { expect } from "bun:test"
import { Context, Effect, Exit, Scope } from "effect"
import path from "node:path"
import { Agent } from "@opencode/core/agent"
import { Plugin } from "@opencode/core/plugin"
import { SessionEnvironment } from "@opencode/core/session/environment"
import { AbsolutePath } from "@opencode/core/schema"
import { Environment } from "@opencode/core/environment/index"
import { TestLLM } from "@opencode/ai/testing"
import { trackedFixture, trackedIt, trackedSettled } from "./fixture/subagent"
import { tmpdirScoped } from "./fixture/tmpdir"

trackedIt.live("selected child directory materializes native references and merges an independent environment", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const destination = yield* tmpdirScoped()
    yield* Effect.promise(() => Bun.write(path.join(fixture.parent.location.directory, "same.txt"), "wrong parent"))
    yield* Effect.promise(() => Bun.write(path.join(destination.path, "same.txt"), "selected bytes"))
    const native = yield* fixture.locations.contextEffect({ directory: AbsolutePath.make(destination.path) })
    yield* Context.get(native, Plugin.Service).awaitActivation
    yield* fixture.sessions.environment({
      sessionID: fixture.parent.id,
      variables: { INHERITED: "parent", SAME: "parent" },
    })
    yield* fixture.sessions.setCwd({
      sessionID: fixture.parent.id,
      cwd: { absolute: fixture.parent.location.directory, environment: { id: Environment.localID } },
    })
    const ambient = { ...process.env }
    const binding = {
      ...fixture.binding("attempt-1"),
      child: { directory: destination.path, environment: { SAME: "child", CHILD: "only" }, resolveReferences: true },
    }
    yield* fixture.install(binding)
    expect(
      (yield* fixture.call("call-tracked", { prompt: "inspect @same.txt @explore" }, (update) =>
        Effect.gen(function* () {
          const childID = String(update.sessionID)
          const child = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data.find(
            (child) => child.id === childID,
          )
          expect(child?.location.directory).toBe(AbsolutePath.make(destination.path))
          if (!child) return yield* Effect.die("Missing selected child")
          expect(yield* fixture.sessions.cwd(child.id)).toBeUndefined()
          expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({
            INHERITED: "parent",
            SAME: "child",
            CHILD: "only",
          })
        }).pipe(Effect.orDie),
      )).status,
    ).toBe("completed")
    const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
    if (receipt.state === "unknown") return yield* Effect.die("Missing selected child receipt")
    yield* trackedSettled(fixture.subagents, receipt.reference)
    const users = [
      ...(yield* fixture.sessions.messages({ sessionID: receipt.reference.childSessionID })).filter(
        (message) => message.type === "user",
      ),
      ...(yield* fixture.sessions.inbox(receipt.reference.childSessionID)).flatMap((item) =>
        item.type === "user" ? [item.payload] : [],
      ),
    ]
    expect(Buffer.from(users[0]?.files?.[0]?.data ?? "", "base64").toString()).toBe("selected bytes")
    expect(users[0]?.agents?.map((agent) => agent.name)).toContain("explore")
    expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual({
      INHERITED: "parent",
      SAME: "parent",
    })
    expect(process.env).toEqual(ambient)
  }),
)

trackedIt.live(
  "mismatched continuing directory refuses before agent, environment, progress or admission mutation",
  () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const destination = yield* tmpdirScoped()
      const child = yield* fixture.sessions.create({ parentID: fixture.parent.id, agent: Agent.ID.make("build") })
      yield* fixture.sessions.environment({ sessionID: child.id, variables: { OWN: "unchanged" } })
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        child: { directory: destination.path, environment: { OWN: "wrong" } },
      })
      let progress = 0
      expect(
        yield* fixture.call("call-tracked", { sessionID: child.id }, () =>
          Effect.sync(() => {
            progress++
          }),
        ),
      ).toMatchObject({ status: "error", error: { message: "Child directory must match the continuing Session" } })
      expect(yield* fixture.sessions.get(child.id)).toEqual(child)
      expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({ OWN: "unchanged" })
      expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
      expect(progress).toBe(0)
      const llm = yield* TestLLM.Test
      expect(yield* llm.requests()).toEqual([])
    }),
)

for (const kind of ["missing-directory", "file-directory", "external-denied", "missing-file"] as const)
  trackedIt.live(`invalid selected child input retains native failure without admission (${kind})`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const destination = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(destination.path, "not-directory.txt"), "file"))
      if (kind === "external-denied")
        yield* fixture.sessions.setPermissions({
          sessionID: fixture.parent.id,
          permissions: [
            { action: "*", resource: "*", effect: "allow" },
            { action: "external_directory", resource: "*", effect: "deny" },
          ],
        })
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        child: {
          directory:
            kind === "missing-directory"
              ? path.join(destination.path, "missing")
              : kind === "file-directory"
                ? path.join(destination.path, "not-directory.txt")
                : destination.path,
          ...(kind === "missing-file"
            ? { files: [{ uri: new URL("missing.txt", `file://${destination.path}/`).href }] }
            : {}),
          environment: { MUST_NOT_APPLY: "invalid" },
        },
      })
      expect((yield* fixture.call()).status).toBe("error")
      const children = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data
      if (kind !== "missing-file") {
        expect(children).toEqual([])
        expect(yield* fixture.subagents.reconcile(fixture.correlation())).toEqual({ state: "unknown" })
      }
      for (const child of children) {
        expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
        expect(yield* fixture.sessions.context(child.id)).toEqual([])
      }
    }),
  )

trackedIt.live("matching continuation overlays its own snapshot rather than the parent's", () =>
  Effect.gen(function* () {
    const fixture = yield* trackedFixture
    const child = yield* fixture.sessions.create({ parentID: fixture.parent.id })
    yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: { PARENT: "not inherited again" } })
    yield* fixture.sessions.environment({ sessionID: child.id, variables: { OWN: "child", SAME: "before" } })
    yield* fixture.install({
      ...fixture.binding("attempt-1"),
      child: { directory: child.location.directory, environment: { SAME: "after" } },
    })
    expect(yield* fixture.call("call-tracked", { sessionID: child.id })).toMatchObject({ status: "completed" })
    const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
    if (receipt.state === "unknown") return yield* Effect.die("Missing continuation receipt")
    yield* trackedSettled(fixture.subagents, receipt.reference)
    const environments = yield* SessionEnvironment.Service
    expect(yield* environments.get(child.id)).toEqual({ OWN: "child", SAME: "after" })
  }),
)

for (const alias of [false, true])
  trackedIt.live(`nested scratch preserves explicit child temporary baselines (alias=${alias})`, () =>
    Effect.gen(function* () {
      const fixture = yield* trackedFixture
      const parentScratch = yield* tmpdirScoped()
      const scratch = yield* tmpdirScoped()
      const environments = yield* SessionEnvironment.Service
      const baseline = { INHERITED: "parent", TMPDIR: "parent-dir", TMP: "parent-tmp", TEMP: "parent-temp" }
      yield* fixture.sessions.environment({ sessionID: fixture.parent.id, variables: baseline })
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
      const parentLease = yield* environments
        .scratch({
          sessionID: fixture.parent.id,
          parentID: fixture.parent.id,
          newChild: false,
          directory: parentScratch.path,
          generation: "parent-scratch",
          closed: Effect.void,
        })
        .pipe(Scope.provide(scope))
      const persistent = {
        CHILD: "persistent",
        TMPDIR: alias ? scratch.path : "child-dir",
        TMP: "",
        TEMP: "child-temp",
      }
      yield* fixture.install({
        ...fixture.binding("attempt-1"),
        child: { environment: persistent, scratch: { directory: scratch.path } },
      })
      expect(
        (yield* fixture.call("call-tracked", {}, (update) =>
          Effect.gen(function* () {
            const child = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data.find(
              (child) => child.id === update.sessionID,
            )
            if (!child) return yield* Effect.die(new Error("Missing nested scratch child"))
            expect(yield* environments.get(child.id)).toEqual({
              INHERITED: "parent",
              CHILD: "persistent",
              TMPDIR: scratch.path,
              TMP: scratch.path,
              TEMP: scratch.path,
            })
            expect(yield* fixture.sessions.inbox(child.id)).toEqual([])
          }).pipe(Effect.orDie),
        )).status,
      ).toBe("completed")
      const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
      if (receipt.state === "unknown") return yield* Effect.die(new Error("Missing nested scratch receipt"))
      expect(yield* trackedSettled(fixture.subagents, receipt.reference)).toMatchObject({
        scratch: { environment: alias ? "retained" : "released" },
      })
      expect(yield* environments.get(receipt.reference.childSessionID)).toEqual({ INHERITED: "parent", ...persistent })
      expect(yield* parentLease.state).toBe("active")
      expect(yield* environments.get(fixture.parent.id)).toEqual({
        ...baseline,
        TMPDIR: parentScratch.path,
        TMP: parentScratch.path,
        TEMP: parentScratch.path,
      })
      yield* Scope.close(scope, Exit.void)
      expect(yield* parentLease.state).toBe("released")
      expect(yield* environments.get(fixture.parent.id)).toEqual(baseline)
      expect(yield* environments.get(receipt.reference.childSessionID)).toEqual({ INHERITED: "parent", ...persistent })
    }),
  )

for (const continuing of [false, true])
  trackedIt.live(
    `persistent overlay and scratch retain separate temporary-key ownership (continuing=${continuing})`,
    () =>
      Effect.gen(function* () {
        const fixture = yield* trackedFixture
        const scratch = yield* tmpdirScoped()
        yield* fixture.sessions.environment({
          sessionID: fixture.parent.id,
          variables: { INHERITED: "parent", TMPDIR: "parent-temp", TMP: "parent-temp", TEMP: "parent-temp" },
        })
        const existing = continuing ? yield* fixture.sessions.create({ parentID: fixture.parent.id }) : undefined
        if (existing)
          yield* fixture.sessions.environment({
            sessionID: existing.id,
            variables: { INHERITED: "own", TMPDIR: "parent-temp", TMP: "parent-temp", TEMP: "parent-temp" },
          })
        yield* fixture.install({
          ...fixture.binding("attempt-1"),
          child: {
            environment: { CHILD: "persistent", TMPDIR: "child-baseline" },
            scratch: { directory: scratch.path },
          },
        })
        expect(
          (yield* fixture.call("call-tracked", existing ? { sessionID: existing.id } : {}, (update) =>
            Effect.gen(function* () {
              const children = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data
              const child = children.find((child) => child.id === update.sessionID)
              if (!child) return yield* Effect.die("Missing scratch child")
              expect(yield* fixture.sessions.environment({ sessionID: child.id })).toEqual({
                INHERITED: continuing ? "own" : "parent",
                CHILD: "persistent",
                TMPDIR: scratch.path,
                TMP: scratch.path,
                TEMP: scratch.path,
              })
            }).pipe(Effect.orDie),
          )).status,
        ).toBe("completed")
        const receipt = yield* fixture.subagents.reconcile(fixture.correlation())
        if (receipt.state === "unknown") return yield* Effect.die("Missing scratch child receipt")
        const settled = yield* trackedSettled(fixture.subagents, receipt.reference)
        expect(settled).toMatchObject({ scratch: { environment: "released" } })
        expect(yield* fixture.sessions.environment({ sessionID: receipt.reference.childSessionID })).toEqual({
          INHERITED: continuing ? "own" : "parent",
          CHILD: "persistent",
          TMPDIR: "child-baseline",
          TMP: "parent-temp",
          TEMP: "parent-temp",
        })
        expect(yield* fixture.sessions.environment({ sessionID: fixture.parent.id })).toEqual({
          INHERITED: "parent",
          TMPDIR: "parent-temp",
          TMP: "parent-temp",
          TEMP: "parent-temp",
        })
      }),
  )
