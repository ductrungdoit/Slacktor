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

    // Also revokes temporary host origins granted during testProvider even when baseUrl stays unchanged or draft is reset
    getAll.mockResolvedValueOnce({
      origins: [
        "https://app.slack.com/*",
        "https://new.example.com/*",
        "https://tested-only.example.com/*",
      ],
    })
    await act(async () => {
      await result.current.save({ model: "gpt-4.1" })
    })
    expect(remove).toHaveBeenCalledWith({ origins: ["https://tested-only.example.com/*"] })

    getAll.mockResolvedValueOnce({
      origins: [
        "https://app.slack.com/*",
        "https://new.example.com/*",
        "https://discarded-test.example.com/*",
      ],
    })
    act(() => {
      result.current.resetDraft()
    })
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith({ origins: ["https://discarded-test.example.com/*"] }),
    )
  })

  it("does not clobber concurrent consent/app-flag changes during save and serializes mutations", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-initial",
        model: "gpt-4o-mini",
        autoTranslate: true,
        showTranslations: true,
        privacyConsent: false,
      },
    })
    chromeMock.runtime.sendMessage.mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: true })
        return undefined
      },
    )

    let resolvePermission!: (granted: boolean) => void
    chromeMock.permissions.request.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolvePermission = resolve
        }),
    )

    const { result } = renderHook(() => useProviderSettings())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    let savePromise!: Promise<unknown>
    act(() => {
      savePromise = result.current.save({
        baseUrl: "https://api.example.com/v1",
        model: "gpt-4.1",
        apiKey: "sk-updated",
        targetLanguage: "Japanese",
        customPrompt: "Updated prompt",
      })
    })

    await waitFor(() => expect(chromeMock.permissions.request).toHaveBeenCalledTimes(1))

    await act(async () => {
      await Promise.all([
        result.current.acceptPrivacyConsent(),
        result.current.setShowTranslations(false),
        result.current.setAutoTranslate(false),
        result.current.setExtensionEnabled(false),
      ])
    })

    await act(async () => {
      resolvePermission(true)
      await savePromise
    })

    expect(result.current.saved).toMatchObject({
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4.1",
      apiKey: "sk-updated",
      targetLanguage: "Japanese",
      customPrompt: "Updated prompt",
      privacyConsent: true,
      showTranslations: false,
      autoTranslate: false,
      extensionEnabled: false,
    })

    const stored = (await chromeMock.storage.local.get("provider-settings")) as {
      "provider-settings"?: Record<string, unknown>
    }
    expect(stored["provider-settings"]).toMatchObject({
      model: "gpt-4.1",
      privacyConsent: true,
      showTranslations: false,
      autoTranslate: false,
      extensionEnabled: false,
    })
  })

  it("handles mount storage failures, permission denial, cache-clear errors, and incomplete imports", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.get.mockRejectedValueOnce(new Error("Storage unavailable"))

    const { result: failedMount } = renderHook(() => useProviderSettings())
    await waitFor(() => expect(failedMount.current.loaded).toBe(true))
    expect(failedMount.current.saved).toEqual(DEFAULT_PROVIDER_SETTINGS)

    chromeMock.storage.local.__seed({
      "provider-settings": {
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-initial",
        model: "gpt-4o-mini",
        privacyConsent: true,
      },
    })

    const { result } = renderHook(() => useProviderSettings())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    chromeMock.permissions.request.mockResolvedValueOnce(false)
    await expect(result.current.save({ model: "gpt-4.1" })).rejects.toThrow(
      "Permission was not granted for this AI endpoint.",
    )
    expect(result.current.saved.model).toBe("gpt-4o-mini")

    chromeMock.permissions.request.mockResolvedValueOnce(false)
    await expect(result.current.testProvider({ model: "gpt-4.1" })).rejects.toThrow(
      "Permission was not granted for this AI endpoint.",
    )
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled()

    chromeMock.runtime.sendMessage.mockImplementationOnce(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: false })
        return undefined
      },
    )
    await expect(result.current.clearTranslationCache()).rejects.toThrow(
      "Could not clear the translation cache.",
    )

    chromeMock.runtime.sendMessage.mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: true })
        return undefined
      },
    )
    await act(async () => {
      const imported = await result.current.importSettings({
        ...DEFAULT_PROVIDER_SETTINGS,
        extensionEnabled: true,
        baseUrl: "https://incomplete.example.com/v1",
        apiKey: "",
        model: "gpt-4o",
        privacyConsent: false,
      })
      expect(imported.extensionEnabled).toBe(false)
      expect(imported.privacyConsent).toBe(true)
    })
  })
})
