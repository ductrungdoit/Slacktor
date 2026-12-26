import { describe, expect, it } from "vitest"

import { findPageByPath, renderDocument, SITE_PAGES } from "../src/entry-server"

describe("site/entry-server", () => {
  it("finds pages by path including /index.html alias and returns undefined for unknown paths", () => {
    expect(findPageByPath("/")?.id).toBe("home")
    expect(findPageByPath("/index.html")?.id).toBe("home")
    expect(findPageByPath("/about.html")?.id).toBe("about")
    expect(findPageByPath("/changelog.html")?.id).toBe("changelog")
    expect(findPageByPath("/privacy-policy.html")?.id).toBe("privacy-policy")
    expect(findPageByPath("/missing.html")).toBeUndefined()
  })

  it("renders complete HTML documents with SEO metadata and static body markup for every page", () => {
    const template =
      "<!doctype html><html><head><!--site-head--></head><body><!--site-body--></body></html>"

    for (const page of SITE_PAGES) {
      const html = renderDocument(template, page.id)
      expect(html).toContain(`<title>${page.title}</title>`)
      expect(html).toContain('<meta property="og:site_name" content="Slacktor" />')
      expect(html).toContain("https://ductrungdoit.github.io/Slacktor/")
      expect(html).not.toContain("<!--site-head-->")
      expect(html).not.toContain("<!--site-body-->")
      expect(html).toContain("<main")
    }
  })

  it("throws when rendering an unknown page id", () => {
    expect(() => renderDocument("<!--site-head--><!--site-body-->", "unknown" as never)).toThrow(
      "Unknown site page: unknown",
    )
  })
})
