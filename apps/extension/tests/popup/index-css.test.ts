import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const popupCss = readFileSync(path.resolve(currentDir, "../../src/popup/index.css"), "utf8")

describe("popup/index.css", () => {
  it("pins html body font-family and font-size outside @layer base", () => {
    const baseLayerStart = popupCss.indexOf("@layer base {")
    expect(baseLayerStart).toBeGreaterThanOrEqual(0)

    let depth = 0
    let baseLayerEnd = -1
    for (let i = popupCss.indexOf("{", baseLayerStart); i < popupCss.length; i += 1) {
      if (popupCss[i] === "{") depth += 1
      else if (popupCss[i] === "}") {
        depth -= 1
        if (depth === 0) {
          baseLayerEnd = i
          break
        }
      }
    }
    expect(baseLayerEnd).toBeGreaterThan(baseLayerStart)

    const htmlBodyStart = popupCss.indexOf("html body {")
    expect(htmlBodyStart).toBeGreaterThan(baseLayerEnd)

    const htmlBodyEnd = popupCss.indexOf("}", htmlBodyStart)
    const htmlBodyBlock = popupCss.slice(htmlBodyStart, htmlBodyEnd)
    expect(htmlBodyBlock).toMatch(/font-family:\s*var\(--font-sans\)/)
    expect(htmlBodyBlock).toMatch(/font-size:\s*1rem/)
  })
})
