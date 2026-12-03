import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useProviderSettings } from "../../../src/popup/hooks/useProviderSettings"
import { DEFAULT_PROVIDER_SETTINGS } from "../../../src/shared/settings"

describe("popup/hooks/useProviderSettings", () => {
  it("loads settings, validates and saves first-time provider enabling extension, and resets draft", async () => {
    const chromeMock = getChromeMock()
    const sentMessages: unknown[] = []
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      sentMessages.push(msg)
      cb?.({ ok: true })
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result } = renderHook(() => useProviderSettings())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    expect(result.current.configured).toBe(false)
    await expect(result.current.save()).rejects.toThrow(
      "Enter endpoint, model, API key, and target language first.",
    )

    act(() => {
      result.current.updateDraft({
        baseUrl: " https://api.example.com/v1 ",
        model: " gpt-4o-mini ",
        apiKey: " sk-test-123 ",
        targetLanguage: " Japanese ",
        customPrompt: " Be concise ",
      })
    })
    expect(result.current.configured).toBe(true)

    await act(async () => {
      const saved = await result.current.save()
      expect(saved.extensionEnabled).toBe(true)
      expect(saved.baseUrl).toBe("https://api.example.com/v1")
    })

    expect(chromeMock.permissions.request).toHaveBeenCalledWith({
      origins: ["https://api.example.com/*"],
    })
    expect(sentMessages).toContainEqual({ type: "set-extension-enabled", enabled: true })

    act(() => {
      result.current.updateDraft({ model: "changed-model" })
    })
    expect(result.current.draft.model).toBe("changed-model")

    act(() => {
      result.current.resetDraft()
    })
    expect(result.current.draft.model).toBe("gpt-4o-mini")
  })

  it("tests provider, toggles immediate app settings, clears cache, and imports settings", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-initial",
        model: "gpt-4o-mini",
        privacyConsent: false,
      },
    })

    const sentMessages: unknown[] = []
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      sentMessages.push(msg)
      const req = msg as { type: string }
      if (req.type === "test-provider") {
        cb?.({ ok: false, error: "Unauthorized" })
      } else {
        cb?.({ ok: true })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result } = renderHook(() => useProviderSettings())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    await expect(result.current.testProvider()).rejects.toThrow("Unauthorized")

    chromeMock.runtime.sendMessage.mockImplementationOnce(
      (msg: unknown, cb?: (res: unknown) => void) => {
        sentMessages.push(msg)
        cb?.({ ok: true })
        return undefined
      },
    )
    await act(async () => {
      await result.current.testProvider({ model: "gpt-4.1-mini" })
    })
    // Testing must not persist unsaved changes; saving stays manual.
    expect(result.current.saved.model).toBe("gpt-4o-mini")
    const stored = (await chromeMock.storage.local.get("provider-settings")) as {
      "provider-settings"?: { model?: string }
    }
    expect(stored["provider-settings"]?.model).toBe("gpt-4o-mini")

    await act(async () => {
      await result.current.acceptPrivacyConsent()
      await result.current.setShowTranslations(false)
      await result.current.setAutoTranslate(false)
      await result.current.setExtensionEnabled(false)
      await result.current.clearTranslationCache()
    })

    expect(result.current.saved.privacyConsent).toBe(true)
    expect(result.current.saved.showTranslations).toBe(false)
    expect(result.current.saved.autoTranslate).toBe(false)
    expect(result.current.saved.extensionEnabled).toBe(false)
    expect(sentMessages).toContainEqual({ type: "clear-translation-cache" })

    await act(async () => {
      const imported = await result.current.importSettings({
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        showTranslations: true,
        baseUrl: "https://new.example.com/v1",
        apiKey: "sk-new",
        model: "gpt-4o",
        privacyConsent: false,
      })
      expect(imported.privacyConsent).toBe(true)
      expect(imported.extensionEnabled).toBe(true)
    })
  })

  it("revokes stale optional host origins when saved baseUrl changes", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        baseUrl: "https://old.example.com/v1",
        apiKey: "sk-initial",
        model: "gpt-4o-mini",
      },
    })
    const getAll = vi.fn(async () => ({
      origins: [
        "https://app.slack.com/*",
        "https://old.example.com/*",
        "https://new.example.com/*",
      ],
    }))
    const remove = vi.fn(async () => true)
    Object.assign(chromeMock.permissions, { getAll, remove })
    chromeMock.runtime.sendMessage.mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: true })
        return undefined
      },
    )

    const { result } = renderHook(() => useProviderSettings())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    await act(async () => {
      await result.current.save({ baseUrl: "https://new.example.com/v1" })
    })

    expect(remove).toHaveBeenCalledWith({ origins: ["https://old.example.com/*"] })
  })
})
