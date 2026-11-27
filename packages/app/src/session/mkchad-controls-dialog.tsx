import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { useDialog } from "@opencode/ui/context/dialog"
import type { SessionInspectOutput } from "@opencode/client/promise"
import { For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ControlFeedback, ControlTarget, createMkchadControls } from "./mkchad-controls"

/** Lazy native dialog, closed only by its owning ID. Disposal ends local updates;
 * already-dispatched controls still settle and report through their route-owned feedback.
 * Inspection supplies durable placement and the server owns every eligibility decision.
 */
export default function MkchadControlsDialog(props: {
  dialogID: string
  action: "inspect" | "directory" | "context" | "location"
  target: ControlTarget
  controls: ReturnType<typeof createMkchadControls>
  feedback: (result: ControlFeedback) => void
  release?: () => void
}) {
  const dialog = useDialog()
  const language = useLanguage()
  let disposed = false
  onCleanup(() => {
    disposed = true
    props.release?.()
  })
  const [state, setState] = createStore({
    inspection: undefined as SessionInspectOutput | undefined,
    destination: "",
    busy: false,
    failed: false,
  })
  onMount(() => {
    void props.controls
      .inspect(props.target)
      .then((inspection) => {
        if (disposed || !props.target.current()) return
        setState({ inspection, destination: inspection?.session.location.directory ?? "" })
      })
      .catch(() => {
        if (!disposed && props.target.current()) setState("failed", true)
      })
  })
  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    const inspection = state.inspection
    if (state.busy || !inspection || props.action === "inspect" || !props.target.current()) return
    setState("busy", true)
    const outcome = await props.controls.run(
      props.target,
      props.action === "directory"
        ? { type: "directory", expectedSource: inspection.session.location.directory, destination: state.destination }
        : props.action === "location"
          ? { type: "location", directory: inspection.session.location.directory }
          : { type: "context" },
    )
    props.feedback(outcome)
    if (disposed) return
    setState("busy", false)
    if (props.target.current()) dialog.close(props.dialogID)
  }
  return (
    <Dialog size="normal">
      <form class="flex min-h-0 w-full flex-1 flex-col" onSubmit={(event) => void submit(event)}>
        <DialogHeader>
          <DialogTitle>{language.t(`mkchad.controls.${props.action}`)}</DialogTitle>
        </DialogHeader>
        <DialogBody class="min-h-0 break-words">
          <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-2">
            <Show when={state.failed}>
              <p role="alert">{language.t("mkchad.controls.read_failed")}</p>
            </Show>
            <Show when={props.action !== "inspect"}>
              <p>
                {language.t(`mkchad.controls.${props.action === "inspect" ? "context" : props.action}.description`)}
              </p>
            </Show>
            <Show when={state.inspection}>
              {(inspection) => (
                <>
                  <dl class="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 text-13-medium">
                    <dt>{language.t("mkchad.inspection.session")}</dt>
                    <dd>{inspection().session.id}</dd>
                    <dt>{language.t("mkchad.inspection.directory")}</dt>
                    <dd dir="ltr">{inspection().session.location.directory}</dd>
                    <dt>{language.t("mkchad.inspection.project")}</dt>
                    <dd>{inspection().project.id}</dd>
                    <dt>{language.t("mkchad.inspection.primary")}</dt>
                    <dd dir="ltr">{inspection().project.primaryDirectory}</dd>
                    <dt>{language.t("mkchad.inspection.classification")}</dt>
                    <dd>{language.t(`mkchad.value.${inspection().location.classification}`)}</dd>
                    <dt>{language.t("mkchad.inspection.userPrompts")}</dt>
                    <dd>{inspection().counts.userPrompts}</dd>
                    <dt>{language.t("mkchad.inspection.assistants")}</dt>
                    <dd>{inspection().counts.completedAssistantResponses}</dd>
                    <dt>{language.t("mkchad.inspection.activity")}</dt>
                    <dd>{language.t(`mkchad.value.${inspection().control.activity}`)}</dd>
                    <dt>{language.t("mkchad.inspection.control")}</dt>
                    <dd>{language.t(`mkchad.value.${inspection().control.control}`)}</dd>
                    <dt>{language.t("mkchad.inspection.claims")}</dt>
                    <dd>{inspection().control.claims}</dd>
                    <dt>{language.t("mkchad.inspection.jobs")}</dt>
                    <dd>{inspection().control.jobs}</dd>
                    <dt>{language.t("mkchad.inspection.queue")}</dt>
                    <dd>{inspection().control.pendingInputs.queue}</dd>
                    <dt>{language.t("mkchad.inspection.steer")}</dt>
                    <dd>{inspection().control.pendingInputs.steer}</dd>
                    <dt>{language.t("mkchad.inspection.permission")}</dt>
                    <dd>{inspection().control.pendingInteractions.permission}</dd>
                    <dt>{language.t("mkchad.inspection.form")}</dt>
                    <dd>{inspection().control.pendingInteractions.form}</dd>
                  </dl>
                  <p>{language.t("mkchad.inspection.directories")}</p>
                  <ul>
                    <For each={inspection().directories}>
                      {(item) => (
                        <li>
                          <Show when={props.action === "directory"} fallback={<span dir="ltr">{item.directory}</span>}>
                            <Button
                              variant="ghost"
                              type="button"
                              onClick={() => setState("destination", item.directory)}
                            >
                              {item.directory}
                            </Button>
                          </Show>
                          <span> — {language.t(`mkchad.value.${item.classification}`)}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                </>
              )}
            </Show>
            <Show when={props.action === "directory"}>
              <label>
                {language.t("mkchad.controls.destination")}
                <TextInput
                  value={state.destination}
                  onInput={(event) => setState("destination", event.currentTarget.value)}
                />
              </label>
            </Show>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => dialog.close(props.dialogID)}>
            {language.t("common.cancel")}
          </Button>
          <Show when={props.action !== "inspect"}>
            <Button type="submit" disabled={state.busy || !state.inspection || !props.target.current()}>
              {language.t(`mkchad.controls.${props.action}`)}
            </Button>
          </Show>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
