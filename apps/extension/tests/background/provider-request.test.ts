import { beforeEach, describe, expect, it, vi } from "vitest"

describe("background/provider-request", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("sends POST JSON with Bearer auth and returns non-retriable responses immediately", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
    vi.stubGlobal("fetch", fetchMock)

    const { providerRequest } = await import("../../src/background/provider-request")

    const okRes = await providerRequest(
      "https://api.example.com/v1/chat/completions",
      "sk-test-key",
      { model: "gpt-4o-mini" },
      { bypassRateLimit: true },
    )
    expect(okRes.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        credentials: "omit",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer sk-test-key",
        },
        body: JSON.stringify({ model: "gpt-4o-mini" }),
      }),
    )

    const authErrRes = await providerRequest(
      "https://api.example.com/v1/chat/completions",
      "sk-test-key",
      { model: "gpt-4o-mini" },
      { bypassRateLimit: true },
    )
    expect(authErrRes.status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("retries once on retriable HTTP statuses and toggles retry state", async () => {
    vi.useFakeTimers()
    const retryStates: boolean[] = []
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)

    const { providerRequest } = await import("../../src/background/provider-request")

    const promise = providerRequest(
      "https://api.example.com/v1/chat/completions",
      "sk-test",
      { hello: "world" },
      {
        bypassRateLimit: true,
        onRetryStateChange: (retrying) => retryStates.push(retrying),
      },
    )

    await vi.advanceTimersByTimeAsync(1000)
    const response = await promise

    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(retryStates).toEqual([true, false])
  })

  it("retries once on network error and does not retry timeouts or caller aborts", async () => {
    vi.useFakeTimers()
    const { ProviderTimeoutError } = await import("../../src/background/provider-fetch")
    const { isAbortError, providerRequest } = await import("../../src/background/provider-request")

    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(new Response("recovered", { status: 200 }))
      .mockRejectedValueOnce(new ProviderTimeoutError(5000))
      .mockRejectedValueOnce(new DOMException("aborted", "AbortError"))
    vi.stubGlobal("fetch", fetchMock)

    const recoveredPromise = providerRequest(
      "https://api.example.com/v1",
      "sk-test",
      {},
      { bypassRateLimit: true },
    )
    await vi.advanceTimersByTimeAsync(1000)
    const recovered = await recoveredPromise
    expect(recovered.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await expect(
      providerRequest("https://api.example.com/v1", "sk-test", {}, { bypassRateLimit: true }),
    ).rejects.toBeInstanceOf(ProviderTimeoutError)
    expect(fetchMock).toHaveBeenCalledTimes(3)

    const abortError = new DOMException("cancelled", "AbortError")
    expect(isAbortError(abortError)).toBe(true)
    expect(isAbortError(new Error("other"))).toBe(false)

    await expect(
      providerRequest("https://api.example.com/v1", "sk-test", {}, { bypassRateLimit: true }),
    ).rejects.toThrow("aborted")
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it("handles exhausted retries, caller abort during backoff, and abort while rate-limited", async () => {
    vi.useFakeTimers()
    const { providerFetch } = await import("../../src/background/provider-fetch")
    const { providerRequest } = await import("../../src/background/provider-request")

    // 1. Two consecutive 503 responses return the final 503 after one retry
    const retryStates503: boolean[] = []
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("unavailable 1", { status: 503 }))
      .mockResolvedValueOnce(new Response("unavailable 2", { status: 503 }))
      .mockRejectedValueOnce(new Error("ECONNRESET 1"))
      .mockRejectedValueOnce(new Error("ECONNRESET 2"))
    vi.stubGlobal("fetch", fetchMock)

    const p503 = providerRequest(
      "https://api.example.com/v1",
      "sk-test",
      {},
      { bypassRateLimit: true, onRetryStateChange: (retrying) => retryStates503.push(retrying) },
    )
    await vi.advanceTimersByTimeAsync(1000)
    const res503 = await p503
    expect(res503.status).toBe(503)
    expect(retryStates503).toEqual([true, false])

    // 2. Two consecutive network errors throw the last error
    const retryStatesNet: boolean[] = []
    const pNet = providerRequest(
      "https://api.example.com/v1",
      "sk-test",
      {},
      { bypassRateLimit: true, onRetryStateChange: (retrying) => retryStatesNet.push(retrying) },
    )
    const netAssertion = expect(pNet).rejects.toThrow("ECONNRESET 2")
    await vi.advanceTimersByTimeAsync(1000)
    await netAssertion
    expect(retryStatesNet).toEqual([true, false])

    // 3. Caller abort during waitBeforeRetry resets retry state to false
    fetchMock.mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
    const retryController = new AbortController()
    const retryStatesAbort: boolean[] = []
    const pAbortRetry = providerRequest(
      "https://api.example.com/v1",
      "sk-test",
      {},
      {
        bypassRateLimit: true,
        signal: retryController.signal,
        onRetryStateChange: (retrying) => retryStatesAbort.push(retrying),
      },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(retryStatesAbort).toEqual([true])
    retryController.abort(new DOMException("Cancelled during backoff", "AbortError"))
    await expect(pAbortRetry).rejects.toThrow("Cancelled during backoff")
    expect(retryStatesAbort).toEqual([true, false])

    // 4. Caller abort while queued in providerFetch's 500ms rate-limiter never invokes fetch
    fetchMock.mockClear()
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }))
    await providerFetch("https://api.example.com/1")
    const queuedController = new AbortController()
    const queuedFetch = providerFetch("https://api.example.com/2", {
      signal: queuedController.signal,
    })
    await vi.advanceTimersByTimeAsync(100)
    queuedController.abort(new DOMException("Cancelled in queue", "AbortError"))
    await expect(queuedFetch).rejects.toThrow("Cancelled in queue")
    await vi.advanceTimersByTimeAsync(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("trims surrounding whitespace on apiKey and rejects control characters cleanly", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)

    const { LocalGuardError } = await import("../../src/background/errors")
    const { providerRequest } = await import("../../src/background/provider-request")

    await providerRequest(
      "https://api.example.com/v1/chat/completions",
      "  sk-trimmed-key  ",
      { model: "gpt-4o-mini" },
      { bypassRateLimit: true },
    )
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/v1/chat/completions",
      expect.objectContaining({
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer sk-trimmed-key",
        },
      }),
    )

    await expect(
      providerRequest(
        "https://api.example.com/v1/chat/completions",
        "sk-bad\r\nX-Injected: 1",
        { model: "gpt-4o-mini" },
        { bypassRateLimit: true },
      ),
    ).rejects.toBeInstanceOf(LocalGuardError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
