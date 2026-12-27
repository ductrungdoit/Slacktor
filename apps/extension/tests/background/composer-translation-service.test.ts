import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { getLogs } from "../../src/background/log-store"
import { QUICK_UI_KEY } from "../../src/shared/quick-history"
import { DEFAULT_PROVIDER_SETTINGS } from "../../src/shared/settings"

const quickTranslateMock = vi.fn()
const buildThreadContextPlanMock = vi.fn()
const appendQuickHistoryMock = vi.fn()

vi.mock("../../src/background/quick-translation-service", () => ({
  quickTranslate: (...args: unknown[]) => quickTranslateMock(...args),
}))

vi.mock("../../src/background/context-store", () => ({
  buildThreadContextPlan: (...args: unknown[]) => buildThreadContextPlanMock(...args),
}))

vi.mock("../../src/background/quick-history-store", () => ({
  appendQuickHistory: (...args: unknown[]) => appendQuickHistoryMock(...args),
}))

describe("background/composer-translation-service", () => {
  beforeEach(() => {
    quickTranslateMock.mockReset()
    buildThreadContextPlanMock.mockReset()
    appendQuickHistoryMock.mockReset()
  })

  it("enforces enabled, privacy consent, and non-empty text guards", async () => {
    const { composerTranslate } = await import("../../src/background/composer-translation-service")
    const controller = new AbortController()

    await expect(
      composerTranslate(
        { type: "composer-translate", requestId: "1", text: "hi" },
        controller.signal,
      ),
    ).rejects.toThrow("Slacktor is disabled.")

    getChromeMock().storage.local.__seed({
      "provider-settings": { ...DEFAULT_PROVIDER_SETTINGS, extensionEnabled: true },
    })
    await expect(
      composerTranslate(
        { type: "composer-translate", requestId: "1", text: "hi" },
        controller.signal,
      ),
    ).rejects.toThrow("Accept the privacy notice in the Slacktor popup first.")

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
      },
    })
    await expect(
      composerTranslate(
        { type: "composer-translate", requestId: "1", text: "   " },
        controller.signal,
      ),
    ).rejects.toThrow("Write a message first.")
  })

  it("translates with stored target language and thread context, and saves history", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        targetLanguage: "Vietnamese",
      },
      [QUICK_UI_KEY]: {
        targetLanguage: "English",
        backTranslationLanguage: "Japanese",
      },
    })

    const fakeContext = {
      scopeType: "thread" as const,
      recentMessages: [{ messageId: "1", timestamp: "1", sourceText: "Root" }],
    }
    buildThreadContextPlanMock.mockResolvedValueOnce(fakeContext)
    quickTranslateMock.mockResolvedValueOnce({
      translation: "Hello team",
      backTranslation: "Xin chào cả nhóm",
      targetLanguage: "English",
      backTranslationLanguage: "Japanese",
    })
    appendQuickHistoryMock.mockResolvedValueOnce(undefined)

    const { composerTranslate } = await import("../../src/background/composer-translation-service")
    const controller = new AbortController()

    const result = await composerTranslate(
      {
        type: "composer-translate",
        requestId: "req-1",
        text: "  Xin chào cả nhóm  ",
        thread: {
          workspaceId: "T1",
          conversationId: "C1",
          threadRootTs: "1700000000.000100",
        },
      },
      controller.signal,
    )

    expect(result).toEqual({
      translation: "Hello team",
      backTranslation: "Xin chào cả nhóm",
      targetLanguage: "English",
      backTranslationLanguage: "Japanese",
      historySaved: true,
    })
    expect(buildThreadContextPlanMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "T1",
        conversationId: "C1",
        threadRootTs: "1700000000.000100",
        sourceText: "",
      }),
      expect.any(Function),
      "English",
    )
    expect(quickTranslateMock).toHaveBeenCalledWith("Xin chào cả nhóm", "English", "Japanese", {
      context: fakeContext,
      signal: controller.signal,
    })
    expect(appendQuickHistoryMock).toHaveBeenCalledWith({
      source: "Xin chào cả nhóm",
      translation: "Hello team",
      backTranslation: "Xin chào cả nhóm",
      targetLanguage: "English",
      backTranslationLanguage: "Japanese",
    })
  })

  it("still returns translation if context fails or history persistence fails and redacts apiKey in history logs", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        apiKey: "custom-composer-secret",
      },
    })

    buildThreadContextPlanMock.mockRejectedValueOnce(new Error("IDB unavailable"))
    quickTranslateMock.mockResolvedValueOnce({
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })
    appendQuickHistoryMock.mockRejectedValueOnce(
      new Error("QuotaExceeded with custom-composer-secret"),
    )

    const { composerTranslate } = await import("../../src/background/composer-translation-service")
    const controller = new AbortController()

    const result = await composerTranslate(
      {
        type: "composer-translate",
        requestId: "req-2",
        text: "Secret draft body",
        thread: { conversationId: "C1" },
      },
      controller.signal,
    )

    expect(result.historySaved).toBe(false)
    expect(result.translation).toBe("こんにちは")
    expect(quickTranslateMock).toHaveBeenCalledWith("Secret draft body", "Japanese", "Vietnamese", {
      context: undefined,
      signal: controller.signal,
    })
    const logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "error",
      scope: "quick-translation",
      message: "QuotaExceeded with [REDACTED]",
    })
    expect(logs[0]?.message).not.toContain("Secret draft body")
    expect(logs[0]?.message).not.toContain("custom-composer-secret")
  })

  it("avoids same-language conflict when Settings targetLanguage matches default Quick targetLanguage", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        targetLanguage: "Japanese",
      },
    })

    quickTranslateMock.mockResolvedValueOnce({
      translation: "Hello team",
      backTranslation: "こんにちは",
      targetLanguage: "English",
      backTranslationLanguage: "Japanese",
    })
    appendQuickHistoryMock.mockResolvedValueOnce(undefined)

    const { composerTranslate } = await import("../../src/background/composer-translation-service")
    const controller = new AbortController()

    const result = await composerTranslate(
      { type: "composer-translate", requestId: "req-jp-default", text: "こんにちは" },
      controller.signal,
    )

    expect(result.targetLanguage).toBe("English")
    expect(result.backTranslationLanguage).toBe("Japanese")
    expect(quickTranslateMock).toHaveBeenCalledWith("こんにちは", "English", "Japanese", {
      context: undefined,
      signal: controller.signal,
    })
  })
})
