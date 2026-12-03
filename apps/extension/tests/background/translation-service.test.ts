import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { QUICK_UI_KEY } from "../../src/shared/quick-history"
import { DEFAULT_PROVIDER_SETTINGS } from "../../src/shared/settings"
import { SAME_LANGUAGE_SENTINEL } from "../../src/shared/types"
import { makeMessage, makeProviderSettings } from "../common/fixtures"

const providerRequestMock = vi.fn()
const getCachedTranslationMock = vi.fn()
const cacheTranslationMock = vi.fn()
const buildThreadContextPlanMock = vi.fn()

vi.mock("../../src/background/provider-request", () => ({
  providerRequest: (...args: unknown[]) => providerRequestMock(...args),
  readProviderJson: async (response: Response) => response.json(),
  readProviderText: async (response: Response) => response.text(),
  cancelProviderResponse: async (response: Response) => {
    await response.body?.cancel().catch(() => undefined)
  },
}))

vi.mock("../../src/background/translation-cache", () => ({
  getCachedTranslation: (...args: unknown[]) => getCachedTranslationMock(...args),
  cacheTranslation: (...args: unknown[]) => cacheTranslationMock(...args),
}))

vi.mock("../../src/background/context-store", () => ({
  buildThreadContextPlan: (...args: unknown[]) => buildThreadContextPlanMock(...args),
}))

describe("background/translation-service", () => {
  beforeEach(() => {
    vi.resetModules()
    providerRequestMock.mockReset()
    getCachedTranslationMock.mockReset().mockResolvedValue(undefined)
    cacheTranslationMock.mockReset().mockResolvedValue(undefined)
    buildThreadContextPlanMock.mockReset().mockResolvedValue({ recentMessages: [] })
  })

  it("masks and unmasks clickable elements and sanitizes Slack context links", async () => {
    const { maskClickableElements, sanitizeContextText, unmaskClickableElements } =
      await import("../../src/background/translation-service")

    const maskMap = new Map<string, string>()
    const masked = maskClickableElements(
      "\\> Ping [@Alice](slack://mention) in [#dev](slack://channel) @here https://example.com/a?b=1 test@example.com",
      maskMap,
    )

    expect(masked).toContain("__SLKT_0__")
    expect(masked).not.toContain("https://example.com")
    expect(masked).not.toContain("test@example.com")
    expect(masked).not.toContain("@here")

    const withSpacedPlaceholder = masked.replace("__SLKT_0__", "__ SLKT_0 __")
    expect(unmaskClickableElements(withSpacedPlaceholder, maskMap)).toBe(
      "\\> Ping [@Alice](slack://mention) in [#dev](slack://channel) @here https://example.com/a?b=1 test@example.com",
    )

    expect(sanitizeContextText("Hi [@Alice](slack://mention) check [link](slack://link)")).toBe(
      "Hi @Alice check link",
    )
  })

  it("enforces abort, extensionEnabled, privacyConsent, provider config, and 25k token guards", async () => {
    const { translateMessage } = await import("../../src/background/translation-service")

    const preAborted = new AbortController()
    preAborted.abort(new DOMException("Stopped", "AbortError"))
    await expect(
      translateMessage(makeMessage(), undefined, false, preAborted.signal),
    ).rejects.toThrow("Stopped")

    await expect(translateMessage(makeMessage())).rejects.toThrow("Slacktor is disabled.")

    getChromeMock().storage.local.__seed({
      "provider-settings": { ...DEFAULT_PROVIDER_SETTINGS, extensionEnabled: true },
    })
    await expect(translateMessage(makeMessage())).rejects.toThrow(
      "Accept the privacy notice in the Slacktor popup first.",
    )

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
      },
    })
    await expect(translateMessage(makeMessage())).rejects.toThrow(
      "Configure the AI provider in Slacktor options first.",
    )

    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key" }),
    })
    const hugeMessage = makeMessage({ sourceText: "hello world ".repeat(10_000) })
    await expect(
      translateMessage(hugeMessage, { recentMessages: [] }, false, undefined, undefined, true),
    ).rejects.toThrow("exceed the 25k input-token safety limit")
  })

  it("reuses Quick Translator history counterparts and cached translations unless forceRefresh is true", async () => {
    const now = Date.now()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({
        apiKey: "sk-live-secret-key",
        targetLanguage: "Vietnamese",
      }),
      [QUICK_UI_KEY]: {
        history: [
          {
            id: "q1",
            source: "Xin chào",
            translation: "Hello   team",
            backTranslation: "Xin chào cả nhóm",
            targetLanguage: "English",
            backTranslationLanguage: "Vietnamese",
            createdAt: now,
          },
        ],
      },
    })

    const { translateMessage } = await import("../../src/background/translation-service")

    const reused = await translateMessage(makeMessage({ sourceText: "Hello team" }))
    expect(reused).toBe("Xin chào cả nhóm")
    expect(cacheTranslationMock).toHaveBeenCalledTimes(1)
    expect(providerRequestMock).not.toHaveBeenCalled()

    // Cached hit for a different message
    getCachedTranslationMock.mockResolvedValueOnce("Từ bộ nhớ đệm")
    const cachedResult = await translateMessage(makeMessage({ sourceText: "Another message" }))
    expect(cachedResult).toBe("Từ bộ nhớ đệm")
    expect(providerRequestMock).not.toHaveBeenCalled()

    // forceRefresh bypasses both quick history and cache (urgent single-item uses plain-text mode)
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Bản dịch mới" } }],
        }),
        { status: 200 },
      ),
    )
    const refreshed = await translateMessage(
      makeMessage({ sourceText: "Hello team" }),
      { recentMessages: [] },
      true,
      undefined,
      undefined,
      true,
    )
    expect(refreshed).toBe("Bản dịch mới")
    expect(providerRequestMock).toHaveBeenCalledTimes(1)
  })

  it("batches queued messages into threadGroups and standaloneItems, repairs malformed JSON, and normalizes output", async () => {
    vi.useFakeTimers()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({
        apiKey: "sk-live-secret-key",
        customPrompt: "Keep acronyms.",
      }),
    })

    providerRequestMock.mockImplementation(
      async (
        _endpoint: string,
        _apiKey: string,
        payload: { messages: Array<{ content: string }> },
      ) => {
        const parsed = JSON.parse(payload.messages[1]?.content ?? "{}") as {
          threadGroups: Array<{ items: Array<{ id: string }> }>
          standaloneItems: Array<{ id: string }>
        }
        const threadId = parsed.threadGroups[0]?.items[0]?.id ?? ""
        const standaloneId = parsed.standaloneItems[0]?.id ?? ""

        // Intentionally wrap in ```json fence with an unescaped quote and edited label
        const rawJson = `\`\`\`json
{"translations":[{"id":"${threadId}","translation":"Trả lời "nhanh"\\n- mục 1\\n\\n- mục 2 (edited)"},{"id":"${standaloneId}","translation":"${SAME_LANGUAGE_SENTINEL}"}]}
\`\`\``
        return new Response(JSON.stringify({ choices: [{ message: { content: rawJson } }] }), {
          status: 200,
        })
      },
    )

    const { translateMessage } = await import("../../src/background/translation-service")

    const threadMsg = makeMessage({
      messageId: "1700000100.000100",
      timestamp: "1700000100.000100",
      threadRootTs: "1700000000.000100",
      messageKind: "thread-reply",
      sourceText: "Quick reply",
    })
    const standaloneMsg = makeMessage({
      messageId: "1700000200.000100",
      timestamp: "1700000200.000100",
      sourceText: "Tin nhắn tiếng Việt",
    })

    const p1 = translateMessage(threadMsg, { recentMessages: [] })
    const p2 = translateMessage(standaloneMsg, { recentMessages: [] })

    await vi.advanceTimersByTimeAsync(2100)
    const [r1, r2] = await Promise.all([p1, p2])

    expect(providerRequestMock).toHaveBeenCalledTimes(1)
    expect(r1).toBe('Trả lời "nhanh"\n- mục 1\n- mục 2')
    expect(r2).toBe(SAME_LANGUAGE_SENTINEL)
  })

  it("deduplicates concurrent identical in-flight requests and cancels only when all subscribers abort", async () => {
    vi.useFakeTimers()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key" }),
    })

    providerRequestMock.mockImplementation(
      async (
        _endpoint: string,
        _apiKey: string,
        payload: { messages: Array<{ content: string }> },
      ) => {
        const userContent = payload.messages[1]?.content ?? ""
        expect(userContent).toContain("<current_message>")
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "Xin chào" } }],
          }),
          { status: 200 },
        )
      },
    )

    const { translateMessage } = await import("../../src/background/translation-service")
    const msg = makeMessage({ sourceText: "Shared in-flight text" })
    const c1 = new AbortController()
    const c2 = new AbortController()
    const apiStart1 = vi.fn()
    const apiStart2 = vi.fn()

    const p1 = translateMessage(
      msg,
      { recentMessages: [] },
      false,
      c1.signal,
      undefined,
      false,
      false,
      apiStart1,
    )
    const p2 = translateMessage(
      msg,
      { recentMessages: [] },
      false,
      c2.signal,
      undefined,
      false,
      false,
      apiStart2,
    )

    // Allow microtasks to settle so both subscribe to the same in-flight entry
    await vi.advanceTimersByTimeAsync(0)
    c1.abort(new DOMException("First unmounted", "AbortError"))
    await expect(p1).rejects.toThrow("First unmounted")

    // Second subscriber still completes from the single provider request
    await vi.advanceTimersByTimeAsync(2100)
    await expect(p2).resolves.toBe("Xin chào")
    expect(providerRequestMock).toHaveBeenCalledTimes(1)
    expect(apiStart2).toHaveBeenCalledTimes(1)

    // Subsequent call within 8s uses recentTranslations dedupe without calling provider again
    await expect(translateMessage(msg, { recentMessages: [] })).resolves.toBe("Xin chào")
    expect(providerRequestMock).toHaveBeenCalledTimes(1)
  })

  it("throws when provider returns empty content for a single urgent translation", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key" }),
    })

    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "" } }],
        }),
        { status: 200 },
      ),
    )

    const { translateMessage } = await import("../../src/background/translation-service")
    await expect(
      translateMessage(makeMessage(), { recentMessages: [] }, false, undefined, undefined, true),
    ).rejects.toThrow("gpt-4o-mini returned an empty translation.")
  })

  it("validates provider baseUrl, preserves literal \\n in plain-text output, and unwraps echoed delimiter tags", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({
        baseUrl: "http://api.example.com/v1",
        apiKey: "sk-live-secret-key",
      }),
    })
    const { translateMessage } = await import("../../src/background/translation-service")
    await expect(
      translateMessage(makeMessage(), { recentMessages: [] }, false, undefined, undefined, true),
    ).rejects.toThrow("Use an HTTPS endpoint, or HTTP on localhost only.")

    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key" }),
    })

    // Single-message plain-text output preserves literal \n in code and Windows paths
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'printf("a\\nb") C:\\notes' } }],
        }),
        { status: 200 },
      ),
    )
    const codeResult = await translateMessage(
      makeMessage({ messageId: "1700000001.000100", timestamp: "1700000001.000100" }),
      { recentMessages: [] },
      true,
      undefined,
      undefined,
      true,
    )
    expect(codeResult).toBe('printf("a\\nb") C:\\notes')

    // Echoed <current_message> wrapper is stripped cleanly
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "<current_message>\nXin chào\n</current_message>" } }],
        }),
        { status: 200 },
      ),
    )
    const unwrappedResult = await translateMessage(
      makeMessage({ messageId: "1700000002.000100", timestamp: "1700000002.000100" }),
      { recentMessages: [] },
      true,
      undefined,
      undefined,
      true,
    )
    expect(unwrappedResult).toBe("Xin chào")
  })

  it("does not coalesce distinct messages with identical text and isolates batches by conversation", async () => {
    vi.useFakeTimers()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key" }),
    })

    providerRequestMock.mockImplementation(
      async (
        _endpoint: string,
        _apiKey: string,
        payload: { messages: Array<{ content: string }> },
      ) => {
        const userContent = payload.messages[1]?.content ?? ""
        if (userContent.includes("<current_message>")) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "T:single-c2" } }],
            }),
            { status: 200 },
          )
        }
        const parsed = JSON.parse(userContent) as {
          standaloneItems: Array<{ id: string; currentMessage: string }>
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    translations: parsed.standaloneItems.map((item) => ({
                      id: item.id,
                      translation: `T:${item.id}`,
                    })),
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      },
    )

    const { translateMessage } = await import("../../src/background/translation-service")

    // Two distinct messages in C1 with identical text "OK" must not coalesce
    const msgA = makeMessage({
      conversationId: "C1",
      messageId: "1700000100.000100",
      timestamp: "1700000100.000100",
      sourceText: "OK",
    })
    const msgB = makeMessage({
      conversationId: "C1",
      messageId: "1700000100.200100",
      timestamp: "1700000100.200100",
      sourceText: "OK",
    })
    // Message in C2 must be isolated into a separate batch request
    const msgC2 = makeMessage({
      conversationId: "C2",
      messageId: "1700000100.300100",
      timestamp: "1700000100.300100",
      sourceText: "OK",
    })

    const pA = translateMessage(msgA, { recentMessages: [] })
    const pB = translateMessage(msgB, { recentMessages: [] })
    const pC2 = translateMessage(msgC2, { recentMessages: [] })

    await vi.advanceTimersByTimeAsync(2100)
    const [resA, resB, resC2] = await Promise.all([pA, pB, pC2])

    expect(resA).not.toBe(resB)
    expect(resC2).not.toBe(resA)
    expect(providerRequestMock).toHaveBeenCalledTimes(2)
    expect(cacheTranslationMock).toHaveBeenCalledTimes(3)
  })

  it("clears batch timer on pre-flush abort, serializes priority queue, handles partial batch aborts, late subscribers, and redacts HTTP/network logs", async () => {
    vi.useFakeTimers()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-custom-secret-9876" }),
    })

    const { getLogs } = await import("../../src/background/log-store")
    const { translateMessage } = await import("../../src/background/translation-service")

    // 1. Pre-flush abort cancels batch timer so providerRequest is not called
    const preFlushController = new AbortController()
    const preFlushPromise = translateMessage(
      makeMessage({ messageId: "1700000010.000100", timestamp: "1700000010.000100" }),
      { recentMessages: [] },
      false,
      preFlushController.signal,
    )
    await vi.advanceTimersByTimeAsync(0)
    preFlushController.abort(new DOMException("Left viewport", "AbortError"))
    await expect(preFlushPromise).rejects.toThrow("Left viewport")
    await vi.advanceTimersByTimeAsync(2500)
    expect(providerRequestMock).not.toHaveBeenCalled()

    // 2. Priority queue serialization, partial batch abort, and late subscriber state replay
    let releaseFirstPriority: (() => void) | undefined
    let callIndex = 0
    providerRequestMock.mockImplementation(
      async (
        _endpoint: string,
        _apiKey: string,
        payload: { messages: Array<{ content: string }> },
        opts: { signal?: AbortSignal; onRetryStateChange?: (retrying: boolean) => void },
      ) => {
        callIndex += 1
        const userContent = payload.messages[1]?.content ?? ""
        if (callIndex === 1) {
          opts.onRetryStateChange?.(true)
          await new Promise<void>((resolve) => {
            releaseFirstPriority = resolve
          })
          opts.onRetryStateChange?.(false)
        }
        if (userContent.includes("<current_message>")) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: `Done:single-${callIndex}` } }],
            }),
            { status: 200 },
          )
        }
        const parsed = JSON.parse(userContent) as {
          standaloneItems: Array<{ id: string }>
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    translations: parsed.standaloneItems.map((item) => ({
                      id: item.id,
                      translation: `Done:${item.id}`,
                    })),
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      },
    )

    const p1Msg = makeMessage({
      messageId: "1700000020.000100",
      timestamp: "1700000020.000100",
      sourceText: "Priority shared",
    })
    const p1 = translateMessage(
      p1Msg,
      { recentMessages: [] },
      false,
      undefined,
      undefined,
      false,
      true,
    )
    await vi.advanceTimersByTimeAsync(2100)
    // First priority request is now active & retrying; join late subscriber
    const lateApiStart = vi.fn()
    const lateRetry = vi.fn()
    const p1Late = translateMessage(
      p1Msg,
      { recentMessages: [] },
      false,
      undefined,
      lateRetry,
      false,
      true,
      lateApiStart,
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(lateApiStart).toHaveBeenCalledTimes(1)
    expect(lateRetry).toHaveBeenCalledWith(true)

    // Second priority batch waits behind activePriorityRequest
    const p2Abort = new AbortController()
    const p2a = translateMessage(
      makeMessage({
        messageId: "1700000021.000100",
        timestamp: "1700000021.000100",
        sourceText: "Second priority A",
      }),
      { recentMessages: [] },
      false,
      p2Abort.signal,
      undefined,
      false,
      true,
    )
    const p2b = translateMessage(
      makeMessage({
        messageId: "1700000022.000100",
        timestamp: "1700000022.000100",
        sourceText: "Second priority B",
      }),
      { recentMessages: [] },
      false,
      undefined,
      undefined,
      false,
      true,
    )
    await vi.advanceTimersByTimeAsync(2100)
    expect(providerRequestMock).toHaveBeenCalledTimes(1)

    releaseFirstPriority?.()
    await expect(p1).resolves.toMatch(/^Done:/)
    await expect(p1Late).resolves.toMatch(/^Done:/)
    expect(lateRetry).toHaveBeenCalledWith(false)

    // Abort only p2a while p2b still succeeds
    p2Abort.abort(new DOMException("One scrolled away", "AbortError"))
    await expect(p2a).rejects.toThrow("One scrolled away")
    await expect(p2b).resolves.toMatch(/^Done:/)
    expect(providerRequestMock).toHaveBeenCalledTimes(2)

    // 3. HTTP error uses status-only message (no raw upstream body); network error redacts apiKey
    providerRequestMock.mockResolvedValueOnce(
      new Response("Leaked upstream Slack body sk-custom-secret-9876", { status: 502 }),
    )
    await expect(
      translateMessage(
        makeMessage({ messageId: "1700000030.000100", timestamp: "1700000030.000100" }),
        { recentMessages: [] },
        true,
        undefined,
        undefined,
        true,
      ),
    ).rejects.toMatchObject({ message: "AI request failed (502)" })

    providerRequestMock.mockRejectedValueOnce(new Error("Dial sk-custom-secret-9876 failed"))
    await expect(
      translateMessage(
        makeMessage({ messageId: "1700000031.000100", timestamp: "1700000031.000100" }),
        { recentMessages: [] },
        true,
        undefined,
        undefined,
        true,
      ),
    ).rejects.toThrow("Dial [REDACTED] failed")

    const logs = await getLogs()
    expect(logs.some((entry) => entry.message.includes("sk-custom-secret-9876"))).toBe(false)
    expect(logs.some((entry) => entry.message.includes("Leaked upstream"))).toBe(false)
  })

  it("isolates medium-long messages into plain-text requests and splits batches on JSON truncation or parse errors", async () => {
    vi.useFakeTimers()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key" }),
    })

    const { getLogs } = await import("../../src/background/log-store")
    const { translateMessage } = await import("../../src/background/translation-service")

    let batchAttempts = 0
    providerRequestMock.mockImplementation(
      async (
        _endpoint: string,
        _apiKey: string,
        payload: { messages: Array<{ content: string }> },
      ) => {
        const userContent = payload.messages[1]?.content ?? ""
        if (userContent.includes("<current_message>")) {
          const bodyMatch = userContent.match(/<current_message>\n([\s\S]*?)\n<\/current_message>/)
          const body = bodyMatch?.[1] ?? ""
          return new Response(
            JSON.stringify({
              choices: [
                { finish_reason: "stop", message: { content: `Plain:${body.slice(0, 12)}` } },
              ],
            }),
            { status: 200 },
          )
        }
        batchAttempts += 1
        // Simulate GLM-5.3 returning truncated 2-char JSON `{"` on the multi-item batch
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: { content: '{"', reasoning_content: "long reasoning..." },
              },
            ],
          }),
          { status: 200 },
        )
      },
    )

    const short1 = makeMessage({
      messageId: "1700001001.000100",
      timestamp: "1700001001.000100",
      sourceText: "Short message A",
    })
    const short2 = makeMessage({
      messageId: "1700001002.000100",
      timestamp: "1700001002.000100",
      sourceText: "Short message B",
    })
    // ~1,800 UTF-8 bytes -> isolated into its own single plain-text request
    const mediumJapanese = makeMessage({
      messageId: "1700001003.000100",
      timestamp: "1700001003.000100",
      sourceText: "売上実績レポート。".repeat(70),
    })

    const p1 = translateMessage(short1, { recentMessages: [] })
    const p2 = translateMessage(short2, { recentMessages: [] })
    const p3 = translateMessage(mediumJapanese, { recentMessages: [] })

    await vi.advanceTimersByTimeAsync(2100)
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])

    expect(batchAttempts).toBe(1)
    expect(r1).toBe("Plain:Short messag")
    expect(r2).toBe("Plain:Short messag")
    expect(r3).toMatch(/^Plain:売上実績/)
    // 1 failed batch of [short1, short2] + 2 fallback single requests + 1 isolated mediumJapanese request = 4 calls
    expect(providerRequestMock).toHaveBeenCalledTimes(4)

    const logs = await getLogs()
    expect(
      logs.some(
        (entry) => entry.details?.stage === "content-json" && entry.details?.hasReasoning === true,
      ),
    ).toBe(true)
    expect(logs.some((entry) => entry.details?.stage === "batch-fallback")).toBe(true)
  })

  it("reports detailed errors for truncation, silent reasoning exhaustion, content_filter, empty reasoning output, and malformed API JSON without caching", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-live-secret-key", model: "glm-5.3" }),
    })

    const { getLogs } = await import("../../src/background/log-store")
    const { translateMessage } = await import("../../src/background/translation-service")

    const reportMsg = makeMessage({
      messageId: "1700002002.000100",
      timestamp: "1700002002.000100",
      sourceText: ["■ 11月実績", "内容A".repeat(40), "", "■ 12月目標", "内容B".repeat(40)].join(
        "\n",
      ),
    })

    // 1. Explicit finish_reason="length" with reasoning tokens
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "length",
              message: { role: "assistant", content: "C", reasoning: "thinking..." },
            },
          ],
          usage: {
            completion_tokens: 4096,
            completion_tokens_details: { reasoning_tokens: 4095 },
          },
        }),
        { status: 200 },
      ),
    )
    await expect(
      translateMessage(reportMsg, { recentMessages: [] }, true, undefined, undefined, true),
    ).rejects.toThrow(
      "Translation was cut off by glm-5.3 (4096 output tokens; reasoning used the output budget). Try a non-reasoning model or one with a larger output limit.",
    )
    expect(cacheTranslationMock).not.toHaveBeenCalled()

    const logsAfterTruncate = await getLogs()
    expect(
      logsAfterTruncate.some(
        (entry) =>
          entry.details?.stage === "finish-reason" &&
          entry.details?.finishReason === "length" &&
          entry.details?.completionTokens === 4096 &&
          entry.details?.hasReasoning === true,
      ),
    ).toBe(true)

    // 2. Explicit finish_reason="length" without reasoning
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "length", message: { content: "Partial..." } }],
          usage: { completion_tokens: 2048 },
        }),
        { status: 200 },
      ),
    )
    await expect(
      translateMessage(reportMsg, { recentMessages: [] }, true, undefined, undefined, true),
    ).rejects.toThrow(
      "Translation was cut off by glm-5.3 at its 2048-token output limit. Try a model with a larger output limit.",
    )

    // 3. Silent truncation: gateway reports finish_reason="stop" after burning 8192 tokens for "*"
    cacheTranslationMock.mockClear()
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "*" } }],
          usage: { completion_tokens: 8192 },
        }),
        { status: 200 },
      ),
    )
    await expect(
      translateMessage(reportMsg, { recentMessages: [] }, true, undefined, undefined, true),
    ).rejects.toThrow(
      "Translation from glm-5.3 was incomplete (8192 output tokens consumed for 1 character). Hidden reasoning may have exhausted the model's output limit — try a different model.",
    )
    expect(cacheTranslationMock).not.toHaveBeenCalled()

    const logsAfterSilentTruncate = await getLogs()
    expect(
      logsAfterSilentTruncate.some(
        (entry) =>
          entry.details?.stage === "suspected-truncation" &&
          entry.details?.completionTokens === 8192 &&
          entry.details?.contentLength === 1,
      ),
    ).toBe(true)

    // 4. Content filter refusal
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "content_filter", message: { content: "" } }],
        }),
        { status: 200 },
      ),
    )
    await expect(
      translateMessage(reportMsg, { recentMessages: [] }, true, undefined, undefined, true),
    ).rejects.toThrow("glm-5.3 blocked this translation due to the provider's content filter.")

    // 5. Empty content after reasoning
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { content: "", reasoning_content: "pondered too long" },
            },
          ],
        }),
        { status: 200 },
      ),
    )
    await expect(
      translateMessage(reportMsg, { recentMessages: [] }, true, undefined, undefined, true),
    ).rejects.toThrow(
      "glm-5.3 returned an empty translation after reasoning. Try a non-reasoning model or retry.",
    )

    // 6. Malformed/truncated HTTP API response JSON
    providerRequestMock.mockResolvedValueOnce(
      new Response('{"choices":[{"message":{"content":"', { status: 200 }),
    )
    await expect(
      translateMessage(reportMsg, { recentMessages: [] }, true, undefined, undefined, true),
    ).rejects.toThrow(
      "glm-5.3 returned an invalid or truncated API response. Check the provider endpoint or retry.",
    )
    expect(cacheTranslationMock).not.toHaveBeenCalled()
  })
})
