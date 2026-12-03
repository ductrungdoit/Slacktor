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

  it("runs version milestone migration once and detects upgrades", async () => {
    getChromeMock().storage.local.__seed({
      lastKnownExtensionVersion: "0.1.5",
    })

    const { checkAndMigrateTranslationCache } =
      await import("../../src/background/translation-cache")

    const firstResult = await checkAndMigrateTranslationCache()
    expect(firstResult).toEqual({
      cacheCleared: true,
      contextCleared: true,
      summariesCleared: true,
      isVersionUpgrade: true,
    })

    const stored = getChromeMock().storage.local.__getData()
    expect(stored.lastClearedCacheVersion).toBe(TRANSLATION_CACHE_RESET_VERSION)
    expect(stored.lastClearedContextVersion).toBe(CONTEXT_STORE_RESET_VERSION)
    expect(stored.lastClearedSummaryVersion).toBe(THREAD_SUMMARY_RESET_VERSION)
    expect(stored.lastKnownExtensionVersion).toBe(APP_VERSION)

    const secondResult = await checkAndMigrateTranslationCache()
    expect(secondResult).toEqual({
      cacheCleared: false,
      contextCleared: false,
      summariesCleared: false,
      isVersionUpgrade: false,
    })
  })
})
