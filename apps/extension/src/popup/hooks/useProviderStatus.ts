import { useEffect, useRef, useState } from "react"

import { sendExtensionMessage } from "../lib/messaging"

export type ProviderStatusState = "unconfigured" | "ready" | "error"
export type ProviderStatus = { state: ProviderStatusState; message: string }

const POLL_INTERVAL_MS = 500
const INITIAL_STATUS: ProviderStatus = {
  state: "unconfigured",
  message: "Checking provider status",
}
const ERROR_STATUS: ProviderStatus = {
  state: "error",
  message: "Could not read provider status",
}

function isSameStatus(a: ProviderStatus, b: ProviderStatus): boolean {
  return a.state === b.state && a.message === b.message
}

/**
 * Polls the background's provider runtime status every 500ms.
 * `configured` (a quick local check on the endpoint/model/API key fields)
 * forces an immediate "unconfigured" status without waiting for the next poll.
 */
export function useProviderStatus(configured: boolean): ProviderStatus {
  const [status, setStatus] = useState<ProviderStatus>(INITIAL_STATUS)
  const statusRef = useRef<ProviderStatus>(INITIAL_STATUS)

  useEffect(() => {
    let cancelled = false
    const applyStatus = (next: ProviderStatus) => {
      if (isSameStatus(statusRef.current, next)) return
      statusRef.current = next
      setStatus(next)
    }
    const refresh = () => {
      sendExtensionMessage<ProviderStatus>({ type: "get-provider-runtime-status" })
        .then((result) => {
          if (!cancelled && result) applyStatus(result)
        })
        .catch(() => {
          if (!cancelled) applyStatus(ERROR_STATUS)
        })
    }
    refresh()
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [])

  if (!configured) return { state: "unconfigured", message: "Provider is not configured" }
  return status
}
