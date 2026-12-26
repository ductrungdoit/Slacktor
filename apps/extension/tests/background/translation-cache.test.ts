import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  APP_VERSION,
  CONTEXT_STORE_RESET_VERSION,
  THREAD_SUMMARY_RESET_VERSION,
  TRANSLATION_CACHE_RESET_VERSION,
} from "../../src/shared/version"
import { makeMessage, makeProviderSettings } from "../common/fixtures"

describe("background/translation-cache", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("computes deterministic cache IDs ignoring provider model/endpoint and normalizing permalink IDs", async () => {
    const { getTranslationCacheId } = await import("../../src/background/translation-cache")

    const msgA = makeMessage({ timestamp: "1700000000.000100" })
    const msgB = makeMessage({ timestamp: undefined, messageId: "p1700000000000100" })

    const idA = getTranslationCacheId(msgA, makeProviderSettings({ model: "gpt-4o-mini" }))
    const idB = getTranslationCacheId(
      msgB,
      makeProviderSettings({ model: "claude-3-5-sonnet", baseUrl: "https://other.example/v1" }),
    )
    const idDiffLang = getTranslationCacheId(
      msgA,
      makeProviderSettings({ targetLanguage: "Japanese" }),
    )
    const idDiffPrompt = getTranslationCacheId(
      msgA,
      makeProviderSettings({ customPrompt: "Casual" }),
    )

    expect(idA).toBe(idB)
    expect(idA).toHaveLength(16)
    expect(idDiffLang).not.toBe(idA)
    expect(idDiffPrompt).not.toBe(idA)
  })

  it("caches translations, returns hits, expires after 7 days, and clears cache", async () => {
    const { cacheTranslation, clearTranslationCache, getCachedTranslation } =
      await import("../../src/background/translation-cache")

    const settings = makeProviderSettings()
    const msg = makeMessage()

    await cacheTranslation(msg, settings, "Xin chào")
    await expect(getCachedTranslation(msg, settings)).resolves.toBe("Xin chào")

    // Advance clock past 7-day retention using Date.now spy so fake-indexeddb stays unaffected
    const realNow = Date.now()
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(realNow + 8 * 24 * 60 * 60 * 1000)

    await expect(getCachedTranslation(msg, settings)).resolves.toBeUndefined()
    nowSpy.mockRestore()

    await cacheTranslation(msg, settings, "Xin chào lần 2")
    await clearTranslationCache()
    await expect(getCachedTranslation(msg, settings)).resolves.toBeUndefined()
  })

  it("removes expired entries during cleanupExpiredTranslations", async () => {
    const { cacheTranslation, cleanupExpiredTranslations, getCachedTranslation } =
      await import("../../src/background/translation-cache")

    const settings = makeProviderSettings()
    const oldMsg = makeMessage({ messageId: "1700000001.000100", timestamp: "1700000001.000100" })
    const freshMsg = makeMessage({ messageId: "1700000002.000100", timestamp: "1700000002.000100" })

    const baseTime = 1_750_000_000_000
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseTime)
    await cacheTranslation(oldMsg, settings, "Old")

    nowSpy.mockReturnValue(baseTime + 8 * 24 * 60 * 60 * 1000)
    await cacheTranslation(freshMsg, settings, "Fresh")

    await cleanupExpiredTranslations()
    await expect(getCachedTranslation(oldMsg, settings)).resolves.toBeUndefined()
    await expect(getCachedTranslation(freshMsg, settings)).resolves.toBe("Fresh")
  })

  it("runs version milestone migration once, wipes seeded stores, and supports partial resets", async () => {
    const contextStore = await import("../../src/background/context-store")
    const cache = await import("../../src/background/translation-cache")
    const settings = makeProviderSettings()
    const msg = makeMessage({ messageId: "mig-1", timestamp: "1700000001.000100" })

    // Pre-mark versions as current so seeding does not trigger early migration
    getChromeMock().storage.local.__seed({
      lastClearedCacheVersion: TRANSLATION_CACHE_RESET_VERSION,
      lastClearedContextVersion: CONTEXT_STORE_RESET_VERSION,
      lastClearedSummaryVersion: THREAD_SUMMARY_RESET_VERSION,
      lastKnownExtensionVersion: "0.1.5",
    })
    await cache.cacheTranslation(msg, settings, "Seeded translation")
    await contextStore.saveContextMessage(msg)
    await contextStore.saveThreadSummary({
      threadKey: "T1:C1:1700000001.000100",
      summary: "Seeded summary",
      sourceFingerprint: "fp-1",
      updatedAt: Date.now(),
    })

    // Reset all milestone keys to simulate upgrading from an older schema
    getChromeMock().storage.local.__seed({
      lastKnownExtensionVersion: "0.1.5",
    })

    const firstResult = await cache.checkAndMigrateTranslationCache()
    expect(firstResult).toEqual({
      cacheCleared: true,
      contextCleared: true,
      summariesCleared: true,
      isVersionUpgrade: true,
    })

    await expect(cache.getCachedTranslation(msg, settings)).resolves.toBeUndefined()
    await expect(contextStore.getThreadSummary("T1:C1:1700000001.000100")).resolves.toBeUndefined()
    const plan = await contextStore.buildThreadContextPlan(
      msg,
      vi.fn(async () => ""),
    )
    expect(plan.recentMessages).toHaveLength(0)

    const stored = getChromeMock().storage.local.__getData()
    expect(stored.lastClearedCacheVersion).toBe(TRANSLATION_CACHE_RESET_VERSION)
    expect(stored.lastClearedContextVersion).toBe(CONTEXT_STORE_RESET_VERSION)
    expect(stored.lastClearedSummaryVersion).toBe(THREAD_SUMMARY_RESET_VERSION)
    expect(stored.lastKnownExtensionVersion).toBe(APP_VERSION)

    // Partial reset: only summaries version differs -> cache stays intact
    await cache.cacheTranslation(msg, settings, "Keep me")
    getChromeMock().storage.local.__seed({
      lastClearedCacheVersion: TRANSLATION_CACHE_RESET_VERSION,
      lastClearedContextVersion: CONTEXT_STORE_RESET_VERSION,
      lastClearedSummaryVersion: "0.0.1",
      lastKnownExtensionVersion: APP_VERSION,
    })
    const partialResult = await cache.checkAndMigrateTranslationCache()
    expect(partialResult).toEqual({
      cacheCleared: false,
      contextCleared: false,
      summariesCleared: true,
      isVersionUpgrade: false,
    })
    await expect(cache.getCachedTranslation(msg, settings)).resolves.toBe("Keep me")

    const secondResult = await cache.checkAndMigrateTranslationCache()
    expect(secondResult).toEqual({
      cacheCleared: false,
      contextCleared: false,
      summariesCleared: false,
      isVersionUpgrade: false,
    })
  })

  it("deduplicates concurrent migrations, retries after failure, swallows cleanup errors, and rejects on IDB errors", async () => {
    const contextStore = await import("../../src/background/context-store")
    const cache = await import("../../src/background/translation-cache")
    const settings = makeProviderSettings()
    const msg = makeMessage({ messageId: "err-1", timestamp: "1700000005.000100" })

    // Concurrent calls share the same migration promise
    getChromeMock().storage.local.__seed({})
    const [m1, m2] = await Promise.all([
      cache.checkAndMigrateTranslationCache(),
      cache.checkAndMigrateTranslationCache(),
    ])
    expect(m1).toBe(m2)
    expect(m1.isVersionUpgrade).toBe(false)

    // Failure resets migrationPromise so subsequent calls retry
    const getSpy = vi
      .spyOn(getChromeMock().storage.local, "get")
      .mockRejectedValueOnce(new Error("Storage read failed"))
    await expect(cache.checkAndMigrateTranslationCache()).rejects.toThrow("Storage read failed")
    getSpy.mockRestore()
    await expect(cache.checkAndMigrateTranslationCache()).resolves.toMatchObject({
      cacheCleared: false,
    })

    // cleanupExpiredTranslations swallows database errors silently
    const openSpy = vi.spyOn(contextStore, "openDatabase").mockRejectedValueOnce(new Error("No DB"))
    await expect(cache.cleanupExpiredTranslations()).resolves.toBeUndefined()
    openSpy.mockRestore()

    // Direct runStoreRequest / runWriteTransaction propagate transaction errors cleanly
    const db = await contextStore.openDatabase()
    await expect(
      contextStore.runStoreRequest(db, "missing-store", "readonly", (s) => s.get("x")),
    ).rejects.toThrow()
    await expect(
      contextStore.runWriteTransaction(db, "missing-store", (s) => s.delete("x")),
    ).rejects.toThrow()

    // Periodic cleanup triggers after 50 writes without throwing
    await cache.cacheTranslation(msg, settings, "Write 1")
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 20 * 60 * 1000)
    await cache.cacheTranslation(
      makeMessage({ messageId: "err-2", timestamp: "1700000006.000100" }),
      settings,
      "Write 2",
    )
    nowSpy.mockRestore()
    await expect(
      cache.getCachedTranslation(
        makeMessage({ messageId: "err-2", timestamp: "1700000006.000100" }),
        settings,
      ),
    ).resolves.toBe("Write 2")
  })
})
