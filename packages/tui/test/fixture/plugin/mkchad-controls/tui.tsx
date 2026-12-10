import { Plugin } from "@opencode/plugin/tui"

export default Plugin.define({
  id: "fixture.mkchad-controls",
  setup(context) {
    context.keymap.layer(() => ({
      commands: [
        {
          id: "fixture.mkchad-capture",
          bind: "f9",
          async run() {
            const target = context.mkchad?.captureSession()
            if (!target) {
              context.ui.toast.show({ message: "Native control capture unavailable" })
              return
            }
            const result = await target.reconcile()
            context.ui.toast.show({ message: `${target.sessionID}: ${result.type}` })
          },
        },
      ],
    }))
    context.ui.toast.show({ message: "Plugin controls ready" })
  },
})
