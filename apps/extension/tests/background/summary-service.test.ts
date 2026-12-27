import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { LocalGuardError } from "../../src/background/errors"
import { getLogs } from "../../src/background/log-store"
import { DEFAULT_PROVIDER_SETTINGS } from "../../src/shared/settings"

const providerRequestMock = vi.fn()

vi.mock("../../src/background/provider-request", () => ({
  providerRequest: (...args: unknown[]) => providerRequestMock(...args),
  readProviderJson: async (response: Response) => response.json(),
  cancelProviderResponse: async (response: Response) => {
    await response.body?.cancel().catch(() => undefined)
  },
}))

describe("background/summary-service", () => {
  beforeEach(() => {
    providerRequestMock.mockReset()
  })

  it("enforces extensionEnabled, privacy consent, provider configuration, URL validation, and 25k token guards", async () => {
    const { summarizeThread } = await import("../../src/background/summary-service")

    await expect(summarizeThread([])).rejects.toThrow("Slacktor is disabled.")

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
      },
    })
    await expect(summarizeThread([])).rejects.toThrow(
      "Accept the privacy notice in the Slacktor popup first.",
    )

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
      },
    })

    await expect(summarizeThread([])).rejects.toMatchObject({
      name: "LocalGuardError",
      kind: "unconfigured",
    })
    await expect(summarizeThread([])).rejects.toBeInstanceOf(LocalGuardError)

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "http://api.example.com/v1",
        apiKey: "sk-summary-secret-1234",
        model: "gpt-4o-mini",
      },
    })
    await expect(summarizeThread([])).rejects.toThrow(
      "Use an HTTPS endpoint, or HTTP on localhost only.",
    )

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-summary-secret-1234",
        model: "gpt-4o-mini",
      },
    })
    await expect(
      summarizeThread([
        {
          messageId: "1",
          timestamp: "1",
          authorName: "Alice",
          sourceText: "hello world ".repeat(10_000),
        },
      ]),
    ).rejects.toThrow("exceeds the 25k input-token safety limit")
  })

  it("builds initial and incremental structured prompts, normalizes endpoint, and logs success", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "https://api.example.com/v1/",
        apiKey: "sk-summary-secret-1234",
        model: "gpt-4o-mini",
      },
    })

    providerRequestMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "  Initial summary.  " } }] }),
          {
            status: 200,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "Updated summary." } }] }), {
          status: 200,
        }),
      )

    const { summarizeThread } = await import("../../src/background/summary-service")

    const initial = await summarizeThread([
      { messageId: "1", timestamp: "1", authorName: "Alice", sourceText: "Deploy at 5pm" },
    ])
    expect(initial).toBe("Initial summary.")
    expect(providerRequestMock).toHaveBeenNthCalledWith(
      1,
      "https://api.example.com/v1/chat/completions",
      "sk-summary-secret-1234",
      expect.objectContaining({
        model: "gpt-4o-mini",
        temperature: 0.1,
        messages: [
          expect.objectContaining({
            role: "system",
            content: expect.stringContaining("Summarize this older Slack thread context"),
          }),
          expect.objectContaining({
            role: "user",
            content: JSON.stringify({
              messages: [{ author: "Alice", text: "Deploy at 5pm" }],
            }),
          }),
        ],
      }),
    )

    const updated = await summarizeThread(
      [{ messageId: "2", timestamp: "2", sourceText: "Moved to 6pm" }],
      { previousSummary: "Initial summary.", scopeType: "channel" },
    )
    expect(updated).toBe("Updated summary.")
    expect(providerRequestMock).toHaveBeenNthCalledWith(
      2,
      "https://api.example.com/v1/chat/completions",
      "sk-summary-secret-1234",
      expect.objectContaining({
        messages: [
          expect.objectContaining({
            role: "system",
            content: expect.stringContaining(
              "Update the existing Slack channel conversation summary",
            ),
          }),
          expect.objectContaining({
            role: "user",
            content: JSON.stringify({
              previousSummary: "Initial summary.",
              messages: [{ author: "Slack member", text: "Moved to 6pm" }],
            }),
          }),
        ],
      }),
    )

    const logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "info",
      scope: "summary",
      message: "Thread summary completed",
    })
  })

  it("handles HTTP failures, empty responses, and redacts secrets from network errors", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "https://api.example.com/v1/chat/completions",
        apiKey: "sk-secret-key-9999",
        model: "gpt-4o-mini",
      },
    })

    const { summarizeThread } = await import("../../src/background/summary-service")

    providerRequestMock.mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
    await expect(summarizeThread([])).rejects.toThrow("Thread summary failed (502).")

    providerRequestMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }), {
        status: 200,
      }),
    )
    await expect(summarizeThread([])).rejects.toThrow("AI provider returned no thread summary.")

    providerRequestMock.mockRejectedValueOnce(new Error("Failed using sk-secret-key-9999"))
    await expect(summarizeThread([])).rejects.toThrow("Failed using [REDACTED]")

    const logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "error",
      scope: "summary",
      message: "Failed using [REDACTED]",
    })
  })

  it("caps summary length to 2000 chars, logs malformed JSON and empty summary without leaking snippets, and skips error log on AbortError", async () => {
    const { MAX_SUMMARY_CHARS } = await import("../../src/shared/types")
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "https://api.example.com/v1/chat/completions",
        apiKey: "sk-secret-key-9999",
        model: "gpt-4o-mini",
      },
    })

    const { summarizeThread } = await import("../../src/background/summary-service")

    // SEC-R1-04: oversized summary is capped
    providerRequestMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "X".repeat(MAX_SUMMARY_CHARS + 300) } }],
        }),
        { status: 200 },
      ),
    )
    const capped = await summarizeThread([])
    expect(capped).toHaveLength(MAX_SUMMARY_CHARS)

    // TEST-R1-05: malformed JSON logs static message with stage & errorName, no snippet leak
    providerRequestMock.mockResolvedValueOnce(
      new Response('{"choices":[{"message":{"content":"SECRET_SLACK_SNIPPET', { status: 200 }),
    )
    await expect(summarizeThread([])).rejects.toThrow("invalid or truncated API response")
    let logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "error",
      scope: "summary",
      message: "Failed to parse provider response JSON",
      details: { stage: "response-json", errorName: "SyntaxError" },
    })
    expect(JSON.stringify(logs[0])).not.toContain("SECRET_SLACK_SNIPPET")

    // TEST-R1-05: empty content logs stage="empty-content"
    providerRequestMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: "  " } }] }), { status: 200 }),
    )
    await expect(summarizeThread([])).rejects.toThrow("AI provider returned no thread summary.")
    logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "error",
      scope: "summary",
      details: { stage: "empty-content" },
    })

    // TEST-R1-01: AbortError does not log level:"error"; non-abort error includes errorName
    const logCountBeforeAbort = logs.length
    providerRequestMock.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"))
    await expect(summarizeThread([])).rejects.toThrow("Aborted")
    expect(await getLogs()).toHaveLength(logCountBeforeAbort)

    providerRequestMock.mockRejectedValueOnce(new TypeError("Network reset"))
    await expect(summarizeThread([])).rejects.toThrow("Network reset")
    logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "error",
      scope: "summary",
      message: "Network reset",
      details: { errorName: "TypeError" },
    })
  })

  it("uses trimmed model and apiKey consistently across logs and error messages", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "  sk-padded-summary-key  ",
        model: "  gpt-4o-mini  ",
      },
    })

    const { summarizeThread } = await import("../../src/background/summary-service")

    providerRequestMock.mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
    await expect(summarizeThread([])).rejects.toThrow("Thread summary failed (502).")
    let logs = await getLogs()
    expect(logs[0]?.details?.model).toBe("gpt-4o-mini")

    providerRequestMock.mockResolvedValueOnce(new Response("{truncated", { status: 200 }))
    await expect(summarizeThread([])).rejects.toThrow(
      "gpt-4o-mini returned an invalid or truncated API response.",
    )
    logs = await getLogs()
    expect(logs[0]?.details?.model).toBe("gpt-4o-mini")

    providerRequestMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: "Clean summary." } }] }), {
        status: 200,
      }),
    )
    await expect(summarizeThread([])).resolves.toBe("Clean summary.")
    logs = await getLogs()
    expect(logs[0]?.details?.model).toBe("gpt-4o-mini")

    getChromeMock().storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        privacyConsent: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-valid-key",
        model: "gpt-4o\r\nmini",
      },
    })
    await expect(summarizeThread([])).rejects.toThrow(
      "Model name contains invalid control characters.",
    )
  })
})
