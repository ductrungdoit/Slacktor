export const SLACK_FORMAT_MARKERS = {
  bold: "*",
  italic: "_",
  strike: "~",
  inlineCode: "`",
  codeFence: "```",
  quote: ">",
  bullet: "-",
} as const

export const CORE_FORMAT_TRANSLATION_RULES: readonly string[] = [
  "For content inside ```code blocks``` and `inline code`: if it represents natural human language, plain conversational text, notes, questions, headings, or status tags formatted with backticks (such as message quotes or topic badges), translate the text into the requested target language while strictly preserving the enclosing ```code block``` or `inline code` markdown syntax. Only keep actual programming source code, shell/terminal commands, SQL queries, syntax tokens, technical identifiers (e.g. camelCase, snake_case, PascalCase variable/function names), file paths, and config/data structures untranslated.",
  "Strictly do not translate URLs, email addresses, @mentions (e.g. @username, @here, @channel, including parenthetical or bilingual display names like @Name (note)), #channels, or emoji codes (:emoji_name:).",
  "Follow the target language's natural spacing conventions around emoji codes (:emoji_name:): when translating into languages that use spaces between words (such as English, Vietnamese, etc.), ensure words are separated from emoji codes with a space (e.g. 'text :emoji:' rather than 'text:emoji:'); when translating into scripts without inter-word spaces (such as Japanese or Chinese), preserve natural tight placement without inserting unnatural spaces.",
  "Strictly preserve inline formatting markers (*bold*, **bold**, _italic_, ~strike~, ~~strike~~) and Markdown link syntax ([label](url), keeping URLs unchanged) on the corresponding translated words, and do not add new Markdown formatting that was not present in the source.",
  "Strictly preserve quote and blockquote markdown prefixes (> and >>) at the start of lines. Do not remove, add, or alter > or >> quote markers.",
  "Preserve the exact line breaks (including blank lines / paragraph breaks), list indentation, and nested list hierarchy (e.g. '  - subitem' with leading spaces) faithfully. For multi-level or nested lists, you MUST preserve the exact leading space indentation and hierarchical nesting. Never flatten nested sub-items into top-level items, and do not insert empty lines between list items.",
]

export const LIST_LINE_REGEX = /^([ \t]*)(?:([-*+•])|(\d+)[.)])[ \t]+(.*)$/
export const PLAIN_TEXT_BULLET_LINE_REGEX = /^[ \t]*(?:[-*+•]|\d+[.)])[ \t]+\S/

const LIST_BLANK_LINE_COLLAPSE_REGEX =
  /((?:^|\r?\n)[ \t]*(?:[-*+•]|\d+[.)])[ \t]+[^\r\n]*)\r?\n\r?\n+(?=[ \t]*(?:[-*+•]|\d+[.)])[ \t]+)/g

function maskFencedCodeBlocks(text: string): { masked: string; blocks: string[] } {
  const blocks: string[] = []
  const lines = text.split("\n")
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const openMatch = line.match(/^[ \t\u00A0]*(?:>[ \t\u00A0]*)*(`{3,})[^`\r\n]*\r?$/)
    if (!openMatch) {
      out.push(line)
      i += 1
      continue
    }
    const fenceLen = openMatch[1]!.length
    const fenceLines = [line]
    i += 1
    while (i < lines.length) {
      const curr = lines[i]!
      fenceLines.push(curr)
      const closeMatch = curr.match(/^[ \t\u00A0]*(?:>[ \t\u00A0]*)*(`{3,})[ \t\r]*$/)
      i += 1
      if (closeMatch && closeMatch[1]!.length >= fenceLen) {
        break
      }
    }
    const token = `\uE004FENCE_${blocks.length}\uE005`
    blocks.push(fenceLines.join("\n"))
    out.push(token)
  }
  return { masked: out.join("\n"), blocks }
}

export function collapseListBlankLines(text: string): string {
  const { masked, blocks } = text.includes("```")
    ? maskFencedCodeBlocks(text)
    : { masked: text, blocks: [] }
  let current = masked
  let prev = ""
  while (prev !== current) {
    prev = current
    current = current.replace(LIST_BLANK_LINE_COLLAPSE_REGEX, "$1\n")
  }
  if (blocks.length === 0) return current
  return current.replace(
    /\uE004FENCE_(\d+)\uE005/g,
    (_m, idx: string) => blocks[Number.parseInt(idx, 10)] ?? "",
  )
}

export function normalizeTranslatedLineBreaks(
  text: string,
  options: { decodeEscapedNewlines?: boolean } = {},
): string {
  const base = options.decodeEscapedNewlines
    ? text.replace(/(`{3,})[\s\S]*?\1|``[^\n]*?``|`[^`\n]*`|\\n/g, (token) =>
        token === "\\n" ? "\n" : token,
      )
    : text
  const normalized = base
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  return collapseListBlankLines(normalized)
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function wrapInlineFormat(text: string, marker: string): string {
  const clean = text.replace(/[\u200b\uFEFF]/g, "")
  if (!clean.trim()) return text.replace(/[\u200b\uFEFF]/g, "")
  const leading = clean.match(/^\s*/)?.[0] ?? ""
  const trailing = clean.match(/\s*$/)?.[0] ?? ""
  const core = clean.slice(leading.length, clean.length - trailing.length)
  if (!core) return clean
  return `${leading}${marker}${core}${marker}${trailing}`
}

export function wrapInlineCode(text: string): string {
  const clean = text.replace(/[\u200b\uFEFF]/g, "")
  if (!clean) return ""
  if (!clean.includes(SLACK_FORMAT_MARKERS.inlineCode)) {
    return `${SLACK_FORMAT_MARKERS.inlineCode}${clean}${SLACK_FORMAT_MARKERS.inlineCode}`
  }
  const padded = clean.startsWith("`") || clean.endsWith("`") ? ` ${clean} ` : clean
  return `\`\`${padded}\`\``
}

export function wrapCodeFence(code: string): string {
  const normalized = code
    .replace(/[\u200b\uFEFF]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n+$/g, "")
  const backtickRuns = normalized.match(/`+/g) ?? []
  const maxRun = backtickRuns.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = "`".repeat(Math.max(3, maxRun + 1))
  return `${fence}\n${normalized}\n${fence}`
}

const DOUBLE_BOLD_RE = /\*\*([^*\n]+?)\*\*/g
const SINGLE_BOLD_RE = /(?<![*\p{L}\p{N}])\*([^*\s\n](?:[^*\n]*?[^*\s\n])?)\*(?![*\p{L}\p{N}])/gu
const DOUBLE_STRIKE_RE = /~~([^~\n]+?)~~/g
const SINGLE_STRIKE_RE = /(?<![~\p{L}\p{N}])~([^~\s\n](?:[^~\n]*?[^~\s\n])?)~(?![~\p{L}\p{N}])/gu
const ITALIC_RE = /(?<![_\p{L}\p{N}])_([^_\s\n](?:[^_\n]*?[^_\s\n])?)_(?![_\p{L}\p{N}])/gu

export function applyInlineFormattingHtml(
  escapedText: string,
  options: { strikeTag?: "del" | "s" } = {},
): string {
  const strikeTag = options.strikeTag ?? "del"
  return escapedText
    .replace(DOUBLE_BOLD_RE, "<strong>$1</strong>")
    .replace(SINGLE_BOLD_RE, "<strong>$1</strong>")
    .replace(DOUBLE_STRIKE_RE, `<${strikeTag}>$1</${strikeTag}>`)
    .replace(SINGLE_STRIKE_RE, `<${strikeTag}>$1</${strikeTag}>`)
    .replace(ITALIC_RE, "<em>$1</em>")
}

export function stripInlineFormattingMarkers(text: string): string {
  return text
    .replace(DOUBLE_BOLD_RE, "$1")
    .replace(SINGLE_BOLD_RE, "$1")
    .replace(DOUBLE_STRIKE_RE, "$1")
    .replace(SINGLE_STRIKE_RE, "$1")
    .replace(ITALIC_RE, "$1")
}

export function hasMarkdownFormatting(text: string): boolean {
  if (!text) return false
  if (text.includes("\n")) return true
  if (new RegExp(DOUBLE_BOLD_RE.source).test(text)) return true
  if (new RegExp(SINGLE_BOLD_RE.source, "u").test(text)) return true
  if (new RegExp(ITALIC_RE.source, "u").test(text)) return true
  if (new RegExp(DOUBLE_STRIKE_RE.source).test(text)) return true
  if (new RegExp(SINGLE_STRIKE_RE.source, "u").test(text)) return true
  if (/`[^`\n]+`/.test(text)) return true
  if (/\[[^\]]+\]\((?:https?:|mailto:|slack:\/\/)/.test(text)) return true
  if (/(?:^|\n)[ \t]*(?:[-*+•]|\d+[.)]|>)[ \t]+/.test(text)) return true
  return text.includes(SLACK_FORMAT_MARKERS.codeFence)
}

export type MarkdownListItemInput = {
  indent: number
  type: "ul" | "ol"
  marker: string
  startNum?: number
  contentHtml: string
}

export type MarkdownListBuilderOptions = {
  openList?: (type: "ul" | "ol", depth: number, startNum?: number) => string
  openItem?: (depth: number, startNum?: number) => string
  treatMarkerChangeAtRootAsNested?: boolean
}

function defaultOpenList(type: "ul" | "ol", _depth: number, startNum?: number): string {
  const startAttr = type === "ol" && startNum && startNum > 1 ? ` start="${startNum}"` : ""
  return `<${type}${startAttr}>`
}

function defaultOpenItem(): string {
  return "<li>"
}

export function createMarkdownListBuilder(options: MarkdownListBuilderOptions = {}) {
  const openList = options.openList ?? defaultOpenList
  const openItem = options.openItem ?? defaultOpenItem
  const stack: Array<{ type: "ul" | "ol"; indent: number; marker: string }> = []
  let chunks: string[] = []

  const isOpen = () => stack.length > 0
  const getDepth = () => Math.max(0, stack.length - 1)

  const pushItem = (item: MarkdownListItemInput) => {
    if (stack.length === 0) {
      stack.push({ type: item.type, indent: item.indent, marker: item.marker })
      const depth = 0
      chunks.push(
        `${openList(item.type, depth, item.startNum)}${openItem(depth, item.startNum)}${item.contentHtml}`,
      )
      return
    }

    const root = stack[0]!
    const effectiveIndent =
      options.treatMarkerChangeAtRootAsNested &&
      item.type === "ul" &&
      root.type === "ul" &&
      item.indent === root.indent &&
      item.marker !== root.marker
        ? root.indent + 2
        : item.indent

    const top = stack[stack.length - 1]!
    if (effectiveIndent > top.indent) {
      stack.push({ type: item.type, indent: effectiveIndent, marker: item.marker })
      const depth = stack.length - 1
      chunks.push(
        `${openList(item.type, depth, item.startNum)}${openItem(depth, item.startNum)}${item.contentHtml}`,
      )
      return
    }

    while (stack.length > 1 && effectiveIndent < stack[stack.length - 1]!.indent) {
      const popped = stack.pop()!
      chunks.push(`</li></${popped.type}>`)
    }

    const active = stack[stack.length - 1]!
    if (active.type !== item.type) {
      stack.pop()
      stack.push({ type: item.type, indent: effectiveIndent, marker: item.marker })
      const depth = stack.length - 1
      chunks.push(
        `</li></${active.type}>${openList(item.type, depth, item.startNum)}${openItem(depth, item.startNum)}${item.contentHtml}`,
      )
      return
    }

    const depth = stack.length - 1
    chunks.push(`</li>${openItem(depth, item.startNum)}${item.contentHtml}`)
  }

  const close = (): string => {
    while (stack.length > 0) {
      const popped = stack.pop()!
      chunks.push(`</li></${popped.type}>`)
    }
    const html = chunks.join("")
    chunks = []
    return html
  }

  return {
    pushItem,
    isOpen,
    getDepth,
    close,
  }
}
