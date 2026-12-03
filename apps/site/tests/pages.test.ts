import { afterEach, describe, expect, it, vi } from "vitest"

import { getPageHref, SITE_PAGES } from "../src/pages"

describe("site/pages", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("defines unique ids, paths, and file names for all site pages", () => {
    expect(SITE_PAGES.map((p) => p.id)).toEqual(["home", "about", "changelog", "privacy-policy"])
    expect(new Set(SITE_PAGES.map((p) => p.fileName)).size).toBe(SITE_PAGES.length)
    expect(new Set(SITE_PAGES.map((p) => p.path)).size).toBe(SITE_PAGES.length)
    for (const page of SITE_PAGES) {
      expect(page.title.length).toBeGreaterThan(0)
      expect(page.description.length).toBeGreaterThan(0)
    }
  })

  it("resolves page hrefs against BASE_URL", () => {
    vi.stubEnv("BASE_URL", "/Slacktor/")
    const home = SITE_PAGES.find((p) => p.id === "home")!
    const about = SITE_PAGES.find((p) => p.id === "about")!

    expect(getPageHref(home)).toBe("/Slacktor/")
    expect(getPageHref(about)).toBe("/Slacktor/about.html")
  })
})
