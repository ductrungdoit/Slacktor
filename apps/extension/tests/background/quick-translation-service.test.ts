import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { getLogs } from "../../src/background/log-store"
import { DEFAULT_PROVIDER_SETTINGS } from "../../src/shared/settings"

const providerRequestMock = vi.fn()

vi.mock("../../src/background/provider-request", () => ({
  providerRequest: (...args: unknown[]) => providerRequestMock(...args),
  readProviderJson: async (response: Response) => response.json(),
  readProviderText: async (response: Response) => response.text(),
  cancelProviderResponse: async (response: Response) => {
    await response.body?.cancel().catch(() => undefined)
  },
}))

describe("background/quick-translation-service", () => {
  beforeEach(() => {
    providerRequestMock.mockReset()
  })

  it("validates configuration, source text, and language differences", async () => {
    const { quickTranslate, testProvider } =
      await import("../../src/background/quick-translation-service")

    await expect(quickTranslate("hello", "Japanese")).rejects.toThrow(
      "Configure the AI provider first.",
    )
    await expect(testProvider(DEFAULT_PROVIDER_SETTINGS)).rejects.toThrow(
      "Configure endpoint, model, and API key first.",
    )

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-quick-key-1234",
        model: "gpt-4o-mini",
        targetLanguage: "Vietnamese",
      },
    })

    await expect(quickTranslate("   ", "Japanese")).rejects.toThrow("Write a message first.")
    await expect(quickTranslate("hello", "  ")).rejects.toThrow(
      "Enter the Quick Translator language and the Settings language.",
    )
    await expect(quickTranslate("hello", "vietnamese")).rejects.toThrow(
      "Choose a Translate to language different from your Settings language.",
    )
    await expect(quickTranslate("hello world ".repeat(10_000), "Japanese")).rejects.toThrow(
      "exceed the 25k input-token safety limit",
    )

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        baseUrl: "http://api.example.com/v1",
        apiKey: "sk-quick-key-1234",
        model: "gpt-4o-mini",
        targetLanguage: "Vietnamese",
      },
    })
    await expect(quickTranslate("hello", "Japanese")).rejects.toThrow(
      "Use an HTTPS endpoint, or HTTP on localhost only.",
    )
  })

  it("performs forward translation with sanitized context and back translation without context", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-quick-key-1234",
        model: "gpt-4o-mini",
        targetLanguage: "Vietnamese",
      },
    })

    providerRequestMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "こんにちは" } }] }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "Xin chào" } }] }), {
          status: 200,
        }),
      )

    const { quickTranslate } = await import("../../src/background/quick-translation-service")
    const result = await quickTranslate("Hello", "Japanese", {
      context: {
        summary: "Team greeting",
        rootMessage: {
          messageId: "1",
          timestamp: "1",
          authorName: "Alice",
          sourceText: "Ping [@Bob](slack://mention)",
        },
        channelBridgeMessages: [
          { messageId: "0", timestamp: "0", authorName: "Carol", sourceText: "Prior msg" },
        ],
        recentMessages: [
          {
            messageId: "2",
            timestamp: "2",
            authorName: "Bob",
            sourceText: "Check [#dev](slack://channel)",
            translatedText: "Kiểm tra #dev",
          },
        ],
      },
    })

    expect(result).toEqual({
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })

    const forwardPayload = providerRequestMock.mock.calls[0]?.[2] as {
      messages: Array<{ content: string }>
    }
    const forwardUserPrompt = forwardPayload.messages[1]?.content ?? ""
    expect(forwardUserPrompt).toContain("Target language: Japanese")
    expect(forwardUserPrompt).toContain("Earlier conversation summary")
    expect(forwardUserPrompt).toContain("Preceding channel messages")
    expect(forwardUserPrompt).toContain("Ping @Bob")
    expect(forwardUserPrompt).toContain("Check #dev")
    expect(forwardUserPrompt).toContain("-> Translation: Kiểm tra #dev")

    const backPayload = providerRequestMock.mock.calls[1]?.[2] as {
      messages: Array<{ content: string }>
    }
    const backUserPrompt = backPayload.messages[1]?.content ?? ""
    expect(backUserPrompt).toBe(
      "Target language: Vietnamese\n\n<source_text>\nこんにちは\n</source_text>",
    )
  })

  it("tests provider connectivity, uses status-only HTTP errors, and redacts secrets on network errors", async () => {
    const { quickTranslate, testProvider } =
      await import("../../src/background/quick-translation-service")

    const settings = {
      ...DEFAULT_PROVIDER_SETTINGS,
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-secret-provider-key",
      model: "gpt-4o-mini",
      targetLanguage: "Vietnamese",
    }
    getChromeMock().storage.local.__seed({ "provider-settings": settings })

    providerRequestMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200 }),
    )
    await expect(testProvider(settings)).resolves.toBeUndefined()

    providerRequestMock.mockResolvedValueOnce(
      new Response("Invalid key sk-secret-provider-key and leaked Slack text", { status: 401 }),
    )
    await expect(quickTranslate("Hello", "Japanese")).rejects.toMatchObject({
      message: "AI request failed (401)",
    })

    providerRequestMock.mockRejectedValueOnce(new Error("Bearer sk-secret-provider-key refused"))
    await expect(quickTranslate("Hello", "Japanese")).rejects.toThrow("Bearer [REDACTED] refused")

    const logs = await getLogs()
    expect(logs.some((entry) => entry.message.includes("sk-secret-provider-key"))).toBe(false)
  })
})
