import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  QUICK_HISTORY_LIMIT,
  QUICK_UI_KEY,
  type QuickHistoryEntry,
} from "../../src/shared/quick-history"

describe("background/quick-history-store", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("prepends entries, preserves existing popup state, prunes expired entries, and caps at 50", async () => {
    vi.useFakeTimers()
    const now = new Date("2026-11-28T12:00:00Z").getTime()
    vi.setSystemTime(now)

    const existingEntries: QuickHistoryEntry[] = Array.from(
      { length: QUICK_HISTORY_LIMIT },
      (_, idx) => ({
        id: `old-${idx}`,
        source: `src-${idx}`,
        translation: `tr-${idx}`,
        backTranslation: `back-${idx}`,
        createdAt: now - 1000 - idx,
      }),
    )
    const expiredEntry: QuickHistoryEntry = {
      id: "expired",
      source: "expired-src",
      translation: "expired-tr",
      backTranslation: "expired-back",
      createdAt: now - 3 * 24 * 60 * 60 * 1000,
    }

    getChromeMock().storage.local.__seed({
      [QUICK_UI_KEY]: {
        draft: "unsent draft",
        targetLanguage: "Japanese",
        clearAfterClose: false,
        history: [expiredEntry, ...existingEntries],
      },
    })

    const { appendQuickHistory } = await import("../../src/background/quick-history-store")

    await Promise.all([
      appendQuickHistory({
        source: "hello 1",
        translation: "こんにちは 1",
        backTranslation: "xin chao 1",
        targetLanguage: "Japanese",
        backTranslationLanguage: "Vietnamese",
      }),
      appendQuickHistory({
        source: "hello 2",
        translation: "こんにちは 2",
        backTranslation: "xin chao 2",
        targetLanguage: "Japanese",
        backTranslationLanguage: "Vietnamese",
      }),
    ])

    const stored = getChromeMock().storage.local.__getData()[QUICK_UI_KEY] as {
      draft: string
      targetLanguage: string
      history: QuickHistoryEntry[]
    }

    expect(stored.draft).toBe("unsent draft")
    expect(stored.targetLanguage).toBe("Japanese")
    expect(stored.history).toHaveLength(QUICK_HISTORY_LIMIT)
    expect(stored.history[0]?.source).toBe("hello 2")
    expect(stored.history[1]?.source).toBe("hello 1")
    expect(stored.history.some((entry) => entry.id === "expired")).toBe(false)
  })
})
