import { readFileSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  buildSlacktorThemeCss,
  SLACKTOR_COLORS,
  SLACKTOR_PALETTES,
  SLACKTOR_THEME_ATTRIBUTE,
} from "../../src/shared/theme"

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "")
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function relativeLuminance(rgb: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2])
}

function contrastRatio(fgHex: string, bgHex: string, opacity = 1): number {
  const fgRaw = hexToRgb(fgHex)
  const bg = hexToRgb(bgHex)
  const fg: [number, number, number] = [
    fgRaw[0] * opacity + bg[0] * (1 - opacity),
    fgRaw[1] * opacity + bg[1] * (1 - opacity),
    fgRaw[2] * opacity + bg[2] * (1 - opacity),
  ]
  const l1 = Math.max(relativeLuminance(fg), relativeLuminance(bg))
  const l2 = Math.min(relativeLuminance(fg), relativeLuminance(bg))
  return (l1 + 0.05) / (l2 + 0.05)
}

describe("shared/theme", () => {
  it("keeps identical token keys across light and dark palettes", () => {
    expect(Object.keys(SLACKTOR_PALETTES.light).sort()).toEqual(
      Object.keys(SLACKTOR_PALETTES.dark).sort(),
    )
    expect(SLACKTOR_THEME_ATTRIBUTE).toBe("data-slacktor-theme")
  })

  it("generates CSS custom property var() references with light fallback", () => {
    expect(SLACKTOR_COLORS.primary).toBe(
      `var(--slacktor-primary, ${SLACKTOR_PALETTES.light.primary})`,
    )
    expect(SLACKTOR_COLORS.mutedForeground).toBe(
      `var(--slacktor-muted-foreground, ${SLACKTOR_PALETTES.light.mutedForeground})`,
    )
    expect(SLACKTOR_COLORS.tooltipBackground).toBe(
      `var(--slacktor-tooltip-background, ${SLACKTOR_PALETTES.light.tooltipBackground})`,
    )
  })

  it("builds CSS rules for both light root and dark attribute selector", () => {
    const css = buildSlacktorThemeCss()
    expect(css).toContain(`:root {`)
    expect(css).toContain(`--slacktor-primary: ${SLACKTOR_PALETTES.light.primary};`)
    expect(css).toContain(`:root[${SLACKTOR_THEME_ATTRIBUTE}="dark"] {`)
    expect(css).toContain(`--slacktor-primary: ${SLACKTOR_PALETTES.dark.primary};`)
  })

  it("meets WCAG AA 4.5:1 contrast for warning, muted, and 0.75-opacity foreground status tokens and stays synced with packages/ui/src/theme.css", () => {
    const { light, dark } = SLACKTOR_PALETTES

    expect(contrastRatio(light.warning, light.muted)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(light.warning, "#FFFFFF")).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio("#FFFFFF", light.warning)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(dark.warning, dark.muted)).toBeGreaterThanOrEqual(4.5)

    expect(contrastRatio(light.foreground, "#FFFFFF", 0.75)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(dark.foreground, "#1A1D21", 0.75)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(light.mutedForeground, light.muted)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(dark.mutedForeground, dark.muted)).toBeGreaterThanOrEqual(4.5)

    const sharedThemeCss = readFileSync(
      path.resolve(import.meta.dirname, "../../../../packages/ui/src/theme.css"),
      "utf8",
    )
    const extensionThemeCss = readFileSync(
      path.resolve(import.meta.dirname, "../../src/shared/theme.css"),
      "utf8",
    )
    for (const css of [sharedThemeCss, extensionThemeCss]) {
      expect(css.toLowerCase()).toContain(`--warning: ${light.warning.toLowerCase()};`)
      expect(css.toLowerCase()).toContain(`--warning: ${dark.warning.toLowerCase()};`)
    }
  })
})
