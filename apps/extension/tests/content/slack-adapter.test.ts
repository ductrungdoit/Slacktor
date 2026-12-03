import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  extractMessage,
  findClosestMessageNode,
  findMessageNodes,
  getSlackThemeProbeElement,
  getTranslationAnchor,
  isMessageCandidate,
  SKIP_REASON_BOT,
  SKIP_REASON_NO_TEXT,
  SKIP_REASON_SYSTEM,
  stripEditedBadge,
  stripMediaAndFileLinks,
} from "../../src/content/slack-adapter"

function htmlToElement(html: string): HTMLElement {
  const container = document.createElement("div")
  container.innerHTML = html.trim()
  return container.firstElementChild as HTMLElement
}

describe("content/slack-adapter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    window.history.pushState({}, "", "/client/T111/C222")
  })

  it("strips edited badges and media/file links while preserving valid quote breaks", () => {
    expect(stripEditedBadge("Hello world (edited)")).toBe("Hello world")
    expect(stripEditedBadge("Xin chào (đã chỉnh sửa)")).toBe("Xin chào")
    expect(stripEditedBadge("こんにちは (編集済み)")).toBe("こんにちは")

    const withMedia = [
      "See screenshot:",
      "[shot.png](https://files.slack.com/files-pri/T1-F1/shot.png)",
      "https://files.slack.com/files-tmb/T1-F1/thumb.png",
      "Keep [report.pdf](slack://file)",
    ].join("\n")
    expect(stripMediaAndFileLinks(withMedia)).toBe(
      "See screenshot:\n\nKeep [report.pdf](slack://file)",
    )
  })

  it("finds message containers, candidates, anchors, and theme probe elements", () => {
    document.body.innerHTML = `
      <div data-qa="message_container" data-message-id="1700000001.000100">
        <div data-qa="message-text"><span class="inner">Hi</span></div>
      </div>
      <div class="c-message_kit__message" data-ts="1700000002.000100">
        <div data-qa="message-text">Fallback</div>
      </div>
    `
    const containers = findMessageNodes()
    expect(containers).toHaveLength(1)
    expect(isMessageCandidate(containers[0]!)).toBe(true)
    const inner = containers[0]!.querySelector(".inner") as HTMLElement
    expect(findClosestMessageNode(inner)).toBe(containers[0])
    expect(getTranslationAnchor(containers[0]!)).toBe(
      containers[0]!.querySelector("[data-qa='message-text']"),
    )
    expect(getSlackThemeProbeElement()).toBe(containers[0])
  })

  it("extracts rich Slack formatting, links, mentions, channels, lists, code, quotes, and forwarded cards", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000100.000200" data-member-id="U999">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <span class="c-message__edited_label">(edited)</span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">
              <b>Bold</b> <i>Italic</i> <s>Strike</s> <code>cmd</code>
              <a class="c-member_slug" data-member-id="U2" href="/team/U2">Bob</a>
              <a class="c-channel_name" data-channel-id="C9" data-channel-name="eng">#eng</a>
              <a href="https://example.com/docs">Docs</a>
              <a href="mailto:dev@example.com">dev@example.com</a>
              <span data-qa="rich_text_file_element"><span class="c-file_name">spec.pdf</span></span>
              <img class="c-emoji" alt=":rocket:" src="https://a.slack-edge.com/rocket.png" />
              <span class="c-mrkdwn__br"></span>
              &gt; plain quote
            </div>
            <ul class="p-rich_text_list" data-indent="0"><li>First item</li><li data-indent="1">Nested item</li></ul>
            <pre class="c-mrkdwn__pre">const x = 1</pre>
            <blockquote>Quoted line</blockquote>
          </div>
        </div>
        <div class="c-message_kit__attachments">
          <div data-qa="forwarded_message_card">
            <span data-qa="message_attachment_author_name">Carol</span>
            <div data-qa="message_attachment_slack_msg_text">Forwarded text</div>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()
    expect(extracted?.workspaceId).toBe("T111")
    expect(extracted?.conversationId).toBe("C222")
    expect(extracted?.messageId).toBe("1700000100.000200")
    expect(extracted?.isEdited).toBe(true)
    expect(extracted?.author).toEqual({
      status: "resolved",
      memberId: "U999",
      displayName: "Alice",
    })
    expect(extracted?.skipAutoTranslateReason).toBeUndefined()
    expect(extracted?.sourceText).toContain("*Bold* _Italic_ ~Strike~ `cmd`")
    expect(extracted?.sourceText).toContain("[@Bob](slack://mention)")
    expect(extracted?.sourceText).toContain("[#eng](slack://channel)")
    expect(extracted?.sourceText).toContain("[Docs](slack://link)")
    expect(extracted?.sourceText).toContain("[dev@example.com](slack://email)")
    expect(extracted?.sourceText).toContain("[spec.pdf](slack://file)")
    expect(extracted?.sourceText).toContain(":rocket:")
    expect(extracted?.sourceText).toContain("\\> plain quote")
    expect(extracted?.sourceText).toContain("- First item\n  - Nested item")
    expect(extracted?.sourceText).toContain("```\nconst x = 1\n```")
    expect(extracted?.sourceText).toContain("> Quoted line")
    expect(extracted?.sourceText).toContain("> ↳ Carol:\n> Forwarded text")
    expect(getTranslationAnchor(node)?.classList.contains("c-message_kit__attachments")).toBe(true)
  })

  it("resolves adjacent message cluster author and bot status across date dividers and stops at tombstones", () => {
    document.body.innerHTML = `
      <div role="listitem">
        <div data-qa="message_container" data-msg-ts="1700000010.000100" data-member-id="B123" data-bot-id="B123">
          <span data-qa="message_sender" data-stringify-text="DeployBot">DeployBot</span>
          <div data-qa="message-text">Build started</div>
        </div>
      </div>
      <div role="listitem"><div data-qa="date_divider">Today</div></div>
      <div role="listitem">
        <div data-qa="message_container" class="c-message--adjacent" data-msg-ts="1700000020.000100">
          <div data-qa="message-text">Build finished</div>
        </div>
      </div>
      <div role="listitem"><div class="c-message_kit__tombstone">Deleted</div></div>
      <div role="listitem">
        <div data-qa="message_container" class="c-message--adjacent" data-msg-ts="1700001030.000100">
          <div data-qa="message-text">Orphan adjacent</div>
        </div>
      </div>
    `
    const nodes = findMessageNodes()
    const adjacent = extractMessage(nodes[1]!)
    expect(adjacent?.author).toEqual({
      status: "resolved",
      memberId: "B123",
      displayName: "DeployBot",
    })
    expect(adjacent?.isBot).toBe(true)
    expect(adjacent?.skipAutoTranslateReason).toBe(SKIP_REASON_BOT)

    const afterTombstone = extractMessage(nodes[2]!)
    expect(afterTombstone?.author).toEqual({ status: "unknown", reason: "not-present-in-dom" })
    expect(afterTombstone?.isBot).toBe(false)
  })

  it("detects system, bot, no-text skip reasons and ignores transient/placeholder/temp nodes", () => {
    const systemNode = htmlToElement(`
      <div data-qa="message_container" data-subtype="channel_join" data-msg-ts="1700000001.000100">
        <div data-qa="message-text">Alice joined #general</div>
      </div>
    `)
    expect(extractMessage(systemNode)?.skipAutoTranslateReason).toBe(SKIP_REASON_SYSTEM)

    const emojiOnlyNode = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000002.000100">
        <div data-qa="message-text">
          <a class="c-member_slug" data-member-id="U1">@Alice</a>
          <img class="c-emoji" alt=":wave:" src="https://a.slack-edge.com/wave.png" />
          <a href="https://example.com">https://example.com</a>
        </div>
      </div>
    `)
    expect(extractMessage(emojiOnlyNode)?.skipAutoTranslateReason).toBe(SKIP_REASON_NO_TEXT)

    const tempNode = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="x1700000003.000100">
        <div data-qa="message-text">Sending...</div>
      </div>
    `)
    expect(extractMessage(tempNode)).toBeUndefined()

    const placeholderNode = htmlToElement(`
      <div data-qa="message_container" data-qa-placeholder="true" data-msg-ts="1700000004.000100">
        <div data-qa="message-text">Loading</div>
      </div>
    `)
    expect(extractMessage(placeholderNode)).toBeUndefined()

    const editorNode = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000005.000100">
        <div class="c-message__editor">Editing</div>
      </div>
    `)
    expect(extractMessage(editorNode)).toBeUndefined()
  })

  it("extracts threadRootTs from permalink or thread URL route and detects streaming/expanded flags", () => {
    vi.stubGlobal(
      "location",
      new URL("https://app.slack.com/client/T1/C1/thread/C1-1700000000.000100"),
    )
    const replyNode = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000050.000200">
        <div data-qa="agent-loading"></div>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <button aria-expanded="true">See less</button>
            Streaming response
          </div>
        </div>
      </div>
    `)
    const extracted = extractMessage(replyNode)
    expect(extracted?.threadRootTs).toBe("1700000000.000100")
    expect(extracted?.messageKind).toBe("thread-reply")
    expect(extracted?.isStreaming).toBe(true)
    expect(extracted?.isExpanded).toBe(true)
  })

  it("ignores pasted Slack permalinks inside message text or forwarded cards when resolving IDs", () => {
    window.history.pushState({}, "", "/client/T111/C222")
    const node = htmlToElement(`
      <div data-qa="message_container" data-member-id="U1">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <div data-qa="message-text">
          See <a href="https://workspace.slack.com/archives/COTHER99/p1700009999000100">this message</a>
        </div>
        <div class="c-message_kit__attachments">
          <div data-qa="forwarded_message_card">
            <a class="c-timestamp" href="https://workspace.slack.com/archives/CFORWARD88/p1700008888000200">Yesterday</a>
            <div data-qa="message_attachment_slack_msg_text">Forwarded</div>
          </div>
        </div>
      </div>
    `)

    // Without a real header permalink or data-ts/data-msg-ts, extractMessage must not
    // adopt the pasted/forwarded message's timestamp or channel ID.
    const extracted = extractMessage(node)
    expect(extracted).toBeUndefined()

    // When the message has its own data-msg-ts in message attributes, conversationId
    // should fall back to the current route (C222), not the pasted link's COTHER99.
    node.dataset.msgTs = "1700000123.000456"
    const extractedWithTs = extractMessage(node)
    expect(extractedWithTs?.messageId).toBe("1700000123.000456")
    expect(extractedWithTs?.timestamp).toBe("1700000123.000456")
    expect(extractedWithTs?.conversationId).toBe("C222")
  })

  it("extracts Block Kit rich_text_divider and <hr> elements as markdown --- dividers", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1796062827.278739" data-msg-channel-id="C0AT4NERL85">
        <span data-qa="message_sender" data-stringify-text="Shuhei Hashimoto">
          <button data-message-sender="U0AS7G745AR">Shuhei Hashimoto</button>
        </span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section"><b data-stringify-type="bold">【xfans - 社外】</b><br aria-hidden="true"></div>
            <div role="separator" data-qa="bk_rich_text_divider" data-stringify-type="divider" class="p-rich_text_divider"></div>
            <div class="p-rich_text_section"><b data-stringify-type="bold">■ 11月実績（確定）</b></div>
            <hr />
            <div class="p-rich_text_section"><b data-stringify-type="bold">■ 12月目標</b></div>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()
    expect(extracted?.sourceText).toContain("*【xfans - 社外】*")
    expect(extracted?.sourceText).toContain("*■ 11月実績（確定）*")
    expect(extracted?.sourceText).toContain("*■ 12月目標*")
    expect(extracted?.sourceText.match(/^---$/gm)).toHaveLength(2)
  })
})
