import { setMatchMediaMatches } from "@test/setup"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SLACKTOR_THEME_ATTRIBUTE } from "../../src/shared/theme"

describe("content/slack-theme", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("injects theme stylesheet and detects dark/light theme from probe luminance", async () => {
    const probe = document.createElement("div")
    probe.setAttribute("data-qa", "message_container")
    probe.style.color = "rgb(230, 230, 230)" // light text -> dark Slack theme
    document.body.appendChild(probe)

    const { startSlackThemeSync, stopSlackThemeSync } =
      await import("../../src/content/slack-theme")
    startSlackThemeSync()
    // Calling twice should be idempotent
    startSlackThemeSync()

    expect(document.querySelectorAll("#slacktor-theme")).toHaveLength(1)
    expect(document.documentElement.getAttribute(SLACKTOR_THEME_ATTRIBUTE)).toBe("dark")
    stopSlackThemeSync()
  })

  it("falls back to matchMedia when computed color is transparent and updates on theme mutations", async () => {
    vi.useFakeTimers()
    const media = setMatchMediaMatches(false)

    const probe = document.createElement("div")
    probe.setAttribute("data-qa", "message_container")
    probe.style.color = "rgba(0, 0, 0, 0)"
    document.body.appendChild(probe)

    const { startSlackThemeSync } = await import("../../src/content/slack-theme")
    startSlackThemeSync()
    expect(document.documentElement.getAttribute(SLACKTOR_THEME_ATTRIBUTE)).toBe("light")

    // System preference switches to dark while probe color is transparent
    media.dispatchChange(true)
    await vi.advanceTimersByTimeAsync(20)
    expect(document.documentElement.getAttribute(SLACKTOR_THEME_ATTRIBUTE)).toBe("dark")

    // Probe updates to dark text -> switches to light Slack theme
    probe.style.color = "rgb(29, 28, 29)"
    document.body.classList.add("light-theme")
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(20)
    expect(document.documentElement.getAttribute(SLACKTOR_THEME_ATTRIBUTE)).toBe("light")

    // Stopping sync disconnects MutationObserver and matchMedia listener
    const { stopSlackThemeSync } = await import("../../src/content/slack-theme")
    stopSlackThemeSync()
    probe.style.color = "rgb(230, 230, 230)"
    document.body.classList.add("dark-theme")
    media.dispatchChange(true)
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(20)
    expect(document.documentElement.getAttribute(SLACKTOR_THEME_ATTRIBUTE)).toBe("light")
  })
})
