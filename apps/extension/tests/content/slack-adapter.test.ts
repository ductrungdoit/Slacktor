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
      <div data-qa="message_container" data-msg-ts="1700000200.000300" data-msg-channel-id="C12345">
        <span data-qa="message_sender" data-stringify-text="Alice">
          <button data-message-sender="U12345">Alice</button>
        </span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section"><b data-stringify-type="bold">Title</b><br aria-hidden="true"></div>
            <div role="separator" data-qa="bk_rich_text_divider" data-stringify-type="divider" class="p-rich_text_divider"></div>
            <div class="p-rich_text_section"><b data-stringify-type="bold">Section A</b></div>
            <hr />
            <div class="p-rich_text_section"><b data-stringify-type="bold">Section B</b></div>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()
    expect(extracted?.sourceText).toContain("*Title*")
    expect(extracted?.sourceText).toContain("*Section A*")
    expect(extracted?.sourceText).toContain("*Section B*")
    expect(extracted?.sourceText.match(/^---$/gm)).toHaveLength(2)
  })

  it("preserves nested list indentation inside forwarded message cards and blockquotes", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000300.000400" data-msg-channel-id="C12345">
        <span data-qa="message_sender" data-stringify-text="Alice">
          <button data-message-sender="U12345">Alice</button>
        </span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <blockquote>
              <ul class="p-rich_text_list" data-indent="0">
                <li data-stringify-indent="0">Quoted parent
                  <ul class="p-rich_text_list p-rich_text_list--nested" data-indent="1">
                    <li data-stringify-indent="1">Quoted child</li>
                  </ul>
                </li>
              </ul>
            </blockquote>
          </div>
        </div>
        <div class="c-message_kit__attachments">
          <div class="c-message_attachment" data-qa="message_attachment_default">
            <div data-qa="forwarded_message_card">
              <button data-qa="message_attachment_author_name"><strong data-qa="member_name">Bob</strong></button>
              <div data-qa="message_attachment_slack_msg_text">
                <div class="p-rich_text_block" dir="auto">
                  <div class="p-rich_text_section">Heading<br aria-hidden="true"></div>
                  <ul data-stringify-type="unordered-list" data-list-tree="true" class="p-rich_text_list p-rich_text_list__bullet p-rich_text_list--nested" data-indent="0" data-border="0">
                    <li data-stringify-indent="0">Parent A</li>
                    <li data-stringify-indent="0">Parent B<ul data-stringify-type="unordered-list" data-list-tree="true" class="p-rich_text_list p-rich_text_list__bullet p-rich_text_list--nested" data-indent="1" data-border="0"><li data-stringify-indent="1">&nbsp;Child B1</li><li data-stringify-indent="1">Child B2</li></ul></li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()
    expect(extracted?.sourceText).toContain("> - Quoted parent\n>   - Quoted child")
    expect(extracted?.sourceText).toContain(
      [
        "> ↳ Bob:",
        "> Heading",
        ">",
        "> - Parent A",
        "> - Parent B",
        ">   - Child B1",
        ">   - Child B2",
      ].join("\n"),
    )
  })

  it("escapes plain-text dash lines while keeping real dividers and preserves paragraph breaks inside blockquotes", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000400.000500" data-msg-channel-id="C12345">
        <span data-qa="message_sender" data-stringify-text="Alice">
          <button data-message-sender="U12345">Alice</button>
        </span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">Intro<span class="c-mrkdwn__br" data-stringify-type="paragraph-break"></span>---<br>Body text<br>----<br>Outro</div>
            <div role="separator" data-qa="bk_rich_text_divider" data-stringify-type="divider" class="p-rich_text_divider"></div>
            <pre class="c-mrkdwn__pre">---\nkey: value</pre>
            <blockquote class="c-mrkdwn__quote" data-stringify-type="quote">Quote para 1<span class="c-mrkdwn__br" data-stringify-type="paragraph-break"></span>Quote line 2a<br>Quote line 2b<span class="c-mrkdwn__br" data-stringify-type="paragraph-break"></span>Quote para 3</blockquote>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()
    expect(extracted?.sourceText).toContain("Intro\n\n\\---\nBody text\n\\----\nOutro")
    expect(extracted?.sourceText).toContain("\n---\n")
    expect(extracted?.sourceText).toContain("```\n---\nkey: value\n```")
    expect(extracted?.sourceText).toContain(
      ["> Quote para 1", ">", "> Quote line 2a", "> Quote line 2b", ">", "> Quote para 3"].join(
        "\n",
      ),
    )
  })

  it("resolves adjacent bot messages across scrambled virtual-list DOM order and multi-cluster history cache", () => {
    // 1. Virtual list items recycled out of chronological DOM order (positioned via inline top)
    document.body.innerHTML = `
      <div class="c-virtual_list__scroll_container">
        <div class="c-virtual_list__item" role="listitem" style="top: 100px;">
          <div data-qa="message_container" data-msg-ts="1700000100.000100" data-msg-channel-id="CVIRT1">
            <span data-qa="message_sender" data-stringify-text="Alice">
              <button data-message-sender="U100" data-qa="message_sender_name">Alice</button>
            </span>
            <div data-qa="message-text">Earlier human message</div>
          </div>
        </div>
        <div class="c-virtual_list__item" role="listitem" style="top: 300px;">
          <div data-qa="message_container" data-msg-ts="1700000260.000100" data-msg-channel-id="CVIRT1">
            <div class="p-message_pane_message__compact_timestamp--adjacent">
              <a class="c-timestamp" data-ts="1700000260.000100">9:13</a>
            </div>
            <div data-qa="message-text">Follow-up bot report</div>
          </div>
        </div>
        <div class="c-virtual_list__item" role="listitem" style="top: 200px;">
          <div data-qa="message_container" data-msg-ts="1700000200.000100" data-msg-channel-id="CVIRT1">
            <a class="c-message_kit__avatar" href="/services/B999"></a>
            <span data-qa="message_sender" data-stringify-text="ReportBot">
              <button data-message-sender="" data-qa="message_sender_name">ReportBot</button>
              <span data-qa="message_sender_app_badge" class="c-app_badge">APP</span>
            </span>
            <div data-qa="message-text">Initial bot report</div>
          </div>
        </div>
      </div>
    `
    const virtualNodes = findMessageNodes()
    const adjacentVirtual = extractMessage(virtualNodes[1]!)
    expect(adjacentVirtual?.isBot).toBe(true)
    expect(adjacentVirtual?.skipAutoTranslateReason).toBe(SKIP_REASON_BOT)
    expect(adjacentVirtual?.author).toEqual({
      status: "resolved",
      memberId: "B999",
      displayName: "ReportBot",
    })

    // 2. Bot root unmounts from virtual list AND a later human message is inspected before the adjacent bot message
    document.body.innerHTML = `
      <div class="c-virtual_list__scroll_container">
        <div class="c-virtual_list__item" role="listitem" style="top: 400px;">
          <div data-qa="message_container" data-msg-ts="1700000900.000100" data-msg-channel-id="CVIRT2">
            <span data-qa="message_sender" data-stringify-text="Bob">
              <button data-message-sender="U200" data-qa="message_sender_name">Bob</button>
            </span>
            <div data-qa="message-text">Later human message</div>
          </div>
        </div>
      </div>
    `
    // First inspect the bot root, then inspect the later human message
    const botRoot = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000500.000100" data-msg-channel-id="CVIRT2">
        <a class="c-message_kit__avatar" href="/services/B888"></a>
        <span data-qa="message_sender" data-stringify-text="SummaryBot">
          <button data-message-sender="" data-qa="message_sender_name">SummaryBot</button>
          <span data-qa="message_sender_app_badge" class="c-app_badge">APP</span>
        </span>
        <div data-qa="message-text">Bot root message</div>
      </div>
    `)
    expect(extractMessage(botRoot)?.isBot).toBe(true)
    const laterHuman = findMessageNodes()[0]!
    expect(extractMessage(laterHuman)?.isBot).toBe(false)

    // Now mount only the adjacent bot message (bot root unmounted)
    const orphanAdjacentBot = htmlToElement(`
      <div class="c-virtual_list__item" role="listitem" style="top: 300px;">
        <div data-qa="message_container" data-msg-ts="1700000560.000100" data-msg-channel-id="CVIRT2">
          <div class="p-message_pane_message__compact_timestamp--adjacent">
            <a class="c-timestamp" data-ts="1700000560.000100">9:13</a>
          </div>
          <div data-qa="message-text">Unmounted-root adjacent bot message</div>
        </div>
      </div>
    `)
    document.querySelector(".c-virtual_list__scroll_container")!.append(orphanAdjacentBot)
    const adjacentCached = extractMessage(
      orphanAdjacentBot.querySelector<HTMLElement>("[data-qa='message_container']")!,
    )
    expect(adjacentCached?.isBot).toBe(true)
    expect(adjacentCached?.skipAutoTranslateReason).toBe(SKIP_REASON_BOT)
  })

  it("preserves combined inline styles on a single element and bold links", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000700.000100" data-member-id="U1">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <div data-qa="message-text">
          <span style="font-weight:700;font-style:italic">both</span>
          <a style="font-weight:700" href="https://example.com/docs">Docs</a>
        </div>
      </div>
    `)
    const extracted = extractMessage(node)
    expect(extracted?.sourceText).toContain("_*both*_")
    expect(extracted?.sourceText).toContain("*[Docs](slack://link)*")
  })

  it("does not apply /thread/ URL route fallback to main-channel messages in split view", () => {
    vi.stubGlobal(
      "location",
      new URL("https://app.slack.com/client/T1/C1/thread/C1-1700000000.000100"),
    )
    const mainPane = document.createElement("div")
    mainPane.setAttribute("data-qa", "message_pane")
    const mainMsg = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000800.000100">
        <div data-qa="message-text">Main channel standalone message</div>
      </div>
    `)
    mainPane.append(mainMsg)

    const threadPane = document.createElement("div")
    threadPane.setAttribute("data-qa", "threads_flexpane")
    const replyMsg = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000850.000200">
        <div data-qa="message-text">Thread flexpane reply</div>
      </div>
    `)
    threadPane.append(replyMsg)

    document.body.append(mainPane, threadPane)

    const extractedMain = extractMessage(mainMsg)
    expect(extractedMain?.threadRootTs).toBeUndefined()
    expect(extractedMain?.messageKind).toBe("unknown")

    const extractedReply = extractMessage(replyMsg)
    expect(extractedReply?.threadRootTs).toBe("1700000000.000100")
    expect(extractedReply?.messageKind).toBe("thread-reply")

    // Generic non-thread .p-flexpane must not receive threadRootTs from URL route
    const genericFlexpane = document.createElement("div")
    genericFlexpane.className = "p-flexpane"
    const flexpaneMsg = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000860.000100">
        <div data-qa="message-text">Huddle flexpane message</div>
      </div>
    `)
    genericFlexpane.append(flexpaneMsg)
    document.body.append(genericFlexpane)
    expect(extractMessage(flexpaneMsg)?.threadRootTs).toBeUndefined()

    // Thread root message with p-prefixed data-message-id must not tag itself as a reply
    const pPrefixedRoot = htmlToElement(`
      <div data-qa="message_container" data-message-id="p1700000000000100">
        <div data-qa="message-text">Thread root message</div>
      </div>
    `)
    threadPane.append(pPrefixedRoot)
    const extractedRoot = extractMessage(pPrefixedRoot)
    expect(extractedRoot?.threadRootTs).toBeUndefined()
    expect(extractedRoot?.messageKind).toBe("unknown")
  })

  it("extracts ordered lists with custom start, stringify prefixes, and plain-bullet indentation", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000900.000100" data-member-id="U1">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">- Plain parent bullet</div>
            <ol class="p-rich_text_list" start="3">
              <li>Third item</li>
              <li data-stringify-prefix="* ">Custom prefix item</li>
            </ol>
            <ol class="p-rich_text_list" start="not-a-number">
              <li>Fallback start item</li>
            </ol>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted?.sourceText).toContain("- Plain parent bullet")
    expect(extracted?.sourceText).toContain("  3. Third item")
    expect(extracted?.sourceText).toContain("  * Custom prefix item")
    expect(extracted?.sourceText).toContain("  1. Fallback start item")
  })

  it("handles inline file links, percent-encoding fallback, emojis without img, and media filtering", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000910.000100" data-member-id="U1">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">
              <a href="https://workspace.slack.com/files/U1/F1/quarterly%20report.pdf?download=1">Open</a>
              <a href="https://workspace.slack.com/files/U1/F2/bad%E0%A4%A.pdf">BadEnc</a>
              <a href="https://workspace.slack.com/files/U1/F3/download">budget.xlsx</a>
              <a href="https://files.slack.com/files-pri/T1-F4/view">Ignored</a>
              <span data-qa="rich_text_file_element"></span>
              <span data-stringify-emoji=":tada:"></span>
              <img alt="" data-stringify-emoji=":sparkles:" src="https://a.slack-edge.com/sparkles.png" />
              <img alt="preview" src="https://files.slack.com/files-tmb/T1-F5/thumb.png" />
              <a href="https://workspace.slack.com/archives/C999">#ops</a>
              <a href="mailto:team@example.com"></a>
              <a href="https://example.com/bare"></a>
              <a href="https://files.slack.com/files-pri/T1-F6/raw"></a>
            </div>
            <div class="p-rich_text_section" data-qa="nested-file-ignore">
              <div class="c-message_kit__file">
                <a href="https://workspace.slack.com/files/U1/F9/attached.pdf">Attached</a>
              </div>
            </div>
            <pre class="c-mrkdwn__pre"><code>const y = 2</code></pre>
            <blockquote><br>Leading blank quote line</blockquote>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted?.sourceText).toContain("[quarterly report.pdf](slack://file)")
    expect(extracted?.sourceText).toContain("[bad%E0%A4%A.pdf](slack://file)")
    expect(extracted?.sourceText).toContain("[budget.xlsx](slack://file)")
    expect(extracted?.sourceText).toContain("[file](slack://file)")
    expect(extracted?.sourceText).toContain(":sparkles:")
    expect(extracted?.sourceText).not.toContain("thumb.png")
    expect(extracted?.sourceText).toContain("[#ops](slack://channel)")
    expect(extracted?.sourceText).toContain("[team@example.com](slack://email)")
    expect(extracted?.sourceText).toContain("[https://example.com/bare](slack://link)")
    expect(extracted?.sourceText).not.toContain("files.slack.com")
    expect(extracted?.sourceText).not.toContain("attached.pdf")
    expect(extracted?.sourceText).toContain("```\nconst y = 2\n```")
    expect(extracted?.sourceText).toContain("> Leading blank quote line")

    const mediaOnly = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000911.000100" data-member-id="U1">
        <div data-qa="message-text">
          <div class="c-files_container">
            <img src="https://files.slack.com/files-pri/T1-F1/only.png" alt="only" />
          </div>
        </div>
      </div>
    `)
    expect(extractMessage(mediaOnly)).toBeUndefined()
  })

  it("handles fallback containers, anchor priorities, header permalinks, theme probe fallback, and nested forwarded quotes", () => {
    document.body.innerHTML = ""
    expect(getSlackThemeProbeElement()).toBe(document.body)

    const fallbackMsg = htmlToElement(`
      <div class="c-message_kit__message" data-ts="1700000950.000100">
        <a class="c-timestamp" href="https://workspace.slack.com/archives/C777/p1700000950000100">Now</a>
        <div class="p-rich_text_section">Fallback message</div>
      </div>
    `)
    expect(isMessageCandidate(fallbackMsg)).toBe(true)
    const extractedFallback = extractMessage(fallbackMsg)
    expect(extractedFallback?.messageId).toBe("1700000950.000100")
    expect(extractedFallback?.conversationId).toBe("C777")
    expect(getTranslationAnchor(fallbackMsg)).toBe(
      fallbackMsg.querySelector(".p-rich_text_section"),
    )

    const translationHost = htmlToElement(`<div data-slacktor-translation="true"></div>`)
    expect(findMessageNodes(document)).toHaveLength(0)
    expect(isMessageCandidate(translationHost)).toBe(false)

    // Forwarded card without .c-message_kit__attachments wrapper + nested quote line
    const fwdWrapper = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000960.000100" data-member-id="U1">
        <div class="custom_attachments_wrapper">
          <div data-qa="forwarded_message_card">
            <span data-qa="message_attachment_author_name">Eve</span>
            <div class="p-rich_text_block">
              <blockquote>Already quoted</blockquote>
              <div class="p-rich_text_section">Card line</div>
            </div>
          </div>
        </div>
      </div>
    `)
    expect(getTranslationAnchor(fwdWrapper)).toBe(
      fwdWrapper.querySelector(".custom_attachments_wrapper"),
    )
    const extractedFwd = extractMessage(fwdWrapper)
    expect(extractedFwd?.sourceText).toContain("> ↳ Eve:")
    expect(extractedFwd?.sourceText).toContain(">> Already quoted")
    expect(extractedFwd?.sourceText).toContain("> Card line")

    // Bubble-only anchor fallback
    const bubbleMsg = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000970.000100">
        <div data-qa="slackbot-conversation-bubble">Bubble</div>
      </div>
    `)
    expect(getTranslationAnchor(bubbleMsg)?.getAttribute("data-qa")).toBe(
      "slackbot-conversation-bubble",
    )

    // Non-text message with no main block returns undefined anchor
    const emptyMsg = htmlToElement(`<div data-qa="message_container"></div>`)
    expect(getTranslationAnchor(emptyMsg)).toBeUndefined()

    // Inline formatted code element inside a message does not leak extra emphasis markers
    const formattedCodeMsg = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000980.000100" data-member-id="U1">
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">
              <b><code>npm test</code></b>
              <a class="c-channel_name" href="https://workspace.slack.com/archives/C1" data-channel-name="release">#release</a>
              <span class="c-mrkdwn__pre">plain\n---</span>
            </div>
          </div>
        </div>
      </div>
    `)
    const extractedCode = extractMessage(formattedCodeMsg)
    expect(extractedCode?.sourceText).toContain("`npm test`")
    expect(extractedCode?.sourceText).not.toContain("*`npm test`*")
    expect(extractedCode?.sourceText).toContain("[#release](slack://channel)")
  })

  it("does not misclassify a human message as a bot when it forwards a bot/app message card", () => {
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000990.000100" data-msg-channel-id="C555">
        <span data-qa="message_sender" data-stringify-text="Alice">
          <button data-message-sender="U555" data-qa="message_sender_name">Alice</button>
        </span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section">Please raise priority on this</div>
          </div>
        </div>
        <div class="c-message_kit__attachments">
          <div class="c-message_attachment" data-qa="message_attachment_default">
            <div data-qa="forwarded_message_card">
              <a class="c-message_attachment__author_icon" href="/services/B999"></a>
              <button data-qa="message_attachment_author_name"><strong data-qa="member_name">IssueBot</strong></button>
              <span class="c-message_attachment__author_badge">
                <span data-qa="message_sender_app_badge" class="c-app_badge">APP</span>
              </span>
              <div data-qa="message_attachment_slack_msg_text">
                <div class="p-rich_text_block">
                  <div class="p-rich_text_section">Created ticket ABC-123</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `)

    const extracted = extractMessage(node)
    expect(extracted).toBeDefined()
    expect(extracted?.isBot).toBe(false)
    expect(extracted?.isSystemMessage).toBe(false)
    expect(extracted?.skipAutoTranslateReason).toBeUndefined()
    expect(extracted?.author).toEqual({
      status: "resolved",
      memberId: "U555",
      displayName: "Alice",
    })
    expect(extracted?.sourceText).toContain("Please raise priority on this")
    expect(extracted?.sourceText).toContain("> ↳ IssueBot:\n> Created ticket ABC-123")
  })

  it("extracts messages with long unclosed backticks in linear time and preserves literal PUA divider sentinel", () => {
    const longBackticks = `${"`".repeat(4000)}${"a".repeat(30000)}\n---`
    const node = htmlToElement(`
      <div data-qa="message_container" data-msg-ts="1700000995.000100" data-msg-channel-id="C555">
        <span data-qa="message_sender" data-stringify-text="Alice">Alice</span>
        <div data-qa="message-text">
          <div class="p-rich_text_block">
            <div class="p-rich_text_section"></div>
          </div>
        </div>
      </div>
    `)
    node.querySelector(".p-rich_text_section")!.textContent =
      `Literal \uE002DIVIDER\uE003 and ${longBackticks}`

    const start = performance.now()
    const extracted = extractMessage(node)
    expect(performance.now() - start).toBeLessThan(150)
    expect(extracted?.sourceText).toContain("Literal \uE002DIVIDER\uE003")
    expect(extracted?.sourceText).toContain("\\---")
  })
})
