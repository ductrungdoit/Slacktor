import { describe, expect, it } from "vitest"

import {
  detectPlatformOs,
  extractComposerDomText,
  extractComposerDraft,
  extractPlainTextFromHtml,
  getTranslateShortcutLabel,
  hasMarkdownFormatting,
  isTranslateDraftShortcut,
  markdownToComposerHtml,
} from "../../src/content/composer-format"

describe("content/composer-format", () => {
  describe("platform detection and shortcut matching", () => {
    it("detects Windows, macOS (including darwin), and Linux/Ubuntu platforms", () => {
      expect(detectPlatformOs({ platform: "Win32", userAgent: "Mozilla/5.0" })).toBe("windows")
      expect(detectPlatformOs({ platform: "MacIntel", userAgent: "Mozilla/5.0" })).toBe("mac")
      expect(detectPlatformOs({ platform: "", userAgent: "Darwin" })).toBe("mac")
      expect(
        detectPlatformOs({
          platform: "",
          userAgent: "",
          userAgentData: { platform: "macOS" },
        }),
      ).toBe("mac")
      expect(detectPlatformOs({ platform: "Linux x86_64", userAgent: "Ubuntu" })).toBe("linux")

      expect(getTranslateShortcutLabel("windows")).toBe("Ctrl+Q")
      expect(getTranslateShortcutLabel("linux")).toBe("Ctrl+Q")
      expect(getTranslateShortcutLabel("mac")).toBe("⌃Q")
    })

    it("matches Ctrl+Q / Control+Q while ignoring Cmd+Q, Ctrl+Shift+Q, Ctrl+Alt+Q, and IME", () => {
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "q", code: "KeyQ", ctrlKey: true }),
        ),
      ).toBe(true)
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "Q", code: "KeyQ", ctrlKey: true }),
        ),
      ).toBe(true)

      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "q", code: "KeyQ", metaKey: true }),
        ),
      ).toBe(false)
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "q", code: "KeyQ", ctrlKey: true, shiftKey: true }),
        ),
      ).toBe(false)
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "q", code: "KeyQ", ctrlKey: true, altKey: true }),
        ),
      ).toBe(false)
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", {
            key: "q",
            code: "KeyQ",
            ctrlKey: true,
            isComposing: true,
          }),
        ),
      ).toBe(false)
    })
  })

  describe("extractComposerDraft", () => {
    it("preserves paragraphs, blank lines, inline styles, links, quotes, lists, and code blocks", () => {
      const root = document.createElement("div")
      root.innerHTML = [
        `<p>Hello <strong>world</strong>, <em>team</em>, <s>old</s>, and <code>npm test</code></p>`,
        `<p><br></p>`,
        `<p>Read <a href="https://example.com/docs?q=a_b">the docs</a> and <b><i>urgent</i></b></p>`,
        `<blockquote>Important quote</blockquote>`,
        `<ul><li>First item<ul><li>Nested bullet</li></ul></li><li>Second item</li></ul>`,
        `<ol><li data-list="ordered">Step one</li><li data-list="ordered" class="ql-indent-1">Sub step</li><li data-list="ordered">Step two</li></ol>`,
        `<div class="ql-code-block-container"><div class="ql-code-block">const x = 1</div><div class="ql-code-block">return x</div></div>`,
        `<div class="ql-clipboard" aria-hidden="true">Ignored clipboard text</div>`,
      ].join("")

      const draft = extractComposerDraft(root)

      expect(draft.hasFormatting).toBe(true)
      expect(draft.markdown).toBe(
        [
          "Hello *world*, _team_, ~old~, and `npm test`",
          "",
          "Read [the docs](https://example.com/docs?q=a_b) and *_urgent_*",
          "> Important quote",
          "- First item",
          "  - Nested bullet",
          "- Second item",
          "1. Step one",
          "  1. Sub step",
          "2. Step two",
          "```",
          "const x = 1",
          "return x",
          "```",
        ].join("\n"),
      )
      expect(draft.markdown).not.toContain("Ignored clipboard text")
    })

    it("handles Quill flat bullet lists inside <ol> and captures Slack mentions/channels/emojis", () => {
      const root = document.createElement("div")
      root.innerHTML = [
        `<p>Hi <ts-mention data-member-id="U123" data-stringify-id="U123" class="c-member_slug" onclick="evil()">@Alice</ts-mention> check <span data-stringify-type="channel" data-channel-id="C99">#eng-ops</span> <span class="c-emoji"><img src="https://emoji.slack-edge.com/rocket.png" alt="🚀" data-stringify-emoji=":rocket:" data-stringify-text="🚀" onerror="evil()" /></span></p>`,
        `<ol><li data-list="bullet">Alpha</li><li data-list="bullet" class="ql-indent-1">Beta</li></ol>`,
      ].join("")

      const draft = extractComposerDraft(root)

      expect(draft.hasFormatting).toBe(true)
      expect(draft.markdown).toBe("Hi @Alice check #eng-ops 🚀\n- Alpha\n  - Beta")
      expect(draft.preservedTokens).toHaveLength(3)
      expect(draft.preservedTokens[0]?.html).toContain("<ts-mention")
      expect(draft.preservedTokens[0]?.html).not.toContain("onclick")
      expect(draft.preservedTokens[1]?.html).toContain('data-channel-id="C99"')
      expect(draft.preservedTokens[2]?.html).not.toContain("onerror")
      expect(draft.preservedTokens[2]?.aliases).toContain(":rocket:")
    })

    it("marks plain single-line text without formatting as unformatted", () => {
      const root = document.createElement("div")
      root.innerHTML = `<p>Just plain hello</p>`

      const draft = extractComposerDraft(root)
      expect(draft.hasFormatting).toBe(false)
      expect(draft.markdown).toBe("Just plain hello")
      expect(draft.plainText).toBe("Just plain hello")
      expect(draft.preservedTokens).toEqual([])
    })
  })

  describe("markdownToComposerHtml", () => {
    it("renders single-line inline formatting without <p> wrapper by default", () => {
      const { html, plainText } = markdownToComposerHtml(
        "Hello *team* and **double** and _friends_ and ~old~",
      )
      expect(html).toBe(
        "Hello <strong>team</strong> and <strong>double</strong> and <em>friends</em> and <s>old</s>",
      )
      expect(plainText).toBe("Hello team and double and friends and old")

      const wrapped = markdownToComposerHtml("Hello **team**", [], { forceBlockWrapper: true })
      expect(wrapped.html).toBe("<p>Hello <strong>team</strong></p>")
    })

    it("renders blocks, restores Slack blots, protects URLs/snake_case underscores, and sanitizes XSS", () => {
      const preserved = [
        {
          text: "@Alice",
          html: `<ts-mention data-member-id="U123">@Alice</ts-mention>`,
        },
        {
          text: "🚀",
          html: `<span class="c-emoji"><img src="https://emoji.slack-edge.com/rocket.png" alt="🚀" data-stringify-emoji=":rocket:" /></span>`,
          aliases: [":rocket:"],
        },
      ]

      const md = [
        "**Xin chào** @Alice :rocket: <script>alert(1)</script>",
        "",
        "> _Trích dẫn quan trọng_",
        "- Mục một với snake_case_var và `npm_run_dev`",
        "  1. Bước [tài liệu](https://example.com/a_b) và [bad](javascript:alert(1))",
        "```",
        "// ghi chú <b>ok</b>",
        "const ok = true",
        "```",
      ].join("\n")

      const { html, plainText } = markdownToComposerHtml(md, preserved)

      expect(html).toContain("<strong>Xin chào</strong>")
      expect(html).toContain(`<ts-mention data-member-id="U123">@Alice</ts-mention>`)
      expect(html).toContain(`data-stringify-emoji=":rocket:"`)
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
      expect(html).not.toContain("<script>")
      expect(html).toContain("<p><br></p>")
      expect(html).toContain("<blockquote><em>Trích dẫn quan trọng</em></blockquote>")
      expect(html).toContain("snake_case_var")
      expect(html).not.toContain("<em>case</em>")
      expect(html).toContain("<code>npm_run_dev</code>")
      expect(html).toContain(`<a href="https://example.com/a_b">tài liệu</a>`)
      expect(html).not.toContain(`href="javascript:`)
      expect(html).toContain("<pre>// ghi chú &lt;b&gt;ok&lt;/b&gt;\nconst ok = true</pre>")

      expect(plainText).toContain("Xin chào @Alice :rocket: <script>alert(1)</script>")
      expect(plainText).toContain("tài liệu (https://example.com/a_b)")
      expect(hasMarkdownFormatting(md)).toBe(true)
      expect(hasMarkdownFormatting("Plain snake_case_var text")).toBe(false)
      expect(extractPlainTextFromHtml(html)).toContain("Xin chào")
      expect(
        extractComposerDomText(Object.assign(document.createElement("div"), { innerHTML: html })),
      ).toContain("Xin chào")
    })

    it("neutralizes untrusted LLM links not in allowedUrls and renders preview links with target/rel", () => {
      const md =
        "See [safe doc](https://example.com/docs) and [phish](https://evil.example/login) or https://evil.example/raw"
      const allowedUrls = new Set(["https://example.com/docs"])

      const preview = markdownToComposerHtml(md, [], {
        forceBlockWrapper: true,
        previewLinks: true,
        allowedUrls,
      })
      expect(preview.html).toContain(
        '<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">safe doc</a>',
      )
      expect(preview.html).not.toContain('href="https://evil.example/login"')
      expect(preview.html).not.toContain('href="https://evil.example/raw"')
      expect(preview.html).toContain("phish (https://evil.example/login)")
      expect(preview.html).toContain("https://evil.example/raw")

      const paste = markdownToComposerHtml(md, [], { allowedUrls })
      expect(paste.html).toContain('<a href="https://example.com/docs">safe doc</a>')
      expect(paste.html).not.toContain('href="https://evil.example/login"')
      expect(paste.html).not.toContain('href="https://evil.example/raw"')
    })
  })
})
