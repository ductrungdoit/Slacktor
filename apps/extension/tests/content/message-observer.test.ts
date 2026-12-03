import { getChromeMock } from "@test/chrome-mock"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { makeMessage, makePublicSettings } from "../common/fixtures"

function makeMessageDom(id: string, text: string, extra = ""): HTMLElement {
  const wrapper = document.createElement("div")
  wrapper.setAttribute("data-qa", "message_container")
  wrapper.setAttribute("data-msg-ts", id)
  wrapper.setAttribute("data-member-id", "U1")
  wrapper.innerHTML = `<span data-qa="message_sender" data-stringify-text="Alice">Alice</span><div data-qa="message-text">${text}</div>${extra}`
  Object.defineProperty(wrapper, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      top: 10,
      left: 10,
      right: 300,
      bottom: 50,
      width: 290,
      height: 40,
      x: 10,
      y: 10,
      toJSON: () => ({}),
    }),
  })
  return wrapper
}

describe("content/message-observer", () => {
  beforeEach(() => {
    vi.resetModules()
    window.history.pushState({}, "", "/client/T1/C1")
  })

  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"))
  })

  it("loads settings, applies cached translations, auto-enqueues uncached messages, and handles runtime messages", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    const msg1 = makeMessageDom("1700000001.000100", "Cached hello")
    const msg2 = makeMessageDom("1700000002.000100", "Translate me")
    const botMsg = makeMessageDom(
      "1700000003.000100",
      "Bot alert",
      `<span class="c-app_badge">APP</span>`,
    )
    document.body.append(msg1, msg2, botMsg)

    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string; message?: { messageId: string; sourceText: string } }
      if (req.type === "get-public-settings") {
        return Promise.resolve(publicSettings)
      }
      if (req.type === "observe-message") {
        const cachedTranslation =
          req.message?.sourceText === "Cached hello" ? "Xin chào đã lưu" : undefined
        return Promise.resolve({ ok: true, cachedTranslation })
      }
      if (req.type === "translate") {
        const result = { ok: true, translation: `Dịch: ${req.message?.sourceText}` }
        cb?.(result)
        return Promise.resolve(result)
      }
      cb?.({ ok: true })
      return Promise.resolve({ ok: true })
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()

    await vi.advanceTimersByTimeAsync(150)

    expect(msg1.textContent).toContain("Xin chào đã lưu")
    expect(msg2.textContent).toContain("Dịch: Translate me")
    expect(botMsg.textContent).toContain("Bot or app message.")

    // Toggle visibility off and back on
    await chromeMock.runtime.onMessage.__dispatch({
      type: "set-translation-visibility",
      visible: false,
    })
    expect(document.documentElement.classList.contains("slacktor-hide-translations")).toBe(true)

    await chromeMock.runtime.onMessage.__dispatch({
      type: "set-translation-visibility",
      visible: true,
    })
    expect(document.documentElement.classList.contains("slacktor-hide-translations")).toBe(false)

    // Retranslate visible messages
    const retranslateRes = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: true,
    })
    await vi.advanceTimersByTimeAsync(150)
    expect(retranslateRes).toEqual({ ok: true, queued: 2 })

    // Disable extension tears down overlays
    await chromeMock.runtime.onMessage.__dispatch({
      type: "set-extension-enabled",
      enabled: false,
    })
    expect(document.querySelectorAll("[data-slacktor-translation]")).toHaveLength(0)

    observer.disconnect()
  })

  it("stops queued translations on terminate-slack-translations and reacts to DOM mutations", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string; message?: { sourceText: string } }
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "observe-message") return Promise.resolve({ ok: true })
      if (req.type === "translate") {
        // Leave pending unless resolved
        return undefined
      }
      cb?.({ ok: true })
      return Promise.resolve({ ok: true })
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(20)

    const dynamicMsg = makeMessageDom("1700000010.000100", "Queued message")
    document.body.append(dynamicMsg)

    // Flush MutationObserver + inspect before 80ms queue timer fires
    await Promise.resolve()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(20)
    expect(dynamicMsg.textContent).toContain("Translation queued")

    await chromeMock.runtime.onMessage.__dispatch({ type: "terminate-slack-translations" })
    expect(dynamicMsg.textContent).toContain("Translation stopped.")

    observer.disconnect()
  })

  it("suppresses DOM scanning and retranslate-visible when privacyConsent is false", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const unconsented = makePublicSettings({ privacyConsent: false })
    const sentTypes: string[] = []

    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      sentTypes.push(req.type)
      if (req.type === "get-public-settings") return Promise.resolve(unconsented)
      return Promise.resolve({ ok: true })
    })

    const msg = makeMessageDom("1700000001.000100", "Private message")
    document.body.append(msg)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    expect(msg.querySelector("[data-slacktor-translation]")).toBeNull()
    expect(sentTypes).not.toContain("observe-message")
    expect(sentTypes).not.toContain("translate")

    const retranslateRes = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: true,
    })
    expect(retranslateRes).toEqual({ ok: false, queued: 0 })

    observer.disconnect()
  })

  it("shuts down observer and renders reload prompt on Extension context invalidated", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    let failInvalidated = false

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          // Keep in-flight, then trigger invalidated on next message
          return undefined
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const msg1 = makeMessageDom("1700000020.000100", "In-flight before reload")
    document.body.append(msg1)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)
    expect(msg1.querySelector("[data-slacktor-translation]")).not.toBeNull()

    // Trigger Extension context invalidated on next DOM mutation
    failInvalidated = true
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      if (failInvalidated && req.type === "observe-message") {
        return Promise.reject(new Error("Extension context invalidated."))
      }
      return Promise.resolve({ ok: true })
    })

    const msg2 = makeMessageDom("1700000021.000100", "After reload")
    document.body.append(msg2)
    await Promise.resolve()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(50)

    expect(msg1.textContent).toContain("Extension reloaded. Please refresh Slack (F5).")
    observer.disconnect()
  })

  it("debounces streaming messages for 450ms, re-translates expansion toggles, and marks real edits outdated", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const translatedTexts: string[] = []

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; message?: { sourceText: string } }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          translatedTexts.push(req.message?.sourceText ?? "")
          const res = { ok: true, translation: `T:${req.message?.sourceText}` }
          cb?.(res)
          return Promise.resolve(res)
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    // Historical timestamp (>3s old so only streaming/expansion bypasses outdated)
    const streamingMsg = makeMessageDom(
      "1700000000.000100",
      "Chunk 1",
      `<div data-qa="agent-loading"></div>`,
    )
    document.body.append(streamingMsg)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    // Still streaming: must be queued/debounced, NOT translated yet
    expect(translatedTexts).toHaveLength(0)

    // Stop streaming & finalize content -> 450ms debounce fires and translates
    streamingMsg.querySelector("[data-qa='agent-loading']")!.remove()
    streamingMsg.querySelector("[data-qa='message-text']")!.textContent = "Chunk 1 complete"
    await vi.advanceTimersByTimeAsync(600)
    expect(translatedTexts).toEqual(["Chunk 1 complete"])
    expect(streamingMsg.textContent).toContain("T:Chunk 1 complete")

    // "See more" expansion toggle re-enqueues instead of marking outdated
    streamingMsg.querySelector("[data-qa='message-text']")!.innerHTML =
      `<div class="p-rich_text_block"><button aria-expanded="true">See less</button>Chunk 1 complete expanded</div>`
    await Promise.resolve()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(150)
    expect(translatedTexts).toEqual(["Chunk 1 complete", "Chunk 1 complete expanded"])
    expect(streamingMsg.textContent).toContain("T:Chunk 1 complete expanded")

    // Advance beyond hydration window, then perform real edit -> marks outdated
    await vi.advanceTimersByTimeAsync(4000)
    streamingMsg.querySelector("[data-qa='message-text']")!.innerHTML =
      `<div class="p-rich_text_block"><button aria-expanded="true">See less</button>Edited text</div>`
    await Promise.resolve()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(50)
    expect(streamingMsg.textContent).toContain("Message edited")

    observer.disconnect()
  })

  it("handles translation-api-started, terminate sparing apiStarted, mirrored handoff, and author mismatch guard", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const pendingResolvers = new Map<string, (res: unknown) => void>()

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; requestId?: string; message?: { sourceText: string } }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          if (req.requestId && cb) {
            pendingResolvers.set(req.requestId, cb)
          }
          return undefined
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const channelCopy = makeMessageDom("1700000100.000100", "Mirrored text")
    const threadWrapper = document.createElement("div")
    threadWrapper.setAttribute("data-qa", "threads_flexpane")
    const threadCopy = makeMessageDom("1700000100.000100", "Mirrored text")
    threadWrapper.append(threadCopy)

    // Same short text from two different authors with recent timestamps -> must NOT alias across authors
    const recentTs = (Date.now() / 1000 - 1).toFixed(6)
    const recentTs2 = (Date.now() / 1000).toFixed(6)
    const author1Msg = makeMessageDom(recentTs, "OK")
    author1Msg.setAttribute("data-member-id", "U1")
    const author2Msg = makeMessageDom(recentTs2, "OK")
    author2Msg.setAttribute("data-member-id", "U2")

    document.body.append(channelCopy, threadWrapper, author1Msg, author2Msg)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    // 3 distinct message keys: 1 mirrored pair + 2 distinct author "OK" messages
    expect(pendingResolvers.size).toBe(3)
    const [mirroredReqId, author1ReqId] = Array.from(pendingResolvers.keys())

    // translation-api-started removes lightning button (apiStarted = true)
    await chromeMock.runtime.onMessage.__dispatch({
      type: "translation-api-started",
      requestIds: [mirroredReqId!],
    })
    const mirroredBtn = channelCopy.querySelector<HTMLButtonElement>(
      "[data-slacktor-translation] button",
    )!
    expect(mirroredBtn.style.display).toBe("none")

    // terminate-slack-translations spares apiStarted job (mirroredReqId) while stopping non-started jobs
    await chromeMock.runtime.onMessage.__dispatch({ type: "terminate-slack-translations" })
    expect(author1Msg.textContent).toContain("Translation stopped.")
    expect(channelCopy.textContent).not.toContain("Translation stopped.")
    expect(threadCopy.textContent).not.toContain("Translation stopped.")

    // Remove channelCopy mid-flight -> reconcileJobTargets (100ms) hands off to connected threadCopy
    channelCopy.remove()
    await vi.advanceTimersByTimeAsync(120)
    expect(threadCopy.textContent).toContain("Translation queued")

    // 80ms scheduleQueueRun timer fires and starts translation on threadCopy
    await vi.advanceTimersByTimeAsync(100)
    const newReqId = Array.from(pendingResolvers.keys()).pop()!
    pendingResolvers.get(newReqId)?.({ ok: true, translation: "Handed off translation" })
    await vi.advanceTimersByTimeAsync(50)
    expect(threadCopy.textContent).toContain("Handed off translation")
    void author1ReqId

    observer.disconnect()
  })

  it("coalesces stats IPC bursts when scanning many messages", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings({ autoTranslate: false })
    const statsUpdates: Array<{ waiting: number; active: number }> = []

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; waiting?: number; active?: number }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "update-slack-translation-stats") {
          statsUpdates.push({ waiting: req.waiting ?? 0, active: req.active ?? 0 })
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const messageCount = 40
    const frag = document.createDocumentFragment()
    for (let i = 0; i < messageCount; i += 1) {
      const wrapper = document.createElement("div")
      wrapper.setAttribute("data-qa", "message_container")
      wrapper.setAttribute("data-message-id", `non-numeric-${i}`)
      wrapper.setAttribute("data-member-id", "U1")
      wrapper.innerHTML = `<span data-qa="message_sender" data-stringify-text="Alice">Alice</span><div data-qa="message-text">Message ${i}</div>`
      frag.append(wrapper)
    }
    document.body.append(frag)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    // PERF-09: coalesced stats updates should be far fewer than messageCount (only 1-2 bursts)
    expect(statsUpdates.length).toBeLessThan(10)
    expect(document.querySelectorAll("[data-slacktor-translation]")).toHaveLength(messageCount)

    observer.disconnect()
  })

  it("caps recentMessageAliases and evicts expired entries on non-finite timestamps", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))

    const { MAX_RECENT_MESSAGE_ALIASES, resolveMessageKey } =
      await import("../../src/content/message-observer")

    const total = MAX_RECENT_MESSAGE_ALIASES + 20
    for (let i = 0; i < total; i += 1) {
      expect(
        resolveMessageKey(
          makeMessage({
            messageId: `non-numeric-${i}`,
            timestamp: undefined,
            sourceText: `Message ${i}`,
          }),
        ),
      ).toBe(`non-numeric-${i}`)
    }

    const recentTs = `${Math.floor(Date.now() / 1000)}.000100`
    // Oldest entry (0) was evicted once the alias map exceeded MAX_RECENT_MESSAGE_ALIASES
    expect(
      resolveMessageKey(
        makeMessage({
          messageId: recentTs,
          timestamp: recentTs,
          sourceText: "Message 0",
        }),
      ),
    ).toBe(recentTs)

    // Most recent entry is still retained and bridges the confirmed message
    const retainedTs = `${Math.floor(Date.now() / 1000)}.000200`
    expect(
      resolveMessageKey(
        makeMessage({
          messageId: retainedTs,
          timestamp: retainedTs,
          sourceText: `Message ${total - 1}`,
        }),
      ),
    ).toBe(`non-numeric-${total - 1}`)

    // Advance past MESSAGE_ALIAS_WINDOW_MS (15s) and trigger cap cleanup to purge expired entries
    vi.advanceTimersByTime(20_000)
    resolveMessageKey(
      makeMessage({
        messageId: "non-numeric-fresh",
        timestamp: undefined,
        sourceText: "Fresh message",
      }),
    )
    const afterExpiryTs = `${Math.floor(Date.now() / 1000)}.000300`
    expect(
      resolveMessageKey(
        makeMessage({
          messageId: afterExpiryTs,
          timestamp: afterExpiryTs,
          sourceText: `Message ${total - 1}`,
        }),
      ),
    ).toBe(afterExpiryTs)
  })
})
