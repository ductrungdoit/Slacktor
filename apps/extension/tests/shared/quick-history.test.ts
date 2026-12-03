import { describe, expect, it, vi } from "vitest"

import {
  normalizeQuickHistoryEntry,
  QUICK_HISTORY_LIMIT,
  QUICK_UI_KEY,
  QuickResultKey,
  retainRecentHistory,
} from "../../src/shared/quick-history"

describe("shared/quick-history", () => {
  it("exports expected constants", () => {
    expect(QUICK_UI_KEY).toBe("quick-translator-ui")
    expect(QUICK_HISTORY_LIMIT).toBe(50)
    expect(QuickResultKey.Translation).toBe("translation")
    expect(QuickResultKey.BackTranslation).toBe("backTranslation")
  })

  it("normalizes modern and legacy entries and rejects invalid inputs", () => {
    expect(normalizeQuickHistoryEntry(null)).toBeUndefined()
    expect(normalizeQuickHistoryEntry("bad")).toBeUndefined()
    expect(normalizeQuickHistoryEntry({ translation: "hi" })).toBeUndefined()

    const modern = normalizeQuickHistoryEntry({
      id: "entry-1",
      source: "Hello",
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
      createdAt: 1000,
    })
    expect(modern).toEqual({
      id: "entry-1",
      source: "Hello",
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
      createdAt: 1000,
    })

    const legacy = normalizeQuickHistoryEntry({
      japanese: "おはよう",
      english: "Good morning",
      createdAt: 2000,
    })
    expect(legacy).toMatchObject({
      source: "",
      translation: "おはよう",
      backTranslation: "Good morning",
      targetLanguage: undefined,
      backTranslationLanguage: undefined,
      createdAt: 2000,
    })
    expect(legacy?.id).toBeTruthy()
  })

  it("retains only entries within the 2-day retention window", () => {
    vi.useFakeTimers()
    const now = new Date("2026-11-28T12:00:00Z").getTime()
    vi.setSystemTime(now)

    const twoDaysMs = 2 * 24 * 60 * 60 * 1000
    const retained = retainRecentHistory([
      {
        id: "fresh",
        source: "a",
        translation: "b",
        backTranslation: "c",
        createdAt: now - twoDaysMs + 1,
      },
      {
        id: "expired",
        source: "a",
        translation: "b",
        backTranslation: "c",
        createdAt: now - twoDaysMs - 1,
      },
      {
        id: "missing-date",
        source: "a",
        translation: "b",
        backTranslation: "c",
      },
      { bad: true },
    ])

    expect(retained.map((entry) => entry.id)).toEqual(["fresh"])
    expect(retainRecentHistory("not-an-array")).toEqual([])
  })
})
