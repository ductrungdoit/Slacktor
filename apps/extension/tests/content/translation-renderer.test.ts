import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { extractMessage } from "../../src/content/slack-adapter"
import { SAME_LANGUAGE_SENTINEL } from "../../src/shared/types"
import { makeMessage } from "../common/fixtures"

describe("content/translation-renderer", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("formats HTML safely with inline styles, code blocks, lists, quotes, forwarded cards, and harvested https emojis", async () => {
    const emojiImg = document.createElement("img")
    emojiImg.className = "c-emoji"
    emojiImg.alt = ":rocket:"
    emojiImg.setAttribute("src", "https://a.slack-edge.com/rocket.png")

    const unsafeEmojiImg = document.createElement("img")
    unsafeEmojiImg.className = "c-emoji"
    unsafeEmojiImg.alt = ":xss:"
    unsafeEmojiImg.setAttribute("src", "javascript:alert(1)")

    document.body.append(emojiImg, unsafeEmojiImg)

    const { formatTranslationHtml, harvestEmojis } =
      await import("../../src/content/translation-renderer")
    harvestEmojis(document)

    const html = formatTranslationHtml(
      [
        "<script>alert(1)</script> *bold* **double** _italic_ ~strike~ ~~dstrike~~ `code` snake_case_var",
        "[@Alice](slack://mention) [#dev](slack://channel) [Docs](https://example.com) [spec.pdf](slack://file) mailto:a@b.com",
        ":rocket: :xss:",
        "- item 1",
        "  - sub item",
        "```ts",
        "const a = 1 < 2",
        "```",
        "> quoted",
        ">> nested quote",
        "\\> escaped quote",
        "> ↳ Bob:\n> Forwarded body",
      ].join("\n"),
    )

    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).toContain("<strong>bold</strong> <strong>double</strong>")
    expect(html).toContain("<em>italic</em>")
    expect(html).toContain("<del>strike</del> <del>dstrike</del>")
    expect(html).toContain("snake_case_var")
    expect(html).not.toContain("<em>case</em>")
    expect(html).toContain('<code class="c-mrkdwn__code"')
    expect(html).toContain('<span class="c-member_slug"')
    expect(html).toContain('<span class="c-channel_name"')
    expect(html).toContain('<span class="c-link_pill"')
    expect(html).toContain('<span class="c-file_pill"')
    expect(html).toContain('src="https://a.slack-edge.com/rocket.png"')
    expect(html).not.toContain("javascript:alert(1)")
    expect(html).toContain("slacktor-list--nested")
    expect(html).toContain('<pre class="c-mrkdwn__pre')
    expect(html).toContain('class="c-mrkdwn__quote_group"')
    expect(html).toContain('class="slacktor-forwarded-card"')
  })

  it("renders standalone horizontal dividers as Slack separator elements while keeping --- inside code blocks", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const dividerHtml = formatTranslationHtml(
      [
        "*Header*",
        "",
        "---",
        "",
        "*Section A*",
        "```yaml",
        "---",
        "key: value",
        "```",
        "---",
        "*Section B*",
      ].join("\n"),
    )

    expect(dividerHtml.match(/role="separator"/g)).toHaveLength(2)
    expect(dividerHtml).toContain('data-stringify-type="divider"')
    expect(dividerHtml).toContain('class="p-rich_text_divider"')
    expect(dividerHtml).toContain("<code>---\nkey: value</code>")
    expect(dividerHtml).not.toContain("c-mrkdwn__br")
  })

  it("manages placeholder lifecycle, controller states, copy cleanup, and cancellation", async () => {
    const chromeMock = getChromeMock()
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const payload = msg as { type: string }
      if (payload.type === "translate") {
        cb?.({ ok: true, translation: "Xin chào [@Bob](slack://mention)!" })
      } else {
        cb?.({ ok: true })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { renderPlaceholder, setTranslationLanguage } =
      await import("../../src/content/translation-renderer")

    const messageNode = document.createElement("div")
    messageNode.setAttribute("data-qa", "message_container")
    const anchor = document.createElement("div")
    anchor.setAttribute("data-qa", "message-text")
    messageNode.append(anchor)
    document.body.append(messageNode)

    const onComplete = vi.fn()
    const onStart = vi.fn()
    const onEnd = vi.fn()
    const controller = renderPlaceholder(
      messageNode,
      anchor,
      makeMessage(),
      async () => undefined,
      onComplete,
      onStart,
      undefined,
      onEnd,
    )!

    expect(controller).toBeDefined()
    expect(controller.isConnected()).toBe(true)

    const host = messageNode.querySelector<HTMLElement>("[data-slacktor-translation]")!
    expect(host.lang).toBe("vi")
    setTranslationLanguage("Japanese")
    expect(host.lang).toBe("ja")
    setTranslationLanguage("UnknownLang")
    expect(host.hasAttribute("lang")).toBe(false)

    // Queued -> prioritized -> apiStarted -> completed
    const onPrioritize = vi.fn()
    controller.markQueued(onPrioritize)
    expect(controller.isQueued?.()).toBe(true)
    expect(host.textContent).toContain("Translation queued")

    controller.markPrioritized(false, false, false)
    expect(controller.isTranslating?.()).toBe(true)
    controller.markApiStarted()
    expect(controller.isApiStarted?.()).toBe(true)

    const result = await controller.run()
    expect(result).toBe("Xin chào [@Bob](slack://mention)!")
    expect(controller.isTranslated?.()).toBe(true)
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledWith("Xin chào [@Bob](slack://mention)!")
    expect(onEnd).toHaveBeenCalledTimes(1)

    // Copy action strips slack:// markdown wrappers
    const copyButton = host.querySelector<HTMLButtonElement>("[data-slacktor-copy-action]")!
    copyButton.click()
    await Promise.resolve()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Xin chào @Bob!")

    // Other visual states
    controller.applyTranslation(SAME_LANGUAGE_SENTINEL)
    expect(host.textContent).toContain("Already in target language")
    expect(controller.isTranslated?.()).toBe(true)

    controller.markSkipped("Not auto-translated: Bot or app message.")
    expect(host.textContent).toContain("Bot or app message")

    controller.markOutdated?.()
    expect(host.textContent).toContain("Message edited")

    controller.markStopped()
    expect(host.textContent).toContain("Translation stopped.")

    controller.showRetry?.("Provider error")
    expect(host.textContent).toContain("Provider error")

    controller.reset()
    expect(host.textContent).toContain("Slacktor")
  })

  it("cancels in-flight translation requests and reuses existing connected controllers", async () => {
    const chromeMock = getChromeMock()
    let resolveTranslate: ((res: unknown) => void) | undefined
    const sentMessages: unknown[] = []
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      sentMessages.push(msg)
      const payload = msg as { type: string }
      if (payload.type === "translate") {
        resolveTranslate = cb
        return undefined
      }
      cb?.({ ok: true })
      return Promise.resolve({ ok: true })
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { renderPlaceholder } = await import("../../src/content/translation-renderer")
    const messageNode = document.createElement("div")
    const anchor = document.createElement("div")
    messageNode.append(anchor)
    document.body.append(messageNode)

    const ctrl1 = renderPlaceholder(messageNode, anchor, makeMessage(), async () => undefined)!
    const ctrl2 = renderPlaceholder(messageNode, anchor, makeMessage(), async () => undefined)!
    expect(ctrl2).toBe(ctrl1)

    const inFlight = ctrl1.runUrgent()
    await Promise.resolve()
    ctrl1.cancel()
    resolveTranslate?.({ ok: true, translation: "Late result" })
    await expect(inFlight).resolves.toBeUndefined()
    expect(sentMessages.some((m) => (m as { type: string }).type === "cancel-translation")).toBe(
      true,
    )
  })

  it("preserves escaped > and (edited) inside code blocks and sanitizes unsafe links and svg data emojis", async () => {
    const svgEmoji = document.createElement("img")
    svgEmoji.className = "c-emoji"
    svgEmoji.alt = ":svg:"
    svgEmoji.setAttribute("src", "data:image/svg+xml,<svg></svg>")
    document.body.append(svgEmoji)

    const { formatTranslationHtml, harvestEmojis } =
      await import("../../src/content/translation-renderer")
    harvestEmojis(document)

    const html = formatTranslationHtml(
      [
        "[bad](javascript:alert(1)) [data](data:text/html,hi) :svg:",
        "```",
        'printf("\\\\>")',
        "// note (edited)",
        "```",
        "`\\> inline`",
      ].join("\n"),
    )

    expect(html).not.toContain("<a")
    expect(html).not.toContain("c-link_pill")
    expect(html).not.toContain("data:image/svg+xml")
    expect(html).toContain("printf(&quot;\\\\&gt;&quot;)")
    expect(html).toContain("// note (edited)")
    expect(html).toContain("\\&gt; inline")
  })

  it("handles error/retry, context invalidation, lightning click vs apiStarted lock, and no-op applyTranslation", async () => {
    const chromeMock = getChromeMock()
    let mode: "fail" | "ok" | "invalidated" | "pending" = "fail"
    let resolvePending: ((res: unknown) => void) | undefined
    const sendCalls: Array<{ forceRefresh?: boolean; urgent?: boolean }> = []
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const payload = msg as { type: string; forceRefresh?: boolean; urgent?: boolean }
        if (payload.type === "translate") {
          sendCalls.push({ forceRefresh: payload.forceRefresh, urgent: payload.urgent })
          if (mode === "fail") {
            cb?.({ ok: false, error: "Upstream 502" })
            return undefined
          }
          if (mode === "invalidated") {
            throw new Error("Extension context invalidated.")
          }
          if (mode === "pending") {
            resolvePending = cb
            return undefined
          }
          cb?.({ ok: true, translation: "Recovered text" })
          return undefined
        }
        cb?.({ ok: true })
        return undefined
      },
    )

    const { renderPlaceholder } = await import("../../src/content/translation-renderer")
    const messageNode = document.createElement("div")
    const anchor = document.createElement("div")
    messageNode.append(anchor)
    document.body.append(messageNode)

    const onError = vi.fn()
    const ctrl = renderPlaceholder(
      messageNode,
      anchor,
      makeMessage(),
      async () => undefined,
      undefined,
      undefined,
      onError,
    )!
    const host = messageNode.querySelector<HTMLElement>("[data-slacktor-translation]")!
    const button = host.querySelector<HTMLButtonElement>("button")!

    // Background run fails -> shows retry and invokes onError without live announcement
    await ctrl.run()
    expect(host.textContent).toContain("Upstream 502")
    expect(button.getAttribute("aria-label")).toBe("Retry translation")
    expect(onError).toHaveBeenCalledWith("Upstream 502")
    expect(document.querySelector("[data-slacktor-live-region]")?.textContent ?? "").toBe("")

    // Manual retry succeeds and announces to live region
    mode = "ok"
    button.click()
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Recovered text")
    })
    expect(document.querySelector("[data-slacktor-live-region]")?.textContent).toContain(
      "Translation updated",
    )

    // PERF-01: applying identical translation is a no-op (does not replace result children)
    const contentEl = host.querySelector<HTMLElement>(".slacktor-translation__content")!
    const markerNode = document.createElement("span")
    contentEl.append(markerNode)
    ctrl.applyTranslation("Recovered text")
    expect(contentEl.contains(markerNode)).toBe(true)

    // Lightning click escalates to urgent, while apiStarted locks out duplicate click
    mode = "pending"
    const retranslateBtn = host.querySelector<HTMLButtonElement>(
      "[data-slacktor-retranslate-action]",
    )!
    retranslateBtn.click()
    await vi.waitFor(() => {
      expect(button.getAttribute("aria-label")).toBe("Translate now")
    })
    button.click()
    await vi.waitFor(() => {
      expect(sendCalls.some((c) => c.urgent === true)).toBe(true)
    })

    const callsBeforeApiStartedClick = sendCalls.length
    ctrl.markApiStarted()
    button.click()
    await Promise.resolve()
    expect(sendCalls.length).toBe(callsBeforeApiStartedClick)
    resolvePending?.({ ok: true, translation: "Urgent done" })
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Urgent done")
    })

    // Context invalidated error branch
    mode = "invalidated"
    retranslateBtn.click()
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Extension reloaded. Please refresh Slack (F5).")
    })
  })

  it("enforces icon-only buttons with >=24px hit targets, full-contrast status text, accessible tooltips, and live-region copy", async () => {
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const payload = msg as { type: string }
        if (payload.type === "translate") cb?.({ ok: true, translation: "Xin chào" })
        else cb?.({ ok: true })
        return undefined
      },
    )

    const { renderPlaceholder } = await import("../../src/content/translation-renderer")
    const messageNode = document.createElement("div")
    const anchor = document.createElement("div")
    messageNode.append(anchor)
    document.body.append(messageNode)

    const ctrl = renderPlaceholder(messageNode, anchor, makeMessage(), async () => undefined)!
    const host = messageNode.querySelector<HTMLElement>("[data-slacktor-translation]")!
    const actionBtn = host.querySelector<HTMLButtonElement>("button")!
    const retranslateBtn = host.querySelector<HTMLButtonElement>(
      "[data-slacktor-retranslate-action]",
    )!
    const copyBtn = host.querySelector<HTMLButtonElement>("[data-slacktor-copy-action]")!

    // AGENTS.md icon-only invariant
    for (const btn of [actionBtn, retranslateBtn, copyBtn]) {
      expect(btn.textContent?.trim()).toBe("")
      expect(btn.querySelector("svg")).not.toBeNull()
      expect(btn.title.length).toBeGreaterThan(0)
      expect((btn.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0)
    }

    // Muted italic status states inherit mutedForeground (no opacity) so they never outrank the translation text; >= 4.5:1
    const translationEl = host.querySelector<HTMLElement>(".slacktor-translation__text")!
    expect(translationEl.style.color).toContain("--slacktor-muted-foreground")
    ctrl.markSameLanguage()
    const contentEl = host.querySelector<HTMLElement>(".slacktor-translation__content")!
    expect(contentEl.style.opacity).toBe("")
    expect(contentEl.style.color).toBe("")
    expect(contentEl.style.fontStyle).toBe("italic")
    ctrl.markSkipped("Skipped")
    expect(contentEl.style.opacity).toBe("")
    expect(contentEl.style.color).toBe("")
    expect(contentEl.style.fontStyle).toBe("italic")
    ctrl.markOutdated?.()
    expect(contentEl.style.opacity).toBe("")
    expect(contentEl.style.color).toBe("")
    expect(contentEl.style.fontStyle).toBe("italic")

    // A11Y-10: tooltip swaps title on mouseenter/mouseleave and focusin/focusout and dismisses on Escape
    actionBtn.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }))
    expect(actionBtn.hasAttribute("title")).toBe(false)
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe(
      actionBtn.dataset.slacktorTitle,
    )
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(document.querySelector(".slacktor-tooltip")).toBeNull()
    expect(actionBtn.getAttribute("title")).toBeTruthy()

    actionBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    expect(document.querySelector(".slacktor-tooltip")).not.toBeNull()
    actionBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    expect(document.querySelector(".slacktor-tooltip")).toBeNull()

    // A11Y-12: manual copy announces via aria-live="polite"
    await ctrl.run()
    copyBtn.click()
    await Promise.resolve()
    const live = document.querySelector("[data-slacktor-live-region]")
    expect(live?.getAttribute("aria-live")).toBe("polite")
    expect(live?.textContent).toContain("Translation copied")
  })

  it("scans document at most once per formatTranslationHtml call and bounds knownEmojiUrls", async () => {
    const { formatTranslationHtml, harvestEmojis } =
      await import("../../src/content/translation-renderer")
    const spy = vi.spyOn(document, "querySelectorAll")
    formatTranslationHtml(":missing_one: :missing_two: :missing_three:")
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()

    // PERF-06: cap knownEmojiUrls without throwing or unbounded growth
    const container = document.createElement("div")
    for (let i = 0; i < 600; i += 1) {
      const img = document.createElement("img")
      img.className = "c-emoji"
      img.alt = `:emoji_${i}:`
      img.setAttribute("src", `https://a.slack-edge.com/e_${i}.png`)
      container.append(img)
    }
    harvestEmojis(container)
    // Oldest entries beyond cap (500) should have been evicted while newest entries remain
    expect(formatTranslationHtml(":emoji_599:")).toContain("e_599.png")
    expect(formatTranslationHtml(":emoji_0:")).not.toContain("e_0.png")
  })

  it("renders double-backtick inline code spans without breaking inner backticks or italicizing underscores", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const html = formatTranslationHtml("Use ``foo `bar` _baz_`` and `` `padded` `` here")

    expect(html).toContain(">foo `bar` _baz_</code>")
    expect(html).toContain(">`padded`</code>")
    expect(html).not.toContain("<em>baz</em>")
    expect(html).not.toContain("``")
  })

  it("handles non-invalidation chrome.runtime.lastError, DOM replacement recovery, attachment mountHost, empty translation, and fallbackCopy", async () => {
    const chromeMock = getChromeMock()
    let pendingTranslateCb: ((res: unknown) => void) | undefined
    let sendMode: "lastError" | "pending" = "lastError"

    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const payload = msg as { type: string }
        if (payload.type === "translate") {
          if (sendMode === "lastError") {
            chromeMock.runtime.lastError = {
              message: "The message port closed before a response was received.",
            }
            try {
              cb?.(undefined)
            } finally {
              chromeMock.runtime.lastError = undefined
            }
            return undefined
          }
          pendingTranslateCb = cb
          return undefined
        }
        cb?.({ ok: true })
        return undefined
      },
    )

    const { renderPlaceholder } = await import("../../src/content/translation-renderer")

    // 1. Non-invalidation chrome.runtime.lastError rejection triggers retry & onTranslationError
    const messageNode = document.createElement("div")
    const anchor = document.createElement("div")
    messageNode.append(anchor)
    document.body.append(messageNode)

    const onError = vi.fn()
    const ctrl1 = renderPlaceholder(
      messageNode,
      anchor,
      makeMessage({ messageId: "m1" }),
      async () => undefined,
      undefined,
      undefined,
      onError,
    )!
    const button1 = messageNode.querySelector<HTMLButtonElement>(
      "[data-slacktor-translation] button",
    )!
    button1.click()
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith("Translation failed.")
    })
    expect(messageNode.textContent).toContain("Translation failed.")
    expect(document.querySelector("[data-slacktor-live-region]")?.textContent).toContain(
      "Translation failed: Translation failed.",
    )

    // 2. canReuseExisting === false when sourceMessageId changes -> cancels old controller & replaces host
    sendMode = "pending"
    const inFlight = ctrl1.runUrgent()
    await Promise.resolve()
    const oldHost = messageNode.querySelector<HTMLElement>("[data-slacktor-translation]")!
    const ctrl2 = renderPlaceholder(
      messageNode,
      anchor,
      makeMessage({ messageId: "m2", sourceText: "Replaced body" }),
      async () => undefined,
    )!
    expect(ctrl2).not.toBe(ctrl1)
    expect(oldHost.isConnected).toBe(false)
    pendingTranslateCb?.({ ok: true, translation: "Late result" })
    await expect(inFlight).resolves.toBeUndefined()

    // 3. applyTranslation("") hides result & actions and restores data-stringify-ignore
    ctrl2.applyTranslation("Visible text")
    const host2 = messageNode.querySelector<HTMLElement>("[data-slacktor-translation]")!
    expect(host2.hasAttribute("data-stringify-ignore")).toBe(false)

    ctrl2.applyTranslation("")
    const resultEl = host2.querySelector<HTMLElement>(".slacktor-translation__content")!
    const actionsEl = host2.querySelector<HTMLElement>(".slacktor-translation__actions")!
    expect(host2.getAttribute("data-stringify-ignore")).toBe("true")
    expect(resultEl.getAttribute("data-stringify-ignore")).toBe("true")
    expect(resultEl.textContent).toBe("")
    expect(resultEl.style.display).toBe("none")
    expect(actionsEl.style.display).toBe("none")

    // 4. fallbackCopy when navigator.clipboard.writeText rejects
    ctrl2.applyTranslation("Copy fallback text")
    const copyBtn = host2.querySelector<HTMLButtonElement>("[data-slacktor-copy-action]")!
    const originalWriteText = navigator.clipboard.writeText
    const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand")
    const execSpy = vi.fn(() => true)
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: execSpy,
    })
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: vi.fn(() => Promise.reject(new Error("Clipboard denied"))),
    })
    try {
      copyBtn.click()
      await vi.waitFor(() => {
        expect(execSpy).toHaveBeenCalledWith("copy")
      })
      expect(copyBtn.getAttribute("aria-label")).toBe("Copied!")
      expect(document.body.querySelector("textarea")).toBeNull()
    } finally {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true,
        value: originalWriteText,
      })
      if (originalExecCommand) {
        Object.defineProperty(document, "execCommand", originalExecCommand)
      } else {
        delete (document as { execCommand?: unknown }).execCommand
      }
    }

    // 5. Attachment / forwarded-card mountHost mounts translation as sibling after attachment container
    const forwardedMsg = document.createElement("div")
    forwardedMsg.setAttribute("data-qa", "message_container")
    const attachmentsWrapper = document.createElement("div")
    attachmentsWrapper.className = "c-message_kit__attachments"
    const forwardedCard = document.createElement("div")
    forwardedCard.setAttribute("data-qa", "forwarded_message_card")
    const cardAnchor = document.createElement("div")
    cardAnchor.textContent = "Forwarded body"
    forwardedCard.append(cardAnchor)
    attachmentsWrapper.append(forwardedCard)
    forwardedMsg.append(attachmentsWrapper)
    document.body.append(forwardedMsg)

    renderPlaceholder(forwardedMsg, cardAnchor, makeMessage({ messageId: "fwd-1" }), async () => {})
    const fwdHost = forwardedMsg.querySelector<HTMLElement>("[data-slacktor-translation]")!
    expect(attachmentsWrapper.nextElementSibling).toBe(fwdHost)
    expect(cardAnchor.contains(fwdHost)).toBe(false)
  })

  it("preserves nested ul/li hierarchy inside forwarded cards and nested blockquotes", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const forwardedHtml = formatTranslationHtml(
      [
        "> ↳ Bob:",
        "> Summary heading",
        ">",
        "> - First item",
        "> - Second item",
        ">   - Nested item 2a",
        ">   - Nested item 2b",
        "> - Third item",
        ">   - Nested item 3a",
      ].join("\n"),
    )

    const container = document.createElement("div")
    container.innerHTML = forwardedHtml

    const card = container.querySelector(".slacktor-forwarded-card")
    expect(card).not.toBeNull()
    const topList = card!.querySelector(":scope > ul.slacktor-list[data-indent='0']")
    expect(topList).not.toBeNull()
    const topItems = Array.from(topList!.children).filter((el) => el.tagName === "LI")
    expect(topItems).toHaveLength(3)

    const secondItem = topItems[1]!
    const secondNestedList = secondItem.querySelector(
      ":scope > ul.slacktor-list--nested[data-indent='1']",
    )
    expect(secondNestedList).not.toBeNull()
    const secondNestedItems = Array.from(secondNestedList!.children).filter(
      (el) => el.tagName === "LI",
    )
    expect(secondNestedItems).toHaveLength(2)
    expect(secondNestedItems[0]!.getAttribute("data-stringify-indent")).toBe("1")
    expect(secondNestedItems[0]!.textContent).toBe("Nested item 2a")

    const thirdItem = topItems[2]!
    const thirdNestedList = thirdItem.querySelector(
      ":scope > ul.slacktor-list--nested[data-indent='1']",
    )
    expect(thirdNestedList).not.toBeNull()
    expect(thirdNestedList!.children).toHaveLength(1)

    // Forwarded card containing both a nested list and an inner nested quote with a nested list
    const forwardedWithNestedQuoteHtml = formatTranslationHtml(
      [
        "> ↳ Alice:",
        "> - Card parent",
        ">   - Card child",
        ">> - Quoted parent",
        ">>   - Quoted child",
      ].join("\n"),
    )
    const cardWithQuoteContainer = document.createElement("div")
    cardWithQuoteContainer.innerHTML = forwardedWithNestedQuoteHtml
    expect(
      cardWithQuoteContainer.querySelectorAll(
        ".slacktor-forwarded-card ul.slacktor-list--nested[data-indent='1']",
      ),
    ).toHaveLength(2)

    // Regular nested blockquote containing nested lists at both depths
    const nestedQuoteHtml = formatTranslationHtml(
      ["> - Outer parent", ">   - Outer child", ">> - Inner parent", ">>   - Inner child"].join(
        "\n",
      ),
    )
    const nestedQuoteContainer = document.createElement("div")
    nestedQuoteContainer.innerHTML = nestedQuoteHtml
    expect(
      nestedQuoteContainer.querySelectorAll(
        ".c-mrkdwn__quote_group ul.slacktor-list--nested[data-indent='1']",
      ),
    ).toHaveLength(2)
  })

  it("keeps escaped plain-text dash lines literal with paragraph breaks and preserves paragraph breaks inside blockquotes", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const dashHtml = formatTranslationHtml(
      [
        "Intro",
        "",
        "\\---",
        "Body text",
        "\\----",
        "Outro",
        "",
        "---",
        "After divider",
        "```",
        "\\---",
        "```",
      ].join("\n"),
    )
    expect(dashHtml.match(/role="separator"/g)).toHaveLength(1)
    expect(dashHtml).toContain('class="c-mrkdwn__br"')
    expect(dashHtml).toContain("</span>---\nBody text\n----\nOutro")
    expect(dashHtml).toContain("<code>\\---</code>")

    const quoteHtml = formatTranslationHtml(
      ["> Quote para 1", ">", "> Quote line 2a", "> Quote line 2b", ">", "> Quote para 3"].join(
        "\n",
      ),
    )
    const quoteContainer = document.createElement("div")
    quoteContainer.innerHTML = quoteHtml
    const blockquote = quoteContainer.querySelector("blockquote.c-mrkdwn__quote")
    expect(blockquote).not.toBeNull()
    expect(blockquote!.querySelectorAll("span.c-mrkdwn__br")).toHaveLength(2)
    expect(blockquote!.textContent).toContain("Quote line 2a\nQuote line 2b")

    // Blank line without > inside a single blockquote also preserves paragraph break
    const looseQuoteHtml = formatTranslationHtml(["> Para A", "", "> Para B"].join("\n"))
    const looseContainer = document.createElement("div")
    looseContainer.innerHTML = looseQuoteHtml
    expect(
      looseContainer.querySelectorAll("blockquote.c-mrkdwn__quote span.c-mrkdwn__br"),
    ).toHaveLength(1)
  })

  it("renders multiple consecutive forwarded cards as separate cards and keeps preceding blockquotes separate", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const twoCardsHtml = formatTranslationHtml(
      [
        "Main message intro.",
        "",
        "> ↳ Alice:",
        "> First card line 1",
        ">",
        "> First card line 2",
        "",
        "> ↳ Bob:",
        "> Second card body",
        ">> Nested quote inside second card",
      ].join("\n"),
    )

    const container = document.createElement("div")
    container.innerHTML = twoCardsHtml

    const cards = container.querySelectorAll(".slacktor-forwarded-card")
    expect(cards).toHaveLength(2)

    const firstHeader = cards[0]!.querySelector(".slacktor-forwarded-header")
    expect(firstHeader?.textContent).toBe("↳ Alice:")
    expect(cards[0]!.textContent).toContain("First card line 1")
    expect(cards[0]!.textContent).toContain("First card line 2")
    expect(cards[0]!.textContent).not.toContain("Bob")
    expect(cards[0]!.querySelectorAll("span.c-mrkdwn__br")).toHaveLength(1)

    const secondHeader = cards[1]!.querySelector(".slacktor-forwarded-header")
    expect(secondHeader?.textContent).toBe("↳ Bob:")
    expect(cards[1]!.textContent).toContain("Second card body")
    expect(cards[1]!.querySelector("blockquote.c-mrkdwn__quote")?.textContent).toBe(
      "Nested quote inside second card",
    )

    // Back-to-back cards without a blank line and a regular blockquote before a forwarded card
    const mixedHtml = formatTranslationHtml(
      ["> Regular quote", "", "> ↳ Carol:", "> Card one", "> ↳ Dave:", "> Card two"].join("\n"),
    )
    const mixedContainer = document.createElement("div")
    mixedContainer.innerHTML = mixedHtml
    expect(mixedContainer.querySelectorAll(":scope > blockquote.c-mrkdwn__quote")).toHaveLength(1)
    expect(mixedContainer.querySelectorAll(":scope > .slacktor-forwarded-card")).toHaveLength(2)
  })

  it("renders 4-backtick code fences containing triple backticks and keeps __init__ underscores", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const codeHtml = formatTranslationHtml(
      ["````", "```js", "const a = 1", "```", "````", "Call `__init__` and `__proto__`"].join("\n"),
    )
    const codeContainer = document.createElement("div")
    codeContainer.innerHTML = codeHtml
    const pre = codeContainer.querySelector("pre")
    expect(pre).not.toBeNull()
    expect(pre!.textContent).toBe("```js\nconst a = 1\n```")
    expect(codeHtml).toContain(">__init__</code>")
    expect(codeHtml).toContain(">__proto__</code>")
  })

  it("renders balanced-paren URLs and strips them cleanly when copying", async () => {
    const chromeMock = getChromeMock()
    const { formatTranslationHtml, renderPlaceholder } =
      await import("../../src/content/translation-renderer")

    const balancedLinkHtml = formatTranslationHtml(
      "Xem [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)).",
    )
    const balancedContainer = document.createElement("div")
    balancedContainer.innerHTML = balancedLinkHtml
    expect(balancedContainer.querySelector(".c-link_pill")?.textContent).toBe("Wiki")
    expect(balancedContainer.textContent).toBe("Xem Wiki.")

    // Raw URL with balanced parentheses inside outer parens
    const rawParenHtml = formatTranslationHtml("Xem (https://en.wikipedia.org/wiki/Foo_(bar))")
    const rawParenContainer = document.createElement("div")
    rawParenContainer.innerHTML = rawParenHtml
    expect(rawParenContainer.querySelector(".c-link_pill")?.textContent).toBe(
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    )
    expect(rawParenContainer.textContent).toBe("Xem (https://en.wikipedia.org/wiki/Foo_(bar))")

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const payload = msg as { type: string }
        if (payload.type === "translate") {
          cb?.({ ok: true, translation: "Xem [Wiki](https://en.wikipedia.org/wiki/Foo_(bar))." })
        } else {
          cb?.({ ok: true })
        }
        return undefined
      },
    )
    const copyMsgNode = document.createElement("div")
    const copyAnchor = document.createElement("div")
    copyMsgNode.append(copyAnchor)
    document.body.append(copyMsgNode)
    const copyCtrl = renderPlaceholder(
      copyMsgNode,
      copyAnchor,
      makeMessage(),
      async () => undefined,
    )!
    await copyCtrl.run()
    copyMsgNode.querySelector<HTMLButtonElement>("[data-slacktor-copy-action]")!.click()
    await Promise.resolve()
    expect(writeText).toHaveBeenCalledWith("Xem Wiki.")
  })

  it("avoids tooltip title leaks across copy timers, retranslate transitions, and stale focusout events", async () => {
    const chromeMock = getChromeMock()
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const payload = msg as { type: string }
        if (payload.type === "translate") cb?.({ ok: true, translation: "Xin chào" })
        else cb?.({ ok: true })
        return undefined
      },
    )

    const { renderPlaceholder } = await import("../../src/content/translation-renderer")

    vi.useFakeTimers()
    const messageNode = document.createElement("div")
    const anchor = document.createElement("div")
    messageNode.append(anchor)
    document.body.append(messageNode)

    const ctrl = renderPlaceholder(messageNode, anchor, makeMessage(), async () => undefined)!
    await ctrl.run()
    const host = messageNode.querySelector<HTMLElement>("[data-slacktor-translation]")!
    const copyBtn = host.querySelector<HTMLButtonElement>("[data-slacktor-copy-action]")!
    const retranslateBtn = host.querySelector<HTMLButtonElement>(
      "[data-slacktor-retranslate-action]",
    )!

    // Focus copy button, click it -> tooltip updates without restoring native title attribute
    copyBtn.focus()
    expect(copyBtn.hasAttribute("title")).toBe(false)
    copyBtn.click()
    await Promise.resolve()
    expect(copyBtn.hasAttribute("title")).toBe(false)
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Copied!")

    // Move focus to retranslateBtn before 1.5s copy timer expires -> timer must NOT close retranslateBtn tooltip
    copyBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    retranslateBtn.focus()
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Retranslate message")
    await vi.advanceTimersByTimeAsync(1600)
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Retranslate message")
    vi.useRealTimers()

    // Focusing/hovering Retranslate and clicking it hides actions -> active tooltip must hide immediately
    let resolveManualRetranslate!: (res: unknown) => void
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const payload = msg as { type: string }
        if (payload.type === "translate") {
          return new Promise((resolve) => {
            resolveManualRetranslate = (value) => {
              cb?.(value)
              resolve(value)
            }
          })
        }
        cb?.({ ok: true })
        return Promise.resolve({ ok: true })
      },
    )
    retranslateBtn.focus()
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Retranslate message")
    retranslateBtn.click()
    await Promise.resolve()
    expect(document.querySelector(".slacktor-tooltip")).toBeNull()

    // Focusing the main lightning button while spinner shows, then completing translation -> tooltip hides
    const mainBtn = messageNode.querySelector<HTMLButtonElement>(
      ".slacktor-translation__text button",
    )!
    mainBtn.focus()
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Translate now")
    await vi.waitFor(() => expect(resolveManualRetranslate).toBeTypeOf("function"))
    resolveManualRetranslate({ ok: true, translation: "Đã cập nhật" })
    await Promise.resolve()
    await Promise.resolve()
    expect(document.querySelector(".slacktor-tooltip")).toBeNull()

    // Stale focusout/mouseleave on another button must not dismiss active tooltip owned by current button
    const copyBtnAfterUpdate = messageNode.querySelector<HTMLButtonElement>(
      "[data-slacktor-copy-action]",
    )!
    retranslateBtn.focus()
    copyBtnAfterUpdate.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }))
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Copy translation")
    retranslateBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    expect(document.querySelector(".slacktor-tooltip")?.textContent).toBe("Copy translation")
    expect(copyBtnAfterUpdate.hasAttribute("title")).toBe(false)
  })

  it("renders ordered lists with custom start, nested ordered styles, headings, and blank-line list spacing", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const html = formatTranslationHtml(
      [
        "# Main heading",
        "## Sub heading",
        "### Minor heading",
        "",
        "3. Third",
        "  1. Nested alpha",
        "    1. Deep roman",
        "",
        "4. Fourth",
        "",
        "Paragraph after list",
      ].join("\n"),
    )

    const container = document.createElement("div")
    container.innerHTML = html

    const headers = container.querySelectorAll(".p-rich_text_header")
    expect(headers).toHaveLength(3)
    expect((headers[0] as HTMLElement).style.fontSize).toBe("16px")
    expect((headers[1] as HTMLElement).style.fontSize).toBe("15px")
    expect((headers[2] as HTMLElement).style.fontSize).toBe("14px")

    const topOl = container.querySelector("ol.slacktor-list--ordered[data-indent='0']")
    expect(topOl).not.toBeNull()
    expect(topOl?.getAttribute("start")).toBe("3")
    expect((topOl as HTMLElement).style.listStyleType).toContain("decimal")

    const nestedOl = topOl?.querySelector("ol.slacktor-list--nested[data-indent='1']")
    expect((nestedOl as HTMLElement)?.style.listStyleType).toContain("lower-alpha")

    const deepOl = nestedOl?.querySelector("ol.slacktor-list--nested[data-indent='2']")
    expect((deepOl as HTMLElement)?.style.listStyleType).toContain("lower-roman")
    expect(container.textContent).toContain("Paragraph after list")
  })

  it("renders code fences inside blockquotes, drops empty fences, and formats Slack mrkdwn channel/file/mention syntax", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const html = formatTranslationHtml(
      [
        "```",
        "   ",
        "```",
        "> Intro",
        "> ```js",
        "> const quoted = true",
        "> ```",
        "<#C123|eng> <#C456> [@Alice] [#general] @everyone",
        "<https://workspace.slack.com/files/U1/F1/notes.pdf|https://workspace.slack.com/files/U1/F1/notes.pdf>",
        "https://workspace.slack.com/files/U1/F2/slides%20v2.pptx",
        "<https://files.slack.com/files-pri/T1-F3/secret.png|secret.png>",
        "<https://workspace.slack.com/team/U9|@Bob>",
        "<#ignored> [https://workspace.slack.com/files/U1/F4/report.pdf](slack://file)",
        "<https://example.com|Example>",
      ].join("\n"),
    )

    const container = document.createElement("div")
    container.innerHTML = html

    const pres = container.querySelectorAll("pre")
    expect(pres).toHaveLength(1)
    expect(pres[0]!.textContent).toBe("const quoted = true")
    expect(container.querySelector("blockquote pre")).not.toBeNull()

    const channels = Array.from(container.querySelectorAll(".c-channel_name")).map(
      (el) => el.textContent,
    )
    expect(channels).toContain("#eng")
    expect(channels).toContain("#channel")
    expect(channels).toContain("#general")

    const mentions = Array.from(container.querySelectorAll(".c-member_slug")).map(
      (el) => el.textContent,
    )
    expect(mentions).toContain("@Alice")
    expect(mentions).toContain("@everyone")
    expect(mentions).toContain("@Bob")

    const files = Array.from(container.querySelectorAll(".c-file_pill")).map((el) => el.textContent)
    expect(files).toContain("notes.pdf")
    expect(files).toContain("slides v2.pptx")
    expect(files).toContain("report.pdf")
    expect(html).not.toContain("secret.png")
    expect(container.querySelector(".c-link_pill")?.textContent).toBe("Example")
  })

  it("round-trips rich Slack DOM from extractMessage into formatTranslationHtml without XSS or structure loss", async () => {
    const emojiImg = document.createElement("img")
    emojiImg.className = "c-emoji"
    emojiImg.alt = ":check:"
    emojiImg.setAttribute("src", "https://a.slack-edge.com/check.png")
    document.body.append(emojiImg)

    const { formatTranslationHtml, harvestEmojis } =
      await import("../../src/content/translation-renderer")
    harvestEmojis(document)

    const messageContainer = document.createElement("div")
    messageContainer.innerHTML = `
      <div data-qa="message_container" data-msg-ts="1700001000.000100" data-member-id="U42">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">
              <b>Deploy</b> <i>update</i> for
              <a class="c-member_slug" data-member-id="U2" href="/team/U2">Bob</a>
              in <a class="c-channel_name" data-channel-id="C9" data-channel-name="prod">#prod</a>
              <span data-qa="rich_text_file_element"><span class="c-file_name">changelog.md</span></span>
              <img class="c-emoji" alt=":check:" src="https://a.slack-edge.com/check.png" />
              <code>&lt;img onerror=alert(1)&gt;</code>
            </div>
            <div role="separator" data-qa="bk_rich_text_divider" class="p-rich_text_divider"></div>
            <ol class="p-rich_text_list" start="1">
              <li>First step</li>
              <li>Second step
                <ul class="p-rich_text_list" data-indent="1">
                  <li data-stringify-indent="1">Verify logs</li>
                </ul>
              </li>
            </ol>
            <blockquote>Rollback if error rate &gt; 1%</blockquote>
          </div>
        </div>
        <div class="c-message_kit__attachments">
          <div data-qa="forwarded_message_card">
            <span data-qa="message_attachment_author_name">Carol</span>
            <div data-qa="message_attachment_slack_msg_text">Approved for release</div>
          </div>
        </div>
      </div>
    `.trim()
    const node = messageContainer.firstElementChild as HTMLElement

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()

    const rendered = document.createElement("div")
    rendered.innerHTML = formatTranslationHtml(extracted!.sourceText)

    expect(rendered.querySelector("strong")?.textContent).toBe("Deploy")
    expect(rendered.querySelector("em")?.textContent).toBe("update")
    expect(rendered.querySelector(".c-member_slug")?.textContent).toBe("@Bob")
    expect(rendered.querySelector(".c-channel_name")?.textContent).toBe("#prod")
    expect(rendered.querySelector(".c-file_pill")?.textContent).toBe("changelog.md")
    expect(rendered.querySelector("img")?.getAttribute("src")).toBe(
      "https://a.slack-edge.com/check.png",
    )
    expect(rendered.querySelectorAll("img[onerror]")).toHaveLength(0)
    expect(rendered.querySelector("code")?.textContent).toBe("<img onerror=alert(1)>")
    expect(rendered.querySelectorAll("[role='separator']")).toHaveLength(1)
    expect(rendered.querySelector("ol.slacktor-list--ordered")).not.toBeNull()
    expect(rendered.querySelector("ol ul.slacktor-list--nested li")?.textContent).toBe(
      "Verify logs",
    )
    expect(rendered.querySelector("blockquote.c-mrkdwn__quote")?.textContent).toContain(
      "Rollback if error rate > 1%",
    )
    const card = rendered.querySelector(".slacktor-forwarded-card")
    expect(card?.querySelector(".slacktor-forwarded-header")?.textContent).toBe("↳ Carol:")
    expect(card?.textContent).toContain("Approved for release")
  })

  it("formats adversarial unclosed links, brackets, and code fences in linear time and injects focus-visible CSS", async () => {
    const { formatTranslationHtml, renderPlaceholder } =
      await import("../../src/content/translation-renderer")

    const unclosedLink = `[doc](https://${"a".repeat(200)} `
    const repeatedBrackets = "[a".repeat(500)
    const repeatedFences = `${"```".repeat(50)}${"a".repeat(2000)}`
    const unclosedOpeningFences = "```js\n".repeat(1000)

    const start = performance.now()
    formatTranslationHtml(unclosedLink)
    formatTranslationHtml(repeatedBrackets)
    formatTranslationHtml(repeatedFences)
    formatTranslationHtml(unclosedOpeningFences)
    const elapsedMs = performance.now() - start
    expect(elapsedMs).toBeLessThan(100)

    // Single-line fenced block still renders as <pre>
    const inlineFenceContainer = document.createElement("div")
    inlineFenceContainer.innerHTML = formatTranslationHtml("```const ok = true```")
    expect(inlineFenceContainer.querySelector("pre")?.textContent).toBe("const ok = true")

    // Double-wrapped fences still collapse cleanly
    const doubleWrapped = formatTranslationHtml(
      ["```", "```js", "const x = 1", "```", "```"].join("\n"),
    )
    const container = document.createElement("div")
    container.innerHTML = doubleWrapped
    expect(container.querySelectorAll("pre")).toHaveLength(1)
    expect(container.querySelector("pre")?.textContent).toBe("const x = 1")

    // Injected stylesheet includes explicit keyboard :focus-visible outline for overlay buttons
    const msgNode = document.createElement("div")
    const anchor = document.createElement("div")
    msgNode.appendChild(anchor)
    document.body.appendChild(msgNode)
    renderPlaceholder(
      msgNode,
      anchor,
      {
        messageId: "1700099999.000001",
        messageKind: "channel",
        author: { status: "unknown", reason: "not-present-in-dom" },
        sourceText: "Hello",
        isBot: false,
        isSystemMessage: false,
        isDirectMessage: false,
      },
      async () => undefined,
    )
    const styleEl = document.getElementById("slacktor-shared-styles")
    expect(styleEl?.textContent).toContain("[data-slacktor-translation] button:focus-visible")
  })

  it("renders 3+ backtick inline code, multiple triple-backtick spans on one line, literal PUA markers, and adversarial mailto in linear time", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    // 3-backtick inline code (emitted by wrapInlineCode for code containing ``)
    const tripleInline = document.createElement("div")
    tripleInline.innerHTML = formatTranslationHtml("Use ```a``b``` and ````x```y```` here")
    const codes = Array.from(tripleInline.querySelectorAll("code")).map((el) => el.textContent)
    expect(codes).toEqual(["a``b", "x```y"])

    // Multiple triple-backtick spans on a single line must not merge into one <pre>
    const multiInline = document.createElement("div")
    multiInline.innerHTML = formatTranslationHtml("```hello``` and ```world```")
    expect(multiInline.querySelectorAll("pre")).toHaveLength(0)
    expect(Array.from(multiInline.querySelectorAll("code")).map((el) => el.textContent)).toEqual([
      "hello",
      "world",
    ])

    // Literal Private Use Area token markers must not inject or delete HTML tokens
    const puaRendered = document.createElement("div")
    puaRendered.innerHTML = formatTranslationHtml("Keep \uE0000\uE001 and \uE00099\uE001 with `ok`")
    expect(puaRendered.querySelectorAll("code")).toHaveLength(1)
    expect(puaRendered.textContent).toBe("Keep \uE0000\uE001 and \uE00099\uE001 with ok")

    // Adversarial mailto string must finish in linear time
    const start = performance.now()
    formatTranslationHtml(`mailto:${"a".repeat(10000)}@${"a.".repeat(3000)}!`)
    expect(performance.now() - start).toBeLessThan(100)
  })

  it("parses Slack mrkdwn links with HTML-escaped entities in labels/query strings without ReDoS", async () => {
    const { formatTranslationHtml } = await import("../../src/content/translation-renderer")

    const html = formatTranslationHtml(
      `Check <https://example.com/docs?a=1&b=2|R&D & "QA" 'Team'>, <https://en.wikipedia.org/wiki/O'Reilly|O'Reilly>, <https://example.com/bare?x=1&y=2>, https://example.com/raw"quoted" and https://example.com/tag<b>hi</b> and <#C123|r&d-team>`,
    )
    const container = document.createElement("div")
    container.innerHTML = html

    const linkPills = Array.from(container.querySelectorAll(".c-link_pill")).map(
      (el) => el.textContent,
    )
    expect(linkPills).toEqual([
      `R&D & "QA" 'Team'`,
      "O'Reilly",
      "https://example.com/bare?x=1&y=2",
      "https://example.com/raw",
      "https://example.com/tag",
    ])
    expect(container.querySelector(".c-channel_name")?.textContent).toBe("#r&d-team")
    expect(container.textContent).toContain('"quoted"')
    expect(container.textContent).toContain("<b>hi</b>")
    expect(container.textContent).not.toContain("<https://")
    expect(container.textContent).not.toContain("|R&D")

    // Adversarial unclosed Slack mrkdwn link and raw URL with many entities must finish in linear time
    const start = performance.now()
    formatTranslationHtml(`<https://example.com/${"a&".repeat(5000)}|${"label&".repeat(5000)}`)
    formatTranslationHtml(`https://example.com/${"(a&".repeat(5000)}`)
    expect(performance.now() - start).toBeLessThan(100)
  })
})
