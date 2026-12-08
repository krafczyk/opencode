/** Route-owned controls shared by desktop/cached headers and the narrow-screen Location bar. */
import { createContext, onCleanup, useContext, type ParentProps } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { createOverlayFocus } from "@opencode/ui/context/overlay-focus"
import { uuid } from "@opencode/util/uuid"
import { useServer } from "@/runtime/server/current"
import { createMkchadControls } from "./mkchad-controls"
import type { ControlAction } from "./mkchad-controls-machine"
import { MkchadControlsDialog } from "./mkchad-controls-dialog"

const Context = createContext<{ open: (action: ControlAction, sessionID: string, opener?: HTMLElement) => void }>()

/** Own controls for the selected Session accessor; API replacement and unmount revoke old dialog feedback. */
export function MkchadControlsProvider(props: ParentProps<{ sessionID: () => string | undefined }>) {
  const server = useServer()
  const dialog = useDialog()
  const focus = createOverlayFocus()
  const dialogID = uuid()
  const controls = createMkchadControls({ api: () => server.ctx.sdk.api, data: server.ctx.data, selected: props.sessionID })
  onCleanup(() => dialog.close(dialogID))

  return <Context.Provider value={{
    open(action, sessionID, opener) {
      if (props.sessionID() !== sessionID || controls.view().busy) return
      focus.openChanged(true)
      controls.open(action)
      const operation = controls.view().operation

      if (!operation) return
      const attempt = operation.dialog
      void dialog.show(
        () => <MkchadControlsDialog controls={controls} attempt={attempt} dialogID={dialogID} restoreFocus={(event) => focus.restore(event, opener)} />,
        () => { if (controls.view().operation?.dialog === attempt) controls.cancel() },
        dialogID,
      )
    },
  }}>{props.children}</Context.Provider>
}

/** Optional for loading headers outside the mounted control lifetime. */
export function useMkchadControls() {
  return useContext(Context)
}
