import { describe, expect, it } from "vitest"

import { lucideIcon } from "../../src/content/lucide-icons"

describe("content/lucide-icons", () => {
  it("renders decorative stroke SVG by default", () => {
    const svg = lucideIcon("Copy")
    expect(svg).toContain('viewBox="0 0 24 24"')
    expect(svg).toContain('fill="none" stroke="currentColor"')
    expect(svg).toContain('aria-hidden="true"')
    expect(svg).not.toContain('role="status"')
  })

  it("supports filled icons, accessible labels, classes, and inline styles", () => {
    const filled = lucideIcon("Play", { filled: true, className: "play-icon", style: "width:14px" })
    expect(filled).toContain('fill="currentColor"')
    expect(filled).toContain('class="play-icon"')
    expect(filled).toContain('style="width:14px"')

    const spinner = lucideIcon("LoaderCircle", { accessibleLabel: "Translating" })
    expect(spinner).toContain('aria-label="Translating" role="status"')
    expect(spinner).not.toContain('aria-hidden="true"')

    const escaped = lucideIcon("Copy", {
      accessibleLabel: 'Load "fast" & <safe>',
      className: 'a"b',
    })
    expect(escaped).toContain('aria-label="Load &quot;fast&quot; &amp; &lt;safe&gt;"')
    expect(escaped).toContain('class="a&quot;b"')
  })
})
