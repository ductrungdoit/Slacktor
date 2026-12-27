import { DEFAULT_SETTINGS_TARGET_LANGUAGE } from "./languages"

export type ProviderSettings = {
  extensionEnabled: boolean
  baseUrl: string
  apiKey: string
  model: string
  targetLanguage: string
  customPrompt: string
  autoTranslate: boolean
  showTranslations: boolean
  privacyConsent: boolean
}

export const SETTINGS_KEY = "provider-settings"

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  extensionEnabled: false,
  baseUrl: "",
  apiKey: "",
  model: "",
  targetLanguage: DEFAULT_SETTINGS_TARGET_LANGUAGE,
  customPrompt: "",
  autoTranslate: true,
  showTranslations: true,
  privacyConsent: false,
}

export function hasConfiguredProvider(
  settings: Pick<ProviderSettings, "baseUrl" | "apiKey" | "model">,
): boolean {
  return Boolean(settings.baseUrl.trim() && settings.apiKey.trim() && settings.model.trim())
}

export async function getProviderSettings(): Promise<ProviderSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY)
  return { ...DEFAULT_PROVIDER_SETTINGS, ...stored[SETTINGS_KEY] }
}

export async function saveProviderSettings(settings: ProviderSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings })
}

export type BaseUrlValidationResult =
  | {
      ok: true
      url: URL
      normalizedBaseUrl: string
      endpoint: string
    }
  | {
      ok: false
      error: string
    }

export function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function validateProviderBaseUrl(rawUrl: string): BaseUrlValidationResult {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { ok: false, error: "Use an HTTPS endpoint, or HTTP on localhost only." }
  }
  if (hasControlCharacters(trimmed)) {
    return { ok: false, error: "AI endpoint URL contains invalid control characters." }
  }
  if (trimmed.includes("?") || trimmed.includes("#")) {
    return { ok: false, error: "AI endpoint URL must not include query parameters or fragments." }
  }

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, error: "Use an HTTPS endpoint, or HTTP on localhost only." }
  }

  if (url.username || url.password) {
    return { ok: false, error: "AI endpoint URL must not include credentials." }
  }
  if (url.search || url.hash) {
    return { ok: false, error: "AI endpoint URL must not include query parameters or fragments." }
  }

  const hostname = url.hostname.toLowerCase()
  const normalizedHostname = hostname.replace(/\.+$/, "")
  const isLocalHttp =
    url.protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1")
  if (url.protocol !== "https:" && !isLocalHttp) {
    return { ok: false, error: "Use an HTTPS endpoint, or HTTP on localhost only." }
  }
  if (normalizedHostname === "app.slack.com") {
    return { ok: false, error: "AI endpoint URL cannot target app.slack.com." }
  }

  const normalizedBaseUrl = url.toString().replace(/\/+$/, "")
  const endpoint = normalizedBaseUrl.endsWith("/chat/completions")
    ? normalizedBaseUrl
    : `${normalizedBaseUrl}/chat/completions`

  return { ok: true, url, normalizedBaseUrl, endpoint }
}
