import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { sendExtensionMessage } from "../../src/popup/lib/messaging"
import { flushMicrotasks, makeMessage, makeProviderSettings } from "../common/fixtures"

describe("background/runtime-contract", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("simulates runtime.lastError when no listener responds and routes popup/content requests through real service-worker", async () => {
    const chromeMock = getChromeMock()

    // No onMessage listener registered yet -> chrome.runtime.lastError rejects sendExtensionMessage
    await expect(sendExtensionMessage({ type: "get-logs" })).rejects.toThrow(
      "Could not establish connection. Receiving end does not exist.",
    )
    expect(chromeMock.runtime.lastError).toBeUndefined()

    const fetchMock = vi
      .fn()
      .mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ content?: string }>
        }
        const userContent = body.messages?.[1]?.content ?? ""
        if (userContent.includes("<current_message>")) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: "Xin chào qua hợp đồng",
                  },
                },
              ],
            }),
            { status: 200 },
          )
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), {
          status: 200,
        })
      })
    vi.stubGlobal("fetch", fetchMock)

    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-contract-secret-1234" }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    // 1. Popup sender (no tab) invokes popup/admin handlers through real chrome.runtime.sendMessage
    chromeMock.runtime.__setDefaultSender({
      id: "test-extension-id",
      url: "chrome-extension://test-extension-id/src/popup/popup.html",
    })
    await expect(sendExtensionMessage({ type: "get-provider-runtime-status" })).resolves.toEqual({
      state: "ready",
      message: "Provider configured",
    })
    await expect(sendExtensionMessage({ type: "clear-context-data" })).resolves.toEqual({
      ok: true,
    })

    // 2. Content-script sender on https://app.slack.com/* routes through real service-worker & translation-service
    chromeMock.runtime.__setDefaultSender({
      id: "test-extension-id",
      url: "https://app.slack.com/client/T1/C1",
      frameId: 0,
      tab: { id: 42, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
    })

    await expect(
      chrome.runtime.sendMessage({ type: "get-public-settings" }),
    ).resolves.toMatchObject({
      extensionEnabled: true,
      configured: true,
      privacyConsent: true,
    })

    const msg = makeMessage({
      messageId: "1700000900.000100",
      timestamp: "1700000900.000100",
      sourceText: "Hello via contract",
    })
    await expect(
      chrome.runtime.sendMessage({ type: "observe-message", message: msg }),
    ).resolves.toEqual({ ok: true, cachedTranslation: undefined })

    await expect(
      chrome.runtime.sendMessage({
        type: "translate",
        message: msg,
        urgent: true,
        requestId: "contract-req-1",
      }),
    ).resolves.toEqual({ ok: true, translation: "Xin chào qua hợp đồng" })

    // Content-script sender cannot invoke popup-only admin handlers
    await expect(chrome.runtime.sendMessage({ type: "get-logs" })).resolves.toEqual({
      ok: false,
      error: "Unauthorized sender.",
    })
  })
})
