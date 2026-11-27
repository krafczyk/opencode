import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Menu } from "@opencode/ui/menu"
import { useDialog } from "@opencode/ui/context/dialog"
import { createStore } from "solid-js/store"
import { createUniqueId, lazy, onCleanup, Show } from "solid-js"
import { useServer } from "@/runtime/server/current"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import type { ControlFeedback } from "./mkchad-controls"
import { useMkchadControls } from "./mkchad-controls-context"

const ControlDialog = lazy(() => import("./mkchad-controls-dialog"))

/** Native status menu for direct selected-session controls. No composer command is submitted. */
export function MkchadControlsMenu(props: { sessionID: string; active?: boolean }) {
  const server = useServer()
  const language = useLanguage()
  const dialog = useDialog()
  const [state, setState] = createStore({ busy: false })
  const controls = useMkchadControls()
  if (!controls) return null
  let release: (() => void) | undefined
  let trigger: HTMLButtonElement | undefined
  onCleanup(() => release?.())
  const capture = () => {
    if (props.active === false) return
    const target = controls.capture()
    return target?.sessionID === props.sessionID ? target : undefined
  }

  const feedback = (result: ControlFeedback) => {
    if (result.type === "stale") return
    const type =
      result.type === "idle_complete" || result.type === "interrupted_complete"
        ? "completed"
        : result.type === "response_lost"
          ? "uncertain"
          : result.type === "reconciliation_failed" && result.outcome.type === "noop"
            ? "noop_reconciliation_failed"
            : result.type
    showToast({
      variant: ["completed", "noop", "resynced"].includes(type) ? "success" : "error",
      title: language.t(`mkchad.controls.${type}`),
      description: result.type === "refused" ? language.t(`mkchad.refusal.${result.reason}`) : undefined,
    })
  }

  const resync = async () => {
    const target = capture()
    if (!target || state.busy) return
    setState("busy", true)
    feedback(await controls.run(target, { type: "resync" }))
    setState("busy", false)
  }
  const open = (action: "inspect" | "directory" | "context" | "location") => {
    const target = capture()
    if (!target) return
    const retained = release
    release = undefined
    const id = createUniqueId()
    dialog.show(
      () => (
        <ControlDialog
          dialogID={id}
          action={action}
          target={target}
          controls={controls}
          feedback={feedback}
          release={retained}
        />
      ),
      undefined,
      id,
    )
  }
  return (
    <Menu
      placement="bottom-end"
      modal={false}
      onOpenChange={(open) => {
        if (!open) {
          release?.()
          release = undefined
          return
        }
        const target = capture()
        if (target) release = controls.retain(target)
      }}
    >
      <Menu.Trigger
        as={IconButton}
        variant="ghost-muted"
        aria-label={language.t("mkchad.controls.title")}
        ref={(element: HTMLButtonElement) => {
          trigger = element
        }}
        icon={<Icon name="monitor" />}
      />
      <Menu.Portal>
        <Menu.Content
          class="max-w-[calc(100vw-16px)]"
          aria-label={language.t("mkchad.controls.title")}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger?.focus({ preventScroll: true })
          }}
        >
          <Menu.Item disabled>{language.t(`mkchad.controls.${server.ctx.sdk.connection.status()}`)}</Menu.Item>
          <Menu.Separator />
          <Menu.Item disabled={state.busy} onSelect={() => void resync()}>
            {language.t("mkchad.controls.resync")}
          </Menu.Item>
          <Show when={server.ctx.data.session.get(props.sessionID)}>
            <Menu.Item onSelect={() => open("inspect")}>{language.t("mkchad.controls.inspect")}</Menu.Item>
            <Menu.Item onSelect={() => open("context")}>{language.t("mkchad.controls.context")}</Menu.Item>
            <Menu.Item onSelect={() => open("directory")}>{language.t("mkchad.controls.directory")}</Menu.Item>
            <Menu.Item onSelect={() => open("location")}>{language.t("mkchad.controls.location")}</Menu.Item>
          </Show>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}
