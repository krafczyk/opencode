import { mergeProps } from "solid-js"
import { createSimpleContext } from "./helper"
import { createEditorLifecycle } from "../mkchad-editor"

export interface Args {
  model?: string
  agent?: string
  prompt?: string
  continue?: boolean
  sessionID?: string
  newSessionID?: string
  fork?: boolean
  auto?: boolean
  /** Opaque editor-owned launch correlation, 1–128 characters; never a credential. */
  editorLaunchID?: string
}

export const { use: useArgs, provider: ArgsProvider } = createSimpleContext({
  name: "Args",
  init: (props: Args) => {
    // The first new session created from home takes this ID; later ones mint their own.
    let pending = props.newSessionID
    let editorGeneration = 0
    return mergeProps(props, {
      editorClientID: crypto.randomUUID(),
      /** Serialize this client's keyed UI replacements through bounded bridge teardown. */
      editorLifecycle: createEditorLifecycle(),
      /** Mint a strictly increasing process-local active-Session-UI generation. */
      nextEditorGeneration() {
        return ++editorGeneration
      },
      takeNewSessionID() {
        const id = pending
        pending = undefined
        return id
      },
      restoreNewSessionID(id: string) {
        pending ??= id
      },
    })
  },
})
