import { describe, expect, it } from "vitest"

import {
  APP_VERSION,
  CONFIG_SCHEMA_RESET_VERSION,
  CONTEXT_STORE_RESET_VERSION,
  isVersionAtLeast,
  THREAD_SUMMARY_RESET_VERSION,
  TRANSLATION_CACHE_RESET_VERSION,
} from "../../src/shared/version"

describe("shared/version", () => {
  it("keeps all reset milestone versions as valid semver at or below APP_VERSION", () => {
    const resetVersions = [
      TRANSLATION_CACHE_RESET_VERSION,
      CONTEXT_STORE_RESET_VERSION,
      THREAD_SUMMARY_RESET_VERSION,
      CONFIG_SCHEMA_RESET_VERSION,
    ]
    for (const version of resetVersions) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(isVersionAtLeast(APP_VERSION, version)).toBe(true)
    }
  })

  it("compares semantic versions accurately with isVersionAtLeast", () => {
    expect(isVersionAtLeast("0.2.1", "0.2.0")).toBe(true)
    expect(isVersionAtLeast("0.2.0", "0.2.0")).toBe(true)
    expect(isVersionAtLeast("1.0.0", "0.9.9")).toBe(true)
    expect(isVersionAtLeast("0.3.0", "0.2.9")).toBe(true)
    expect(isVersionAtLeast("0.1.9", "0.2.0")).toBe(false)
    expect(isVersionAtLeast("0.2.0", "0.2.1")).toBe(false)
    expect(isVersionAtLeast("0.2", "0.2.0")).toBe(true)
    expect(isVersionAtLeast("invalid", "0.2.0")).toBe(false)
  })
})
