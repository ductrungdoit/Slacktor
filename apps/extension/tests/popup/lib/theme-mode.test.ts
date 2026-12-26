import { getChromeMock } from "@test/chrome-mock"
import { setMatchMediaMatches } from "@test/setup"
import { describe, expect, it, vi } from "vitest"

import {
  applyThemeMode,
  isThemeMode,
  loadThemeMode,
  readCachedThemeMode,
  saveThemeMode,
  watchSystemColorScheme,
} from "../../../src/popup/lib/theme-mode"

describe("popup/lib/theme-mode", () => {
  it("validates theme mode values and reads cached mode with fallback", () => {
    expect(isThemeMode("light")).toBe(true)
    expect(isThemeMode("dark")).toBe(true)
    expect(isThemeMode("system")).toBe(true)
    expect(isThemeMode("midnight")).toBe(false)

    expect(readCachedThemeMode()).toBe("system")
    localStorage.setItem("slacktor-theme-mode", "dark")
    expect(readCachedThemeMode()).toBe("dark")

    localStorage.setItem("slacktor-theme-mode", "invalid")
    expect(readCachedThemeMode()).toBe("system")

    vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => {
      throw new Error("Storage disabled")
    })
    expect(readCachedThemeMode()).toBe("system")
  })

  it("applies dark class for dark and matching system preference", () => {
    applyThemeMode("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    applyThemeMode("light")
    expect(document.documentElement.classList.contains("dark")).toBe(false)

    setMatchMediaMatches(true)
    applyThemeMode("system")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
  })

  it("loads, saves, and watches system color scheme changes", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "ui-preferences": { themeMode: "dark" },
    })

    await expect(loadThemeMode()).resolves.toBe("dark")
    expect(localStorage.getItem("slacktor-theme-mode")).toBe("dark")

    await saveThemeMode("light")
    expect(chromeMock.storage.local.__getData()["ui-preferences"]).toEqual({ themeMode: "light" })
    expect(localStorage.getItem("slacktor-theme-mode")).toBe("light")

    const media = setMatchMediaMatches(false)
    const onChange = vi.fn()
    const unsubscribe = watchSystemColorScheme(onChange)
    media.dispatchChange(true)
    expect(onChange).toHaveBeenCalledTimes(1)

    unsubscribe()
    media.dispatchChange(false)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
