import { describe, expect, it } from "vitest"

import {
  getElementInlineFormatFlags,
  getSlackListIndentLevel,
  isOrderedListItem,
  isSlackMentionOrChannelElement,
} from "../../src/content/slack-format-dom"

function htmlToElement(html: string): HTMLElement {
  const container = document.createElement("div")
  container.innerHTML = html.trim()
  return container.firstElementChild as HTMLElement
}

describe("content/slack-format-dom", () => {
  it("detects inline format flags from tags, classes, dataset, and inline styles", () => {
    const pre = htmlToElement('<pre class="c-mrkdwn__pre">code</pre>')
    expect(getElementInlineFormatFlags(pre)).toEqual({
      isPre: true,
      isCode: false,
      isBold: false,
      isItalic: false,
      isStrike: false,
      isQuote: false,
    })

    const codePreDataset = htmlToElement('<div data-stringify-type="pre">block</div>')
    expect(getElementInlineFormatFlags(codePreDataset).isPre).toBe(true)
    expect(getElementInlineFormatFlags(codePreDataset).isCode).toBe(false)

    const inlineCode = htmlToElement("<code>x</code>")
    expect(getElementInlineFormatFlags(inlineCode).isCode).toBe(true)

    const styled = htmlToElement(
      '<span style="font-weight: 700; font-style: italic; text-decoration-line: line-through;">styled</span>',
    )
    expect(getElementInlineFormatFlags(styled)).toMatchObject({
      isBold: true,
      isItalic: true,
      isStrike: true,
    })

    const quote = htmlToElement('<blockquote class="c-mrkdwn__quote">quote</blockquote>')
    expect(getElementInlineFormatFlags(quote).isQuote).toBe(true)
  })

  it("determines ordered vs unordered list items from dataset and parent element", () => {
    const orderedByData = htmlToElement('<ul><li data-list="ordered">One</li></ul>')
      .firstElementChild as HTMLElement
    expect(isOrderedListItem(orderedByData)).toBe(true)

    const bulletByData = htmlToElement('<ol><li data-list="bullet">One</li></ol>')
      .firstElementChild as HTMLElement
    expect(isOrderedListItem(bulletByData)).toBe(false)

    const orderedByParent = htmlToElement("<ol><li>One</li></ol>").firstElementChild as HTMLElement
    expect(isOrderedListItem(orderedByParent)).toBe(true)

    const orderedByParentDataset = htmlToElement(
      '<div data-stringify-type="ordered-list"><li>One</li></div>',
    ).firstElementChild as HTMLElement
    expect(isOrderedListItem(orderedByParentDataset)).toBe(true)

    const unordered = htmlToElement("<ul><li>One</li></ul>").firstElementChild as HTMLElement
    expect(isOrderedListItem(unordered)).toBe(false)
  })

  it("computes list indent level from dataset, ql-indent class, parent dataset, and DOM nesting", () => {
    const stringifyIndent = htmlToElement('<li data-stringify-indent="3">Item</li>')
    expect(getSlackListIndentLevel(stringifyIndent)).toBe(3)

    const dataIndent = htmlToElement('<li data-indent="2">Item</li>')
    expect(getSlackListIndentLevel(dataIndent)).toBe(2)

    const qlIndent = htmlToElement('<li class="ql-indent-4">Item</li>')
    expect(getSlackListIndentLevel(qlIndent)).toBe(4)

    const parentIndent = htmlToElement('<ul data-indent="2"><li>Item</li></ul>')
      .firstElementChild as HTMLElement
    expect(getSlackListIndentLevel(parentIndent)).toBe(2)

    const nestedRoot = htmlToElement(
      '<div class="wrapper"><ul><li><ul><li>Deep</li></ul></li></ul></div>',
    )
    const deepLi = nestedRoot.querySelectorAll("li")[1]!
    expect(getSlackListIndentLevel(deepLi, (el) => el.classList.contains("wrapper"))).toBe(1)
  })

  it("identifies Slack mention and channel elements", () => {
    expect(isSlackMentionOrChannelElement(htmlToElement("<ts-mention>@alice</ts-mention>"))).toBe(
      true,
    )
    expect(
      isSlackMentionOrChannelElement(
        htmlToElement('<span data-stringify-type="mention">@a</span>'),
      ),
    ).toBe(true)
    expect(
      isSlackMentionOrChannelElement(htmlToElement('<a class="c-channel_name">#general</a>')),
    ).toBe(true)
    expect(isSlackMentionOrChannelElement(htmlToElement('<a data-member-id="U123">@bob</a>'))).toBe(
      true,
    )
    expect(
      isSlackMentionOrChannelElement(htmlToElement('<a href="https://example.com">link</a>')),
    ).toBe(false)
  })
})
