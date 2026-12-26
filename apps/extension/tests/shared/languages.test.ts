import { describe, expect, it } from "vitest"

import { getLanguageCode, Language, LANGUAGE_OPTIONS, toLanguage } from "../../src/shared/languages"

describe("shared/languages", () => {
  it("provides a unique option and BCP 47 code for every supported Language", () => {
    const languages = Object.values(Language)
    expect(LANGUAGE_OPTIONS.map((option) => option.value)).toEqual(languages)
    expect(new Set(LANGUAGE_OPTIONS.map((option) => option.value)).size).toBe(languages.length)
    for (const lang of languages) {
      expect(getLanguageCode(lang)).toMatch(/^[a-z]{2}(-[A-Z]{2})?$/)
      expect(toLanguage(lang)).toBe(lang)
    }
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
