import { describe, expect, it } from "vitest"

import {
  DEFAULT_QUICK_TARGET_LANGUAGE,
  DEFAULT_SETTINGS_TARGET_LANGUAGE,
  getLanguageCode,
  Language,
  LANGUAGE_OPTIONS,
  PROVIDER_TEST_LANGUAGE,
  toLanguage,
} from "../../src/shared/languages"

describe("shared/languages", () => {
  it("exposes options for every supported language", () => {
    expect(LANGUAGE_OPTIONS).toEqual([
      { value: Language.Japanese, label: "Japanese" },
      { value: Language.English, label: "English" },
      { value: Language.Vietnamese, label: "Vietnamese" },
    ])
    expect(DEFAULT_SETTINGS_TARGET_LANGUAGE).toBe(Language.Vietnamese)
    expect(DEFAULT_QUICK_TARGET_LANGUAGE).toBe(Language.Japanese)
    expect(PROVIDER_TEST_LANGUAGE).toBe(Language.English)
  })

  it("normalizes language names case-insensitively and trims whitespace", () => {
    expect(toLanguage("Japanese")).toBe(Language.Japanese)
    expect(toLanguage("  english  ")).toBe(Language.English)
    expect(toLanguage("VIETNAMESE")).toBe(Language.Vietnamese)
    expect(toLanguage("French")).toBeUndefined()
    expect(toLanguage("")).toBeUndefined()
  })

  it("maps known languages to BCP 47 codes and returns undefined for unknown values", () => {
    expect(getLanguageCode("Japanese")).toBe("ja")
    expect(getLanguageCode("  english ")).toBe("en")
    expect(getLanguageCode("vietnamese")).toBe("vi")
    expect(getLanguageCode("Spanish")).toBeUndefined()
  })
})
