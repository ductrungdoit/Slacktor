import { describe, expect, it } from "vitest"

import { isAbortError, LocalGuardError } from "../../src/background/errors"

describe("background/errors", () => {
  it("sets default kind to guard and supports unconfigured kind", () => {
    const guardError = new LocalGuardError("Blocked by guard")
    expect(guardError).toBeInstanceOf(Error)
    expect(guardError).toBeInstanceOf(LocalGuardError)
    expect(guardError.name).toBe("LocalGuardError")
    expect(guardError.message).toBe("Blocked by guard")
    expect(guardError.kind).toBe("guard")

    const unconfigured = new LocalGuardError("Configure provider", "unconfigured")
    expect(unconfigured.kind).toBe("unconfigured")
    expect(unconfigured.message).toBe("Configure provider")
  })

  it("identifies abort errors across DOMException, Error, and non-error values", () => {
    expect(isAbortError(new DOMException("Aborted", "AbortError"))).toBe(true)
    expect(isAbortError(new DOMException("Timed out", "TimeoutError"))).toBe(false)

    const plainAbort = new Error("Stopped")
    plainAbort.name = "AbortError"
    expect(isAbortError(plainAbort)).toBe(false)
    expect(isAbortError(new Error("AbortError"))).toBe(false)
    expect(isAbortError({ name: "AbortError" })).toBe(false)
    expect(isAbortError(null)).toBe(false)
    expect(isAbortError("AbortError")).toBe(false)
  })
})
