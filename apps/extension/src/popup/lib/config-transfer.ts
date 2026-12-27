import { resolveQuickLanguages, toLanguage } from "../../shared/languages"
import {
  hasControlCharacters,
  type ProviderSettings,
  validateProviderBaseUrl,
} from "../../shared/settings"
import { APP_VERSION, CONFIG_SCHEMA_RESET_VERSION, isVersionAtLeast } from "../../shared/version"

const MAX_IMPORT_JSON_CHARS = 65_536
const MAX_BASE_URL_CHARS = 2048
const MAX_MODEL_CHARS = 256
const MAX_API_KEY_CHARS = 512
const MAX_CUSTOM_PROMPT_CHARS = 2000

export type QuickTranslatorLanguages = {
  targetLanguage: string
  backTranslationLanguage: string
}

export type ExportedConfig = {
  version: string
  providerSettings: ProviderSettings
  quickTranslator: QuickTranslatorLanguages
}

export type BuildConfigExportOptions = {
  includeApiKey?: boolean
}

export function buildConfigExport(
  providerSettings: ProviderSettings,
  quickTranslator: QuickTranslatorLanguages,
  options: BuildConfigExportOptions = {},
): string {
  const includeApiKey = options.includeApiKey ?? true
  const exportedProviderSettings: ProviderSettings = includeApiKey
    ? providerSettings
    : { ...providerSettings, apiKey: "" }
  const config: ExportedConfig = {
    version: APP_VERSION,
    providerSettings: exportedProviderSettings,
    quickTranslator,
  }
  return JSON.stringify(config, null, 2)
}

export function parseImportedConfig(text: string): ExportedConfig {
  if (text.length > MAX_IMPORT_JSON_CHARS) {
    throw new Error("Configuration file is too large.")
  }

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error("The selected content is not valid JSON.")
  }
  if (
    !isRecord(value) ||
    !hasCompatibleConfigVersion(value) ||
    !isProviderSettings(value.providerSettings) ||
    !isRecord(value.quickTranslator)
  ) {
    throw new Error("This is not a valid Slacktor configuration file.")
  }
  const rawSettings = value.providerSettings
  const rawBaseUrl = rawSettings.baseUrl.trim()
  if (rawBaseUrl.length > MAX_BASE_URL_CHARS) {
    throw new Error("AI endpoint URL in configuration is too long.")
  }
  let baseUrl = rawBaseUrl
  if (rawBaseUrl) {
    const validation = validateProviderBaseUrl(rawBaseUrl)
    if (!validation.ok) {
      throw new Error(validation.error)
    }
    baseUrl = validation.normalizedBaseUrl
  }
  const apiKey = rawSettings.apiKey.trim()
  if (apiKey.length > MAX_API_KEY_CHARS) {
    throw new Error("API key in configuration is too long.")
  }
  if (hasControlCharacters(apiKey)) {
    throw new Error("API key contains invalid control characters.")
  }
  const model = rawSettings.model.trim()
  if (model.length > MAX_MODEL_CHARS) {
    throw new Error("Model name in configuration is too long.")
  }
  if (hasControlCharacters(model)) {
    throw new Error("Model name contains invalid control characters.")
  }
  const providerTargetLanguage = toLanguage(rawSettings.targetLanguage)
  if (!providerTargetLanguage) {
    throw new Error("Target language in the configuration file is not supported.")
  }
  const customPrompt = rawSettings.customPrompt.trim()
  if (customPrompt.length > MAX_CUSTOM_PROMPT_CHARS) {
    throw new Error("Custom translation instructions cannot exceed 2,000 characters.")
  }
  const quickTargetLanguage =
    typeof value.quickTranslator.targetLanguage === "string"
      ? toLanguage(value.quickTranslator.targetLanguage)
      : undefined
  const rawBackLanguage = value.quickTranslator.backTranslationLanguage
  const quickBackTranslationLanguage =
    rawBackLanguage === undefined
      ? toLanguage(
          resolveQuickLanguages({
            storedTarget: quickTargetLanguage,
            fallbackBack: providerTargetLanguage,
          }).backTranslationLanguage,
        )
      : typeof rawBackLanguage === "string"
        ? toLanguage(rawBackLanguage)
        : undefined
  if (!quickTargetLanguage || !quickBackTranslationLanguage) {
    throw new Error("Quick Translator language is invalid.")
  }
  if (quickTargetLanguage === quickBackTranslationLanguage) {
    throw new Error("Choose different languages for Translate to and Then translate back to.")
  }
  const hasConnection = Boolean(baseUrl && apiKey && model)
  return {
    version: typeof value.version === "string" ? value.version.trim() || APP_VERSION : APP_VERSION,
    providerSettings: {
      extensionEnabled: hasConnection ? rawSettings.extensionEnabled : false,
      baseUrl,
      apiKey,
      model,
      targetLanguage: providerTargetLanguage,
      customPrompt,
      autoTranslate: rawSettings.autoTranslate,
      showTranslations: rawSettings.showTranslations,
      privacyConsent: false,
    },
    quickTranslator: {
      targetLanguage: quickTargetLanguage,
      backTranslationLanguage: quickBackTranslationLanguage,
    },
  }
}

function hasCompatibleConfigVersion(value: Record<string, unknown>): boolean {
  if (typeof value.version === "string" && value.version.trim()) {
    return isVersionAtLeast(value.version.trim(), CONFIG_SCHEMA_RESET_VERSION)
  }
  return CONFIG_SCHEMA_RESET_VERSION === "0.2.0" && value.schemaVersion === 1
}

function isProviderSettings(value: unknown): value is ProviderSettings {
  if (!isRecord(value)) return false
  return (
    typeof value.extensionEnabled === "boolean" &&
    typeof value.baseUrl === "string" &&
    typeof value.apiKey === "string" &&
    typeof value.model === "string" &&
    typeof value.targetLanguage === "string" &&
    typeof value.customPrompt === "string" &&
    typeof value.autoTranslate === "boolean" &&
    typeof value.showTranslations === "boolean" &&
    (value.privacyConsent === undefined || typeof value.privacyConsent === "boolean")
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
