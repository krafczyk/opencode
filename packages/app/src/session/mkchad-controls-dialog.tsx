/** Native confirmation and feedback surface. Inspection is observational; the server decides mutation eligibility. */
import { createEffect, For, Show } from "solid-js"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { useDialog } from "@opencode/ui/context/dialog"
import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import { Loader } from "@opencode/ui/loader"
import { useLanguage } from "@/runtime/i18n/language"
import type { MkchadControls } from "./mkchad-controls"

/** Read only the owning attempt; closing observation never cancels or retries a native mutation. */
export function MkchadControlsDialog(props: { controls: MkchadControls; attempt: string; dialogID: string; restoreFocus: (event: Event) => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  const view = props.controls.view
  createEffect(() => {
    if (view().operation?.dialog !== props.attempt) dialog.close(props.dialogID)
  })

  return <Dialog size="normal" onCloseAutoFocus={props.restoreFocus}>
    <form class="flex min-h-0 w-full flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); props.controls.confirm() }}>
      <DialogHeader><DialogTitle>{language.t(`mkchad.controls.${view().operation?.action ?? "inspect"}`)}</DialogTitle></DialogHeader>
      <DialogBody>
        <div data-scrollable tabIndex={-1} class="min-h-0 overflow-y-auto px-4 py-2 text-[13px] leading-[var(--line-height-base)] break-words">
          <Show when={view().operation}>{(operation) => <>
            <p>{language.t(`mkchad.controls.${operation().action}.description`)}</p>
            <p class="py-2 font-mono"><bdi dir="ltr">{operation().target.sessionID}</bdi></p>
          </>}</Show>
          <Show when={view().busy}><p role="status" class="flex items-center gap-2"><Loader />{language.t("mkchad.controls.waiting")}</p></Show>
          <Show when={view().inspection}>{(inspection) => <>
            <dl class="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 py-2">
              <dt>{language.t("mkchad.inspection.directory")}</dt><dd class="font-mono"><bdi dir="ltr">{inspection().session.location.directory}</bdi></dd>
              <dt>{language.t("mkchad.inspection.project")}</dt><dd><bdi dir="ltr">{inspection().project.id}</bdi></dd>
              <dt>{language.t("mkchad.inspection.primary")}</dt><dd class="font-mono"><bdi dir="ltr">{inspection().project.primaryDirectory}</bdi></dd>
              <dt>{language.t("mkchad.inspection.classification")}</dt><dd>{language.t(`mkchad.value.${inspection().location.classification}`)}</dd>
              <dt>{language.t("mkchad.inspection.userPrompts")}</dt><dd>{inspection().counts.userPrompts}</dd>
              <dt>{language.t("mkchad.inspection.assistants")}</dt><dd>{inspection().counts.completedAssistantResponses}</dd>
              <dt>{language.t("mkchad.inspection.activity")}</dt><dd>{language.t(`mkchad.value.${inspection().control.activity}`)}</dd>
              <dt>{language.t("mkchad.inspection.control")}</dt><dd>{language.t(`mkchad.value.${inspection().control.control}`)}</dd>
              <dt>{language.t("mkchad.inspection.claims")}</dt><dd>{inspection().control.claims}</dd>
              <dt>{language.t("mkchad.inspection.jobs")}</dt><dd>{inspection().control.jobs}</dd>
              <dt>{language.t("mkchad.inspection.queue")}</dt><dd>{inspection().control.pendingInputs.queue}</dd>
              <dt>{language.t("mkchad.inspection.steer")}</dt><dd>{inspection().control.pendingInputs.steer}</dd>
              <dt>{language.t("mkchad.inspection.permission")}</dt><dd>{inspection().control.pendingInteractions.permission}</dd>
              <dt>{language.t("mkchad.inspection.form")}</dt><dd>{inspection().control.pendingInteractions.form}</dd>
            </dl>
            <p>{language.t("mkchad.inspection.directories")}</p>
            <ul><For each={inspection().directories}>{(item) => <li class="py-1">
              <Show when={view().confirmation?.action === "directory"} fallback={<bdi dir="ltr" class="font-mono">{item.directory}</bdi>}>
                <Button type="button" variant="ghost" onClick={() => props.controls.destination(item.directory)}><bdi dir="ltr" class="font-mono">{item.directory}</bdi></Button>
              </Show>
              <span class="ps-2">{language.t(`mkchad.value.${item.classification}`)}</span>
            </li>}</For></ul>
          </>}</Show>
          <Show when={view().confirmation?.action === "directory" ? view().confirmation : undefined}>{(confirmation) => <label class="flex flex-col gap-2 py-2">
            {language.t("mkchad.controls.destination")}
            <TextInput dir="ltr" class="font-mono" value={confirmation().destination} onInput={(event) => props.controls.destination(event.currentTarget.value)} />
          </label>}</Show>
          <Show when={view().outcome} keyed>{(outcome) => <div role="status" class="py-2">
            <p>{language.t(`mkchad.controls.outcome.${outcome.feedback.type}`)}</p>
            <Show when={outcome.feedback.type === "refused" ? outcome.feedback.reason : undefined}>{(reason) => <p>{language.t(`mkchad.controls.reason.${reason()}`)}</p>}</Show>
            <Show when={outcome.feedback.type === "failed_before_reset" ? outcome.feedback : undefined} keyed>{(failure) => <>
              <p>{language.t(`mkchad.controls.reason.${failure.reason}`)}</p>
              <p>{language.t(failure.interrupted ? "mkchad.controls.interrupted" : "mkchad.controls.not_interrupted")}</p>
            </>}</Show>
            <Show when={outcome.directory}>{(directory) => <p class="font-mono"><bdi dir="ltr">{directory()}</bdi></p>}</Show>
            <Show when={outcome.refresh === "failed"}><p>{language.t("mkchad.controls.refresh_failed")}</p></Show>
          </div>}</Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" autofocus onClick={() => dialog.close(props.dialogID)}>{language.t("common.cancel")}</Button>
        <Show when={view().outcome}><Button type="button" variant="outline" onClick={props.controls.refresh}>{language.t("mkchad.controls.refresh")}</Button></Show>
        <Show when={view().confirmation?.action !== "inspect" && view().confirmation}>
          <Button type="submit" disabled={!view().confirmation || (view().confirmation?.action === "directory" && !view().confirmation?.destination.trim())}>{language.t("mkchad.controls.confirm")}</Button>
        </Show>
      </DialogFooter>
    </form>
  </Dialog>
}
