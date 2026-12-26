import { afterEach, describe, expect, it, vi } from "vitest"

import { getPageHref, SITE_PAGES, SITE_PAGES_BY_ID } from "../src/pages"

describe("site/pages", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("defines unique ids, paths, and file names aligned with SITE_PAGES_BY_ID", () => {
    expect(new Set(SITE_PAGES.map((p) => p.id)).size).toBe(SITE_PAGES.length)
    expect(new Set(SITE_PAGES.map((p) => p.fileName)).size).toBe(SITE_PAGES.length)
    expect(new Set(SITE_PAGES.map((p) => p.path)).size).toBe(SITE_PAGES.length)
    for (const page of SITE_PAGES) {
      expect(SITE_PAGES_BY_ID[page.id]).toBe(page)
    }
  })

  it("resolves root and subpage hrefs against BASE_URL", () => {
    vi.stubEnv("BASE_URL", "/Slacktor/")
    expect(getPageHref(SITE_PAGES_BY_ID.home)).toBe("/Slacktor/")
    expect(getPageHref(SITE_PAGES_BY_ID.about)).toBe("/Slacktor/about.html")
    expect(getPageHref(SITE_PAGES_BY_ID.changelog)).toBe("/Slacktor/changelog.html")

    vi.stubEnv("BASE_URL", "/")
    expect(getPageHref(SITE_PAGES_BY_ID.home)).toBe("/")
    expect(getPageHref(SITE_PAGES_BY_ID["privacy-policy"])).toBe("/privacy-policy.html")
  })
})
