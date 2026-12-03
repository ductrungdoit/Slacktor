import { describe, expect, it } from "vitest"

import { buildConfigExport, parseImportedConfig } from "../../../src/popup/lib/config-transfer"
import { DEFAULT_PROVIDER_SETTINGS, type ProviderSettings } from "../../../src/shared/settings"
import { APP_VERSION } from "../../../src/shared/version"

function validProviderSettings(overrides: Partial<ProviderSettings> = {}): ProviderSettings {
  return {
    ...DEFAULT_PROVIDER_SETTINGS,
    extensionEnabled: true,
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test-1234",
    model: "gpt-4o-mini",
    targetLanguage: "Vietnamese",
    customPrompt: "Keep acronyms",
    privacyConsent: true,
    ...overrides,
  }
}

describe("popup/lib/config-transfer", () => {
  it("exports and parses valid configuration, trims fields, resets privacyConsent, and allows omitting apiKey", () => {
    const omittedRaw = buildConfigExport(
      validProviderSettings(),
      { targetLanguage: "Japanese" },
      { includeApiKey: false },
    )
    const omittedParsed = parseImportedConfig(omittedRaw)
    expect(omittedParsed.providerSettings.apiKey).toBe("")
    expect(omittedParsed.providerSettings.extensionEnabled).toBe(false)

    const includedRaw = buildConfigExport(
      validProviderSettings({
        baseUrl: "  https://api.example.com/v1  ",
        apiKey: "  sk-test-1234  ",
        model: "  gpt-4o-mini  ",
        targetLanguage: "  vietnamese  ",
        customPrompt: "  Keep acronyms  ",
      }),
      { targetLanguage: "  japanese " },
    )

    const parsed = parseImportedConfig(includedRaw)
    expect(parsed.version).toBe(APP_VERSION)
    expect(parsed.providerSettings).toEqual({
      extensionEnabled: true,
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test-1234",
      model: "gpt-4o-mini",
      targetLanguage: "Vietnamese",
      customPrompt: "Keep acronyms",
      autoTranslate: true,
      showTranslations: true,
      privacyConsent: false,
    })
    expect(parsed.quickTranslator).toEqual({ targetLanguage: "Japanese" })
  })

  it("supports legacy schemaVersion: 1 and forces extensionEnabled false when connection is incomplete", () => {
    const legacy = JSON.stringify({
      schemaVersion: 1,
      providerSettings: validProviderSettings({
        extensionEnabled: true,
        apiKey: "",
        baseUrl: "http://localhost:11434/v1",
      }),
      quickTranslator: { targetLanguage: "English" },
    })

    const parsed = parseImportedConfig(legacy)
    expect(parsed.version).toBe(APP_VERSION)
    expect(parsed.providerSettings.extensionEnabled).toBe(false)
    expect(parsed.providerSettings.baseUrl).toBe("http://localhost:11434/v1")
  })

  it("rejects malformed JSON, incompatible versions, invalid URLs, unsupported languages, and oversized prompts", () => {
    expect(() => parseImportedConfig("{bad json")).toThrow(
      "The selected content is not valid JSON.",
    )
    expect(() =>
      parseImportedConfig(
        JSON.stringify({
          version: "0.1.0",
          providerSettings: validProviderSettings(),
          quickTranslator: { targetLanguage: "Japanese" },
        }),
      ),
    ).toThrow("This is not a valid Slacktor configuration file.")

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings({ baseUrl: "http://example.com/v1" }), {
          targetLanguage: "Japanese",
        }),
      ),
    ).toThrow("Use an HTTPS endpoint, or HTTP on localhost only.")

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings({ targetLanguage: "Klingon" }), {
          targetLanguage: "Japanese",
        }),
      ),
    ).toThrow("Target language in the configuration file is not supported.")

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings({ customPrompt: "a".repeat(2001) }), {
          targetLanguage: "Japanese",
        }),
      ),
    ).toThrow("Custom translation instructions cannot exceed 2,000 characters.")

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings(), {
          targetLanguage: "Elvish",
        }),
      ),
    ).toThrow("Quick Translator language is invalid.")

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings({ baseUrl: "https://user:pass@example.com/v1" }), {
          targetLanguage: "Japanese",
        }),
      ),
    ).toThrow("AI endpoint URL must not include credentials.")

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings({ baseUrl: "https://example.com/v1?x=1" }), {
          targetLanguage: "Japanese",
        }),
      ),
    ).toThrow("AI endpoint URL must not include query parameters or fragments.")

    expect(() => parseImportedConfig("x".repeat(70_000))).toThrow(
      "Configuration file is too large.",
    )

    expect(() =>
      parseImportedConfig(
        buildConfigExport(validProviderSettings({ model: "m".repeat(300) }), {
          targetLanguage: "Japanese",
        }),
      ),
    ).toThrow("Model name in configuration is too long.")
  })
})
