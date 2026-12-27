import { describe, expect, it } from "vitest"

import {
  applyInlineFormattingHtml,
  collapseListBlankLines,
  createMarkdownListBuilder,
  escapeHtml,
  hasMarkdownFormatting,
  normalizeTranslatedLineBreaks,
  stripInlineFormattingMarkers,
  wrapCodeFence,
  wrapInlineCode,
  wrapInlineFormat,
} from "../../src/shared/slack-format"

describe("shared/slack-format", () => {
  it("normalizes line breaks and collapses redundant blank lines inside lists", () => {
    expect(collapseListBlankLines("- item 1\n\n- item 2\n\n  - nested")).toBe(
      "- item 1\n- item 2\n  - nested",
    )
    expect(
      normalizeTranslatedLineBreaks("Line 1  \\n\\n\\n- A\\n\\n- B  ", {
        decodeEscapedNewlines: true,
      }),
    ).toBe("Line 1\n\n- A\n- B")
    expect(
      normalizeTranslatedLineBreaks('Run `printf("a\\nb")`\\nNext ```\\nC:\\notes\\n```', {
        decodeEscapedNewlines: true,
      }),
    ).toBe('Run `printf("a\\nb")`\nNext ```\\nC:\\notes\\n```')
    expect(normalizeTranslatedLineBreaks("Keep   \r\n\r\n\r\nParagraph")).toBe("Keep\n\nParagraph")
    expect(collapseListBlankLines("```\n- a\n\n- b\n```")).toBe("```\n- a\n\n- b\n```")
    expect(collapseListBlankLines("> ```\n> - a\n>\n> - b\n> ```")).toBe(
      "> ```\n> - a\n>\n> - b\n> ```",
    )
    expect(
      normalizeTranslatedLineBreaks("````\n```\nC:\\notes\\n\n```\n````", {
        decodeEscapedNewlines: true,
      }),
    ).toBe("````\n```\nC:\\notes\\n\n```\n````")
  })

  it("wraps inline formats, inline code, code fences, and escapes HTML", () => {
    expect(escapeHtml(`<div class="a">'b' & c</div>`)).toBe(
      "&lt;div class=&quot;a&quot;&gt;&#39;b&#39; &amp; c&lt;/div&gt;",
    )
    expect(wrapInlineFormat(" hello ", "*")).toBe(" *hello* ")
    expect(wrapInlineFormat("   ", "*")).toBe("   ")
    expect(wrapInlineCode("a`b")).toBe("``a`b``")
    expect(wrapInlineCode("a``b")).toBe("```a``b```")
    expect(wrapCodeFence("echo hi\n")).toBe("```\necho hi\n```")
    expect(wrapCodeFence("```js\ncode\n```")).toBe("````\n```js\ncode\n```\n````")
    expect(wrapCodeFence("````\n```js\ncode\n```\n````")).toBe(
      "`````\n````\n```js\ncode\n```\n````\n`````",
    )
  })

  it("applies and strips bold, italic, and strikethrough while protecting identifiers and math", () => {
    const input =
      "Hello *bold* **double** _italic_ ~strike~ ~~dstrike~~ *_both_* snake_case_var 2 * 3 * 4"
    expect(applyInlineFormattingHtml(input, { strikeTag: "del" })).toBe(
      "Hello <strong>bold</strong> <strong>double</strong> <em>italic</em> <del>strike</del> <del>dstrike</del> <strong><em>both</em></strong> snake_case_var 2 * 3 * 4",
    )
    expect(applyInlineFormattingHtml("~strike~", { strikeTag: "s" })).toBe("<s>strike</s>")
    expect(stripInlineFormattingMarkers(input)).toBe(
      "Hello bold double italic strike dstrike both snake_case_var 2 * 3 * 4",
    )

    expect(hasMarkdownFormatting("Hello *world*")).toBe(true)
    expect(hasMarkdownFormatting("snake_case_var and 2 * 3 * 4")).toBe(false)
  })

  it("builds nested HTML lists and handles switching between ul and ol", () => {
    const builder = createMarkdownListBuilder()
    builder.pushItem({ indent: 0, type: "ul", marker: "-", contentHtml: "First" })
    builder.pushItem({ indent: 2, type: "ol", marker: "ordered", startNum: 3, contentHtml: "Sub" })
    expect(builder.getDepth()).toBe(1)
    builder.pushItem({ indent: 0, type: "ol", marker: "ordered", contentHtml: "Switched" })
    expect(builder.isOpen()).toBe(true)
    expect(builder.close()).toBe(
      '<ul><li>First<ol start="3"><li>Sub</li></ol></li></ul><ol><li>Switched</li></ol>',
    )
    expect(builder.isOpen()).toBe(false)
  })

  it("handles long unclosed backticks in linear time and resists PUA fence sentinel injection", () => {
    const adversarial = `${"`".repeat(4000)}${"a".repeat(30000)}\\nnext`
    const start = performance.now()
    const normalized = normalizeTranslatedLineBreaks(adversarial, { decodeEscapedNewlines: true })
    expect(performance.now() - start).toBeLessThan(100)
    expect(normalized.endsWith("\nnext")).toBe(true)

    const puaInput = "Note \uE0040\uE005 and \uE004FENCE_0\uE005\n```\n- a\n\n- b\n```"
    const collapsed = collapseListBlankLines(puaInput)
    expect(collapsed).toBe(puaInput)
  })
})
