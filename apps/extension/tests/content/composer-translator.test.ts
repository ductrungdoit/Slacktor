import { getChromeMock } from "@test/chrome-mock"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { makePublicSettings } from "../common/fixtures"

function setupComposerDom(): { container: HTMLElement; composer: HTMLElement } {
  const message = document.createElement("div")
  message.setAttribute("data-qa", "message_container")
  message.setAttribute("data-msg-ts", "1700000001.000100")
  message.setAttribute("data-member-id", "U1")
  message.innerHTML = `<div data-qa="message-text">Prior context</div>`

  const container = document.createElement("div")
  container.setAttribute("data-qa", "message_input")
  Object.defineProperty(container, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      top: 300,
      left: 50,
      right: 550,
      bottom: 360,
      width: 500,
      height: 60,
      x: 50,
      y: 300,
      toJSON: () => ({}),
    }),
  })

  const composer = document.createElement("div")
  composer.setAttribute("contenteditable", "true")
  composer.textContent = "Xin chào cả nhóm"
  container.append(composer)

  document.body.append(message, container)
  return { container, composer }
}

describe("content/composer-translator", () => {
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand")
  const originalClipboardEvent = globalThis.ClipboardEvent
  const originalDataTransfer = globalThis.DataTransfer
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform")
  const originalUserAgentData = Object.getOwnPropertyDescriptor(navigator, "userAgentData")

  beforeEach(() => {
    vi.resetModules()
    window.history.pushState({}, "", "/client/T111/C222")
  })

  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"))
    if (originalExecCommand) {
      Object.defineProperty(document, "execCommand", originalExecCommand)
    } else {
      delete (document as { execCommand?: unknown }).execCommand
    }
    globalThis.ClipboardEvent = originalClipboardEvent
    globalThis.DataTransfer = originalDataTransfer
    if (originalPlatform) {
      Object.defineProperty(navigator, "platform", originalPlatform)
    } else {
      delete (navigator as { platform?: unknown }).platform
    }
    if (originalUserAgentData) {
      Object.defineProperty(navigator, "userAgentData", originalUserAgentData)
    } else {
      delete (navigator as { userAgentData?: unknown }).userAgentData
    }
  })

  it("renders Shadow DOM trigger with Ctrl+Q tooltip, translates draft, copies, applies via insertText, and handles Escape", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    const { composer } = setupComposerDom()
    const sentRequests: unknown[] = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      sentRequests.push(msg)
      const req = msg as { type: string }
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        return Promise.resolve({
          ok: true,
          translation: "Hello team",
          backTranslation: "Xin chào cả nhóm",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    // Stub execCommand for jsdom so insertText replaces composer text
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: vi.fn((command: string, _ui?: boolean, value?: string) => {
        if (command === "insertText" && typeof value === "string") {
          composer.textContent = value
          return true
        }
        return false
      }),
    })

    Object.defineProperty(navigator, "platform", { configurable: true, value: "Win32" })
    Object.defineProperty(navigator, "userAgentData", {
      configurable: true,
      value: { platform: "Windows" },
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    // Focus hidden/clipboard elements should be ignored
    const hidden = document.createElement("div")
    hidden.className = "ql-clipboard"
    hidden.setAttribute("contenteditable", "true")
    document.body.append(hidden)
    hidden.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(20)
    expect(document.querySelector("[data-slacktor-composer-ui]")).toBeNull()

    // Focus real composer -> loads settings and renders trigger button
    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const host = document.querySelector("[data-slacktor-composer-ui]")!
    expect(host).not.toBeNull()
    const shadow = host.shadowRoot!
    const trigger = shadow.querySelector<HTMLButtonElement>("button.trigger")!
    expect(trigger).not.toBeNull()
    expect(trigger.dataset.tip).toBe("Translate draft (Ctrl+Q)")
    expect(trigger.title).toBe("Translate draft (Ctrl+Q)")
    expect(trigger.getAttribute("aria-keyshortcuts")).toBe("Control+Q")

    // Click trigger -> sends composer-translate with resolved workspace & channel
    trigger.click()
    await vi.advanceTimersByTimeAsync(30)

    const translateReq = sentRequests.find(
      (item) => (item as { type: string }).type === "composer-translate",
    ) as { thread?: { workspaceId?: string; conversationId?: string } }
    expect(translateReq.thread).toEqual({ workspaceId: "T111", conversationId: "C222" })

    const panel = shadow.querySelector("section.panel")!
    expect(panel.textContent).toContain("Hello team")
    expect(panel.textContent).toContain("Xin chào cả nhóm")
    expect(panel.textContent).toContain("saved to History")

    // Copy translation button
    const copyBtn = shadow.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy English translation"]',
    )!
    copyBtn.click()
    await vi.advanceTimersByTimeAsync(10)
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Hello team")

    // Replace draft button
    const applyBtn = shadow.querySelector<HTMLButtonElement>(
      'button[aria-label="Replace Slack draft with English translation"]',
    )!
    applyBtn.click()
    await vi.advanceTimersByTimeAsync(150)

    expect(composer.textContent).toBe("Hello team")
    expect(shadow.querySelector("section.panel")).toBeNull()
  })

  it("cancels in-flight translation on Escape and hides UI when extension is disabled", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    const { composer } = setupComposerDom()
    const sentRequests: Array<{ type: string; requestId?: string }> = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string; requestId?: string }
      sentRequests.push(req)
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        return new Promise(() => {
          // Stay pending until Escape closes panel
        })
      }
      return Promise.resolve({ ok: true })
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(20)
    expect(shadow.querySelector("section.panel")?.textContent).toContain("Translating…")

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    await vi.advanceTimersByTimeAsync(20)

    expect(shadow.querySelector("section.panel")).toBeNull()
    expect(sentRequests.some((r) => r.type === "cancel-translation")).toBe(true)

    await chromeMock.runtime.onMessage.__dispatch({
      type: "set-extension-enabled",
      enabled: false,
    })
    await vi.advanceTimersByTimeAsync(50)
    expect(shadow.querySelector("button.trigger")).toBeNull()
  })

  it("triggers draft translation on Ctrl+Q / ⌃Q and avoids Cmd+Q or Ctrl+Shift+Q", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" })
    Object.defineProperty(navigator, "userAgentData", {
      configurable: true,
      value: { platform: "macOS" },
    })

    const { composer } = setupComposerDom()
    const sentRequests: Array<{ type: string; text?: string }> = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string; text?: string }
      sentRequests.push(req)
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        return Promise.resolve({
          ok: true,
          translation: "Translated via shortcut",
          backTranslation: "Dịch qua phím tắt",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    const trigger = shadow.querySelector<HTMLButtonElement>("button.trigger")!
    expect(trigger.dataset.tip).toBe("Translate draft (⌃Q)")

    // Cmd+Q and Ctrl+Shift+Q must be ignored
    const cmdQ = new KeyboardEvent("keydown", {
      key: "q",
      code: "KeyQ",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    })
    composer.dispatchEvent(cmdQ)
    const ctrlShiftQ = new KeyboardEvent("keydown", {
      key: "q",
      code: "KeyQ",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    composer.dispatchEvent(ctrlShiftQ)
    await vi.advanceTimersByTimeAsync(20)
    expect(sentRequests.filter((r) => r.type === "composer-translate")).toHaveLength(0)

    // Ctrl+Q / Control+Q triggers translation and cancels default key action
    const ctrlQ = new KeyboardEvent("keydown", {
      key: "q",
      code: "KeyQ",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    composer.dispatchEvent(ctrlQ)
    await vi.advanceTimersByTimeAsync(30)

    expect(ctrlQ.defaultPrevented).toBe(true)
    const translateReqs = sentRequests.filter((r) => r.type === "composer-translate")
    expect(translateReqs).toHaveLength(1)
    expect(translateReqs[0]?.text).toBe("Xin chào cả nhóm")
    expect(shadow.querySelector("section.panel")?.textContent).toContain("Translated via shortcut")
  })

  it("preserves rich formatting across extract, popover preview, rich HTML paste, and insertHTML fallback", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    const { composer } = setupComposerDom()
    composer.innerHTML = [
      `<p>Xin chào <ts-mention data-member-id="U1">@Alice</ts-mention> <strong>cần gấp</strong></p>`,
      `<p><br></p>`,
      `<blockquote>Kiểm tra <a href="https://example.com/runbook">tài liệu</a></blockquote>`,
      `<ul><li>Bước một</li></ul>`,
    ].join("")

    const sentRequests: Array<{ type: string; text?: string }> = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string; text?: string }
      sentRequests.push(req)
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        return Promise.resolve({
          ok: true,
          translation: [
            "Hello @Alice *urgent*",
            "",
            "> Check [the runbook](https://example.com/runbook)",
            "- Step one",
          ].join("\n"),
          backTranslation: "Xin chào @Alice *cần gấp*",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    // Polyfill DataTransfer / ClipboardEvent in jsdom and inspect pasted HTML
    class FakeDataTransfer {
      private map = new Map<string, string>()
      setData(type: string, val: string) {
        this.map.set(type, val)
      }
      getData(type: string) {
        return this.map.get(type) ?? ""
      }
    }
    class FakeClipboardEvent extends Event {
      clipboardData: FakeDataTransfer | null
      constructor(
        type: string,
        init?: { clipboardData?: FakeDataTransfer; bubbles?: boolean; cancelable?: boolean },
      ) {
        super(type, init)
        this.clipboardData = init?.clipboardData ?? null
      }
    }
    globalThis.DataTransfer = FakeDataTransfer as unknown as typeof DataTransfer
    globalThis.ClipboardEvent = FakeClipboardEvent as unknown as typeof ClipboardEvent

    const pastedPayloads: Array<{ html: string; plain: string }> = []
    let handleRichPaste = true
    composer.addEventListener("paste", (event) => {
      const data = (event as unknown as FakeClipboardEvent).clipboardData
      if (!data) return
      const html = data.getData("text/html")
      const plain = data.getData("text/plain")
      pastedPayloads.push({ html, plain })
      if (handleRichPaste && html) {
        event.preventDefault()
        composer.innerHTML = html
      }
    })

    const execCommandCalls: Array<{ command: string; value?: string }> = []
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: vi.fn((command: string, _ui?: boolean, value?: string) => {
        execCommandCalls.push({ command, value })
        if (command === "insertHTML" && typeof value === "string") {
          composer.innerHTML = value
          return true
        }
        return false
      }),
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)

    const translateReq = sentRequests.find((r) => r.type === "composer-translate")
    expect(translateReq?.text).toBe(
      "Xin chào @Alice *cần gấp*\n\n> Kiểm tra [tài liệu](https://example.com/runbook)\n- Bước một",
    )

    const panel = shadow.querySelector("section.panel")!
    expect(panel.querySelector(".text strong")?.textContent).toBe("urgent")
    expect(panel.querySelector(".text ts-mention")?.getAttribute("data-member-id")).toBe("U1")
    expect(panel.querySelector(".text blockquote")?.textContent).toContain("Check the runbook")
    expect(panel.querySelector(".text ul li")?.textContent).toBe("Step one")

    // Apply 1: rich paste preserves HTML structure and mention blot
    shadow
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Replace Slack draft with English translation"]',
      )!
      .click()
    await vi.advanceTimersByTimeAsync(150)

    expect(pastedPayloads[0]?.html).toContain("<strong>urgent</strong>")
    expect(pastedPayloads[0]?.html).toContain('<ts-mention data-member-id="U1">@Alice</ts-mention>')
    expect(pastedPayloads[0]?.html).toContain("<blockquote>")
    expect(composer.querySelector("strong")?.textContent).toBe("urgent")
    expect(composer.querySelector("ts-mention")?.textContent).toBe("@Alice")
    expect(composer.querySelector("ul li")?.textContent).toBe("Step one")

    // Apply 2: when paste does not update the composer, falls back to execCommand("insertHTML")
    composer.innerHTML = `<p>Bản nháp mới <strong>khác</strong></p>`
    handleRichPaste = false
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)
    shadow
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Replace Slack draft with English translation"]',
      )!
      .click()
    await vi.advanceTimersByTimeAsync(220)

    expect(execCommandCalls.some((call) => call.command === "insertHTML")).toBe(true)
    expect(composer.querySelector("blockquote")).not.toBeNull()
  })

  it("blocks Ctrl+Q and hides trigger when privacyConsent is false or provider is unconfigured", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const unconsented = makePublicSettings({ privacyConsent: false })

    const { composer } = setupComposerDom()
    const sentRequests: Array<{ type: string }> = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      sentRequests.push(req)
      if (req.type === "get-public-settings") return Promise.resolve(unconsented)
      return Promise.resolve({ ok: true })
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    expect(
      document
        .querySelector("[data-slacktor-composer-ui]")
        ?.shadowRoot?.querySelector("button.trigger") ?? null,
    ).toBeNull()

    composer.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "q",
        code: "KeyQ",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await vi.advanceTimersByTimeAsync(20)
    expect(sentRequests.filter((r) => r.type === "composer-translate")).toHaveLength(0)

    // Now test configured: false
    const unconfigured = makePublicSettings({ privacyConsent: true, configured: false })
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      sentRequests.push(req)
      if (req.type === "get-public-settings") return Promise.resolve(unconfigured)
      return Promise.resolve({ ok: true })
    })
    await chromeMock.runtime.onMessage.__dispatch({ type: "public-settings-changed" })
    await vi.advanceTimersByTimeAsync(30)
    composer.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "q",
        code: "KeyQ",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await vi.advanceTimersByTimeAsync(20)
    expect(sentRequests.filter((r) => r.type === "composer-translate")).toHaveLength(0)
  })

  it("resolves thread metadata inside dedicated thread panel and isolates non-thread flexpanes", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()

    const mainMsg = document.createElement("div")
    mainMsg.setAttribute("data-qa", "message_container")
    mainMsg.setAttribute("data-msg-channel-id", "CMAIN")
    mainMsg.setAttribute("data-msg-ts", "1700000001.000100")
    mainMsg.innerHTML = `<div data-qa="message-text">Main channel</div>`

    const threadPanel = document.createElement("div")
    threadPanel.setAttribute("data-qa", "threads_flexpane")
    threadPanel.innerHTML = `
      <div data-qa="message_container" data-msg-channel-id="CTHREAD" data-msg-ts="1700000010.000100">
        <a class="c-timestamp" href="/archives/CTHREAD/p1700000010000100?thread_ts=1700000010.000100">Root</a>
        <div data-qa="message-text">Root msg</div>
      </div>
      <div data-qa="message_input"><div contenteditable="true">Reply draft</div></div>
    `
    const threadInput = threadPanel.querySelector<HTMLElement>("[data-qa='message_input']")!
    Object.defineProperty(threadInput, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        top: 300,
        left: 50,
        right: 550,
        bottom: 360,
        width: 500,
        height: 60,
        x: 50,
        y: 300,
        toJSON: () => ({}),
      }),
    })
    const threadComposer = threadInput.querySelector<HTMLElement>("[contenteditable='true']")!

    const genericFlex = document.createElement("div")
    genericFlex.className = "p-flexpane"
    genericFlex.innerHTML = `
      <div data-qa="message_container" data-msg-channel-id="CFLEX" data-msg-ts="1700000020.000100">
        <div data-qa="message-text">Flex msg</div>
      </div>
      <div data-qa="message_input"><div contenteditable="true">Flex draft</div></div>
    `
    const flexInput = genericFlex.querySelector<HTMLElement>("[data-qa='message_input']")!
    Object.defineProperty(flexInput, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        top: 300,
        left: 50,
        right: 550,
        bottom: 360,
        width: 500,
        height: 60,
        x: 50,
        y: 300,
        toJSON: () => ({}),
      }),
    })
    const flexComposer = flexInput.querySelector<HTMLElement>("[contenteditable='true']")!

    document.body.append(mainMsg, threadPanel, genericFlex)

    const sentThreads: Array<unknown> = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string; thread?: unknown }
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        sentThreads.push(req.thread)
        return Promise.resolve({
          ok: true,
          translation: "Reply",
          backTranslation: "Trả lời",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    threadComposer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)
    document
      .querySelector("[data-slacktor-composer-ui]")!
      .shadowRoot!.querySelector<HTMLButtonElement>("button.trigger")!
      .click()
    await vi.advanceTimersByTimeAsync(30)

    expect(sentThreads[0]).toEqual({
      workspaceId: "T111",
      conversationId: "CTHREAD",
      threadRootTs: "1700000010.000100",
    })

    flexComposer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)
    document
      .querySelector("[data-slacktor-composer-ui]")!
      .shadowRoot!.querySelector<HTMLButtonElement>("button.trigger")!
      .click()
    await vi.advanceTimersByTimeAsync(30)

    expect(sentThreads[1]).toEqual({
      workspaceId: "T111",
      conversationId: "CFLEX",
    })
  })

  it("clears stale result when refresh fails after draft edit, renders error states, and triggers undo when apply fails", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const { composer } = setupComposerDom()

    let mode: "ok" | "fail-error" | "fail-undefined" | "fail-invalidated" = "ok"
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        if (mode === "ok") {
          return Promise.resolve({
            ok: true,
            translation: "Hello team",
            backTranslation: "Xin chào cả nhóm",
            targetLanguage: "English",
            backTranslationLanguage: "Vietnamese",
            historySaved: true,
          })
        }
        if (mode === "fail-error") {
          return Promise.resolve({ ok: false, error: "Rate limited" })
        }
        if (mode === "fail-undefined") {
          return Promise.resolve(undefined)
        }
        return Promise.reject(new Error("Extension context invalidated."))
      }
      return Promise.resolve({ ok: true })
    })

    const undoCalls: string[] = []
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: vi.fn((command: string) => {
        if (command === "undo") {
          undoCalls.push("undo")
          composer.textContent = "Xin chào cả nhóm"
          return true
        }
        // Reject insertText so apply exhausts fallbacks
        composer.textContent = ""
        return false
      }),
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)

    // Apply fails -> calls execCommand("undo") and renders applyError while keeping translation
    shadow
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Replace Slack draft with English translation"]',
      )!
      .click()
    await vi.advanceTimersByTimeAsync(300)
    expect(undoCalls.length).toBeGreaterThan(0)
    expect(shadow.querySelector('[role="alert"]')?.textContent).toContain(
      "Slack rejected the inserted text",
    )
    expect(shadow.querySelector("section.panel")?.textContent).toContain("Hello team")

    // Edit draft and fail refresh -> stale result for old draft must be cleared (not shown or applicable)
    composer.textContent = "Updated completely different draft"
    mode = "fail-error"
    shadow
      .querySelector<HTMLButtonElement>('button[aria-label="Translate the current draft again"]')!
      .click()
    await vi.advanceTimersByTimeAsync(30)

    expect(shadow.querySelector('[role="alert"]')?.textContent).toContain("Rate limited")
    expect(shadow.querySelector("section.panel")?.textContent).not.toContain("Hello team")
    expect(
      shadow.querySelector('button[aria-label="Replace Slack draft with English translation"]'),
    ).toBeNull()

    // Undefined response & invalidated error
    mode = "fail-undefined"
    shadow
      .querySelector<HTMLButtonElement>('button[aria-label="Translate the current draft again"]')!
      .click()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector('[role="alert"]')?.textContent).toContain("did not respond")

    mode = "fail-invalidated"
    shadow
      .querySelector<HTMLButtonElement>('button[aria-label="Translate the current draft again"]')!
      .click()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector('[role="alert"]')?.textContent).toContain("Reload Slack")
  })

  it("neutralizes untrusted LLM links, manages dialog/tooltip Escape & Tab focus, and closes when composer empties or disconnects", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const { composer, container } = setupComposerDom()
    composer.innerHTML = `<p>Check <a href="https://trusted.example/guide">guide</a></p>`

    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        return Promise.resolve({
          ok: true,
          translation:
            "Check [guide](https://trusted.example/guide) and [bonus](https://evil.example/phish)",
          backTranslation: "Kiểm tra",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const host = document.querySelector("[data-slacktor-composer-ui]")!
    const shadow = host.shadowRoot!
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)

    const panel = shadow.querySelector<HTMLElement>("section.panel")!
    // SEC-03.1: trusted link has target="_blank" rel="noopener noreferrer"; untrusted link is neutralized
    const links = panel.querySelectorAll<HTMLAnchorElement>(".text a")
    expect(links).toHaveLength(1)
    expect(links[0]!.getAttribute("href")).toBe("https://trusted.example/guide")
    expect(links[0]!.getAttribute("target")).toBe("_blank")
    expect(links[0]!.getAttribute("rel")).toBe("noopener noreferrer")
    expect(panel.textContent).toContain("bonus (https://evil.example/phish)")

    // A11Y-01: focus moved into dialog on open
    expect(document.activeElement).toBe(host)
    expect(panel.contains(shadow.activeElement)).toBe(true)

    // A11Y-01: preserve focus on Copy button when renderPanel updates copiedKey
    const copyBtn = shadow.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy English translation"]',
    )!
    copyBtn.focus()
    copyBtn.click()
    await vi.advanceTimersByTimeAsync(20)
    expect(shadow.activeElement?.getAttribute("aria-label")).toBe("Copy English translation")

    // A11Y-01: Tab wraps inside dialog
    const focusables = Array.from(
      panel.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    )
    focusables[focusables.length - 1]!.focus()
    const tabEvent = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })
    document.dispatchEvent(tabEvent)
    expect(tabEvent.defaultPrevented).toBe(true)
    expect(shadow.activeElement).toBe(focusables[0])

    // A11Y-01: Shift+Tab wraps backward from first to last focusable
    const shiftTabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    document.dispatchEvent(shiftTabEvent)
    expect(shiftTabEvent.defaultPrevented).toBe(true)
    expect(shadow.activeElement).toBe(focusables[focusables.length - 1])

    // A11Y-10: Escape dismisses open tooltip before closing dialog
    focusables[0]!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    const tip = shadow.querySelector<HTMLElement>(".tip")!
    expect(tip.style.display).toBe("block")

    const escTip = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    document.dispatchEvent(escTip)
    expect(tip.style.display).toBe("none")
    expect(shadow.querySelector("section.panel")).not.toBeNull()

    // Second Escape closes dialog, stops propagation, and restores focus to composer
    const parentSpy = vi.fn()
    document.body.addEventListener("keydown", parentSpy)
    const escClose = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    composer.dispatchEvent(escClose)
    await vi.advanceTimersByTimeAsync(20)
    expect(shadow.querySelector("section.panel")).toBeNull()
    expect(document.activeElement).toBe(composer)
    expect(parentSpy).not.toHaveBeenCalled()
    document.body.removeEventListener("keydown", parentSpy)

    // Re-open, then empty composer -> closes panel
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("section.panel")).not.toBeNull()
    composer.textContent = ""
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("section.panel")).toBeNull()

    // Re-populate, re-open, then disconnect composer -> closes panel and hides trigger
    composer.textContent = "Another draft"
    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("section.panel")).not.toBeNull()
    container.remove()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("section.panel")).toBeNull()
    expect(shadow.querySelector("button.trigger")).toBeNull()
  })

  it("handles plaintext-only composer, insertText/insertPlainPaste fallbacks 3-4, applying re-entrancy guard, /thread/<cid>-<ts> route fallback, and refreshSettings errors", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    let settingsMode: "ok" | "non-invalidated-error" = "ok"
    const publicSettings = makePublicSettings()

    // Dedicated empty thread panel on /client/T999/thread/C888-1700000099.000100
    window.history.pushState({}, "", "/client/T999/thread/C888-1700000099.000100")
    const threadPanel = document.createElement("div")
    threadPanel.setAttribute("data-qa", "threads_flexpane")
    const container = document.createElement("div")
    container.setAttribute("data-qa", "message_input")
    Object.defineProperty(container, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        top: 300,
        left: 50,
        right: 550,
        bottom: 360,
        width: 500,
        height: 60,
        x: 50,
        y: 300,
        toJSON: () => ({}),
      }),
    })
    const composer = document.createElement("div")
    composer.setAttribute("contenteditable", "plaintext-only")
    composer.textContent = "Xin chào *team*"
    container.append(composer)
    threadPanel.append(container)
    document.body.append(threadPanel)

    const sentThreads: Array<unknown> = []
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string; thread?: unknown }
      if (req.type === "get-public-settings") {
        if (settingsMode === "non-invalidated-error") {
          return Promise.reject(new Error("Receiving end does not exist."))
        }
        return Promise.resolve(publicSettings)
      }
      if (req.type === "composer-translate") {
        sentThreads.push(req.thread)
        return Promise.resolve({
          ok: true,
          translation: "Hello *team*\nLine 2",
          backTranslation: "Xin chào *team*\nDòng 2",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    // Polyfill DataTransfer / ClipboardEvent in jsdom
    class FakeDataTransfer {
      private map = new Map<string, string>()
      setData(type: string, val: string) {
        this.map.set(type, val)
      }
      getData(type: string) {
        return this.map.get(type) ?? ""
      }
    }
    class FakeClipboardEvent extends Event {
      clipboardData: FakeDataTransfer | null
      constructor(
        type: string,
        init?: { clipboardData?: FakeDataTransfer; bubbles?: boolean; cancelable?: boolean },
      ) {
        super(type, init)
        this.clipboardData = init?.clipboardData ?? null
      }
    }
    globalThis.DataTransfer = FakeDataTransfer as unknown as typeof DataTransfer
    globalThis.ClipboardEvent = FakeClipboardEvent as unknown as typeof ClipboardEvent

    const pastedPayloads: Array<{ html: string; plain: string }> = []
    let acceptPlainPaste = false
    composer.addEventListener("paste", (event) => {
      const data = (event as unknown as FakeClipboardEvent).clipboardData
      if (!data) return
      const html = data.getData("text/html")
      const plain = data.getData("text/plain")
      pastedPayloads.push({ html, plain })
      if (acceptPlainPaste && !html && plain) {
        composer.textContent = plain
      }
    })

    const execCommandCalls: Array<{ command: string; value?: string }> = []
    let acceptInsertText = true
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: vi.fn((command: string, _ui?: boolean, value?: string) => {
        execCommandCalls.push({ command, value })
        if (command === "insertText" && acceptInsertText && typeof value === "string") {
          composer.textContent = value
          return true
        }
        return false
      }),
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    // 1. Focus plaintext-only composer -> loads settings, renders trigger, resolves /thread/<cid>-<ts> fallback
    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)

    expect(sentThreads[0]).toEqual({
      workspaceId: "T999",
      conversationId: "C888",
      threadRootTs: "1700000099.000100",
    })

    // Click Apply twice rapidly -> applying re-entrancy guard prevents duplicate insertText calls;
    // plaintext-only skips rich HTML paste/insertHTML and goes straight to insertText
    const applyBtn = shadow.querySelector<HTMLButtonElement>(
      'button[aria-label="Replace Slack draft with English translation"]',
    )!
    applyBtn.click()
    applyBtn.click()
    await vi.advanceTimersByTimeAsync(150)

    expect(pastedPayloads).toHaveLength(0)
    expect(execCommandCalls.filter((c) => c.command === "insertHTML")).toHaveLength(0)
    expect(execCommandCalls.filter((c) => c.command === "insertText")).toHaveLength(1)
    expect(composer.textContent).toBe("Hello team\nLine 2")

    // 2. Standard contenteditable="true" composer with formatted translation falling through attempts 1-2 to attempt 3 (insertText) and then attempt 4 (insertPlainPaste)
    composer.setAttribute("contenteditable", "true")
    composer.innerHTML = "<p>Xin chào <strong>nhóm</strong></p>"
    execCommandCalls.length = 0
    pastedPayloads.length = 0
    acceptInsertText = true

    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)
    shadow
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Replace Slack draft with English translation"]',
      )!
      .click()
    await vi.advanceTimersByTimeAsync(350)

    // Attempt 1 (rich paste) + Attempt 2 (insertHTML) failed -> Attempt 3 (insertText) succeeded
    expect(pastedPayloads[0]?.html.length).toBeGreaterThan(0)
    expect(execCommandCalls.some((c) => c.command === "insertHTML")).toBe(true)
    expect(execCommandCalls.some((c) => c.command === "insertText")).toBe(true)
    expect(composer.textContent).toBe("Hello team\nLine 2")

    // Now fail Attempt 3 (insertText) too -> Attempt 4 (insertPlainPaste) succeeds
    composer.innerHTML = "<p>Xin chào <strong>lần nữa</strong></p>"
    execCommandCalls.length = 0
    pastedPayloads.length = 0
    acceptInsertText = false
    acceptPlainPaste = true

    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)
    shadow
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Replace Slack draft with English translation"]',
      )!
      .click()
    await vi.advanceTimersByTimeAsync(450)

    expect(pastedPayloads.some((p) => p.html === "" && p.plain === "Hello team\nLine 2")).toBe(true)
    expect(composer.textContent).toBe("Hello team\nLine 2")

    // 3. refreshSettings non-invalidation error clears settings and closes open panel without terminating
    shadow.querySelector<HTMLButtonElement>("button.trigger")!.click()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("section.panel")).not.toBeNull()

    settingsMode = "non-invalidated-error"
    await chromeMock.runtime.onMessage.__dispatch({ type: "public-settings-changed" })
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("section.panel")).toBeNull()
    expect(shadow.querySelector("button.trigger")).toBeNull()

    // Recovers when settings succeed again (proving shutdownComposerTranslator was not triggered)
    settingsMode = "ok"
    await chromeMock.runtime.onMessage.__dispatch({ type: "public-settings-changed" })
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector("button.trigger")).not.toBeNull()
  })

  it("places trigger in the composer bottom toolbar left of Send/Schedule and anchors panel above any top banner", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      if (req.type === "get-public-settings") return Promise.resolve(makePublicSettings())
      if (req.type === "composer-translate") {
        return Promise.resolve({
          ok: true,
          translation: "Updated draft",
          backTranslation: "Draft text",
          targetLanguage: "English",
          backTranslationLanguage: "Vietnamese",
          historySaved: true,
        })
      }
      return Promise.resolve({ ok: true })
    })

    const mockRect = (
      el: HTMLElement,
      rect: { top: number; left: number; width: number; height: number },
    ) => {
      Object.defineProperty(el, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          top: rect.top,
          left: rect.left,
          right: rect.left + rect.width,
          bottom: rect.top + rect.height,
          width: rect.width,
          height: rect.height,
          x: rect.left,
          y: rect.top,
          toJSON: () => ({}),
        }),
      })
    }

    const shell = document.createElement("div")
    shell.className = "p-composer"
    mockRect(shell, { top: 444, left: 20, width: 880, height: 146 })

    const banner = document.createElement("div")
    banner.textContent = "External members notice"
    mockRect(banner, { top: 444, left: 20, width: 880, height: 36 })

    const box = document.createElement("div")
    box.className = "c-wysiwyg_container"
    mockRect(box, { top: 480, left: 20, width: 880, height: 110 })

    const inputContainer = document.createElement("div")
    inputContainer.setAttribute("data-qa", "message_input")
    mockRect(inputContainer, { top: 486, left: 28, width: 864, height: 42 })

    const composer = document.createElement("div")
    composer.setAttribute("contenteditable", "true")
    composer.textContent = "Draft text"
    inputContainer.append(composer)

    const footer = document.createElement("div")
    footer.className = "c-wysiwyg_container__footer"
    mockRect(footer, { top: 550, left: 28, width: 864, height: 36 })

    const attachBtn = document.createElement("button")
    attachBtn.type = "button"
    mockRect(attachBtn, { top: 554, left: 28, width: 28, height: 28 })

    const formatBtn = document.createElement("button")
    formatBtn.type = "button"
    mockRect(formatBtn, { top: 554, left: 64, width: 28, height: 28 })

    const scheduleBtn = document.createElement("button")
    scheduleBtn.type = "button"
    scheduleBtn.setAttribute("data-qa", "texty_send_later_button")
    mockRect(scheduleBtn, { top: 554, left: 828, width: 28, height: 28 })

    const sendBtn = document.createElement("button")
    sendBtn.type = "button"
    sendBtn.setAttribute("data-qa", "texty_send_button")
    mockRect(sendBtn, { top: 554, left: 862, width: 28, height: 28 })

    footer.append(attachBtn, formatBtn, scheduleBtn, sendBtn)
    box.append(inputContainer, footer)
    shell.append(banner, box)
    document.body.append(shell)

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)

    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    const trigger = shadow.querySelector<HTMLButtonElement>("button.trigger")!
    expect(trigger.classList.contains("in-footer")).toBe(true)
    // Vertically aligned with Schedule/Send (top 554, height 28) and placed 6px left of Schedule (828 - 28 - 6 = 794)
    expect(trigger.style.top).toBe("554px")
    expect(trigger.style.left).toBe("794px")

    // Opening panel anchors it above the outer banner (444 - 6 = 438), not inside the footer
    trigger.click()
    await vi.advanceTimersByTimeAsync(30)
    const panel = shadow.querySelector<HTMLElement>("section.panel")!
    expect(panel.style.bottom).toBe(`${Math.max(0, window.innerHeight - 438)}px`)

    // When the footer is too narrow between left buttons and right cluster, falls back cleanly above the banner
    mockRect(formatBtn, { top: 554, left: 768, width: 28, height: 28 })
    window.dispatchEvent(new Event("resize"))
    await vi.advanceTimersByTimeAsync(30)
    expect(trigger.classList.contains("in-footer")).toBe(false)
    expect(Number.parseFloat(trigger.style.top)).toBeLessThan(444)

    // When all footer buttons are tightly packed in a very narrow thread composer, also falls back above the banner
    mockRect(shell, { top: 444, left: 20, width: 160, height: 146 })
    mockRect(banner, { top: 444, left: 20, width: 160, height: 36 })
    mockRect(box, { top: 480, left: 20, width: 160, height: 110 })
    mockRect(inputContainer, { top: 486, left: 28, width: 144, height: 42 })
    mockRect(attachBtn, { top: 554, left: 28, width: 28, height: 28 })
    mockRect(formatBtn, { top: 554, left: 60, width: 28, height: 28 })
    mockRect(scheduleBtn, { top: 554, left: 100, width: 28, height: 28 })
    mockRect(sendBtn, { top: 554, left: 134, width: 28, height: 28 })
    window.dispatchEvent(new Event("resize"))
    await vi.advanceTimersByTimeAsync(30)
    expect(trigger.classList.contains("in-footer")).toBe(false)
    expect(Number.parseFloat(trigger.style.top)).toBeLessThan(444)

    // Detaches runtime message listener on pagehide
    window.dispatchEvent(new Event("pagehide"))
    expect(chromeMock.runtime.onMessage.removeListener).toHaveBeenCalledTimes(1)
  })

  it("ignores stale responses, shows outdated/unsaved-history states, closes on cancel, and skips message edit boxes", async () => {
    vi.useFakeTimers()
    const chromeMock = getChromeMock()
    const publicSettings = makePublicSettings()
    const { composer } = setupComposerDom()
    composer.innerHTML = "<p>First draft</p>"

    // Message inline edit box must NOT attach composer translator UI
    const editWrapper = document.createElement("div")
    editWrapper.className = "c-message__editor"
    const editBox = document.createElement("div")
    editBox.setAttribute("contenteditable", "true")
    editWrapper.append(editBox)
    document.body.append(editWrapper)

    let resolveReq!: (res: unknown) => void
    let callIdx = 0
    chromeMock.runtime.sendMessage.mockImplementation((msg: unknown) => {
      const req = msg as { type: string }
      if (req.type === "get-public-settings") return Promise.resolve(publicSettings)
      if (req.type === "composer-translate") {
        callIdx += 1
        if (callIdx === 1) {
          return new Promise((resolve) => {
            resolveReq = resolve
          })
        }
        if (callIdx === 2) {
          return Promise.resolve({
            ok: true,
            translation: "Draft V2 EN",
            backTranslation: "Bản nháp V2",
            targetLanguage: "English",
            backTranslationLanguage: "Vietnamese",
            historySaved: false,
          })
        }
        return Promise.resolve({ ok: false, error: "Cancelled", cancelled: true })
      }
      return Promise.resolve({ ok: true })
    })

    const { startComposerTranslator } = await import("../../src/content/composer-translator")
    startComposerTranslator()

    editBox.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(20)
    expect(document.querySelector("[data-slacktor-composer-ui]")).toBeNull()

    composer.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)
    const shadow = document.querySelector("[data-slacktor-composer-ui]")!.shadowRoot!
    const trigger = shadow.querySelector<HTMLButtonElement>("button.trigger")!

    // Request 1 stays pending -> close panel -> edit draft -> click trigger for Request 2 (historySaved: false)
    trigger.click()
    await vi.advanceTimersByTimeAsync(20)
    shadow
      .querySelector<HTMLButtonElement>('button[aria-label="Close the Slacktor translation"]')!
      .click()
    await vi.advanceTimersByTimeAsync(20)
    composer.innerHTML = "<p>Second draft</p>"
    composer.dispatchEvent(new Event("input", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(20)
    trigger.click()
    await vi.advanceTimersByTimeAsync(30)

    // Resolving stale Request 1 must NOT overwrite Request 2 result
    resolveReq({
      ok: true,
      translation: "STALE V1",
      backTranslation: "STALE",
      targetLanguage: "English",
      backTranslationLanguage: "Vietnamese",
      historySaved: true,
    })
    await vi.advanceTimersByTimeAsync(20)
    expect(shadow.textContent).toContain("Draft V2 EN")
    expect(shadow.textContent).not.toContain("STALE V1")
    expect(shadow.textContent).toContain("it could not be saved to History")

    // Editing composer while panel is open shows outdated banner
    composer.innerHTML = "<p>Edited after translation</p>"
    composer.dispatchEvent(new Event("input", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.textContent).toContain("Draft changed since this translation. Translate again.")

    // { ok: false, cancelled: true } closes panel cleanly
    shadow
      .querySelector<HTMLButtonElement>('button[aria-label="Translate the current draft again"]')!
      .click()
    await vi.advanceTimersByTimeAsync(30)
    expect(shadow.querySelector(".panel")).toBeNull()
  })
})
