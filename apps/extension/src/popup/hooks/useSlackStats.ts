import { useEffect, useRef, useState } from "react"

import { sendExtensionMessage } from "../lib/messaging"

export type SlackStats = {
  waiting: number
  active: number
  retrying: number
  translatedToday: number
  requestsToday: number
}

const POLL_INTERVAL_MS = 500

function isSameStats(a: SlackStats | undefined, b: SlackStats): boolean {
  if (!a) return false
  return (
    a.waiting === b.waiting &&
    a.active === b.active &&
    a.retrying === b.retrying &&
    a.translatedToday === b.translatedToday &&
    a.requestsToday === b.requestsToday
  )
}

/** Polls Slack translation queue/progress stats for the active tab every 500ms. */
export function useSlackStats(): { stats?: SlackStats; unavailable: boolean } {
  const [stats, setStats] = useState<SlackStats | undefined>(undefined)
  const [unavailable, setUnavailable] = useState(false)
  const statsRef = useRef<SlackStats | undefined>(undefined)
  const unavailableRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const refresh = async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
        const result = await sendExtensionMessage<SlackStats>({
          type: "get-slack-translation-stats",
          tabId: tab?.id,
        })
        if (!cancelled && result) {
          if (!isSameStats(statsRef.current, result)) {
            statsRef.current = result
            setStats(result)
          }
          if (unavailableRef.current) {
            unavailableRef.current = false
            setUnavailable(false)
          }
        }
      } catch {
        if (!cancelled && !unavailableRef.current) {
          unavailableRef.current = true
          setUnavailable(true)
        }
      }
    }
    void refresh()
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [])

  return { stats, unavailable }
}
