import { getChromeMock } from "@test/chrome-mock"
import { describe, expect, it } from "vitest"

import { sendExtensionMessage } from "../../../src/popup/lib/messaging"

describe("popup/lib/messaging", () => {
  it("resolves with the response when chrome.runtime.sendMessage succeeds", async () => {
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementationOnce(
      (_msg: unknown, callback?: (res: unknown) => void) => {
        callback?.({ ok: true, count: 3 })
        return undefined
      },
    )

    await expect(
      sendExtensionMessage<{ ok: boolean; count: number }>({ type: "ping" }),
    ).resolves.toEqual({
      ok: true,
      count: 3,
    })
  })

  it("rejects with chrome.runtime.lastError message or synchronous throw", async () => {
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementationOnce(
      (_msg: unknown, callback?: (res: unknown) => void) => {
        chromeMock.runtime.lastError = { message: "Receiving end does not exist." }
        callback?.(undefined)
        chromeMock.runtime.lastError = undefined
        return undefined
      },
    )

    await expect(sendExtensionMessage({ type: "ping" })).rejects.toThrow(
      "Receiving end does not exist.",
    )

    chromeMock.runtime.sendMessage.mockImplementationOnce(() => {
      throw new Error("Extension context invalidated.")
    })

    await expect(sendExtensionMessage({ type: "ping" })).rejects.toThrow(
      "Extension context invalidated.",
    )
  })
})
