import { describe, expect, it } from "vitest"

import {
  ABOUT_URL,
  CHANGELOG_URL,
  CONTACT_EMAIL,
  ISSUES_URL,
  PRIVACY_POLICY_URL,
  RELEASES_URL,
  REPOSITORY_URL,
  SITE_URL,
} from "../src/links"

describe("ui/links", () => {
  it("exposes valid, stable public URLs and contact email", () => {
    expect(REPOSITORY_URL).toBe("https://github.com/ductrungdoit/Slacktor")
    expect(ISSUES_URL).toBe("https://github.com/ductrungdoit/Slacktor/issues")
    expect(RELEASES_URL).toBe("https://github.com/ductrungdoit/Slacktor/releases")
    expect(SITE_URL).toBe("https://ductrungdoit.github.io/Slacktor/")
    expect(ABOUT_URL).toBe("https://ductrungdoit.github.io/Slacktor/about.html")
    expect(CHANGELOG_URL).toBe("https://ductrungdoit.github.io/Slacktor/changelog.html")
    expect(PRIVACY_POLICY_URL).toBe("https://ductrungdoit.github.io/Slacktor/privacy-policy.html")
    expect(CONTACT_EMAIL).toBe("ductrung.do.it@gmail.com")
  })
})
