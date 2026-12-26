import { afterEach, describe, expect, it, vi } from "vitest"

describe("shared/links", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("uses local dev site URLs when import.meta.env.DEV is true", async () => {
    vi.resetModules()
    vi.stubEnv("DEV", true)
    vi.stubGlobal("__SLACKTOR_LOCAL_SITE__", false)
    const links = await import("../../src/shared/links")

    expect(links.SITE_URL).toBe("http://localhost:5173/Slacktor/")
    expect(links.ABOUT_URL).toBe("http://localhost:5173/Slacktor/about.html")
    expect(links.CHANGELOG_URL).toBe("http://localhost:5173/Slacktor/changelog.html")
    expect(links.PRIVACY_POLICY_URL).toBe("http://localhost:5173/Slacktor/privacy-policy.html")
  })

  it("uses chrome.runtime.getURL when DEV is false and __SLACKTOR_LOCAL_SITE__ is true", async () => {
    vi.resetModules()
    vi.stubEnv("DEV", false)
    vi.stubGlobal("__SLACKTOR_LOCAL_SITE__", true)
    const links = await import("../../src/shared/links")

    expect(links.SITE_URL).toBe("chrome-extension://test-extension-id/site/index.html")
    expect(links.ABOUT_URL).toBe("chrome-extension://test-extension-id/site/about.html")
    expect(links.CHANGELOG_URL).toBe("chrome-extension://test-extension-id/site/changelog.html")
    expect(links.PRIVACY_POLICY_URL).toBe(
      "chrome-extension://test-extension-id/site/privacy-policy.html",
    )
  })

  it("falls back to public GitHub Pages URLs when DEV is false and local site is absent", async () => {
    vi.resetModules()
    vi.stubEnv("DEV", false)
    vi.stubGlobal("__SLACKTOR_LOCAL_SITE__", false)
    const links = await import("../../src/shared/links")

    expect(links.SITE_URL).toBe("https://ductrungdoit.github.io/Slacktor/")
    expect(links.ABOUT_URL).toBe("https://ductrungdoit.github.io/Slacktor/about.html")
    expect(links.CHANGELOG_URL).toBe("https://ductrungdoit.github.io/Slacktor/changelog.html")
    expect(links.PRIVACY_POLICY_URL).toBe(
      "https://ductrungdoit.github.io/Slacktor/privacy-policy.html",
    )
  })
})
