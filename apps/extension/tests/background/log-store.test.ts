import { beforeEach, describe, expect, it, vi } from "vitest"

describe("background/log-store", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("redacts explicit API keys, bearer tokens, and sk- tokens", async () => {
    const { redactSecrets } = await import("../../src/background/log-store")

    expect(redactSecrets("Failed with key my-secret-api-key", "my-secret-api-key")).toBe(
      "Failed with key [REDACTED]",
    )
    expect(redactSecrets("Short key abc stays", "abc")).toBe("Short key abc stays")
    expect(redactSecrets("Header Authorization: Bearer tok_12345 failed")).toBe(
      "Header Authorization: Bearer [REDACTED] failed",
    )
    expect(redactSecrets("Token sk-proj_AbCdEf123456 leaked")).toBe("Token [REDACTED] leaked")
  })

  it("sanitizes endpoints by stripping query strings and hashes", async () => {
    const { safeEndpoint } = await import("../../src/background/log-store")

    expect(safeEndpoint("https://api.example.com/v1/chat/completions?key=secret#frag")).toBe(
      "https://api.example.com/v1/chat/completions",
    )
    expect(safeEndpoint("not-a-valid-url")).toBe("invalid-endpoint")
  })

  it("writes logs newest-first, redacts secrets in message, caps at 200, and clears", async () => {
    const { clearLogs, getLogs, writeLog } = await import("../../src/background/log-store")

    await writeLog({
      level: "info",
      scope: "background",
      message: "First with Bearer secret-token",
    })
    await writeLog({
      level: "error",
      scope: "translation",
      message: "Second with sk-1234567890abcdef",
      details: {
        status: 500,
        endpoint: "https://api.example.com/v1?key=sk-1234567890abcdef",
        note: "Header Bearer my-secret-token",
      },
    })

    const logs = await getLogs()
    expect(logs).toHaveLength(2)
    expect(logs[0]?.message).toBe("Second with [REDACTED]")
    expect(logs[0]?.details).toEqual({
      status: 500,
      endpoint: "https://api.example.com/v1?key=[REDACTED]",
      note: "Header Bearer [REDACTED]",
    })
    expect(logs[1]?.message).toBe("First with Bearer [REDACTED]")
    expect(logs[0]?.id).toBeTruthy()
    expect(typeof logs[0]?.createdAt).toBe("number")

    await Promise.all(
      Array.from({ length: 205 }, (_, index) =>
        writeLog({
          level: "info",
          scope: "summary",
          message: `Entry ${index}`,
        }),
      ),
    )

    const capped = await getLogs()
    expect(capped).toHaveLength(200)
    expect(capped[0]?.message).toBe("Entry 204")

    await clearLogs()
    await expect(getLogs()).resolves.toEqual([])
  })

  it("serializes getLogs behind pending writeLog/clearLogs and recovers after storage.set rejection", async () => {
    const { getChromeMock } = await import("@test/chrome-mock")
    const chromeMock = getChromeMock()
    const { clearLogs, getLogs, writeLog } = await import("../../src/background/log-store")

    let releaseFirstSet: (() => void) | undefined
    const firstSetEntered = new Promise<void>((resolve) => {
      const originalSet = chromeMock.storage.local.set.getMockImplementation()!
      chromeMock.storage.local.set.mockImplementationOnce(async (items) => {
        resolve()
        await new Promise<void>((done) => {
          releaseFirstSet = done
        })
        return originalSet(items)
      })
    })

    const write1 = writeLog({ level: "info", scope: "background", message: "Queued write 1" })
    await firstSetEntered
    const clearPending = clearLogs()
    const write2 = writeLog({ level: "info", scope: "background", message: "Queued write 2" })
    const logsPromise = getLogs()

    releaseFirstSet?.()
    await Promise.all([write1, clearPending, write2])
    const orderedLogs = await logsPromise
    expect(orderedLogs.map((entry) => entry.message)).toEqual(["Queued write 2"])

    // Storage write rejection should reject clearLogs, not poison the queue for subsequent writes
    chromeMock.storage.local.set.mockRejectedValueOnce(new Error("QUOTA_BYTES exceeded"))
    await expect(clearLogs()).rejects.toThrow("QUOTA_BYTES exceeded")

    chromeMock.storage.local.set.mockRejectedValueOnce(new Error("Transient write failure"))
    await expect(
      writeLog({ level: "error", scope: "background", message: "Dropped entry" }),
    ).resolves.toBeUndefined()

    await writeLog({ level: "info", scope: "background", message: "Recovered entry" })
    const afterRecovery = await getLogs()
    expect(afterRecovery.map((entry) => entry.message)).toEqual([
      "Recovered entry",
      "Queued write 2",
    ])
  })
})
