import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const OBSERVER_KEY = "__slacktorMessageObserverStarted__"

describe("content/content-script", () => {
  beforeEach(() => {
    vi.resetModules()
    delete (globalThis as Record<string, unknown>)[OBSERVER_KEY]
  })

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[OBSERVER_KEY]
    vi.doUnmock("../../src/content/message-observer")
    vi.doUnmock("../../src/content/composer-translator")
  })

  it("starts message observer and composer translator once and guards against double injection", async () => {
    const startMessageObserver = vi.fn()
    const startComposerTranslator = vi.fn()

    vi.doMock("../../src/content/message-observer", () => ({
      startMessageObserver,
    }))
    vi.doMock("../../src/content/composer-translator", () => ({
      startComposerTranslator,
    }))

    await import("../../src/content/content-script")
    expect((globalThis as Record<string, unknown>)[OBSERVER_KEY]).toBe(true)
    expect(startMessageObserver).toHaveBeenCalledTimes(1)
    expect(startComposerTranslator).toHaveBeenCalledTimes(1)

    // Re-evaluating the script on the same page must not re-register observers
    vi.resetModules()
    await import("../../src/content/content-script")
    expect(startMessageObserver).toHaveBeenCalledTimes(1)
    expect(startComposerTranslator).toHaveBeenCalledTimes(1)
  })
})
