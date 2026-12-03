import { describe, expect, it } from "vitest"

import { CHANGELOG } from "../../src/content/changelog"

function parseSemver(version: string): [number, number, number] {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10))
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
}

describe("site/content/changelog", () => {
  it("lists unique semver releases in strictly descending order with non-empty sections", () => {
    expect(CHANGELOG.length).toBeGreaterThan(0)
    const seenVersions = new Set<string>()

    for (let i = 0; i < CHANGELOG.length; i += 1) {
      const release = CHANGELOG[i]!
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(seenVersions.has(release.version)).toBe(false)
      seenVersions.add(release.version)

      expect(release.summary.trim().length).toBeGreaterThan(0)
      expect(release.sections.length).toBeGreaterThan(0)
      for (const section of release.sections) {
        expect(section.title.trim().length).toBeGreaterThan(0)
        expect(section.items.length).toBeGreaterThan(0)
      }

      if (i > 0) {
        const [prevMaj, prevMin, prevPat] = parseSemver(CHANGELOG[i - 1]!.version)
        const [currMaj, currMin, currPat] = parseSemver(release.version)
        const isDescending =
          prevMaj > currMaj ||
          (prevMaj === currMaj && prevMin > currMin) ||
          (prevMaj === currMaj && prevMin === currMin && prevPat > currPat)
        expect(isDescending).toBe(true)
      }
    }
  })

  it("accurately describes 0.2.1 provider saving and diagnostic log behavior", () => {
    const release = CHANGELOG.find((r) => r.version === "0.2.1")
    expect(release).toBeDefined()
    const improved = release?.sections.find((s) => s.title === "Improved")?.items ?? []
    expect(improved.some((item) => /Saving a provider/.test(item))).toBe(true)
    expect(improved.some((item) => /Saving or testing a provider/.test(item))).toBe(false)
    expect(improved.some((item) => /without raw provider response bodies/.test(item))).toBe(true)
  })
})
