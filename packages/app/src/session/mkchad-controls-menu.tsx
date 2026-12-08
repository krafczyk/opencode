/** Commands in the production Location menu; a cached header may only address the selected Session. */
import { For, Show } from "solid-js"
import { Menu } from "@opencode/ui/menu"
import { useLanguage } from "@/runtime/i18n/language"
import { useMkchadControls } from "./mkchad-controls-context"

/** Render scoped commands with a stable native-menu opener for dialog focus restoration. */
export function MkchadControlsMenu(props: { sessionID: string; opener: () => HTMLElement | undefined }) {
  const controls = useMkchadControls()
  const language = useLanguage()

  return <Show when={controls}>{(owner) => <>
    <Menu.Separator />
    <For each={["inspect", "resync", "context", "directory", "location"] as const}>{(action) =>
      <Menu.Item onSelect={() => owner().open(action, props.sessionID, props.opener())}>
        {language.t(`mkchad.controls.${action}`)}
      </Menu.Item>
    }</For>
  </>}</Show>
}
