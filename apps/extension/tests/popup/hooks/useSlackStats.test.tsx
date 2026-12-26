import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useSlackStats } from "../../../src/popup/hooks/useSlackStats"

describe("popup/hooks/useSlackStats", () => {
  it("queries active tab stats on mount and every 500ms, and flags unavailable on error", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    chromeMock.tabs.query.mockResolvedValue([{ id: 42 } as chrome.tabs.Tab])
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string; tabId?: number }
      if (req.type === "get-slack-translation-stats" && req.tabId === 42) {
        cb?.({
          waiting: 2,
          active: 1,
          retrying: 0,
          translatedToday: 10,
          requestsToday: 4,
        })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result, unmount } = renderHook(() => useSlackStats())

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.unavailable).toBe(false)
    expect(result.current.stats).toEqual({
      waiting: 2,
      active: 1,
      retrying: 0,
      translatedToday: 10,
      requestsToday: 4,
    })

    chromeMock.tabs.query.mockRejectedValueOnce(new Error("Tab query failed"))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(result.current.unavailable).toBe(true)

    unmount()
    vi.useRealTimers()
  })

  it("does not re-render when polled stats are unchanged", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    chromeMock.tabs.query.mockResolvedValue([{ id: 42 } as chrome.tabs.Tab])
    chromeMock.runtime.sendMessage.mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({
          waiting: 0,
          active: 0,
          retrying: 0,
          translatedToday: 3,
          requestsToday: 1,
        })
        return undefined
      },
    )

    let renderCount = 0
    const { result, unmount } = renderHook(() => {
      renderCount += 1
      return useSlackStats()
    })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.stats?.translatedToday).toBe(3)
    const rendersAfterInit = renderCount

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(renderCount).toBe(rendersAfterInit)

    unmount()
    vi.useRealTimers()
  })
})
