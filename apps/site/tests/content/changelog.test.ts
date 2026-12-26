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
})
