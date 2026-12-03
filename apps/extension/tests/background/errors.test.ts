import { describe, expect, it } from "vitest"

import { LocalGuardError } from "../../src/background/errors"

describe("background/errors", () => {
  it("sets default kind to guard and preserves message and name", () => {
    const error = new LocalGuardError("Blocked by guard")
    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(LocalGuardError)
    expect(error.name).toBe("LocalGuardError")
    expect(error.message).toBe("Blocked by guard")
    expect(error.kind).toBe("guard")
  })

  it("supports unconfigured kind", () => {
    const error = new LocalGuardError("Configure provider", "unconfigured")
    expect(error.kind).toBe("unconfigured")
    expect(error.message).toBe("Configure provider")
  })
})
