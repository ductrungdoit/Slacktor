import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const stylesCss = readFileSync(path.resolve(currentDir, "../src/styles.css"), "utf8")

describe("site/styles", () => {
  it("pins html body font-family and font-size outside CSS layers", () => {
    const baseLayerStart = stylesCss.indexOf("@layer base {")
    const componentsLayerStart = stylesCss.indexOf("@layer components {")
    const htmlBodyStart = stylesCss.indexOf("html body {")

    expect(baseLayerStart).toBeGreaterThanOrEqual(0)
    expect(componentsLayerStart).toBeGreaterThan(baseLayerStart)
    expect(htmlBodyStart).toBeGreaterThan(baseLayerStart)
    expect(htmlBodyStart).toBeLessThan(componentsLayerStart)

    const betweenLayers = stylesCss.slice(htmlBodyStart, componentsLayerStart)
    expect(betweenLayers).toMatch(/font-family:\s*var\(--font-sans\)/)
    expect(betweenLayers).toMatch(/font-size:\s*1rem/)
  })

  it("explicitly sets 1rem font-size on .prose-slacktor", () => {
    const proseMatch = stylesCss.match(/\.prose-slacktor\s*\{([^}]*)\}/)
    expect(proseMatch).not.toBeNull()
    expect(proseMatch?.[1]).toMatch(/font-size:\s*1rem/)
  })
})
