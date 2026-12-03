import { describe, expect, it } from "vitest"

import { normalizeSlackMessageId, SAME_LANGUAGE_SENTINEL } from "../../src/shared/types"

describe("shared/types", () => {
  it("normalizes Slack permalink message IDs to dotted timestamps", () => {
    expect(normalizeSlackMessageId("p1710000000123456")).toBe("1710000000.123456")
  })

  it("returns already dotted or non-matching IDs unchanged", () => {
    expect(normalizeSlackMessageId("1710000000.123456")).toBe("1710000000.123456")
    expect(normalizeSlackMessageId("p12345")).toBe("p12345")
    expect(normalizeSlackMessageId("p17100000001234567")).toBe("p17100000001234567")
    expect(normalizeSlackMessageId("custom-msg-id")).toBe("custom-msg-id")
  })

  it("exports the expected same-language sentinel", () => {
    expect(SAME_LANGUAGE_SENTINEL).toBe("__SLKT_SAME_LANG__")
  })
})
