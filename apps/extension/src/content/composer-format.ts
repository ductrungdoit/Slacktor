import {
  applyInlineFormattingHtml,
  createMarkdownListBuilder,
  createSafeTokenDelimiter,
  escapeHtml,
  escapeRegExpLiteral,
  hasMarkdownFormatting,
  LIST_LINE_REGEX,
  replaceInlineCodeSpans,
  SLACK_FORMAT_MARKERS,
  stripInlineFormattingMarkers,
  wrapCodeFence,
  wrapInlineCode,
  wrapInlineFormat,
} from "../shared/slack-format"
import {
  getElementInlineFormatFlags,
  getSlackListIndentLevel,
  isOrderedListItem,
  isSlackMentionOrChannelElement,
} from "./slack-format-dom"

export { hasMarkdownFormatting }

export type PlatformOs = "mac" | "windows" | "linux"

export type ComposerPreservedToken = {
  text: string
  html: string
  aliases?: string[]
}

export type ComposerDraft = {
  markdown: string
  plainText: string
  hasFormatting: boolean
  preservedTokens: ComposerPreservedToken[]
}

type ComposerEmojiMode = "text" | "shortcode" | "placeholder"

const COMPOSER_BLOCK_TAGS = new Set([
  "BLOCKQUOTE",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "OL",
  "P",
  "PRE",
  "UL",
])

const SAFE_BLOT_TAGS = new Set(["TS-MENTION", "SPAN", "A", "IMG"])
const ALLOWED_BLOT_ATTRS = new Set(["class", "dir", "spellcheck", "alt", "title"])
const SAFE_LINK_PROTOCOL_RE = /^(?:https?:|mailto:)/i
const SAFE_BLOT_HREF_RE = /^(?:https?:|mailto:|slack:)/i
const SAFE_BLOT_SRC_RE = /^https:/i

type NavigatorWithUAData = Navigator & {
  userAgentData?: {
    platform?: string
  }
}

export function detectPlatformOs(
  nav?: Pick<NavigatorWithUAData, "platform" | "userAgent" | "userAgentData">,
): PlatformOs {
  const source =
    nav ?? (typeof navigator !== "undefined" ? (navigator as NavigatorWithUAData) : undefined)
  const raw = (
    source?.userAgentData?.platform ||
    source?.platform ||
    source?.userAgent ||
    ""
  ).toLowerCase()

  // Check mac/darwin before win so "darwin" never matches "win".
  if (
    raw.includes("mac") ||
    raw.includes("darwin") ||
    raw.includes("iphone") ||
    raw.includes("ipad")
  ) {
    return "mac"
  }
  if (raw.includes("win")) {
    return "windows"
  }
  return "linux"
}

export function getTranslateShortcutLabel(os: PlatformOs = detectPlatformOs()): string {
  return os === "mac" ? "⌃Q" : "Ctrl+Q"
}

export function isTranslateDraftShortcut(event: KeyboardEvent): boolean {
  if (event.isComposing || event.keyCode === 229) return false
  // Use Control+Q on macOS too because Cmd+Q is the OS application quit shortcut,
  // and exclude Shift so Ctrl+Shift+Q (Chrome quit on Windows/Linux) is never intercepted.
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
  return event.code === "KeyQ" || event.key.toLowerCase() === "q"
}

export type ComposerPanelShortcut = "apply" | "copy" | "copy-mod" | "copy-back" | "retranslate"

export type ComposerPanelShortcutHint = { label: string; aria: string }

export function getComposerPanelShortcutHints(os: PlatformOs = detectPlatformOs()): {
  apply: ComposerPanelShortcutHint
  copy: ComposerPanelShortcutHint
  copyBack: ComposerPanelShortcutHint
  retranslate: ComposerPanelShortcutHint
  close: ComposerPanelShortcutHint
} {
  return {
    apply: { label: "Enter", aria: "Enter" },
    copy: { label: "C", aria: os === "mac" ? "C Meta+C" : "C Control+C" },
    copyBack: { label: os === "mac" ? "⇧C" : "Shift+C", aria: "Shift+C" },
    retranslate: { label: "R", aria: "R Control+Q" },
    close: { label: "Esc", aria: "Escape" },
  }
}

export function getComposerPanelShortcut(
  event: KeyboardEvent,
  os: PlatformOs = detectPlatformOs(),
): ComposerPanelShortcut | undefined {
  if (event.isComposing || event.keyCode === 229) return undefined
  const noMods = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
  if (event.key === "Enter" && noMods) return "apply"

  const isC = event.code === "KeyC" || event.key.toLowerCase() === "c"
  if (isC) {
    if (noMods) return "copy"
    if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) return "copy-back"
    const isCopyMod =
      os === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
    if (isCopyMod && !event.altKey && !event.shiftKey) return "copy-mod"
  }

  const isR = event.code === "KeyR" || event.key.toLowerCase() === "r"
  if (isR && noMods) return "retranslate"

  return undefined
}

function isIgnoredNode(node: HTMLElement): boolean {
  return (
    node.getAttribute("data-stringify-ignore") === "true" ||
    node.classList.contains("ql-clipboard") ||
    node.getAttribute("aria-hidden") === "true"
  )
}

function isSoleBreakInBlock(br: HTMLElement, root: HTMLElement): boolean {
  const parent = br.parentElement
  if (!parent || parent === root || !COMPOSER_BLOCK_TAGS.has(parent.tagName)) return false
  for (const sibling of Array.from(parent.childNodes)) {
    if (sibling === br) continue
    if (sibling instanceof Text && sibling.data.replace(/[\u200b\uFEFF]/g, "") === "") continue
    if (sibling instanceof HTMLElement && isIgnoredNode(sibling)) {
      continue
    }
    return false
  }
  return true
}

export function extractComposerDomText(
  root: HTMLElement,
  emojiMode: ComposerEmojiMode = "text",
): string {
  const visit = (node: Node): string => {
    if (node instanceof Text) {
      return node.data
    }
    if (!(node instanceof HTMLElement)) return ""
    if (isIgnoredNode(node)) {
      return ""
    }
    if (node.tagName === "BR") {
      return isSoleBreakInBlock(node, root) ? "" : "\n"
    }
    if (node.tagName === "IMG") {
      const emojiWrapper = node.closest<HTMLElement>(
        "[data-stringify-emoji], .c-emoji, [data-stringify-type='emoji']",
      )
      const alt = node.getAttribute("alt")
      const shortcode = node.dataset.stringifyEmoji || emojiWrapper?.dataset.stringifyEmoji
      const stringifyText = node.dataset.stringifyText || emojiWrapper?.dataset.stringifyText
      const isEmoji = Boolean(
        shortcode ||
        emojiWrapper ||
        node.classList.contains("c-emoji") ||
        node.dataset.stringifyType === "emoji",
      )
      if (emojiMode === "placeholder" && isEmoji) {
        return "\uFFFC"
      }
      if (emojiMode === "shortcode") {
        return shortcode || alt || ""
      }
      return stringifyText || alt || shortcode || ""
    }
    if (node.dataset.stringifyEmoji && !node.querySelector("img")) {
      if (emojiMode === "placeholder") {
        return "\uFFFC"
      }
      if (emojiMode === "shortcode") {
        return node.dataset.stringifyEmoji
      }
      return node.dataset.stringifyText || node.getAttribute("alt") || node.dataset.stringifyEmoji
    }
    if (
      emojiMode === "placeholder" &&
      (node.classList.contains("c-emoji") || node.dataset.stringifyType === "emoji") &&
      !node.querySelector("img, [data-stringify-emoji]")
    ) {
      return "\uFFFC"
    }

    let childrenText = ""
    for (const child of Array.from(node.childNodes)) {
      childrenText += visit(child)
    }

    if (node !== root && COMPOSER_BLOCK_TAGS.has(node.tagName)) {
      return childrenText.endsWith("\n") ? childrenText : `${childrenText}\n`
    }
    return childrenText
  }

  return visit(root)
    .replace(/[\u200b\uFEFF]/g, "")
    .replace(/\r\n/g, "\n")
    .trim()
}

function serializeSafeBlotHtml(element: HTMLElement): string | undefined {
  const serializeNode = (node: Node): string => {
    if (node instanceof Text) {
      return escapeHtml(node.data)
    }
    if (!(node instanceof HTMLElement)) return ""
    if (isIgnoredNode(node)) return ""

    const tag = node.tagName.toUpperCase()
    const tagLower = tag.toLowerCase()
    if (!SAFE_BLOT_TAGS.has(tag)) {
      return Array.from(node.childNodes).map(serializeNode).join("")
    }

    const attrs: string[] = []
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value
      if (name.startsWith("on") || name === "style") continue
      if (ALLOWED_BLOT_ATTRS.has(name) || name.startsWith("data-")) {
        attrs.push(`${name}="${escapeHtml(value)}"`)
      } else if (name === "href" && SAFE_BLOT_HREF_RE.test(value.trim())) {
        attrs.push(`href="${escapeHtml(value.trim())}"`)
      } else if (name === "src" && SAFE_BLOT_SRC_RE.test(value.trim())) {
        attrs.push(`src="${escapeHtml(value.trim())}"`)
      }
    }

    const attrSuffix = attrs.length > 0 ? ` ${attrs.join(" ")}` : ""
    if (tag === "IMG") {
      return `<img${attrSuffix} />`
    }
    const inner = Array.from(node.childNodes).map(serializeNode).join("")
    return `<${tagLower}${attrSuffix}>${inner}</${tagLower}>`
  }

  const serialized = serializeNode(element).trim()
  return serialized || undefined
}

function isEmojiBlot(node: HTMLElement): boolean {
  if (node.tagName === "IMG") {
    return Boolean(
      node.dataset.stringifyEmoji ||
      node.classList.contains("c-emoji") ||
      node.dataset.stringifyType === "emoji" ||
      node.closest("[data-stringify-emoji], .c-emoji, [data-stringify-type='emoji']"),
    )
  }
  return Boolean(
    node.dataset.stringifyEmoji ||
    node.classList.contains("c-emoji") ||
    node.dataset.stringifyType === "emoji",
  )
}

function isQuillCodeBlock(node: Node): boolean {
  return (
    node instanceof HTMLElement &&
    (node.tagName === "PRE" || node.classList.contains("ql-code-block"))
  )
}

function isStandardBlockElement(node: HTMLElement): boolean {
  return node.tagName === "P" || node.tagName === "DIV" || /^H[1-6]$/.test(node.tagName)
}

function getListItemMeta(
  li: HTMLElement,
  listCounterMap: Map<string, number>,
): {
  indent: number
  prefix: string
} {
  const indent = getSlackListIndentLevel(li)
  const parent = li.parentElement
  const isOrdered = isOrderedListItem(li)

  const indentSpaces = "  ".repeat(indent)
  if (!isOrdered) {
    if (li.dataset.list === "bullet") {
      listCounterMap.delete(`flat:${indent}`)
    }
    return { indent, prefix: `${indentSpaces}${SLACK_FORMAT_MARKERS.bullet} ` }
  }

  if (li.dataset.list === "ordered") {
    const key = `flat:${indent}`
    const next = (listCounterMap.get(key) ?? 0) + 1
    listCounterMap.set(key, next)
    for (const existingKey of Array.from(listCounterMap.keys())) {
      if (existingKey.startsWith("flat:")) {
        const level = Number.parseInt(existingKey.slice(5), 10)
        if (level > indent) listCounterMap.delete(existingKey)
      }
    }
    return { indent, prefix: `${indentSpaces}${next}. ` }
  }

  const siblings = parent
    ? Array.from(parent.children).filter((child) => child.tagName === "LI")
    : [li]
  const index = Math.max(0, siblings.indexOf(li))
  const start = Number.parseInt(parent?.getAttribute("start") ?? "1", 10)
  const num = index + (Number.isNaN(start) ? 1 : start)
  return { indent, prefix: `${indentSpaces}${num}. ` }
}

export function extractComposerDraft(root: HTMLElement): ComposerDraft {
  const preservedTokens: ComposerPreservedToken[] = []
  const tokenByKey = new Map<string, ComposerPreservedToken>()
  let hasFormatting = false

  const addPreservedToken = (text: string, html: string, aliases?: string[]) => {
    const cleanText = text.replace(/[\u200b\uFEFF]/g, "")
    if (!cleanText || !html) return
    hasFormatting = true
    const key = `${cleanText}\u0000${html}`
    const existing = tokenByKey.get(key)
    if (existing) {
      if (aliases) {
        const merged = new Set([...(existing.aliases ?? []), ...aliases.filter(Boolean)])
        existing.aliases = Array.from(merged)
      }
      return
    }
    const token: ComposerPreservedToken = {
      text: cleanText,
      html,
      aliases: aliases?.filter((alias) => alias && alias !== cleanText),
    }
    tokenByKey.set(key, token)
    preservedTokens.push(token)
  }

  const visitInline = (node: Node, insideCode = false): string => {
    if (node instanceof Text) {
      return node.data.replace(/[\u200b\uFEFF]/g, "")
    }
    if (!(node instanceof HTMLElement)) return ""
    if (isIgnoredNode(node)) return ""

    if (node.tagName === "BR") {
      if (isSoleBreakInBlock(node, root)) return ""
      hasFormatting = true
      return "\n"
    }

    if (!insideCode && isSlackMentionOrChannelElement(node)) {
      const label = extractComposerDomText(node, "text").trim() || node.textContent?.trim() || ""
      const html = serializeSafeBlotHtml(node)
      if (label && html) {
        addPreservedToken(label, html)
      }
      return label
    }

    if (!insideCode && isEmojiBlot(node)) {
      const shortcode =
        node.dataset.stringifyEmoji ||
        node.querySelector<HTMLElement>("[data-stringify-emoji]")?.dataset.stringifyEmoji
      const alt =
        node.getAttribute("alt") || node.querySelector<HTMLElement>("img")?.getAttribute("alt")
      const stringifyText =
        node.dataset.stringifyText ||
        node.querySelector<HTMLElement>("[data-stringify-text]")?.dataset.stringifyText
      const displayText = stringifyText || alt || shortcode || ""
      const html = serializeSafeBlotHtml(node)
      if (displayText && html && (html.includes("<img") || shortcode)) {
        addPreservedToken(displayText, html, [shortcode ?? "", alt ?? "", stringifyText ?? ""])
      }
      return displayText
    }

    const { isCode, isBold, isItalic, isStrike } = getElementInlineFormatFlags(node)
    if (isCode) {
      const rawCode = Array.from(node.childNodes)
        .map((child) => visitInline(child, true))
        .join("")
      if (!insideCode && rawCode) {
        hasFormatting = true
        return wrapInlineCode(rawCode)
      }
      return rawCode
    }

    if (!insideCode && node.tagName === "A") {
      const href = (node.getAttribute("href") ?? "").trim()
      const inner = Array.from(node.childNodes)
        .map((child) => visitInline(child, insideCode))
        .join("")
      if (SAFE_LINK_PROTOCOL_RE.test(href)) {
        hasFormatting = true
        const trimmedInner = inner.trim()
        const normalizedMailto = href.startsWith("mailto:") ? href.slice(7) : href
        if (!trimmedInner || trimmedInner === href || trimmedInner === normalizedMailto) {
          return href.startsWith("mailto:") ? normalizedMailto : href
        }
        return `[${trimmedInner}](${href})`
      }
      return inner
    }

    let inner = Array.from(node.childNodes)
      .map((child) => visitInline(child, insideCode))
      .join("")

    if (insideCode) return inner

    if (isBold) {
      hasFormatting = true
      inner = wrapInlineFormat(inner, SLACK_FORMAT_MARKERS.bold)
    }
    if (isItalic) {
      hasFormatting = true
      inner = wrapInlineFormat(inner, SLACK_FORMAT_MARKERS.italic)
    }
    if (isStrike) {
      hasFormatting = true
      inner = wrapInlineFormat(inner, SLACK_FORMAT_MARKERS.strike)
    }
    return inner
  }

  const visitBlockChildren = (container: HTMLElement): string[] => {
    const blocks: string[] = []
    const flatListCounters = new Map<string, number>()
    const children = Array.from(container.childNodes)

    let i = 0
    while (i < children.length) {
      const child = children[i]
      if (child instanceof Text) {
        const text = child.data.replace(/[\u200b\uFEFF]/g, "")
        if (text.trim()) {
          flatListCounters.clear()
          blocks.push(text.replace(/^\n+|\n+$/g, ""))
        }
        i += 1
        continue
      }
      if (!(child instanceof HTMLElement) || isIgnoredNode(child)) {
        i += 1
        continue
      }

      if (child.classList.contains("ql-code-block-container")) {
        flatListCounters.clear()
        const codeLines = Array.from(child.children)
          .filter((lineNode): lineNode is HTMLElement => isQuillCodeBlock(lineNode))
          .map((lineNode) => extractComposerDomText(lineNode, "text"))
        const codeContent =
          codeLines.length > 0 ? codeLines.join("\n") : extractComposerDomText(child, "text")
        hasFormatting = true
        blocks.push(wrapCodeFence(codeContent))
        i += 1
        continue
      }

      if (isQuillCodeBlock(child)) {
        flatListCounters.clear()
        const codeParts: string[] = []
        while (i < children.length) {
          const maybeCode = children[i]
          if (maybeCode instanceof HTMLElement && isQuillCodeBlock(maybeCode)) {
            codeParts.push(extractComposerDomText(maybeCode, "text"))
            i += 1
          } else {
            break
          }
        }
        hasFormatting = true
        blocks.push(wrapCodeFence(codeParts.join("\n")))
        continue
      }

      if (getElementInlineFormatFlags(child).isQuote) {
        flatListCounters.clear()
        hasFormatting = true
        const quoteText = visitInline(child)
        const quoteLines = quoteText.split("\n")
        for (const line of quoteLines) {
          blocks.push(
            line.trim()
              ? `${SLACK_FORMAT_MARKERS.quote} ${line.trimStart()}`
              : SLACK_FORMAT_MARKERS.quote,
          )
        }
        i += 1
        continue
      }

      if (
        child.tagName === "UL" ||
        child.tagName === "OL" ||
        child.classList.contains("p-rich_text_list")
      ) {
        flatListCounters.clear()
        hasFormatting = true
        blocks.push(...visitListElement(child))
        i += 1
        continue
      }

      if (child.tagName === "LI") {
        hasFormatting = true
        const meta = getListItemMeta(child, flatListCounters)
        const text = visitInline(child).trim()
        blocks.push(`${meta.prefix}${text}`)
        i += 1
        continue
      }

      if (isStandardBlockElement(child)) {
        flatListCounters.clear()
        const hasNestedBlocks = Array.from(child.children).some(
          (grand) =>
            grand instanceof HTMLElement &&
            (isStandardBlockElement(grand) ||
              grand.tagName === "UL" ||
              grand.tagName === "OL" ||
              grand.tagName === "BLOCKQUOTE" ||
              isQuillCodeBlock(grand) ||
              grand.classList.contains("ql-code-block-container")),
        )
        if (hasNestedBlocks) {
          blocks.push(...visitBlockChildren(child))
        } else {
          blocks.push(visitInline(child).replace(/^\n+|\n+$/g, ""))
        }
        i += 1
        continue
      }

      flatListCounters.clear()
      const inlineText = visitInline(child)
      if (inlineText) {
        blocks.push(inlineText)
      }
      i += 1
    }

    return blocks
  }

  const visitListElement = (listNode: HTMLElement): string[] => {
    const lines: string[] = []
    const counters = new Map<string, number>()
    for (const child of Array.from(listNode.children)) {
      if (!(child instanceof HTMLElement) || isIgnoredNode(child)) continue
      if (child.tagName === "LI") {
        const meta = getListItemMeta(child, counters)
        const nestedLists: HTMLElement[] = []
        let itemText = ""
        for (const liChild of Array.from(child.childNodes)) {
          if (
            liChild instanceof HTMLElement &&
            (liChild.tagName === "UL" ||
              liChild.tagName === "OL" ||
              liChild.classList.contains("p-rich_text_list"))
          ) {
            nestedLists.push(liChild)
          } else {
            itemText += visitInline(liChild)
          }
        }
        lines.push(`${meta.prefix}${itemText.trim()}`)
        for (const nested of nestedLists) {
          lines.push(...visitListElement(nested))
        }
      } else if (child.tagName === "UL" || child.tagName === "OL") {
        lines.push(...visitListElement(child))
      }
    }
    return lines
  }

  const hasBlockChildren = Array.from(root.childNodes).some(
    (child) =>
      child instanceof HTMLElement &&
      !isIgnoredNode(child) &&
      (COMPOSER_BLOCK_TAGS.has(child.tagName) ||
        child.classList.contains("ql-code-block-container")),
  )

  const lines = hasBlockChildren
    ? visitBlockChildren(root)
    : [
        Array.from(root.childNodes)
          .map((child) => visitInline(child))
          .join(""),
      ]

  const markdown = lines.join("\n").replace(/\r\n/g, "\n").trim()
  const plainText = extractComposerDomText(root, "text")
  if (markdown.includes("\n")) {
    hasFormatting = true
  }

  return {
    markdown,
    plainText,
    hasFormatting,
    preservedTokens,
  }
}

function trimUrlTrailingPunctuation(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl
  let trailing = ""
  while (url.length > 0 && /[.,!?;:]$/.test(url)) {
    trailing = url.slice(-1) + trailing
    url = url.slice(0, -1)
  }
  while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
    trailing = ")" + trailing
    url = url.slice(0, -1)
  }
  return { url, trailing }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

type InlineResult = {
  html: string
  plainText: string
}

export type ComposerRenderOptions = {
  forceBlockWrapper?: boolean
  previewLinks?: boolean
  allowedUrls?: ReadonlySet<string>
}

const MARKDOWN_LINK_RE =
  /\[((?:\[[^[\]\n]*\]|[^[\]\n])+)\]\(((?:https?:\/\/|mailto:)(?:[^\s()<>"]|\([^\s()<>"]*\))+)\)/gi
const RAW_URL_RE = /(^|[\s(])([*_~]*)(https?:\/\/[^\s<>"'`]+)/gi

function splitRawUrlMatch(markers: string, raw: string): { url: string; trailing: string } {
  let { url, trailing } = trimUrlTrailingPunctuation(raw)
  if (markers) {
    const expectedClosing = markers.split("").reverse().join("")
    if (url.endsWith(expectedClosing) && url.length > expectedClosing.length) {
      url = url.slice(0, -expectedClosing.length)
      trailing = `${expectedClosing}${trailing}`
      const retrimmed = trimUrlTrailingPunctuation(url)
      url = retrimmed.url
      trailing = `${retrimmed.trailing}${trailing}`
    }
  }
  return { url, trailing }
}

export function extractUrlsFromMarkdown(markdown: string): Set<string> {
  const urls = new Set<string>()
  const normalized = markdown.replace(/\r\n/g, "\n")
  let match: RegExpExecArray | null
  MARKDOWN_LINK_RE.lastIndex = 0
  while ((match = MARKDOWN_LINK_RE.exec(normalized)) !== null) {
    const cleanUrl = (match[2] ?? "").trim()
    if (SAFE_LINK_PROTOCOL_RE.test(cleanUrl)) {
      urls.add(cleanUrl)
    }
  }
  RAW_URL_RE.lastIndex = 0
  while ((match = RAW_URL_RE.exec(normalized)) !== null) {
    const { url } = splitRawUrlMatch(match[2] ?? "", match[3] ?? "")
    if (url && SAFE_LINK_PROTOCOL_RE.test(url)) {
      urls.add(url)
    }
  }
  return urls
}

function renderInlineMarkdown(
  line: string,
  preservedTokens: ComposerPreservedToken[],
  options: ComposerRenderOptions = {},
): InlineResult {
  const { prefix: tokenPrefix, suffix: tokenSuffix } = createSafeTokenDelimiter(line)
  const escapedTokenPrefix = escapeRegExpLiteral(tokenPrefix)
  const escapedTokenSuffix = escapeRegExpLiteral(tokenSuffix)
  const tokenRegex = new RegExp(`${escapedTokenPrefix}(\\d+)${escapedTokenSuffix}`, "g")
  const htmlTokens: string[] = []
  const plainTokens: string[] = []

  const addToken = (html: string, plain: string): string => {
    const id = `${tokenPrefix}${htmlTokens.length}${tokenSuffix}`
    htmlTokens.push(html)
    plainTokens.push(plain)
    return id
  }

  let working = line

  // 1. Inline code spans (supports single, double, triple, or longer backtick delimiters in O(N))
  working = replaceInlineCodeSpans(working, (rawSpan) => {
    const code = rawSpan.trim()
    return addToken(`<code>${escapeHtml(code)}</code>`, code)
  })

  // 2. Markdown links [label](https://... | http://... | mailto:...)
  working = working.replace(
    /\[((?:\[[^[\]\n]*\]|[^[\]\n])+)\]\(((?:https?:\/\/|mailto:)(?:[^\s()<>"]|\([^\s()<>"]*\))+)\)/gi,
    (fullMatch, label: string, url: string) => {
      const cleanUrl = url.trim()
      if (!SAFE_LINK_PROTOCOL_RE.test(cleanUrl)) return fullMatch
      const plainLabel = label.trim()
      const isSameText = plainLabel === cleanUrl || cleanUrl === `mailto:${plainLabel}`
      const plain = isSameText ? plainLabel : `${plainLabel} (${cleanUrl})`
      if (options.allowedUrls && !options.allowedUrls.has(cleanUrl)) {
        return addToken(escapeHtml(plain), plain)
      }
      if (options.previewLinks) {
        const anchor = `<a href="${escapeHtml(cleanUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(plainLabel)}</a>`
        return addToken(anchor, plain)
      }
      return addToken(`<a href="${escapeHtml(cleanUrl)}">${escapeHtml(plainLabel)}</a>`, plain)
    },
  )

  // 3. Raw URLs (tokenizing prevents _ inside URLs from becoming <em>)
  working = working.replace(
    /(^|[\s(])([*_~]*)(https?:\/\/[^\s<>"'`]+)/gi,
    (_m, prefix: string, markers: string, raw: string) => {
      const { url, trailing } = splitRawUrlMatch(markers, raw)
      if (!url) return `${prefix}${markers}${raw}`
      if (options.allowedUrls && !options.allowedUrls.has(url)) {
        return `${prefix}${markers}${addToken(escapeHtml(url), url)}${trailing}`
      }
      const html = options.previewLinks
        ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`
        : `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`
      const token = addToken(html, url)
      return `${prefix}${markers}${token}${trailing}`
    },
  )

  // Build plainText before inserting HTML tags via shared marker stripper
  let plainWorking = stripInlineFormattingMarkers(working)
  plainWorking = plainWorking.replace(tokenRegex, (_m, idx: string) => {
    return plainTokens[Number.parseInt(idx, 10)] ?? ""
  })

  // 4. Escape HTML on remaining text
  let htmlWorking = escapeHtml(working)

  // 5. Restore preserved Slack tokens (mentions, channels, emojis)
  if (preservedTokens.length > 0) {
    const candidates: Array<{ needle: string; html: string }> = []
    for (const token of preservedTokens) {
      candidates.push({ needle: escapeHtml(token.text), html: token.html })
      for (const alias of token.aliases ?? []) {
        candidates.push({ needle: escapeHtml(alias), html: token.html })
      }
    }
    candidates.sort((a, b) => b.needle.length - a.needle.length)

    for (const candidate of candidates) {
      if (!candidate.needle) continue
      const startsWord = /^[\p{L}\p{N}_]/u.test(candidate.needle)
      const endsWord = /[\p{L}\p{N}_]$/u.test(candidate.needle)
      const prefixBound = startsWord ? "(?<![\\p{L}\\p{N}_])" : ""
      const suffixBound = endsWord ? "(?![\\p{L}\\p{N}_])" : ""
      // Skip already-tokenized placeholders so short needles (e.g. "0" or "1")
      // never match the numeric token index inside a placeholder.
      const pattern = new RegExp(
        `(${escapedTokenPrefix}\\d+${escapedTokenSuffix})|${prefixBound}${escapeRegExp(candidate.needle)}${suffixBound}`,
        "gu",
      )
      htmlWorking = htmlWorking.replace(pattern, (match, existingToken?: string) =>
        existingToken ? match : addToken(candidate.html, candidate.needle),
      )
    }
  }

  // 6. Apply inline formatting (bold, strike, italic) via shared core
  htmlWorking = applyInlineFormattingHtml(htmlWorking, { strikeTag: "s" })

  // 7. Unmask tokens
  htmlWorking = htmlWorking.replace(tokenRegex, (_m, idx: string) => {
    return htmlTokens[Number.parseInt(idx, 10)] ?? ""
  })

  return { html: htmlWorking, plainText: plainWorking }
}

const CODE_FENCE_RE = /^([`]{3,})([^`]*)$/
const HEADING_RE = /^(#{1,6})[ \t]+(.*)$/
const QUOTE_RE = /^[ \t]*>(?:[ \t]?(.*))?$/

export function markdownToComposerHtml(
  markdown: string,
  preservedTokens: ComposerPreservedToken[] = [],
  options: ComposerRenderOptions = {},
): { html: string; plainText: string } {
  const normalized = markdown.replace(/\r\n/g, "\n")
  const lines = normalized.split("\n")

  const listBuilder = createMarkdownListBuilder()
  const htmlChunks: string[] = []
  const plainLines: string[] = []

  const flushLists = () => {
    if (listBuilder.isOpen()) {
      htmlChunks.push(listBuilder.close())
    }
  }

  let hasBlockConstruct = lines.length > 1
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const fenceMatch = line.trim().match(CODE_FENCE_RE)
    if (fenceMatch) {
      flushLists()
      hasBlockConstruct = true
      const fenceLen = fenceMatch[1]!.length
      const codeLines: string[] = []
      i += 1
      while (i < lines.length) {
        const closingMatch = lines[i]!.trim().match(/^([`]{3,})$/)
        if (closingMatch && closingMatch[1]!.length >= fenceLen) {
          i += 1
          break
        }
        codeLines.push(lines[i]!)
        i += 1
      }
      const codeContent = codeLines.join("\n")
      htmlChunks.push(`<pre>${escapeHtml(codeContent)}</pre>`)
      plainLines.push(...codeLines)
      continue
    }

    const listMatch = line.match(LIST_LINE_REGEX)
    if (listMatch) {
      hasBlockConstruct = true
      const indent = listMatch[1]!.replace(/\t/g, "  ").length
      const isOrdered = Boolean(listMatch[3])
      const type: "ul" | "ol" = isOrdered ? "ol" : "ul"
      const marker = isOrdered ? "ordered" : (listMatch[2] ?? "-")
      const startNum = isOrdered ? Number.parseInt(listMatch[3]!, 10) : undefined
      const rendered = renderInlineMarkdown(listMatch[4]!, preservedTokens, options)

      listBuilder.pushItem({
        indent,
        type,
        marker,
        startNum,
        contentHtml: rendered.html,
      })

      const plainIndent = "  ".repeat(listBuilder.getDepth())
      const plainMarker = isOrdered ? `${listMatch[3]!}. ` : `${SLACK_FORMAT_MARKERS.bullet} `
      plainLines.push(`${plainIndent}${plainMarker}${rendered.plainText}`)
      i += 1
      continue
    }

    flushLists()

    const quoteMatch = line.match(QUOTE_RE)
    if (quoteMatch) {
      hasBlockConstruct = true
      const content = quoteMatch[1] ?? ""
      if (!content.trim()) {
        htmlChunks.push("<blockquote><br></blockquote>")
        plainLines.push(SLACK_FORMAT_MARKERS.quote)
      } else {
        const rendered = renderInlineMarkdown(content, preservedTokens, options)
        htmlChunks.push(`<blockquote>${rendered.html}</blockquote>`)
        plainLines.push(`${SLACK_FORMAT_MARKERS.quote} ${rendered.plainText}`)
      }
      i += 1
      continue
    }

    const headingMatch = line.match(HEADING_RE)
    if (headingMatch) {
      hasBlockConstruct = true
      const rendered = renderInlineMarkdown(headingMatch[2]!, preservedTokens, options)
      htmlChunks.push(`<p><strong>${rendered.html}</strong></p>`)
      plainLines.push(rendered.plainText)
      i += 1
      continue
    }

    if (line.trim() === "") {
      hasBlockConstruct = true
      htmlChunks.push("<p><br></p>")
      plainLines.push("")
      i += 1
      continue
    }

    const rendered = renderInlineMarkdown(line, preservedTokens, options)
    htmlChunks.push(`<p>${rendered.html}</p>`)
    plainLines.push(rendered.plainText)
    i += 1
  }

  flushLists()

  if (!hasBlockConstruct && !options.forceBlockWrapper && lines.length === 1) {
    const rendered = renderInlineMarkdown(lines[0]!, preservedTokens, options)
    return { html: rendered.html, plainText: rendered.plainText }
  }

  return {
    html: htmlChunks.join(""),
    plainText: plainLines.join("\n").trim(),
  }
}

export function extractPlainTextFromHtml(html: string): string {
  // Parse inside an inert document so image URLs are not fetched and inline
  // event handlers can never execute during HTML-to-text extraction.
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html")
    return extractComposerDomText(doc.body, "text")
  }
  const doc = document.implementation.createHTMLDocument("")
  doc.body.innerHTML = html
  return extractComposerDomText(doc.body, "text")
}
