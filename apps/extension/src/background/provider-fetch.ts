import { countLlmRequest } from "./usage-stats"

const MIN_REQUEST_INTERVAL_MS = 500
export const PROVIDER_TIMEOUT_MS = 180_000

let nextRequestAt = 0
let scheduling = Promise.resolve()

export class ProviderTimeoutError extends Error {
  constructor(timeoutMs = PROVIDER_TIMEOUT_MS) {
    super(`AI request timed out after ${Math.round(timeoutMs / 1000)} seconds.`)
    this.name = "ProviderTimeoutError"
  }
}

type ProviderFetchOptions = {
  /** Skips the shared request spacing queue for urgent requests. */
  bypassRateLimit?: boolean
  timeoutMs?: number
}

const responseContext = new WeakMap<
  Response,
  {
    cleanup: () => void
    normalizeError: (error: unknown) => unknown
  }
>()

export async function providerFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: ProviderFetchOptions = {},
): Promise<Response> {
  throwIfAborted(init?.signal)

  if (!options.bypassRateLimit) {
    let release: (() => void) | undefined
    const previous = scheduling
    scheduling = new Promise<void>((resolve) => {
      release = resolve
    })

    const abortedWhileQueued = await waitForTurn(previous, init?.signal)
    if (abortedWhileQueued) {
      void previous.finally(() => release?.())
      throwIfAborted(init?.signal)
    }
    try {
      throwIfAborted(init?.signal)
      const waitMs = Math.max(0, nextRequestAt - Date.now())
      if (waitMs > 0) await delay(waitMs, init?.signal)
      throwIfAborted(init?.signal)
      nextRequestAt = Date.now() + MIN_REQUEST_INTERVAL_MS
    } finally {
      release?.()
    }
  }

  throwIfAborted(init?.signal)
  await countLlmRequest()
  throwIfAborted(init?.signal)
  return fetchWithTimeout(input, init, options.timeoutMs ?? PROVIDER_TIMEOUT_MS)
}

export async function readProviderJson<T>(response: Response): Promise<T> {
  const ctx = responseContext.get(response)
  try {
    return (await response.json()) as T
  } catch (error) {
    throw ctx ? ctx.normalizeError(error) : error
  } finally {
    ctx?.cleanup()
    responseContext.delete(response)
  }
}

export async function readProviderText(response: Response): Promise<string> {
  const ctx = responseContext.get(response)
  try {
    return await response.text()
  } catch (error) {
    throw ctx ? ctx.normalizeError(error) : error
  } finally {
    ctx?.cleanup()
    responseContext.delete(response)
  }
}

export async function cancelProviderResponse(response: Response): Promise<void> {
  const ctx = responseContext.get(response)
  ctx?.cleanup()
  responseContext.delete(response)
  await response.body?.cancel().catch(() => undefined)
}

// The timeout starts after the rate-limit queue so queued requests are not
// penalised for waiting. It stays attached to the response body, which means a
// stalled stream is also aborted. A caller abort always wins over the timeout.
async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController()
  const callerSignal = init?.signal
  let timedOut = false
  let cleanedUp = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    callerSignal?.removeEventListener("abort", onCallerAbort)
  }

  const onCallerAbort = () => {
    cleanup()
    controller.abort(callerSignal?.reason ?? new DOMException("Request aborted.", "AbortError"))
  }

  if (callerSignal?.aborted) {
    onCallerAbort()
    throw callerSignal.reason ?? new DOMException("Request aborted.", "AbortError")
  }
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true })
  timer = setTimeout(() => {
    timedOut = true
    cleanup()
    controller.abort(new ProviderTimeoutError(timeoutMs))
  }, timeoutMs)

  const normalizeError = (error: unknown): unknown => {
    if (timedOut && !callerSignal?.aborted) {
      return new ProviderTimeoutError(timeoutMs)
    }
    return error
  }

  try {
    const response = await fetch(input, { ...init, signal: controller.signal })
    if (!response.body) {
      cleanup()
    } else {
      responseContext.set(response, { cleanup, normalizeError })
    }
    return response
  } catch (error) {
    cleanup()
    throw normalizeError(error)
  }
}

function waitForTurn(previous: Promise<void>, signal?: AbortSignal | null): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(true)
  return new Promise((resolve) => {
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      resolve(true)
    }
    signal?.addEventListener("abort", onAbort, { once: true })
    void previous.then(() => {
      if (settled) return
      settled = true
      signal?.removeEventListener("abort", onAbort)
      resolve(false)
    })
  })
}

function throwIfAborted(signal?: AbortSignal | null): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Request aborted.", "AbortError")
  }
}

export function delay(milliseconds: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Request aborted.", "AbortError"))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timeout)
      reject(signal?.reason ?? new DOMException("Request aborted.", "AbortError"))
    }
    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, milliseconds)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}
