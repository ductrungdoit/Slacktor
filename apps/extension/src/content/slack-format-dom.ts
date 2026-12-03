export type ElementInlineFormatFlags = {
  isPre: boolean
  isCode: boolean
  isBold: boolean
  isItalic: boolean
  isStrike: boolean
  isQuote: boolean
}

export function getElementInlineFormatFlags(node: HTMLElement): ElementInlineFormatFlags {
  const tagName = node.tagName
  const stringifyType = node.dataset.stringifyType
  const style = node.style
  const fontWeightNum = Number.parseInt(style.fontWeight || "0", 10)

  const isPre =
    tagName === "PRE" ||
    node.classList.contains("c-mrkdwn__pre") ||
    node.classList.contains("ql-code-block") ||
    stringifyType === "pre"
  const isCode = !isPre && (tagName === "CODE" || stringifyType === "code")
  const isBold =
    tagName === "B" ||
    tagName === "STRONG" ||
    stringifyType === "bold" ||
    style.fontWeight === "bold" ||
    fontWeightNum >= 600
  const isItalic =
    tagName === "I" ||
    tagName === "EM" ||
    stringifyType === "italic" ||
    style.fontStyle === "italic"
  const isStrike =
    tagName === "S" ||
    tagName === "DEL" ||
    tagName === "STRIKE" ||
    stringifyType === "strike" ||
    style.textDecorationLine.includes("line-through") ||
    style.textDecoration.includes("line-through")
  const isQuote =
    tagName === "BLOCKQUOTE" ||
    node.classList.contains("c-mrkdwn__quote") ||
    stringifyType === "quote"

  return { isPre, isCode, isBold, isItalic, isStrike, isQuote }
}

export function isOrderedListItem(li: HTMLElement): boolean {
  if (li.dataset.list !== undefined) {
    return li.dataset.list === "ordered"
  }
  const parent = li.parentElement
  return Boolean(
    parent &&
    (parent.tagName === "OL" ||
      parent.dataset.stringifyType === "ordered" ||
      parent.dataset.stringifyType === "ordered-list"),
  )
}

export function getSlackListIndentLevel(
  node: HTMLElement,
  stopAt?: (element: HTMLElement) => boolean,
): number {
  if (node.dataset.stringifyIndent !== undefined) {
    const val = Number.parseInt(node.dataset.stringifyIndent, 10)
    if (!Number.isNaN(val) && val >= 0) return val
  }
  if (node.dataset.indent !== undefined) {
    const val = Number.parseInt(node.dataset.indent, 10)
    if (!Number.isNaN(val) && val >= 0) return val
  }
  const indentClass = Array.from(node.classList).find((cls) => /^ql-indent-\d+$/.test(cls))
  if (indentClass) {
    return Number.parseInt(indentClass.replace("ql-indent-", ""), 10)
  }
  const parent = node.parentElement
  if (parent?.dataset.indent !== undefined) {
    const val = Number.parseInt(parent.dataset.indent, 10)
    if (!Number.isNaN(val) && val >= 0) return val
  }
  let depth = 0
  let curr = node.parentElement
  while (curr && curr !== document.body && !stopAt?.(curr)) {
    if (
      curr.tagName === "UL" ||
      curr.tagName === "OL" ||
      curr.classList.contains("p-rich_text_list")
    ) {
      depth += 1
    }
    curr = curr.parentElement
  }
  return Math.max(0, depth - 1)
}

export function isSlackMentionOrChannelElement(node: HTMLElement): boolean {
  if (node.tagName === "TS-MENTION") return true
  const stringifyType = node.dataset.stringifyType
  if (stringifyType === "mention" || stringifyType === "channel") return true
  if (
    node.classList.contains("c-member_slug") ||
    node.classList.contains("c-user_group") ||
    node.classList.contains("c-broadcast") ||
    node.classList.contains("c-channel_name") ||
    node.classList.contains("c-mrkdwn__channel") ||
    node.classList.contains("internal_channel_link")
  ) {
    return true
  }
  return Boolean(
    node.hasAttribute("data-member-id") ||
    node.hasAttribute("data-channel-id") ||
    node.hasAttribute("data-stringify-id"),
  )
}
