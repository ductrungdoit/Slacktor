import { getChromeMock } from "@test/chrome-mock"
import { describe, expect, it, vi } from "vitest"

import {
  requestProviderPermission,
  revokeStaleProviderPermissions,
} from "../../../src/popup/lib/permissions"

describe("popup/lib/permissions", () => {
  it("requests portless origin permission for HTTPS and localhost HTTP endpoints", async () => {
    const chromeMock = getChromeMock()

    await requestProviderPermission("https://api.openai.com:8443/v1/chat/completions")
    expect(chromeMock.permissions.request).toHaveBeenLastCalledWith({
      origins: ["https://api.openai.com/*"],
    })

    await requestProviderPermission("http://localhost:11434/v1")
    expect(chromeMock.permissions.request).toHaveBeenLastCalledWith({
      origins: ["http://localhost/*"],
    })

    await requestProviderPermission("http://127.0.0.1:8080/v1")
    expect(chromeMock.permissions.request).toHaveBeenLastCalledWith({
      origins: ["http://127.0.0.1/*"],
    })
  })

  it("rejects invalid URLs, credentials, queries, fragments, app.slack.com, non-localhost HTTP, and denied permission requests", async () => {
    const chromeMock = getChromeMock()

    await expect(requestProviderPermission("not-a-url")).rejects.toThrow(
      "Use an HTTPS endpoint, or HTTP on localhost only.",
    )
    await expect(requestProviderPermission("http://api.example.com/v1")).rejects.toThrow(
      "Use an HTTPS endpoint, or HTTP on localhost only.",
    )
    await expect(requestProviderPermission("https://user:pass@api.example.com/v1")).rejects.toThrow(
      "AI endpoint URL must not include credentials.",
    )
    await expect(requestProviderPermission("https://api.example.com/v1?foo=bar")).rejects.toThrow(
      "AI endpoint URL must not include query parameters or fragments.",
    )
    await expect(requestProviderPermission("https://api.example.com/v1#hash")).rejects.toThrow(
      "AI endpoint URL must not include query parameters or fragments.",
    )
    await expect(requestProviderPermission("https://app.slack.com/api")).rejects.toThrow(
      "AI endpoint URL cannot target app.slack.com.",
    )

    chromeMock.permissions.request.mockResolvedValueOnce(false)
    await expect(requestProviderPermission("https://api.example.com/v1")).rejects.toThrow(
      "Permission was not granted for this AI endpoint.",
    )
  })

  it("revokes stale optional provider origins without removing app.slack.com", async () => {
    const chromeMock = getChromeMock()
    const getAll = vi.fn(async () => ({
      origins: [
        "https://app.slack.com/*",
        "https://old.example.com/*",
        "https://api.openai.com/*",
        "http://localhost/*",
      ],
    }))
    const remove = vi.fn(async () => true)
    Object.assign(chromeMock.permissions, { getAll, remove })

    await revokeStaleProviderPermissions("https://api.openai.com:8443/v1")

    expect(remove).toHaveBeenCalledWith({
      origins: ["https://old.example.com/*", "http://localhost/*"],
    })
  })
})
