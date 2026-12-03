import { beforeEach, describe, expect, it, vi } from "vitest"

import { getChromeMock } from "../../../../test/chrome-mock"

describe("background/usage-stats", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("returns zeroed stats for today when empty or when stored stats are from a previous day", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 28, 12, 0, 0))
    const { getDailyUsageStats } = await import("../../src/background/usage-stats")

    await expect(getDailyUsageStats()).resolves.toEqual({
      date: "2026-11-28",
      translatedMessages: 0,
      llmRequests: 0,
    })

    getChromeMock().storage.local.__seed({
      "daily-usage-stats": {
        date: "2026-11-27",
        translatedMessages: 42,
        llmRequests: 10,
      },
    })

    await expect(getDailyUsageStats()).resolves.toEqual({
      date: "2026-11-28",
      translatedMessages: 0,
      llmRequests: 0,
    })
  })

  it("serializes concurrent increments and ignores non-positive amounts", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 28, 12, 0, 0))
    const { countLlmRequest, countTranslatedMessages, getDailyUsageStats } =
      await import("../../src/background/usage-stats")

    await Promise.all([
      countTranslatedMessages(3),
      countTranslatedMessages(2),
      countTranslatedMessages(0),
      countTranslatedMessages(-5),
      countLlmRequest(),
      countLlmRequest(),
    ])

    await expect(getDailyUsageStats()).resolves.toEqual({
      date: "2026-11-28",
      translatedMessages: 5,
      llmRequests: 2,
    })
  })
})
