import { createContext, useContext, type ParentProps } from "solid-js"
import { useParams } from "@solidjs/router"
import { useServer } from "@/runtime/server/current"
import { createMkchadControls } from "./mkchad-controls"

const context = createContext<ReturnType<typeof createMkchadControls>>()

/** Route-owned controls survive a selected Session's directory-scoped view replacement. */
export function MkchadControlsProvider(props: ParentProps) {
  const params = useParams<{ id: string }>()
  const server = useServer()
  const controls = createMkchadControls({
    api: () => server.ctx.sdk.api,
    data: server.ctx.data,
    selected: () => params.id,
  })
  return <context.Provider value={controls}>{props.children}</context.Provider>
}

/** Return the route owner when a native Session route is mounted. */
export function useMkchadControls() {
  return useContext(context)
}
