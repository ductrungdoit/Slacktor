import { describe, expect, it } from "vitest"

import {
  buildSlacktorThemeCss,
  SLACKTOR_COLORS,
  SLACKTOR_PALETTES,
  SLACKTOR_THEME_ATTRIBUTE,
} from "../../src/shared/theme"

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
})
