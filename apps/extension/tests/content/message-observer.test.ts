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

  it("does not alias distinct confirmed messages with identical text sent >1s apart by the same author", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-01-01T00:00:10.000Z"))

    const { resolveMessageKey } = await import("../../src/content/message-observer")
    const baseSec = Math.floor(Date.now() / 1000)
    const firstTs = `${baseSec - 6}.000100`
    const secondTs = `${baseSec - 1}.000100`

    expect(
      resolveMessageKey(
        makeMessage({
          messageId: firstTs,
          timestamp: firstTs,
          sourceText: "OK",
          author: { status: "resolved", memberId: "U1", displayName: "Alice" },
        }),
      ),
    ).toBe(firstTs)

    // Distinct confirmed message 5s later with identical text and author must get its own key
    expect(
      resolveMessageKey(
        makeMessage({
          messageId: secondTs,
          timestamp: secondTs,
          sourceText: "OK",
          author: { status: "resolved", memberId: "U1", displayName: "Alice" },
        }),
      ),
    ).toBe(secondTs)

    // Optimistic -> confirmed bridging updates stored timestamp so a subsequent confirmed message >1s later does not collide
    const optMsgKey = resolveMessageKey(
      makeMessage({
        messageId: "temp-opt-1",
        timestamp: undefined,
        sourceText: "Same text",
        author: { status: "resolved", memberId: "U2", displayName: "Bob" },
      }),
    )
    expect(optMsgKey).toBe("temp-opt-1")

    const confirmedFirstTs = `${baseSec - 5}.000100`
    expect(
      resolveMessageKey(
        makeMessage({
          messageId: confirmedFirstTs,
          timestamp: confirmedFirstTs,
          sourceText: "Same text",
          author: { status: "resolved", memberId: "U2", displayName: "Bob" },
        }),
      ),
    ).toBe("temp-opt-1")

    const confirmedSecondTs = `${baseSec}.000100`
    expect(
      resolveMessageKey(
        makeMessage({
          messageId: confirmedSecondTs,
          timestamp: confirmedSecondTs,
          sourceText: "Same text",
          author: { status: "resolved", memberId: "U2", displayName: "Bob" },
        }),
      ),
    ).toBe(confirmedSecondTs)
  })

  it("recovers mirrored queued controllers when streaming node detaches during stabilizationTimer and hands off manual stabilization clicks", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const statsUpdates: Array<{ waiting: number; active: number }> = []
    const pendingResolvers = new Map<string, (res: unknown) => void>()

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as {
          type: string
          requestId?: string
          waiting?: number
          active?: number
        }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "update-slack-translation-stats") {
          statsUpdates.push({ waiting: req.waiting ?? 0, active: req.active ?? 0 })
        }
        if (req.type === "translate") {
          if (req.requestId && cb) pendingResolvers.set(req.requestId, cb)
          return undefined
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const channelCopy = makeMessageDom(
      "1700000200.000100",
      "Streaming mirrored",
      `<div data-qa="agent-loading"></div>`,
    )
    const threadWrapper = document.createElement("div")
    threadWrapper.setAttribute("data-qa", "threads_flexpane")
    const threadCopy = makeMessageDom(
      "1700000200.000100",
      "Streaming mirrored",
      `<div data-qa="agent-loading"></div>`,
    )
    threadWrapper.append(threadCopy)
    document.body.append(channelCopy, threadWrapper)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(50)

    expect(channelCopy.textContent).toContain("Translation queued")
    expect(threadCopy.textContent).toContain("Translation queued")

    // Unmount channelCopy before 450ms stabilizationTimer fires -> threadCopy must NOT stay stuck queued
    channelCopy.remove()
    await vi.advanceTimersByTimeAsync(500)
    expect(threadCopy.textContent).not.toContain("Translation queued")
    expect(statsUpdates.at(-1)).toEqual({ waiting: 0, active: 0 })

    // Re-add streaming channelCopy, then click lightning button on channelCopy before stabilization fires
    const channelCopy2 = makeMessageDom(
      "1700000201.000100",
      "Streaming handoff",
      `<div data-qa="agent-loading"></div>`,
    )
    const threadCopy2 = makeMessageDom(
      "1700000201.000100",
      "Streaming handoff",
      `<div data-qa="agent-loading"></div>`,
    )
    threadWrapper.append(threadCopy2)
    document.body.append(channelCopy2)
    await vi.advanceTimersByTimeAsync(50)

    const lightningBtn = channelCopy2.querySelector<HTMLButtonElement>(
      "[data-slacktor-translation] button",
    )!
    lightningBtn.click()
    await vi.advanceTimersByTimeAsync(20)
    expect(pendingResolvers.size).toBe(1)

    // Unmount clicked copy mid-flight -> reconcileJobTargets hands off to connected threadCopy2
    channelCopy2.remove()
    await vi.advanceTimersByTimeAsync(150)
    const handedOffReqId = Array.from(pendingResolvers.keys()).pop()!
    pendingResolvers.get(handedOffReqId)?.({ ok: true, translation: "Streamed handoff done" })
    await vi.advanceTimersByTimeAsync(50)
    expect(threadCopy2.textContent).toContain("Streamed handoff done")

    observer.disconnect()
  })

  it("handles non-invalidation rejections in loadSettingsAndInspect without unhandled rejection", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      if (req.type === "get-public-settings") {
        return Promise.reject(new Error("Could not establish connection."))
      }
      return Promise.resolve({ ok: true })
    })

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on("unhandledRejection", onUnhandled)

    try {
      const { startMessageObserver } = await import("../../src/content/message-observer")
      const observer = startMessageObserver()
      await vi.advanceTimersByTimeAsync(50)

      await chromeMock.runtime.onMessage.__dispatch({ type: "public-settings-changed" })
      await vi.advanceTimersByTimeAsync(50)

      expect(unhandled).toHaveLength(0)
      observer.disconnect()
    } finally {
      process.off("unhandledRejection", onUnhandled)
    }
  })

  it("handles retranslate-visible errors, hidden nodes, unconfigured settings, and priority queue ordering", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-01-01T00:00:10.000Z"))
    const chromeMock = getChromeMock()
    let currentSettings = makePublicSettings()
    let failSettingsOnce = false
    const translateCalls: Array<{ text: string; priority?: boolean }> = []

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as {
          type: string
          priority?: boolean
          message?: { sourceText: string }
        }
        if (req.type === "get-public-settings") {
          if (failSettingsOnce) {
            failSettingsOnce = false
            return Promise.reject(new Error("Transient IPC failure"))
          }
          return Promise.resolve(currentSettings)
        }
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          translateCalls.push({
            text: req.message?.sourceText ?? "",
            priority: req.priority,
          })
          const res = { ok: true, translation: `T:${req.message?.sourceText}` }
          cb?.(res)
          return Promise.resolve(res)
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const nowSec = Math.floor(Date.now() / 1000)
    // 1. Old main-channel messages (older, newest-old)
    const oldMsg1 = makeMessageDom("1700000001.000100", "Old 1")
    const oldMsg2 = makeMessageDom("1700000002.000100", "Old 2")
    // 2. Recent main-channel message (within NEW_MESSAGE_WINDOW_SECONDS = 30s)
    const recentMainMsg = makeMessageDom(`${nowSec - 2}.000100`, "Recent main")
    // 3. Thread panel message (highest automatic priority)
    const threadPanel = document.createElement("div")
    threadPanel.setAttribute("data-qa", "threads_flexpane")
    const threadMsg = makeMessageDom("1700000000.000100", "Thread panel msg")
    threadPanel.append(threadMsg)
    // 4. Hidden message (height === 0)
    const hiddenMsg = makeMessageDom("1700000003.000100", "Hidden msg")
    Object.defineProperty(hiddenMsg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }),
    })
    // 5. Hidden bot message
    const hiddenBotMsg = makeMessageDom(
      "1700000004.000100",
      "Hidden bot",
      `<span class="c-app_badge">APP</span>`,
    )
    Object.defineProperty(hiddenBotMsg, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }),
    })

    document.body.append(oldMsg1, oldMsg2, recentMainMsg, threadPanel, hiddenMsg, hiddenBotMsg)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    // Priority queue order: threadPanel > recentMain > newest-to-oldest timestamps
    expect(translateCalls.map((c) => c.text)).toEqual([
      "Thread panel msg",
      "Recent main",
      "Hidden msg",
      "Old 2",
      "Old 1",
    ])
    // markAutomaticPriorityJobs marks newest 3 timestamps with priority: true (Recent main, Hidden msg, Old 2)
    expect(translateCalls.filter((c) => c.priority === true)).toHaveLength(3)

    // retranslate-visible error handling returns { ok: false, queued: 0 }
    failSettingsOnce = true
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "retranslate-visible", force: true }),
    ).resolves.toEqual({ ok: false, queued: 0 })

    // Hidden nodes are skipped on non-force retranslate-visible and reset/marked-skipped on force: true
    translateCalls.length = 0
    const nonForceRes = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: false,
    })
    await vi.advanceTimersByTimeAsync(150)
    expect(nonForceRes).toEqual({ ok: true, queued: 4 })
    expect(translateCalls.map((c) => c.text)).not.toContain("Hidden msg")

    translateCalls.length = 0
    const forceRes = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: true,
    })
    await vi.advanceTimersByTimeAsync(150)
    expect(forceRes).toEqual({ ok: true, queued: 4 })
    expect(hiddenMsg.textContent).toContain("Slacktor")
    expect(hiddenBotMsg.textContent).toContain("Bot or app message")

    // !settings.configured returns { ok: false, queued: 0 } and force: true resets connected controllers
    currentSettings = makePublicSettings({ configured: false })
    const unconfiguredForceRes = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: true,
    })
    expect(unconfiguredForceRes).toEqual({ ok: false, queued: 0 })
    expect(oldMsg1.textContent).toContain("Slacktor")

    observer.disconnect()
  })

  it("syncs manual click callbacks, recovers orphaned mirrored controllers, and marks isEdited outdated within 3s hydration window", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings({ autoTranslate: false })
    let translateMode: "fail" | "pending" = "fail"
    const pendingResolvers = new Map<string, (res: unknown) => void>()

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; requestId?: string; message?: { sourceText: string } }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          if (translateMode === "fail") {
            cb?.({ ok: false, error: "Temporary failure" })
            return undefined
          }
          if (req.requestId && cb) {
            pendingResolvers.set(req.requestId, cb)
          }
          return undefined
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const channelCopy = makeMessageDom("1700000300.000100", "Manual mirrored")
    const threadWrapper = document.createElement("div")
    threadWrapper.setAttribute("data-qa", "threads_flexpane")
    const threadCopy = makeMessageDom("1700000300.000100", "Manual mirrored")
    threadWrapper.append(threadCopy)

    const hydrationMsg = makeMessageDom("1700000301.000100", "Initial text")
    document.body.append(channelCopy, threadWrapper, hydrationMsg)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(50)

    // 1. Manual click triggers onTranslationError -> syncs retry state to mirrored threadCopy
    const manualBtn = channelCopy.querySelector<HTMLButtonElement>(
      "[data-slacktor-translation] button",
    )!
    manualBtn.click()
    await vi.advanceTimersByTimeAsync(20)
    expect(channelCopy.textContent).toContain("Temporary failure")
    expect(threadCopy.textContent).toContain("Temporary failure")

    // 2. Manual retry while pending -> mirrored threadCopy shows translating spinner;
    // when owning channelCopy unmounts before completion, reconcileOrphanedMirroredControllers resets threadCopy to idle
    translateMode = "pending"
    manualBtn.click()
    await vi.advanceTimersByTimeAsync(20)
    expect(threadCopy.querySelector("[data-slacktor-translation] svg")).not.toBeNull()

    channelCopy.remove()
    await vi.advanceTimersByTimeAsync(150)
    expect(
      threadCopy
        .querySelector<HTMLButtonElement>("[data-slacktor-translation] button")
        ?.getAttribute("aria-label"),
    ).toBe("Translate message")

    // 3. Inside 3s hydration window: edit WITH isEdited (.c-message__edited_label) marks "Message edited" instead of re-hydrating
    const textEl = hydrationMsg.querySelector("[data-qa='message-text']")!
    textEl.innerHTML = `Edited inside window<span class="c-message__edited_label">(edited)</span>`
    await Promise.resolve()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(50)
    expect(hydrationMsg.textContent).toContain("Message edited")

    observer.disconnect()
  })

  it("cancels auto-translation and marks adjacent bot follow-up as skipped when its bot root mounts later", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const translatedIds: string[] = []
    const cancelledIds: string[] = []

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as {
          type: string
          message?: { messageId: string }
          requestId?: string
        }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          translatedIds.push(req.message?.messageId ?? "")
          // Keep request pending so late-mounting bot root can cancel it
          return undefined
        }
        if (req.type === "cancel-translation" && req.requestId) {
          cancelledIds.push(req.requestId)
          cb?.({ ok: true })
          return Promise.resolve({ ok: true })
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const list = document.createElement("div")
    list.className = "c-virtual_list__scroll_container"

    // Mount adjacent bot follow-up FIRST (e.g. scrolling up into a virtualized channel)
    const adjacentWrapper = document.createElement("div")
    adjacentWrapper.className = "c-virtual_list__item"
    adjacentWrapper.setAttribute("role", "listitem")
    adjacentWrapper.style.top = "300px"
    adjacentWrapper.innerHTML = `
      <div data-qa="message_container" data-msg-ts="1700000660.000100" data-msg-channel-id="CBOT1">
        <div class="p-message_pane_message__compact_timestamp--adjacent">
          <a class="c-timestamp" data-ts="1700000660.000100">9:13</a>
        </div>
        <div data-qa="message-text">Weekly bot report</div>
      </div>
    `
    list.append(adjacentWrapper)
    document.body.append(list)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(120)

    const adjacentMsg = adjacentWrapper.querySelector<HTMLElement>("[data-qa='message_container']")!
    expect(translatedIds).toContain("1700000660.000100")

    // Now the bot cluster root mounts above it (even appended later in DOM with smaller top)
    const botRootWrapper = document.createElement("div")
    botRootWrapper.className = "c-virtual_list__item"
    botRootWrapper.setAttribute("role", "listitem")
    botRootWrapper.style.top = "200px"
    botRootWrapper.innerHTML = `
      <div data-qa="message_container" data-msg-ts="1700000600.000100" data-msg-channel-id="CBOT1">
        <a class="c-message_kit__avatar" href="/services/B777"></a>
        <span data-qa="message_sender" data-stringify-text="ReportBot">
          <button data-message-sender="" data-qa="message_sender_name">ReportBot</button>
          <span data-qa="message_sender_app_badge" class="c-app_badge">APP</span>
        </span>
        <div data-qa="message-text">Daily bot report</div>
      </div>
    `
    list.append(botRootWrapper)
    await Promise.resolve()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(50)

    expect(botRootWrapper.textContent).toContain("Not auto-translated: Bot or app message.")
    expect(adjacentMsg.textContent).toContain("Not auto-translated: Bot or app message.")
    expect(cancelledIds.length).toBeGreaterThanOrEqual(1)

    observer.disconnect()
  })

  it("counts mirrored messages once in retranslate-visible and clears timers on pagehide", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings({ autoTranslate: false })

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") return Promise.resolve({ ok: true })
        if (req.type === "translate") {
          const res = { ok: true, translation: "Xin chào" }
          cb?.(res)
          return Promise.resolve(res)
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const channelCopy = makeMessageDom("1700000900.000100", "Mirrored message")
    const threadWrapper = document.createElement("div")
    threadWrapper.setAttribute("data-qa", "threads_flexpane")
    const threadCopy = makeMessageDom("1700000900.000100", "Mirrored message")
    threadWrapper.append(threadCopy)
    document.body.append(channelCopy, threadWrapper)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    // Translate manually once so both mirrored copies are translated
    channelCopy.querySelector<HTMLButtonElement>("[data-slacktor-translation] button")!.click()
    await vi.advanceTimersByTimeAsync(50)

    const res = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: true,
    })
    expect(res).toEqual({ ok: true, queued: 1 })

    // Trigger DOM mutation to schedule reconcileTimer, then dispatch pagehide before 100ms
    const extra = makeMessageDom("1700000901.000100", "Transient")
    document.body.append(extra)
    await Promise.resolve()
    window.dispatchEvent(new Event("pagehide"))
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "update-slack-translation-stats",
      waiting: 0,
      active: 0,
    })
    const callsAfterHide = chromeMock.runtime.sendMessage.mock.calls.length
    await vi.advanceTimersByTimeAsync(200)
    expect(chromeMock.runtime.sendMessage.mock.calls.length).toBe(callsAfterHide)

    observer.disconnect()
  })

  it("acknowledges synchronous runtime messages, preserves mirrored visible state during force retranslate-visible, and enqueues all mirrored copies on expansion toggle", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings({ autoTranslate: false })

    let translateCalls = 0
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; message?: { messageId: string } }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") {
          const res =
            req.message?.messageId === "1700001001.000100" ||
            req.message?.messageId === "1700001002.000100"
              ? { ok: true, cachedTranslation: "Đã dịch sẵn" }
              : { ok: true }
          cb?.(res)
          return Promise.resolve(res)
        }
        if (req.type === "translate") {
          translateCalls += 1
          const res = { ok: true, translation: `Mới ${translateCalls}` }
          cb?.(res)
          return Promise.resolve(res)
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    // Hidden copy BEFORE visible copy (1700001001.000100)
    const hiddenBefore = makeMessageDom("1700001001.000100", "Hidden before")
    Object.defineProperty(hiddenBefore, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ height: 0 }),
    })
    const visibleAfter = makeMessageDom("1700001001.000100", "Hidden before")

    // Visible copy BEFORE hidden copy (1700001002.000100)
    const visibleBefore = makeMessageDom("1700001002.000100", "Visible before")
    const hiddenAfter = makeMessageDom("1700001002.000100", "Visible before")
    Object.defineProperty(hiddenAfter, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ height: 0 }),
    })

    const threadWrapper = document.createElement("div")
    threadWrapper.setAttribute("data-qa", "threads_flexpane")
    threadWrapper.append(visibleAfter, hiddenAfter)
    document.body.append(hiddenBefore, visibleBefore, threadWrapper)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    const retranslateRes = await chromeMock.runtime.onMessage.__dispatch({
      type: "retranslate-visible",
      force: true,
    })
    expect(retranslateRes).toEqual({ ok: true, queued: 2 })
    // While queued before queue run finishes, visibleBefore must remain queued (not reset to "Slacktor")
    expect(visibleBefore.querySelector("[data-slacktor-translation]")?.textContent).not.toBe(
      "Slacktor",
    )
    await vi.advanceTimersByTimeAsync(150)
    expect(translateCalls).toBe(2)
    expect(visibleAfter.textContent).toContain("Mới")
    expect(visibleBefore.textContent).toContain("Mới")

    // Expansion toggle cancels existing job and must enqueue ALL connected mirrored controllers
    publicSettings.autoTranslate = true
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "public-settings-changed" }),
    ).resolves.toEqual({ ok: true })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "set-translation-visibility",
        visible: true,
      }),
    ).resolves.toEqual({ ok: true })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "terminate-slack-translations" }),
    ).resolves.toEqual({ ok: true })

    const expChannel = makeMessageDom(
      "1700001003.000100",
      '<div class="p-rich_text_block">Short intro <button aria-expanded="false">See more</button></div>',
    )
    const expThread = makeMessageDom(
      "1700001003.000100",
      '<div class="p-rich_text_block">Short intro <button aria-expanded="false">See more</button></div>',
    )
    threadWrapper.append(expThread)
    document.body.append(expChannel)
    await vi.advanceTimersByTimeAsync(150)

    expChannel.querySelector<HTMLElement>("[data-qa='message-text']")!.innerHTML =
      '<div class="p-rich_text_block">Short intro expanded full body <button aria-expanded="true">See less</button></div>'
    expThread.querySelector<HTMLElement>("[data-qa='message-text']")!.innerHTML =
      '<div class="p-rich_text_block">Short intro expanded full body <button aria-expanded="true">See less</button></div>'
    await vi.advanceTimersByTimeAsync(20)
    // Before queueRunTimer (80ms) fires, both mirrored copies should be queued (not only expChannel)
    expect(expChannel.querySelector("[data-slacktor-translation]")?.textContent).toBe(
      "Translation queued",
    )
    expect(expThread.querySelector("[data-slacktor-translation]")?.textContent).toBe(
      "Translation queued",
    )
    await vi.advanceTimersByTimeAsync(150)
    expect(expChannel.textContent).toContain("Mới")
    expect(expThread.textContent).toContain("Mới")

    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "set-extension-enabled", enabled: true }),
    ).resolves.toEqual({ ok: true })
    observer.disconnect()
  })

  it("reconciles mirrored controller when manual translation cancels and resets UI on expansion in manual mode", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings({ autoTranslate: false })

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; message?: { messageId: string; sourceText?: string } }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") {
          const isTruncatedCached =
            req.message?.messageId === "1700001102.000100" &&
            !req.message.sourceText?.includes("full body")
          const res = isTruncatedCached
            ? { ok: true, cachedTranslation: "Tóm tắt cũ" }
            : { ok: true }
          cb?.(res)
          return Promise.resolve(res)
        }
        if (req.type === "translate") {
          const res = { ok: false, cancelled: true }
          cb?.(res)
          return Promise.resolve(res)
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const channelCopy = makeMessageDom("1700001101.000100", "Cancelled mirrored msg")
    const threadWrapper = document.createElement("div")
    threadWrapper.setAttribute("data-qa", "threads_flexpane")
    const threadCopy = makeMessageDom("1700001101.000100", "Cancelled mirrored msg")
    threadWrapper.append(threadCopy)

    const expandableCached = makeMessageDom(
      "1700001102.000100",
      '<div class="p-rich_text_block">Cached short <button aria-expanded="false">See more</button></div>',
    )
    document.body.append(channelCopy, threadWrapper, expandableCached)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    expect(expandableCached.textContent).toContain("Tóm tắt cũ")

    // Clicking Translate on channelCopy returns { ok: false, cancelled: true } -> threadCopy must also return to idle
    channelCopy.querySelector<HTMLButtonElement>("[data-slacktor-translation] button")!.click()
    await vi.advanceTimersByTimeAsync(50)
    expect(channelCopy.querySelector("[data-slacktor-translation]")?.textContent).toBe("Slacktor")
    expect(threadCopy.querySelector("[data-slacktor-translation]")?.textContent).toBe("Slacktor")

    // Expanding truncated cached message in manual mode resets stale truncated translation
    expandableCached.querySelector<HTMLElement>("[data-qa='message-text']")!.innerHTML =
      '<div class="p-rich_text_block">Cached short full body <button aria-expanded="true">See less</button></div>'
    await vi.advanceTimersByTimeAsync(50)
    expect(expandableCached.querySelector("[data-slacktor-translation]")?.textContent).toBe(
      "Slacktor",
    )

    // Mutations inside reaction bars must NOT trigger re-inspection or reset translations
    const reactionBar = document.createElement("div")
    reactionBar.className = "c-message_kit__reaction_bar"
    expandableCached.append(reactionBar)
    const observeCallsBefore = chromeMock.runtime.sendMessage.mock.calls.filter(
      (c) => (c[0] as { type: string }).type === "observe-message",
    ).length
    reactionBar.textContent = "👍 1"
    await vi.advanceTimersByTimeAsync(150)
    const observeCallsAfter = chromeMock.runtime.sendMessage.mock.calls.filter(
      (c) => (c[0] as { type: string }).type === "observe-message",
    ).length
    expect(observeCallsAfter).toBe(observeCallsBefore)

    // Disabling and re-enabling extension removes then restores translation UI
    await chromeMock.runtime.onMessage.__dispatch({ type: "set-extension-enabled", enabled: false })
    expect(document.querySelectorAll("[data-slacktor-translation]")).toHaveLength(0)
    await chromeMock.runtime.onMessage.__dispatch({ type: "set-extension-enabled", enabled: true })
    await vi.advanceTimersByTimeAsync(150)
    expect(document.querySelectorAll("[data-slacktor-translation]").length).toBeGreaterThan(0)

    observer.disconnect()
  })

  it("ignores stale observe-message cache results that resolve after cacheEpoch bumps", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings({ autoTranslate: false })
    const observeResolvers: Array<(res: unknown) => void> = []

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string; message?: { messageId: string } }
        if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
        if (req.type === "observe-message") {
          return new Promise((resolve) => {
            observeResolvers.push((value) => {
              cb?.(value)
              resolve(value)
            })
          })
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )

    const node = makeMessageDom("1700002000.000100", "Race target")
    document.body.append(node)

    const { startMessageObserver } = await import("../../src/content/message-observer")
    const observer = startMessageObserver()
    await vi.advanceTimersByTimeAsync(150)

    // Bump cacheEpoch via disable + re-enable before the original observe-message resolves
    await chromeMock.runtime.onMessage.__dispatch({ type: "set-extension-enabled", enabled: false })
    await chromeMock.runtime.onMessage.__dispatch({ type: "set-extension-enabled", enabled: true })
    await vi.advanceTimersByTimeAsync(150)

    expect(observeResolvers.length).toBeGreaterThanOrEqual(2)
    observeResolvers[0]!({ ok: true, cachedTranslation: "STALE CACHE" })
    await vi.advanceTimersByTimeAsync(50)
    expect(node.textContent).not.toContain("STALE CACHE")

    observer.disconnect()
  })
})
