import { useCallback, useState } from "react"

import type { SlacktorLogEntry } from "../../background/log-store"
import type { SimpleResponse } from "../../shared/messages"
import { sendExtensionMessage } from "../lib/messaging"

export function useLogs() {
  const [logs, setLogs] = useState<SlacktorLogEntry[]>([])

  const refresh = useCallback(async (): Promise<void> => {
    const result = await sendExtensionMessage<SlacktorLogEntry[]>({ type: "get-logs" })
    setLogs(Array.isArray(result) ? result : [])
  }, [])

  const clear = useCallback(async (): Promise<void> => {
    const response = await sendExtensionMessage<SimpleResponse>({ type: "clear-logs" })
    if (!response?.ok) {
      throw new Error(response?.error ?? "Could not clear logs.")
    }
    await refresh()
  }, [refresh])

  return { logs, refresh, clear }
}
