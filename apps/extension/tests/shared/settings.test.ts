import { getChromeMock } from "@test/chrome-mock"
import { describe, expect, it } from "vitest"

import {
  DEFAULT_PROVIDER_SETTINGS,
  getProviderSettings,
  hasControlCharacters,
  saveProviderSettings,
  validateProviderBaseUrl,
} from "../../src/shared/settings"

describe("shared/settings", () => {
  it("returns default settings when nothing is stored", async () => {
    const settings = await getProviderSettings()
    expect(settings).toEqual(DEFAULT_PROVIDER_SETTINGS)
  })

  it("merges partial stored settings with defaults", async () => {
    getChromeMock().storage.local.__seed({
      "provider-settings": {
        baseUrl: "https://api.example.com/v1",
        model: "gpt-4o-mini",
        privacyConsent: true,
      },
    })

    const settings = await getProviderSettings()
    expect(settings).toEqual({
      ...DEFAULT_PROVIDER_SETTINGS,
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o-mini",
      privacyConsent: true,
    })
  })

  it("persists settings to chrome.storage.local", async () => {
    const updated = {
      ...DEFAULT_PROVIDER_SETTINGS,
      extensionEnabled: true,
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test-1234",
      model: "gpt-4o-mini",
      privacyConsent: true,
    }
    await saveProviderSettings(updated)

    expect(getChromeMock().storage.local.__getData()["provider-settings"]).toEqual(updated)
    await expect(getProviderSettings()).resolves.toEqual(updated)
  })

  it("validates provider base URLs and rejects insecure protocols, credentials, query, hash, and slack origin", () => {
    expect(validateProviderBaseUrl("https://api.example.com/v1/")).toMatchObject({
      ok: true,
      normalizedBaseUrl: "https://api.example.com/v1",
      endpoint: "https://api.example.com/v1/chat/completions",
    })
    expect(validateProviderBaseUrl("http://localhost:11434/v1")).toMatchObject({
      ok: true,
      normalizedBaseUrl: "http://localhost:11434/v1",
      endpoint: "http://localhost:11434/v1/chat/completions",
    })
    expect(validateProviderBaseUrl("http://127.0.0.1:8080/v1/chat/completions")).toMatchObject({
      ok: true,
      normalizedBaseUrl: "http://127.0.0.1:8080/v1/chat/completions",
      endpoint: "http://127.0.0.1:8080/v1/chat/completions",
    })

    expect(validateProviderBaseUrl("")).toMatchObject({ ok: false })
    expect(validateProviderBaseUrl("http://api.example.com/v1")).toMatchObject({ ok: false })
    expect(validateProviderBaseUrl("ftp://api.example.com/v1")).toMatchObject({ ok: false })
    expect(validateProviderBaseUrl("https://user:pass@api.example.com/v1")).toMatchObject({
      ok: false,
    })
    expect(validateProviderBaseUrl("https://api.example.com/v1?token=1")).toMatchObject({
      ok: false,
    })
    expect(validateProviderBaseUrl("https://api.example.com/v1#frag")).toMatchObject({
      ok: false,
    })
    expect(validateProviderBaseUrl("https://app.slack.com/api")).toMatchObject({
      ok: false,
    })
    expect(validateProviderBaseUrl("https://app.slack.com./api")).toMatchObject({
      ok: false,
    })
    expect(validateProviderBaseUrl("http://localhost.:11434/v1")).toMatchObject({
      ok: false,
    })
    expect(validateProviderBaseUrl("https://api.example.com/\nv1")).toMatchObject({
      ok: false,
      error: "AI endpoint URL contains invalid control characters.",
    })
  })

  it("detects ASCII control characters accurately", () => {
    expect(hasControlCharacters("sk-valid_key-123")).toBe(false)
    expect(hasControlCharacters("gpt-4o-mini")).toBe(false)
    expect(hasControlCharacters("sk-key\nnext")).toBe(true)
    expect(hasControlCharacters("sk-key\rnext")).toBe(true)
    expect(hasControlCharacters("sk-key\tnext")).toBe(true)
    expect(hasControlCharacters("sk-key\u0000next")).toBe(true)
    expect(hasControlCharacters("sk-key\u001fnext")).toBe(true)
    expect(hasControlCharacters("sk-key\u007fnext")).toBe(true)
  })
})
