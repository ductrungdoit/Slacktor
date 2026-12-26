import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useProviderStatus } from "../../../src/popup/hooks/useProviderStatus"

describe("popup/hooks/useProviderStatus", () => {
  it("returns unconfigured immediately when configured is false and polls runtime status when true", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    let callCount = 0
    const onSend = (_msg: unknown, cb?: (res: unknown) => void) => {
      callCount += 1
      if (callCount === 1) {
        cb?.({ state: "ready", message: "Provider configured" })
      } else {
        cb?.({ state: "error", message: "Rate limit" })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result, rerender, unmount } = renderHook(
      ({ configured }: { configured: boolean }) => useProviderStatus(configured),
      { initialProps: { configured: false } },
    )

    expect(result.current).toEqual({
      state: "unconfigured",
      message: "Provider is not configured",
    })

    await act(async () => {
      rerender({ configured: true })
      await Promise.resolve()
    })
    expect(result.current).toEqual({ state: "ready", message: "Provider configured" })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(result.current).toEqual({ state: "error", message: "Rate limit" })

    unmount()
    const callsOnUnmount = callCount
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(callCount).toBe(callsOnUnmount)
    vi.useRealTimers()
  })

  it("does not re-render when polled status is unchanged", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ state: "ready", message: "Provider configured" })
        return undefined
      },
    )

    let renderCount = 0
    const { result, unmount } = renderHook(() => {
      renderCount += 1
      return useProviderStatus(true)
    })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current).toEqual({ state: "ready", message: "Provider configured" })
    const rendersAfterInit = renderCount

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(renderCount).toBe(rendersAfterInit)

    unmount()
    vi.useRealTimers()
  })

  it("reports error status when polling runtime status rejects", async () => {
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        chromeMock.runtime.lastError = { message: "Background unavailable" }
        try {
          cb?.(undefined)
        } finally {
          chromeMock.runtime.lastError = undefined
        }
        return undefined
      },
    )

    const { result, unmount } = renderHook(() => useProviderStatus(true))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(result.current).toEqual({
      state: "error",
      message: "Could not read provider status",
    })
    unmount()
  })
})
