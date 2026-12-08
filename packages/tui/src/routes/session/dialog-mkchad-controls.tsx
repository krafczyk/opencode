/** Native selected-Session control dialog. Inspection and confirmation never submit model input. */
import { Match, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { Keymap } from "../../context/keymap"
import { useTheme } from "../../context/theme"
import { DialogButtons, DialogHeader, DialogLayout, useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import type { MkchadControls } from "../../mkchad-controls"
import type { ControlResult } from "../../mkchad-controls-machine"

/** Render safe native outcomes, not raw transport errors. Closing never retries or cancels service-owned work. */
export function DialogMkchadControls(props: { controls: MkchadControls }) {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const [selection, setSelection] = createStore({ active: 0 })
  const canConfirm = () =>
    !!props.controls.view().confirmation && props.controls.view().confirmation?.action !== "inspect"
  const active = () => (canConfirm() ? selection.active : 0)
  const close = () => dialog.clear()
  const confirm = () => {
    const state = props.controls.view().confirmation
    if (state) props.controls.confirm(state.destination)
  }
  const toggle = () => setSelection("active", active() === 0 && canConfirm() ? 1 : 0)
  Keymap.createLayer(() => ({
    mode: "modal",
    enabled: props.controls.view().confirmation?.action !== "directory",
    commands: [
      {
        bind: "return",
        title: "Choose selected control",
        group: "Dialog",
        run: () => (active() === 0 ? close() : confirm()),
      },
      { bind: "tab,shift+tab,left,right", title: "Choose dialog action", group: "Dialog", run: toggle },
      { bind: "escape", title: "Close selected control", group: "Dialog", run: close },
    ],
  }))
  return (
    <Switch>
      <Match
        when={
          props.controls.view().confirmation?.action === "directory" ? props.controls.view().confirmation : undefined
        }
      >
        {(confirmation) => (
          <DialogPrompt
            title="Change selected Session directory"
            value={confirmation().destination}
            description={() => (
              <text fg={theme.text.muted}>
                Expected source: {confirmation().inspection.session.location.directory}
                {"\n"}Destination must already exist in the same project. No worktree is created.
              </text>
            )}
            onConfirm={(destination) => props.controls.confirm(destination)}
            onCancel={close}
          />
        )}
      </Match>
      <Match when={true}>
        <DialogLayout
          header={<DialogHeader title="Selected Session controls" onClose={close} />}
          buttons={
            <DialogButtons
              active={active()}
              onActive={(active) => setSelection("active", active)}
              buttons={[{ label: "Close", run: close }, ...(canConfirm() ? [{ label: "Confirm", run: confirm }] : [])]}
            />
          }
        >
          <Show when={props.controls.view().busy}>
            <text fg={theme.text.muted}>{props.controls.view().progress}</text>
          </Show>
          <Show when={props.controls.view().confirmation}>
            {(confirmation) => (
              <box gap={1}>
                <text fg={theme.text.base} wrapMode="word">
                  {confirmation().target.sessionID}
                  {"\n"}
                  {confirmation().inspection.session.location.directory}
                </text>
                <text
                  fg={theme.text.muted}
                  wrapMode="word"
                >{`Project: ${confirmation().inspection.project.primaryDirectory}\nActivity: ${confirmation().inspection.control.activity} · ${confirmation().inspection.location.classification}\nControl: ${confirmation().inspection.control.control} · Claims: ${confirmation().inspection.control.claims}\nPrompts: ${confirmation().inspection.counts.userPrompts} · Completed responses: ${confirmation().inspection.counts.completedAssistantResponses}\nJobs: ${confirmation().inspection.control.jobs} · Queued: ${confirmation().inspection.control.pendingInputs.queue} · Steered: ${confirmation().inspection.control.pendingInputs.steer}\nPermissions: ${confirmation().inspection.control.pendingInteractions.permission} · Forms: ${confirmation().inspection.control.pendingInteractions.form}`}</text>
                <Show when={confirmation().inspection.directories.length > 0}>
                  <scrollbox maxHeight={6}>
                    <text fg={theme.text.muted} wrapMode="word">
                      {confirmation()
                        .inspection.directories.map((entry) => `${entry.directory} · ${entry.classification}`)
                        .join("\n")}
                    </text>
                  </scrollbox>
                </Show>
                <Show when={confirmation().action !== "inspect"}>
                  <text fg={theme.text.feedback.warning.base} wrapMode="word">
                    {confirmation().action === "context"
                      ? "Confirm context reload? Active work may be interrupted. Quiescence is bounded at five seconds; instructions reload on the next explicit execution."
                      : "Confirm exact Location reload? Every resident Session must be idle. The native total bound is ten seconds; this does not restart the server."}
                  </text>
                </Show>
              </box>
            )}
          </Show>
          <Show when={props.controls.view().outcome}>
            {(outcome) => (
              <box gap={1}>
                <text fg={theme.text.base} wrapMode="word">
                  {outcome().result
                    ? controlResultText(outcome().result!)
                    : outcome().readFailed || outcome().repair?.type !== "completed"
                      ? "Selected scope could not be read."
                      : "Observational resync finished. This is not a mutation receipt."}
                </text>
                <Show when={outcome().readFailed || (outcome().repair && outcome().repair?.type !== "completed")}>
                  <text fg={theme.text.feedback.warning.base}>
                    Refresh unavailable or target changed. Retained history was not cleared.
                  </text>
                </Show>
              </box>
            )}
          </Show>
        </DialogLayout>
      </Match>
    </Switch>
  )
}

/** Preserve native outcome distinctions; a successful read never becomes mutation success. */
function controlResultText(result: ControlResult) {
  switch (result.type) {
    case "idle_complete":
      return "Context reset completed while idle."
    case "interrupted_complete":
      return "Context reset completed after interrupting active work."
    case "failed_before_reset":
      return `Context was not reset: ${result.reason}. ${result.interrupted ? "Active work was interrupted." : "No active work was interrupted."}`
    case "refused":
      return `Control refused: ${result.reason}.`
    case "precommit_failed":
      return "Directory change failed before commit."
    case "noop":
      return "Directory already selected; no change was needed."
    case "recovery_failed":
      return "Location replacement failed. Inspect and resync before further work."
    case "uncertain":
      return "Outcome uncertain. Inspect and resync the original Session; do not automatically retry. Observed placement is not a recovered receipt."
    case "completed":
      return "session" in result
        ? "Directory change confirmed."
        : "Location Scope replacement confirmed. Plugin activation may still be loading."
  }
}
