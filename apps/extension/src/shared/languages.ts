/**
 * Languages offered by the Settings and Quick Translator selects. Values are the
 * full language names sent to the AI provider. Stored settings keep the name as a
 * plain string, so values saved or imported earlier stay valid.
 */
export enum Language {
  Japanese = "Japanese",
  English = "English",
  Vietnamese = "Vietnamese",
}

export type LanguageOption = { value: Language; label: string }

export const LANGUAGE_OPTIONS: LanguageOption[] = Object.values(Language).map((language) => ({
  value: language,
  label: language,
}))

/** BCP 47 codes, used for the HTML `lang` attribute (glyph variants, hyphenation, screen readers). */
const LANGUAGE_CODES: Record<Language, string> = {
  [Language.Japanese]: "ja",
  [Language.English]: "en",
  [Language.Vietnamese]: "vi",
}

export const DEFAULT_SETTINGS_TARGET_LANGUAGE = Language.Vietnamese
export const DEFAULT_QUICK_TARGET_LANGUAGE = Language.Japanese
export const DEFAULT_QUICK_BACK_TRANSLATION_LANGUAGE = Language.Vietnamese
/** Target language of the connection test request. It does not depend on the user's languages. */
export const PROVIDER_TEST_LANGUAGE = Language.English

export function toLanguage(name: string): Language | undefined {
  const normalized = name.trim().toLowerCase()
  return Object.values(Language).find((language) => language.toLowerCase() === normalized)
}

/** Returns the language code for a stored language name, or undefined for an unknown name. */
export function getLanguageCode(name: string): string | undefined {
  const language = toLanguage(name)
  return language ? LANGUAGE_CODES[language] : undefined
}

function getDistinctFallbackLanguage(otherLanguage: string): Language {
  const normalizedOther = otherLanguage.trim().toLowerCase()
  if (normalizedOther !== Language.English.toLowerCase()) return Language.English
  return DEFAULT_QUICK_BACK_TRANSLATION_LANGUAGE
}

/**
 * Resolves Quick Translator / Composer language defaults without creating a
 * same-language conflict when the user's Settings targetLanguage matches the
 * default Quick targetLanguage (e.g., both Japanese).
 */
export function resolveQuickLanguages(options: {
  storedTarget?: unknown
  storedBack?: unknown
  fallbackBack?: unknown
}): { targetLanguage: string; backTranslationLanguage: string } {
  const explicitTarget =
    typeof options.storedTarget === "string" && options.storedTarget.trim()
      ? options.storedTarget.trim()
      : undefined
  const explicitBack =
    typeof options.storedBack === "string" && options.storedBack.trim()
      ? options.storedBack.trim()
      : undefined
  const fallbackBack =
    typeof options.fallbackBack === "string" && options.fallbackBack.trim()
      ? options.fallbackBack.trim()
      : DEFAULT_QUICK_BACK_TRANSLATION_LANGUAGE

  let targetLanguage = explicitTarget ?? DEFAULT_QUICK_TARGET_LANGUAGE
  let backTranslationLanguage = explicitBack ?? fallbackBack

  if (targetLanguage.toLowerCase() === backTranslationLanguage.toLowerCase()) {
    if (!explicitTarget) {
      targetLanguage = getDistinctFallbackLanguage(backTranslationLanguage)
    } else if (!explicitBack) {
      backTranslationLanguage = getDistinctFallbackLanguage(targetLanguage)
    }
  }

  return { targetLanguage, backTranslationLanguage }
}
