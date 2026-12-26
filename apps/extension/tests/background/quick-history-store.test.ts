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
    expect((stored as { clearAfterClose?: boolean }).clearAfterClose).toBe(false)
    expect(stored.history).toHaveLength(QUICK_HISTORY_LIMIT)
    expect(stored.history[0]?.source).toBe("hello 2")
    expect(stored.history[1]?.source).toBe("hello 1")
    expect(stored.history.some((entry) => entry.id === "expired")).toBe(false)
    expect(stored.history.some((entry) => entry.id === "old-48")).toBe(false)
    expect(stored.history.some((entry) => entry.id === "old-49")).toBe(false)
  })

  it("handles empty initial storage and recovers the write queue after a storage rejection", async () => {
    const { appendQuickHistory } = await import("../../src/background/quick-history-store")

    // Uninitialized storage works on first append
    await appendQuickHistory({
      source: "first",
      translation: "最初は",
      backTranslation: "đầu tiên",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })

    // First write fails, subsequent write still succeeds (queue is not poisoned)
    const setSpy = vi
      .spyOn(getChromeMock().storage.local, "set")
      .mockRejectedValueOnce(new Error("Quota exceeded"))
    await expect(
      appendQuickHistory({
        source: "fail-entry",
        translation: "fail",
        backTranslation: "fail",
      }),
    ).rejects.toThrow("Quota exceeded")
    setSpy.mockRestore()

    await appendQuickHistory({
      source: "recovered",
      translation: "回復",
      backTranslation: "đã khôi phục",
    })

    const stored = getChromeMock().storage.local.__getData()[QUICK_UI_KEY] as {
      history: QuickHistoryEntry[]
    }
    expect(stored.history.map((e) => e.source)).toEqual(["recovered", "first"])
  })

  it("serializes concurrent appends so write 2 waits for write 1 to finish saving", async () => {
    const { appendQuickHistory } = await import("../../src/background/quick-history-store")
    const events: string[] = []
    let releaseFirstSet!: () => void
    const realGet = getChromeMock().storage.local.get
    const realSet = getChromeMock().storage.local.set
    let setCount = 0

    vi.spyOn(getChromeMock().storage.local, "get").mockImplementation(async (keys) => {
      events.push(`get-${setCount}`)
      return realGet(keys)
    })
    vi.spyOn(getChromeMock().storage.local, "set").mockImplementation(async (items) => {
      setCount += 1
      const current = setCount
      events.push(`set-start-${current}`)
      if (current === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstSet = resolve
        })
      }
      await realSet(items)
      events.push(`set-end-${current}`)
    })

    const p1 = appendQuickHistory({ source: "one", translation: "1", backTranslation: "một" })
    const p2 = appendQuickHistory({ source: "two", translation: "2", backTranslation: "hai" })
    await vi.waitFor(() => expect(releaseFirstSet).toBeTypeOf("function"))
    expect(events).toEqual(["get-0", "set-start-1"])
    releaseFirstSet()
    await Promise.all([p1, p2])
    expect(events).toEqual([
      "get-0",
      "set-start-1",
      "set-end-1",
      "get-1",
      "set-start-2",
      "set-end-2",
    ])
  })
})
