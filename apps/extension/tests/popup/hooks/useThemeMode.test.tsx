import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { setMatchMediaMatches } from "@test/setup"
import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { useThemeMode } from "../../../src/popup/hooks/useThemeMode"

describe("popup/hooks/useThemeMode", () => {
  it("initializes from cache, loads persisted mode, updates theme, and watches system scheme only in system mode", async () => {
    const media = setMatchMediaMatches(false)
    localStorage.setItem("slacktor-theme-mode", "light")
    getChromeMock().storage.local.__seed({
      "ui-preferences": { themeMode: "system" },
    })

    const { result } = renderHook(() => useThemeMode())
    expect(result.current.themeMode).toBe("light")

    await waitFor(() => expect(result.current.themeMode).toBe("system"))

    act(() => {
      media.dispatchChange(true)
    })
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    await act(async () => {
      await result.current.setThemeMode("light")
    })
    expect(result.current.themeMode).toBe("light")
    expect(document.documentElement.classList.contains("dark")).toBe(false)

    // System preference change should no longer toggle dark class when mode is "light"
    act(() => {
      media.dispatchChange(true)
    })
    expect(document.documentElement.classList.contains("dark")).toBe(false)
  })

  it("falls back to cached theme mode when storage load rejects", async () => {
    setMatchMediaMatches(false)
    localStorage.setItem("slacktor-theme-mode", "dark")
    getChromeMock().storage.local.get.mockRejectedValueOnce(new Error("Storage read failed"))

    const { result } = renderHook(() => useThemeMode())
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(result.current.themeMode).toBe("dark")
  })
})
