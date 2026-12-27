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

export function createSafeTokenDelimiter(
  text: string,
  basePrefix = "\uE000",
  baseSuffix = "\uE001",
): { prefix: string; suffix: string } {
  let prefix = basePrefix
  if (text.includes(prefix)) {
    let salt = 0
    do {
      prefix = `${basePrefix}T${salt++}${basePrefix}`
    } while (text.includes(prefix))
  }
  let suffix = baseSuffix
  if (text.includes(suffix)) {
    let salt = 0
    do {
      suffix = `${baseSuffix}T${salt++}${baseSuffix}`
    } while (text.includes(suffix))
  }
  return { prefix, suffix }
}

export function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Linear-time O(N) inline code span matcher supporting any backtick run length
 * (single, double, triple, etc.) within a single line without regex backtracking.
 */
export function replaceInlineCodeSpans(
  text: string,
  onCodeSpan: (rawCode: string, delimiterLength: number) => string,
  onPlainSegment?: (segment: string) => string,
): string {
  if (!text.includes("`")) {
    return onPlainSegment ? onPlainSegment(text) : text
  }

  const lines = text.split("\n")
  const outLines: string[] = []

  for (const line of lines) {
    if (!line.includes("`")) {
      outLines.push(onPlainSegment ? onPlainSegment(line) : line)
      continue
    }

    const runs: Array<{ start: number; length: number }> = []
    let scan = 0
    while (scan < line.length) {
      if (line.charCodeAt(scan) === 0x60) {
        const start = scan
        while (scan < line.length && line.charCodeAt(scan) === 0x60) {
          scan += 1
        }
        runs.push({ start, length: scan - start })
      } else {
        scan += 1
      }
    }

    if (runs.length < 2) {
      outLines.push(onPlainSegment ? onPlainSegment(line) : line)
      continue
    }

    const runsByLength = new Map<number, number[]>()
    for (let idx = 0; idx < runs.length; idx += 1) {
      const len = runs[idx]!.length
      const list = runsByLength.get(len)
      if (list) list.push(idx)
      else runsByLength.set(len, [idx])
    }
    const nextCursorByLength = new Map<number, number>()

    let result = ""
    let pos = 0
    let runIdx = 0
    while (runIdx < runs.length) {
      const openRun = runs[runIdx]!
      const indices = runsByLength.get(openRun.length)!
      let cursor = nextCursorByLength.get(openRun.length) ?? 0
      while (cursor < indices.length && indices[cursor]! <= runIdx) {
        cursor += 1
      }
      nextCursorByLength.set(openRun.length, cursor)

      if (cursor >= indices.length) {
        runIdx += 1
        continue
      }

      const closeRunIdx = indices[cursor]!
      const closeRun = runs[closeRunIdx]!
      const rawCode = line.slice(openRun.start + openRun.length, closeRun.start)
      if (rawCode.length === 0) {
        runIdx += 1
        continue
      }

      if (openRun.start > pos) {
        const plain = line.slice(pos, openRun.start)
        result += onPlainSegment ? onPlainSegment(plain) : plain
      }
      result += onCodeSpan(rawCode, openRun.length)
      pos = closeRun.start + closeRun.length
      nextCursorByLength.set(openRun.length, cursor + 1)
      runIdx = closeRunIdx + 1
    }

    if (pos < line.length) {
      const tail = line.slice(pos)
      result += onPlainSegment ? onPlainSegment(tail) : tail
    }
    outLines.push(result)
  }

  return outLines.join("\n")
}

export function maskFencedCodeBlocks(text: string): {
  masked: string
  blocks: string[]
  restore: (value: string) => string
} {
  if (!text.includes("```")) {
    return { masked: text, blocks: [], restore: (value) => value }
  }
  const { prefix, suffix } = createSafeTokenDelimiter(text, "\uE004", "\uE005")
  const blocks: string[] = []
  const lines = text.split("\n")
  const out: string[] = []
  let minUnclosedFenceLen = Infinity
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
    if (fenceLen >= minUnclosedFenceLen) {
      out.push(line)
      i += 1
      continue
    }
    let closeIdx = -1
    for (let j = i + 1; j < lines.length; j += 1) {
      const closeMatch = lines[j]!.match(/^[ \t\u00A0]*(?:>[ \t\u00A0]*)*(`{3,})[ \t\r]*$/)
      if (closeMatch && closeMatch[1]!.length >= fenceLen) {
        closeIdx = j
        break
      }
    }
    if (closeIdx < 0) {
      minUnclosedFenceLen = Math.min(minUnclosedFenceLen, fenceLen)
      out.push(line)
      i += 1
      continue
    }
    const token = `${prefix}${blocks.length}${suffix}`
    blocks.push(lines.slice(i, closeIdx + 1).join("\n"))
    out.push(token)
    i = closeIdx + 1
  }
  if (blocks.length === 0) {
    return { masked: text, blocks, restore: (value) => value }
  }
  const tokenRegex = new RegExp(
    `${escapeRegExpLiteral(prefix)}(\\d+)${escapeRegExpLiteral(suffix)}`,
    "g",
  )
  return {
    masked: out.join("\n"),
    blocks,
    restore: (value) => value.replace(tokenRegex, (_m, idx: string) => blocks[Number(idx)] ?? ""),
  }
}

export function collapseListBlankLines(text: string): string {
  const { masked, restore } = maskFencedCodeBlocks(text)
  let current = masked
  let prev = ""
  while (prev !== current) {
    prev = current
    current = current.replace(LIST_BLANK_LINE_COLLAPSE_REGEX, "$1\n")
  }
  return restore(current)
}

function decodeEscapedNewlinesOutsideCode(text: string): string {
  if (!text.includes("\\n")) return text
  const { masked, restore } = maskFencedCodeBlocks(text)
  const decoded = replaceInlineCodeSpans(
    masked,
    (rawCode, len) => `${"`".repeat(len)}${rawCode}${"`".repeat(len)}`,
    (segment) => segment.replaceAll("\\n", "\n"),
  )
  return restore(decoded)
}

export function normalizeTranslatedLineBreaks(
  text: string,
  options: { decodeEscapedNewlines?: boolean } = {},
): string {
  const base = options.decodeEscapedNewlines ? decodeEscapedNewlinesOutsideCode(text) : text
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
  const backtickRuns = clean.match(/`+/g) ?? []
  const maxRun = backtickRuns.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = "`".repeat(maxRun + 1)
  const padded = clean.startsWith("`") || clean.endsWith("`") ? ` ${clean} ` : clean
  return `${fence}${padded}${fence}`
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
