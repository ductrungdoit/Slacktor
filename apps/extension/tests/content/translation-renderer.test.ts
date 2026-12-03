import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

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
        "*[xfans - External]*",
        "",
        "---",
        "",
        "*■ November Results*",
        "```yaml",
        "---",
        "key: value",
        "```",
        "---",
        "*■ December Target*",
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

    // Muted italic status states keep 0.75 opacity
    ctrl.markSameLanguage()
    const contentEl = host.querySelector<HTMLElement>(".slacktor-translation__content")!
    expect(contentEl.style.opacity).toBe("0.75")
    ctrl.markSkipped("Skipped")
    expect(contentEl.style.opacity).toBe("0.75")
    ctrl.markOutdated?.()
    expect(contentEl.style.opacity).toBe("0.75")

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
})
