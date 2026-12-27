import { describe, expect, it, vi } from "vitest"

import {
  detectPlatformOs,
  extractComposerDomText,
  extractComposerDraft,
  extractPlainTextFromHtml,
  extractUrlsFromMarkdown,
  getComposerPanelShortcut,
  getComposerPanelShortcutHints,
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

    it("maps panel shortcuts for Enter, C, Shift+C, platform copy, R, and ignores unsafe/modified keys", () => {
      expect(getComposerPanelShortcutHints("windows")).toEqual({
        apply: { label: "Enter", aria: "Enter" },
        copy: { label: "C", aria: "C Control+C" },
        copyBack: { label: "Shift+C", aria: "Shift+C" },
        retranslate: { label: "R", aria: "R Control+Q" },
        close: { label: "Esc", aria: "Escape" },
      })
      expect(getComposerPanelShortcutHints("mac")).toEqual({
        apply: { label: "Enter", aria: "Enter" },
        copy: { label: "C", aria: "C Meta+C" },
        copyBack: { label: "⇧C", aria: "Shift+C" },
        retranslate: { label: "R", aria: "R Control+Q" },
        close: { label: "Esc", aria: "Escape" },
      })

      expect(
        getComposerPanelShortcut(new KeyboardEvent("keydown", { key: "Enter" }), "windows"),
      ).toBe("apply")
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "Enter", shiftKey: true }),
          "windows",
        ),
      ).toBeUndefined()

      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC" }),
          "windows",
        ),
      ).toBe("copy")
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "C", code: "KeyC", shiftKey: true }),
          "windows",
        ),
      ).toBe("copy-back")
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC", ctrlKey: true }),
          "windows",
        ),
      ).toBe("copy-mod")
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC", metaKey: true }),
          "windows",
        ),
      ).toBeUndefined()
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC", metaKey: true }),
          "mac",
        ),
      ).toBe("copy-mod")
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC", ctrlKey: true }),
          "mac",
        ),
      ).toBeUndefined()
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC", altKey: true }),
          "windows",
        ),
      ).toBeUndefined()

      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "r", code: "KeyR" }),
          "windows",
        ),
      ).toBe("retranslate")
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "r", code: "KeyR", ctrlKey: true }),
          "windows",
        ),
      ).toBeUndefined()
      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "r", code: "KeyR", metaKey: true }),
          "mac",
        ),
      ).toBeUndefined()

      expect(
        getComposerPanelShortcut(
          new KeyboardEvent("keydown", { key: "c", code: "KeyC", isComposing: true }),
          "windows",
        ),
      ).toBeUndefined()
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

    it("extracts and renders raw URLs with balanced parentheses and enclosing inline emphasis markers", () => {
      const md =
        "Wiki https://en.wikipedia.org/wiki/Foo_(bar) and *https://example.com/a_b* and _https://example.com/c_d_."
      const allowedUrls = extractUrlsFromMarkdown(md)
      expect(allowedUrls.has("https://en.wikipedia.org/wiki/Foo_(bar)")).toBe(true)
      expect(allowedUrls.has("https://example.com/a_b")).toBe(true)
      expect(allowedUrls.has("https://example.com/c_d")).toBe(true)

      const rendered = markdownToComposerHtml(md, [], { allowedUrls })
      expect(rendered.html).toContain(
        '<a href="https://en.wikipedia.org/wiki/Foo_(bar)">https://en.wikipedia.org/wiki/Foo_(bar)</a>',
      )
      expect(rendered.html).toContain(
        '<strong><a href="https://example.com/a_b">https://example.com/a_b</a></strong>',
      )
      expect(rendered.html).toContain(
        '<em><a href="https://example.com/c_d">https://example.com/c_d</a></em>.',
      )
    })

    it("extracts and renders markdown links whose URLs contain balanced parentheses", () => {
      const md = "Read [Wiki](https://en.wikipedia.org/wiki/Foo_(bar))."
      const allowedUrls = extractUrlsFromMarkdown(md)
      expect(allowedUrls.has("https://en.wikipedia.org/wiki/Foo_(bar)")).toBe(true)

      const rendered = markdownToComposerHtml(md, [], { allowedUrls })
      expect(rendered.html).toContain('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">Wiki</a>.')
      expect(rendered.plainText).toBe("Read Wiki (https://en.wikipedia.org/wiki/Foo_(bar)).")
    })

    it("handles emoji modes, zero-width breaks, safe blot filtering, mailto/unsafe links, Quill lists, headings, and fences", () => {
      // IME keyCode 229 and non-Latin layout code === "KeyQ"
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "q", code: "KeyQ", ctrlKey: true, keyCode: 229 }),
        ),
      ).toBe(false)
      expect(
        isTranslateDraftShortcut(
          new KeyboardEvent("keydown", { key: "й", code: "KeyQ", ctrlKey: true }),
        ),
      ).toBe(true)

      // Emoji modes & sole-break block handling
      const emojiRoot = document.createElement("div")
      emojiRoot.innerHTML = [
        "<p><br></p>",
        '<p>\u200b<img class="c-emoji" data-stringify-emoji=":rocket:" alt="🚀" src="https://a.slack-edge.com/r.png" /><br>Next</p>',
        '<p><span data-stringify-emoji=":tada:">🎉</span></p>',
        '<p><span class="c-emoji" data-stringify-emoji=":fire:"></span></p>',
      ].join("")
      expect(extractComposerDomText(emojiRoot, "shortcode")).toContain(":rocket:")
      expect(extractComposerDomText(emojiRoot, "shortcode")).toContain(":tada:")
      expect(extractComposerDomText(emojiRoot, "placeholder")).toContain("\uFFFC")
      expect(extractComposerDomText(emojiRoot, "text")).toContain("Next")

      // Links (mailto, self-labeled URL, unsafe javascript:), adjacent code blocks, multiline quote, ol start, Quill list counter reset
      const draftRoot = document.createElement("div")
      draftRoot.innerHTML = [
        '<p><a href="mailto:dev@example.com">dev@example.com</a> <a href="mailto:ops@example.com">Ops</a></p>',
        '<p><a href="https://example.com/same">https://example.com/same</a> <a href="javascript:alert(1)">Unsafe</a></p>',
        '<div class="ql-code-block">line 1</div><div class="ql-code-block">line 2</div>',
        "<blockquote>Quote 1<br><br>Quote 2</blockquote>",
        '<ol start="5"><li>Five</li></ol>',
        '<ol><li data-list="ordered">One</li><li data-list="bullet">Dot</li><li data-list="ordered">One again</li></ol>',
        '<p><span class="c-emoji" data-stringify-emoji=":wave:"><img src="javascript:alert(1)" style="color:red" alt="👋"></span></p>',
        '<p><a class="c-link" href="https://example.com/ok">Safe</a></p>',
      ].join("")
      const draft = extractComposerDraft(draftRoot)
      expect(draft.markdown).toContain("dev@example.com")
      expect(draft.markdown).toContain("[Ops](mailto:ops@example.com)")
      expect(draft.markdown).toContain("https://example.com/same")
      expect(draft.markdown).not.toContain("javascript:")
      expect(draft.markdown).toContain("line 1\nline 2")
      expect(draft.markdown).toContain("> Quote 1")
      expect(draft.markdown).toContain("5. Five")
      expect(draft.markdown).toContain("- Dot")
      expect(draft.preservedTokens.every((t) => !t.html.includes("javascript:"))).toBe(true)

      // Bare text node root without block wrappers
      const bareRoot = document.createElement("div")
      bareRoot.textContent = "Just plain text"
      expect(extractComposerDraft(bareRoot).markdown).toBe("Just plain text")

      // markdownToComposerHtml: headings, unclosed fence, double-backtick inline code, empty quote line, preserved token boundaries
      const rendered = markdownToComposerHtml(
        [
          "# Heading",
          ">",
          "Use ``a ` b`` with @Alice and @AliceSmith",
          "```js",
          "const unclosed = true",
        ].join("\n"),
        [{ text: "@Alice", html: '<span data-member-id="U1">@Alice</span>', aliases: ["@Alice"] }],
        { forceBlockWrapper: true },
      )
      expect(rendered.html).toContain("<strong>Heading</strong>")
      expect(rendered.html).toContain("<blockquote>")
      expect(rendered.html).toContain("<code>a ` b</code>")
      expect(rendered.html).toContain('<span data-member-id="U1">@Alice</span>')
      expect(rendered.html).toContain("@AliceSmith")
      expect(rendered.html).toContain("const unclosed = true")
    })

    it("does not corrupt tokenized code/links when a preserved token is numeric and resists markdown link ReDoS", () => {
      const rendered = markdownToComposerHtml(
        "Check `alpha` and [Docs](https://example.com) with 0 and 1",
        [
          {
            text: "0",
            html: '<img class="c-emoji" alt="0" data-stringify-emoji=":zero:" src="https://a.slack-edge.com/zero.png" />',
          },
          {
            text: "1",
            html: '<img class="c-emoji" alt="1" data-stringify-emoji=":one:" src="https://a.slack-edge.com/one.png" />',
          },
        ],
      )

      expect(rendered.html).toContain("<code>alpha</code>")
      expect(rendered.html).toContain('<a href="https://example.com">Docs</a>')
      expect(rendered.html).toContain('data-stringify-emoji=":zero:"')
      expect(rendered.html).toContain('data-stringify-emoji=":one:"')
      expect(rendered.html).not.toContain("\uE000")
      expect(rendered.html).not.toContain("\uE001")

      const unclosedLink = `[doc](https://${"a".repeat(200)} `
      const repeatedBrackets = "[a".repeat(500)
      const start = performance.now()
      expect(extractUrlsFromMarkdown(unclosedLink).size).toBe(1)
      expect(extractUrlsFromMarkdown(repeatedBrackets).size).toBe(0)
      markdownToComposerHtml(unclosedLink)
      markdownToComposerHtml(repeatedBrackets)
      expect(performance.now() - start).toBeLessThan(100)
    })

    it("renders 3+ backtick inline code, resists PUA token injection, and parses extractPlainTextFromHtml in an inert document", () => {
      const triple = markdownToComposerHtml("Use ```a``b``` here")
      expect(triple.html).toBe("Use <code>a``b</code> here")
      expect(triple.plainText).toBe("Use a``b here")

      const pua = markdownToComposerHtml("Keep \uE0000\uE001 and \uE00099\uE001 with `ok`")
      expect(pua.html).toBe("Keep \uE0000\uE001 and \uE00099\uE001 with <code>ok</code>")
      expect(pua.plainText).toBe("Keep \uE0000\uE001 and \uE00099\uE001 with ok")

      const createElementSpy = vi.spyOn(document, "createElement")
      const extracted = extractPlainTextFromHtml(
        '<p>Hello <img alt=":wave:" src="https://evil.invalid/track.png" onerror="window.__xss=1"> world</p>',
      )
      expect(extracted).toBe("Hello :wave: world")
      expect(createElementSpy).not.toHaveBeenCalled()
      expect((window as unknown as { __xss?: unknown }).__xss).toBeUndefined()
      createElementSpy.mockRestore()
    })
  })
})
