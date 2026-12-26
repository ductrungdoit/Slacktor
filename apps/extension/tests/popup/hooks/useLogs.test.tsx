import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { useLogs } from "../../../src/popup/hooks/useLogs"

describe("popup/hooks/useLogs", () => {
  it("refreshes logs from background and clears them", async () => {
    const chromeMock = getChromeMock()
    let entries = [
      { id: "1", createdAt: 1000, level: "info", scope: "translation", message: "Done" },
    ]
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string }
      if (req.type === "get-logs") cb?.(entries)
      else if (req.type === "clear-logs") {
        entries = []
        cb?.({ ok: true })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result } = renderHook(() => useLogs())
    expect(result.current.logs).toEqual([])

    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.logs).toHaveLength(1)

    await act(async () => {
      await result.current.clear()
    })
    expect(result.current.logs).toEqual([])
  })

  it("handles non-array responses safely", async () => {
    const chromeMock = getChromeMock()
    const onSend = (_msg: unknown, cb?: (res: unknown) => void) => {
      cb?.(null)
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result } = renderHook(() => useLogs())
    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.logs).toEqual([])
  })

  it("throws when clear-logs fails instead of silently succeeding", async () => {
    const chromeMock = getChromeMock()
    let refreshedAfterFailure = false
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string }
        if (req.type === "clear-logs") {
          cb?.({ ok: false, error: "Clear logs failed" })
        } else if (req.type === "get-logs") {
          refreshedAfterFailure = true
          cb?.([])
        }
        return undefined
      },
    )

    const { result } = renderHook(() => useLogs())
    await expect(result.current.clear()).rejects.toThrow("Clear logs failed")
    expect(refreshedAfterFailure).toBe(false)
  })
})
