# Native command transform presence

Core `Command.Editor` and the Effect/Promise plugin `CommandEditor` expose
synchronous, read-only `has(name: string): boolean`. This is a native plugin seam,
not a Protocol or Server HTTP endpoint.

During a transform, pass the exact command name as a string. The check returns
`true` when that name exists at the current rebuild position, or `false` when
absent. The check does not throw or have an asynchronous failure channel.
It sees preceding transforms and earlier `add` calls in the same transform;
later transforms, including later user-config overrides, have not run yet.
Presence checks do not mutate or rebuild the registry, register, acquire or
execute callbacks, check permissions or perform I/O. Promise forwards the boolean
directly from the native editor; no definition or executor is returned.

Use the editor only inside its synchronous transform callback. `reload()`
rebuilds from fresh state and replays registered transforms in order, so query
on every replay rather than retaining a setup-time inventory:

```js
await ctx.command.transform((editor) => {
  if (editor.has("example")) return
  editor.add({
    name: "example",
    execute: async (input) => {
      await input.submission?.prompt({
        sessionID: input.sessionID,
        text: "Expanded example",
        delivery: input.delivery,
      })
    },
  })
})
```

Registration disposal/scope closure removes that transform's contribution on
the next rebuild; it does not remove a preceding definition preserved by the
presence check. Earlier mutable transform inputs can add or remove names on
reload, so each replay must check presence again. Native registry ordering and
command execution remain authoritative.
This prerequisite makes per-replay preservation possible; CE consumption of
it belongs to the separate U9 consumer pass.
