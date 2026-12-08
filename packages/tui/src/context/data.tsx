import { createData } from "@opencode/client/solid"
import { withMediaRefs, type LocationRef } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, on } from "solid-js"
import { createStore } from "solid-js/store"
import { createSimpleContext } from "./helper"
import { useClient } from "./client"
import { useConfig } from "../config"

export { locationKey } from "@opencode/client/solid"
export type { FormWithLocation } from "@opencode/client/solid"

/** Location-scoped native data context. Media-enabled reads retain one wrapper per API owner so stale-result
 * fencing can distinguish reconnection replacement from another read through the same live client.
 */
export const { use: useData, provider: DataProvider, context: DataContext } = createSimpleContext({
  name: "Data",
  init: (props: { directory: string }) => {
    const client = useClient()
    const config = useConfig()
    // Reconciliation fences by API identity. Keep the media wrapper stable until reconnect replaces its API owner.
    const api = createMemo(() => {
      client.connection.status()
      return client.api
    })
    const media = createMemo(() => withMediaRefs(api()))
    const data = createData({
      // Only the transcript store reads stored media as `media:<hash>` refs; plugins and other callers keep inline bytes.
      api: media,
      event: client.event,
      connection: client.connection,
      directory: props.directory,
      // Live tool events carry screenshots as inline base64, which open tabs would otherwise hold for the whole run.
      // Read per event, so toggling previews applies to new results without a restart.
      omitToolFileData: () => !config.data.session?.image_preview,
    })
    // Turning previews on brings back the screenshots dropped while they were off.
    createEffect(
      on(
        () => config.data.session?.image_preview === true,
        (preview) => {
          if (preview) void data.session.message.restoreFiles()
        },
        { defer: true },
      ),
    )
    data satisfies Plugin.Context["data"]
    const [generatingTitles, setGeneratingTitles] = createStore<Record<string, boolean | undefined>>({})
    return {
      ...data,
      location: {
        ...data.location,
        async sync(ref?: LocationRef) {
          await data.location.syncInfo(ref)
          await Promise.all([data.location.sync(ref), data.location.config.sync(ref)])
        },
      },
      session: {
        ...data.session,
        /** Native optimistic admission with an optional private editor fence. Rechecks before/after queued selection preparation and immediately before POST; a stale surface rejects without dispatch. Other callers preserve native behavior and request identity/delivery. */
        prompt(input: Parameters<typeof data.session.prompt>[0] & { validate?: () => void }) {
          const { validate, ...request } = input
          if (!validate) return data.session.prompt(request)
          return data.session.prompt({
            ...request,
            prepare: async () => {
              validate()
              await request.prepare?.()
              validate()
            },
          })
        },
        title: {
          pending: (sessionID: string) => generatingTitles[sessionID] === true,
          async generate(sessionID: string) {
            if (generatingTitles[sessionID]) return
            setGeneratingTitles(sessionID, true)
            await client.api.session
              .update({ sessionID, title: "" })
              .then(() => {
                // The HTTP response can beat the renamed event. Keep pending until the new title is projected locally.
                data.session.invalidate(sessionID)
                return data.session.sync(sessionID)
              })
              .finally(() => setGeneratingTitles(sessionID, undefined))
          },
        },
      },
    }
  },
})
