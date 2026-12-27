import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

describe("background/provider-fetch", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("handles delay completion, pre-aborted signals, and mid-wait aborts", async () => {
    vi.useFakeTimers()
    const { delay } = await import("../../src/background/provider-fetch")

    const preAborted = new AbortController()
    preAborted.abort(new DOMException("already aborted", "AbortError"))
    await expect(delay(100, preAborted.signal)).rejects.toThrow("already aborted")

    const midController = new AbortController()
    const pending = delay(1000, midController.signal)
    midController.abort(new DOMException("stopped early", "AbortError"))
    await expect(pending).rejects.toThrow("stopped early")

    const done = delay(250)
    await vi.advanceTimersByTimeAsync(250)
    await expect(done).resolves.toBeUndefined()
  })

  it("spaces non-bypassed requests by 500ms, counts LLM requests, and allows bypassRateLimit", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-28T12:00:00Z"))

    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)

    const { providerFetch } = await import("../../src/background/provider-fetch")
    const { getDailyUsageStats } = await import("../../src/background/usage-stats")

    const first = providerFetch("https://api.example.com/v1/chat/completions")
    const second = providerFetch("https://api.example.com/v1/chat/completions")
    const urgent = providerFetch("https://api.example.com/v1/chat/completions", undefined, {
      bypassRateLimit: true,
    })

    await urgent
    await first
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(499)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(1)
    await second
    expect(fetchMock).toHaveBeenCalledTimes(3)

    const stats = await getDailyUsageStats()
    expect(stats.llmRequests).toBe(3)
  })

  it("throws ProviderTimeoutError when fetch times out and prioritizes caller abort", async () => {
    vi.useFakeTimers()
    const { ProviderTimeoutError, providerFetch } =
      await import("../../src/background/provider-fetch")

    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"))
          })
        }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const timedRequest = providerFetch("https://api.example.com/v1", undefined, {
      timeoutMs: 2000,
    })
    const timedAssertion = expect(timedRequest).rejects.toBeInstanceOf(ProviderTimeoutError)
    await vi.advanceTimersByTimeAsync(2000)
    await timedAssertion

    const callerController = new AbortController()
    const abortedRequest = providerFetch(
      "https://api.example.com/v1",
      { signal: callerController.signal },
      { bypassRateLimit: true, timeoutMs: 2000 },
    )
    await vi.advanceTimersByTimeAsync(0)
    callerController.abort(new DOMException("User cancelled", "AbortError"))
    await expect(abortedRequest).rejects.toThrow("User cancelled")
  })

  it("reads JSON/text, normalizes stalled stream timeouts, and cancels response bodies", async () => {
    vi.useFakeTimers()
    const {
      cancelProviderResponse,
      providerFetch,
      ProviderTimeoutError,
      readProviderJson,
      readProviderText,
    } = await import("../../src/background/provider-fetch")

    const jsonResponse = new Response(JSON.stringify({ ok: true }), { status: 200 })
    const textResponse = new Response("hello", { status: 200 })
    const cancelSpy = vi.fn(async () => undefined)
    const cancelableResponse = {
      body: { cancel: cancelSpy },
    } as unknown as Response

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse)
      .mockResolvedValueOnce(textResponse)
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const stalledStream = new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener("abort", () => {
              controller.error(init.signal?.reason ?? new DOMException("Aborted", "AbortError"))
            })
          },
        })
        return Promise.resolve(new Response(stalledStream, { status: 200 }))
      })
      .mockResolvedValueOnce(cancelableResponse)
    vi.stubGlobal("fetch", fetchMock)

    const res1 = await providerFetch("https://api.example.com/1", undefined, {
      bypassRateLimit: true,
    })
    await expect(readProviderJson<{ ok: boolean }>(res1)).resolves.toEqual({ ok: true })

    const res2 = await providerFetch("https://api.example.com/2", undefined, {
      bypassRateLimit: true,
    })
    await expect(readProviderText(res2)).resolves.toBe("hello")

    const res3 = await providerFetch("https://api.example.com/3", undefined, {
      bypassRateLimit: true,
      timeoutMs: 1000,
    })
    const stalledPromise = readProviderText(res3)
    const stalledAssertion = expect(stalledPromise).rejects.toBeInstanceOf(ProviderTimeoutError)
    await vi.advanceTimersByTimeAsync(1000)
    await stalledAssertion

    const res4 = await providerFetch("https://api.example.com/4", undefined, {
      bypassRateLimit: true,
    })
    await cancelProviderResponse(res4)
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })

  it("rejects queued requests immediately on abort while preserving mutex spacing for later requests", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-28T13:00:00Z"))

    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)

    const { providerFetch } = await import("../../src/background/provider-fetch")

    // First request sets nextRequestAt = now + 500
    await providerFetch("https://api.example.com/1")
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Second request blocks on 500ms delay inside the mutex; third queues behind second
    const c2 = new AbortController()
    const c3 = new AbortController()
    const req2 = providerFetch("https://api.example.com/2", { signal: c2.signal })
    const req3 = providerFetch("https://api.example.com/3", { signal: c3.signal })

    // Abort req3 while it is still waiting on req2's mutex -> rejects immediately without waiting 500ms
    c3.abort(new DOMException("Queued abort", "AbortError"))
    await expect(req3).rejects.toThrow("Queued abort")

    // Fourth request queues behind req3's released mutex and still waits for req2's 500ms spacing
    const req4 = providerFetch("https://api.example.com/4")
    await vi.advanceTimersByTimeAsync(500)
    await req2
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(499)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await req4
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it("does not invoke fetch if the caller aborts while countLlmRequest is pending", async () => {
    const chromeMock = getChromeMock()
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)

    const controller = new AbortController()
    const originalSet = chromeMock.storage.local.set.getMockImplementation()
    chromeMock.storage.local.set.mockImplementationOnce(async (items: Record<string, unknown>) => {
      controller.abort(new DOMException("Aborted during usage count", "AbortError"))
      return originalSet ? originalSet(items) : undefined
    })

    const { providerFetch } = await import("../../src/background/provider-fetch")
    await expect(
      providerFetch(
        "https://api.example.com/aborted",
        { signal: controller.signal },
        { bypassRateLimit: true },
      ),
    ).rejects.toThrow("Aborted during usage count")
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
