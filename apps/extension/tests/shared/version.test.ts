import { describe, expect, it } from "vitest"

import pkg from "../../../../package.json"
import {
  APP_VERSION,
  CONFIG_SCHEMA_RESET_VERSION,
  CONTEXT_STORE_RESET_VERSION,
  isVersionAtLeast,
  SLACKTOR_DB_VERSION,
  THREAD_SUMMARY_RESET_VERSION,
  TRANSLATION_CACHE_RESET_VERSION,
} from "../../src/shared/version"

describe("shared/version", () => {
  it("reads APP_VERSION from root package.json", () => {
    expect(APP_VERSION).toBe(pkg.version)
    expect(SLACKTOR_DB_VERSION).toBe(6)
    expect(TRANSLATION_CACHE_RESET_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    expect(CONTEXT_STORE_RESET_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    expect(THREAD_SUMMARY_RESET_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    expect(CONFIG_SCHEMA_RESET_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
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
