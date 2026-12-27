import type {
  ComposerTranslateRequest,
  ComposerTranslateResponse,
  ContentRequest,
  PublicSettings,
} from "../shared/messages"
import { SLACKTOR_COLORS } from "../shared/theme"
import { normalizeSlackMessageId } from "../shared/types"
import {
  type ComposerDraft,
  type ComposerPanelShortcut,
  type ComposerPanelShortcutHint,
  type ComposerPreservedToken,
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
} from "./composer-format"
import { lucideIcon } from "./lucide-icons"
import {
  DEDICATED_THREAD_PANEL_SELECTOR,
  extractMessage,
  findMessageNodes,
  MESSAGE_EDITOR_SELECTOR,
  THREAD_PANEL_SELECTOR,
} from "./slack-adapter"

const COMPOSER_SELECTOR = [
  "[data-qa='message_input'] [contenteditable='true']",
  "[data-qa='message_input'][contenteditable='true']",
  "[data-qa='message_input'] [contenteditable='plaintext-only']",
  "[data-qa='message_input'] [role='textbox'][contenteditable='true']",
  "div[role='textbox'][contenteditable='true'][data-slate-editor='true']",
].join(", ")
const COMPOSER_CONTAINER_SELECTOR = "[data-qa='message_input']"
const COMPOSER_BOX_SELECTOR = [
  ".c-wysiwyg_container",
  "[data-qa='wysiwyg_composer']",
  "[data-qa='message_composer']",
  ".p-composer",
].join(", ")
const COMPOSER_FOOTER_SELECTOR = [
  ".c-wysiwyg_container__footer",
  "[data-qa='wysiwyg_composer_footer']",
  ".c-texty_buttons",
  "[data-qa='texty_composer_buttons']",
].join(", ")
const COMPOSER_SUFFIX_SELECTOR = [
  "[data-qa='wysiwyg-container_suffix']",
  ".c-wysiwyg_container__suffix",
  ".c-wysiwyg_container__send_button_group",
].join(", ")
const COMPOSER_TOOLBAR_BUTTONS_SELECTOR = [
  "[data-qa='wysiwyg-container_toolbar-buttons']",
  ".c-wysiwyg_container__toolbar_buttons",
].join(", ")
const COMPOSER_OUTER_CONTAINER_SELECTOR = [
  "[data-qa='message_input_container']",
  ".p-message_pane_input",
  ".p-message_pane_input_inner",
].join(", ")
const COMPOSER_TOP_BANNER_SELECTOR = ".p-message_pane_input_inner_top"
const COMPOSER_SEND_BUTTON_SELECTOR = [
  "[data-qa='texty_send_button']",
  "[data-qa='send_button']",
  "[data-qa='texty_send_options_button']",
  "[data-qa='texty_send_later_button']",
  "[data-qa='send_later_button']",
  "button[aria-label='Send now']",
  "button[aria-label='Send']",
  "button[aria-label^='Send ']",
  "button[aria-label*='Schedule']",
].join(", ")
const SETTINGS_REFRESH_MS = 3000
const BUTTON_SIZE = 28
const PANEL_GAP = 6
const FOOTER_BUTTON_GAP = 6
const FOOTER_ROW_TOLERANCE = 14
const RIGHT_CLUSTER_MAX_GAP = 24

const PANEL_SHORTCUT_ACTIONS: Record<ComposerPanelShortcut, string> = {
  apply: "apply-translation",
  copy: "copy-translation",
  "copy-mod": "copy-translation",
  "copy-back": "copy-back",
  retranslate: "retranslate",
}

const ICONS = {
  RotateCw: lucideIcon("RotateCw"),
  Copy: lucideIcon("Copy"),
  Check: lucideIcon("Check"),
  TextCursorInput: lucideIcon("TextCursorInput"),
  X: lucideIcon("X"),
  LoaderCircle: lucideIcon("LoaderCircle", { className: "spin" }),
  // Slacktor app logo (same artwork as the extension icon, see scripts/generate-icons.mjs).
  SlacktorLogo: `<svg viewBox="0 0 128 128" fill="none" aria-hidden="true"><g transform="translate(64 64) scale(4.3836) translate(-13.967 -13.846)"><path d="M0.81189 13.8229C0.8756 6.53501 6.66111 0.67826 13.9861 0.691582C21.2653 0.704324 27.1284 6.45276 27.1221 13.8403C27.1157 21.3437 21.1877 27.0168 13.9658 27C6.5221 26.9821 0.872704 21.0854 0.81189 13.8229ZM14.0463 2.78361C7.89883 2.71411 2.98153 7.71076 2.96126 13.7615C2.9404 19.8893 7.9747 24.8009 13.989 24.8107C19.8701 24.82 25.1204 19.9548 24.9994 13.549C24.8899 7.73277 20.0867 2.76449 14.0463 2.78361Z" fill="#F7E4F0"/><path d="M16.0701 0.51835C11.2906 -0.152349 7.12047 1.08306 3.86601 4.69545C0.613869 8.30553 -0.202207 12.577 0.981074 17.2638C-0.534082 13.9891 -0.465159 9.08512 2.39893 5.15707C5.358 1.09986 10.6761 -1.05936 16.0701 0.51835Z" fill="#A612A2"/></g><g transform="translate(64 64) scale(0.6) translate(-63.5 -63.5)"><path d="M27.2 80c0 7.3-5.9 13.2-13.2 13.2C6.7 93.2.8 87.3.8 80c0-7.3 5.9-13.2 13.2-13.2h13.2V80zm6.6 0c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2v33c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V80z" fill="#E01E5A"/><path d="M47 27c-7.3 0-13.2-5.9-13.2-13.2C33.8 6.5 39.7.6 47 .6c7.3 0 13.2 5.9 13.2 13.2V27H47zm0 6.7c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H13.9C6.6 60.1.7 54.2.7 46.9c0-7.3 5.9-13.2 13.2-13.2H47z" fill="#36C5F0"/><path d="M99.9 46.9c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H99.9V46.9zm-6.6 0c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V13.8C66.9 6.5 72.8.6 80.1.6c7.3 0 13.2 5.9 13.2 13.2v33.1z" fill="#2EB67D"/><path d="M80.1 99.8c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V99.8h13.2zm0-6.6c-7.3 0-13.2-5.9-13.2-13.2 0-7.3 5.9-13.2 13.2-13.2h33.1c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H80.1z" fill="#ECB22E"/></g></svg>`,
}

const STYLES = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  button {
    border: 0; background: transparent; color: ${SLACKTOR_COLORS.primary}; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; padding: 0; border-radius: 6px; font: inherit;
  }
  button:hover:not(:disabled) { background: ${SLACKTOR_COLORS.accent}; }
  button:focus-visible { outline: 2px solid ${SLACKTOR_COLORS.primary}; outline-offset: 1px; }
  button:disabled { cursor: default; opacity: 0.45; }
  svg { width: 14px; height: 14px; display: block; }
  .spin { animation: spin 0.75s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
  }
  .trigger {
    position: fixed; z-index: 2147483000; width: ${BUTTON_SIZE}px; height: ${BUTTON_SIZE}px;
    border: 1px solid ${SLACKTOR_COLORS.border}; background: ${SLACKTOR_COLORS.muted};
    box-shadow: 0 1px 4px rgba(0,0,0,0.2); border-radius: 8px;
  }
  .trigger.in-footer {
    border-color: transparent; background: transparent; box-shadow: none; border-radius: 6px;
  }
  .trigger.in-footer:hover:not(:disabled) { background: ${SLACKTOR_COLORS.accent}; }
  .trigger svg { width: 20px; height: 20px; }
  .panel {
    position: fixed; z-index: 2147483000; display: flex; flex-direction: column;
    background: ${SLACKTOR_COLORS.muted}; color: ${SLACKTOR_COLORS.foreground};
    border: 1px solid ${SLACKTOR_COLORS.border}; border-radius: 10px;
    box-shadow: 0 6px 24px rgba(0,0,0,0.28);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    font-size: 13px; line-height: 1.45; overflow: hidden;
  }
  .panel:focus { outline: none; }
  .head { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px 6px 12px; border-bottom: 1px solid ${SLACKTOR_COLORS.border}; }
  .brand { font-size: 11px; font-weight: 700; color: ${SLACKTOR_COLORS.primary}; letter-spacing: 0.02em; }
  .actions { display: inline-flex; gap: 2px; }
  .body { overflow: auto; padding: 10px 12px 10px; display: grid; gap: 10px; }
  .body.stale .text { color: ${SLACKTOR_COLORS.mutedForeground}; }
  .section-head { display: flex; align-items: center; justify-content: space-between; min-height: 24px; }
  .label { font-size: 11px; font-weight: 600; color: ${SLACKTOR_COLORS.mutedForeground}; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; }
  .text p { margin: 0 0 4px; }
  .text p:last-child { margin-bottom: 0; }
  .text ul, .text ol { margin: 4px 0; padding-left: 18px; }
  .text li { margin: 1px 0; }
  .text blockquote { margin: 4px 0; padding-left: 8px; border-left: 2px solid ${SLACKTOR_COLORS.border}; color: ${SLACKTOR_COLORS.mutedForeground}; }
  .text code { padding: 1px 4px; border-radius: 4px; background: rgba(128,128,128,0.14); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; }
  .text pre { margin: 4px 0; padding: 6px 8px; border-radius: 6px; background: rgba(128,128,128,0.14); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; overflow-x: auto; white-space: pre-wrap; }
  .text a { color: ${SLACKTOR_COLORS.primary}; text-decoration: underline; }
  .text ts-mention, .text [data-stringify-type='mention'], .text [data-stringify-type='channel'] { color: ${SLACKTOR_COLORS.primary}; font-weight: 500; }
  .text img { width: 16px; height: 16px; vertical-align: -3px; object-fit: contain; }
  .divider { border-top: 1px solid ${SLACKTOR_COLORS.border}; }
  .status { display: flex; align-items: center; gap: 8px; color: ${SLACKTOR_COLORS.mutedForeground}; padding: 6px 0; }
  .error { color: ${SLACKTOR_COLORS.destructive}; padding: 2px 0; }
  .notice { font-size: 11px; color: ${SLACKTOR_COLORS.warning}; }
  .saved { display: flex; align-items: flex-start; gap: 6px; font-size: 11px; color: ${SLACKTOR_COLORS.success}; }
  .saved svg { width: 12px; height: 12px; flex: none; margin-top: 2px; }
  .saved.warn { color: ${SLACKTOR_COLORS.warning}; }
  .tip {
    position: fixed; z-index: 2147483001; display: none; pointer-events: none;
    max-width: 260px; padding: 4px 8px; border-radius: 6px; white-space: nowrap;
    background: ${SLACKTOR_COLORS.foreground}; color: ${SLACKTOR_COLORS.muted};
    font: 500 11px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    box-shadow: 0 2px 8px rgba(0,0,0,0.25);
  }
`

type TranslationResult = Extract<ComposerTranslateResponse, { ok: true }>

type ViewState = {
  /** Draft text the current request was made for. */
  source: string
  hasFormatting: boolean
  preservedTokens: ComposerPreservedToken[]
  result?: TranslationResult
  /** Draft metadata corresponding to `result` (may differ from `source` while refreshing). */
  resultSource?: string
  resultHasFormatting?: boolean
  resultPreservedTokens?: ComposerPreservedToken[]
  loading: boolean
  error?: { message: string; retryable: boolean }
  applyError?: string
}

let settings: PublicSettings | undefined
let settingsFetchedAt = 0
let activeComposer: HTMLElement | undefined
let view: ViewState | undefined
let currentRequestId: string | undefined
let applying = false
let copiedKey: string | undefined
let copiedTimer: number | undefined

let host: HTMLElement | undefined
let shadow: ShadowRoot | undefined
let triggerEl: HTMLButtonElement | undefined
let panelEl: HTMLElement | undefined
let tipEl: HTMLElement | undefined
let activeTipTarget: HTMLElement | undefined
let composerMutationObserver: MutationObserver | undefined
let containerRemovalObserver: MutationObserver | undefined
let footerMutationObserver: MutationObserver | undefined
let composerResizeObserver: ResizeObserver | undefined
let isTerminated = false
let renderQueued = false

function isRuntimeAvailable(): boolean {
  try {
    return Boolean(typeof chrome !== "undefined" && chrome.runtime?.id)
  } catch {
    return false
  }
}

function detachComposerObservers(): void {
  composerMutationObserver?.disconnect()
  composerMutationObserver = undefined
  containerRemovalObserver?.disconnect()
  containerRemovalObserver = undefined
  footerMutationObserver?.disconnect()
  footerMutationObserver = undefined
  composerResizeObserver?.disconnect()
  composerResizeObserver = undefined
}

function attachComposerObservers(composer: HTMLElement): void {
  detachComposerObservers()
  composerMutationObserver = new MutationObserver(() => {
    syncComposerState()
  })
  composerMutationObserver.observe(composer, {
    childList: true,
    subtree: true,
    characterData: true,
  })

  const anchorContainer = composer.closest<HTMLElement>(COMPOSER_CONTAINER_SELECTOR) ?? composer
  const composerBox = findComposerBox(composer)
  const footerEl = composerBox.querySelector<HTMLElement>(COMPOSER_FOOTER_SELECTOR)
  if (anchorContainer.parentElement) {
    containerRemovalObserver = new MutationObserver(() => {
      syncComposerState()
    })
    containerRemovalObserver.observe(anchorContainer.parentElement, { childList: true })
  }

  if (footerEl) {
    footerMutationObserver = new MutationObserver(() => {
      syncComposerState()
    })
    footerMutationObserver.observe(footerEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "aria-hidden", "inert"],
    })
  }

  if (typeof ResizeObserver !== "undefined") {
    composerResizeObserver = new ResizeObserver(() => {
      syncComposerState()
    })
    const resizeTargets = new Set<HTMLElement>([anchorContainer, composerBox])
    if (footerEl) {
      resizeTargets.add(footerEl)
      const toolbarButtonsEl = footerEl.querySelector<HTMLElement>(
        COMPOSER_TOOLBAR_BUTTONS_SELECTOR,
      )
      const suffixEl = footerEl.querySelector<HTMLElement>(COMPOSER_SUFFIX_SELECTOR)
      if (toolbarButtonsEl) resizeTargets.add(toolbarButtonsEl)
      if (suffixEl) resizeTargets.add(suffixEl)
    }
    for (const target of resizeTargets) {
      composerResizeObserver.observe(target)
    }
  }
}

function handleRuntimeMessage(request: ContentRequest): void {
  if (isTerminated) return
  if (request.type === "public-settings-changed" || request.type === "retranslate-visible") {
    void refreshSettings(true)
  }
  if (request.type === "set-extension-enabled") {
    if (settings) settings = { ...settings, extensionEnabled: request.enabled }
    if (request.enabled) {
      void refreshSettings(true)
    } else {
      closePanel()
      scheduleRender()
    }
  }
}

function handleScroll(event: Event): void {
  if (!activeComposer) return
  const target = event.target
  if (target instanceof Node && target !== document && !target.contains(activeComposer)) {
    return
  }
  hideTip()
  scheduleRender()
}

function handleResize(): void {
  hideTip()
  scheduleRender()
}

function shutdownComposerTranslator(): void {
  if (isTerminated) return
  isTerminated = true
  document.removeEventListener("focusin", handleFocusIn, true)
  document.removeEventListener("input", handleInput, true)
  document.removeEventListener("keydown", handleKeyDown, true)
  window.removeEventListener("resize", handleResize)
  window.removeEventListener("scroll", handleScroll, true)
  window.removeEventListener("pagehide", shutdownComposerTranslator)
  chrome.runtime?.onMessage?.removeListener?.(handleRuntimeMessage)
  detachComposerObservers()
  if (copiedTimer !== undefined) {
    window.clearTimeout(copiedTimer)
    copiedTimer = undefined
  }
  closePanel()
  host?.remove()
  host = undefined
  shadow = undefined
  triggerEl = undefined
  panelEl = undefined
  tipEl = undefined
  activeTipTarget = undefined
  activeComposer = undefined
}

export function startComposerTranslator(): void {
  document.addEventListener("focusin", handleFocusIn, true)
  document.addEventListener("input", handleInput, true)
  document.addEventListener("keydown", handleKeyDown, true)
  window.addEventListener("resize", handleResize)
  window.addEventListener("scroll", handleScroll, { capture: true, passive: true })
  window.addEventListener("pagehide", shutdownComposerTranslator, { once: true })

  chrome.runtime.onMessage.addListener(handleRuntimeMessage)
}

function handleFocusIn(event: FocusEvent): void {
  if (isTerminated || !isRuntimeAvailable()) {
    shutdownComposerTranslator()
    return
  }
  const target = event.target
  if (!(target instanceof HTMLElement) || isOwnElement(target)) return
  const composer = findComposer(target)
  if (!composer) return
  if (composer !== activeComposer) {
    closePanel()
    activeComposer = composer
    attachComposerObservers(composer)
  }
  void refreshSettings(false)
  scheduleRender()
}

function handleInput(event: Event): void {
  if (!isUsable()) return
  if (activeComposer && event.target instanceof Node && activeComposer.contains(event.target)) {
    syncComposerState()
  }
}

function isFocusInsidePanel(): boolean {
  if (!panelEl || !host || !shadow) return false
  if (document.activeElement !== host) return false
  const inner = shadow.activeElement
  return Boolean(inner && (inner === panelEl || panelEl.contains(inner)))
}

function hasPanelTextSelection(): boolean {
  const shadowSelection = (
    shadow as (ShadowRoot & { getSelection?: () => Selection | null }) | undefined
  )?.getSelection?.()
  if (shadowSelection && !shadowSelection.isCollapsed && shadowSelection.toString().trim()) {
    return true
  }
  const winSelection = window.getSelection()
  if (winSelection && !winSelection.isCollapsed && winSelection.toString().trim()) {
    return true
  }
  return false
}

function handlePanelShortcut(event: KeyboardEvent): boolean {
  if (!panelEl || !shadow || !isFocusInsidePanel()) return false
  const shortcut = getComposerPanelShortcut(event)
  if (!shortcut) return false
  if (shortcut === "apply" && shadow.activeElement !== panelEl) return false
  if (shortcut === "copy-mod" && hasPanelTextSelection()) return false
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return true
  const button = panelEl.querySelector<HTMLButtonElement>(
    `button[data-action="${PANEL_SHORTCUT_ACTIONS[shortcut]}"]`,
  )
  if (button && !button.disabled) {
    button.click()
  }
  return true
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === "Escape") {
    if (activeTipTarget || (tipEl && tipEl.style.display === "block")) {
      hideTip()
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (view) {
      event.preventDefault()
      event.stopPropagation()
      closePanel()
      return
    }
  }
  if (event.key === "Tab" && panelEl && isFocusInsidePanel()) {
    const focusables = Array.from(
      panelEl.querySelectorAll<HTMLElement>(
        "button:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])",
      ),
    )
    if (focusables.length === 0) {
      event.preventDefault()
      return
    }
    const activeInner = shadow?.activeElement
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    if (activeInner === panelEl) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
      return
    }
    if (!event.shiftKey && activeInner === last) {
      event.preventDefault()
      first.focus()
      return
    }
    if (event.shiftKey && activeInner === first) {
      event.preventDefault()
      last.focus()
      return
    }
    return
  }
  if (handlePanelShortcut(event)) return
  if (!isTranslateDraftShortcut(event)) return

  const target = event.target instanceof HTMLElement ? event.target : undefined
  const activeFocusedInOwn = Boolean(
    activeComposer?.isConnected &&
    (document.activeElement === activeComposer ||
      activeComposer.contains(document.activeElement) ||
      document.activeElement === host ||
      host?.contains(document.activeElement)),
  )
  const composer =
    target && !isOwnElement(target)
      ? findComposer(target)
      : activeFocusedInOwn
        ? activeComposer
        : undefined
  if (!composer) return
  if (settings && !isUsable()) return
  if (!readComposerText(composer)) return

  event.preventDefault()
  event.stopPropagation()
  if (composer !== activeComposer) {
    activeComposer = composer
    attachComposerObservers(composer)
  }
  void triggerTranslateShortcut(composer)
}

async function triggerTranslateShortcut(composer: HTMLElement): Promise<void> {
  if (!settings) {
    await refreshSettings(true)
  }
  if (!isUsable() || !composer.isConnected || activeComposer !== composer) return
  if (!readComposerText(composer)) return
  await translateDraft()
}

function syncComposerState(): void {
  if (isTerminated || !isRuntimeAvailable()) {
    shutdownComposerTranslator()
    return
  }
  if (!activeComposer) return
  if (!activeComposer.isConnected) {
    detachComposerObservers()
    closePanel()
    activeComposer = undefined
    scheduleRender()
    return
  }
  if (!isUsable()) {
    if (view) closePanel()
    return
  }
  // An emptied composer means the draft was sent or cleared. The result (or
  // pending request) no longer applies to anything.
  if (!applying && view?.source && !readComposerText(activeComposer)) {
    closePanel()
    return
  }
  scheduleRender()
}

async function refreshSettings(force: boolean): Promise<void> {
  if (isTerminated || !isRuntimeAvailable()) {
    shutdownComposerTranslator()
    return
  }
  if (!force && Date.now() - settingsFetchedAt < SETTINGS_REFRESH_MS) return
  settingsFetchedAt = Date.now()
  try {
    settings = (await chrome.runtime.sendMessage({ type: "get-public-settings" })) as
      PublicSettings | undefined
  } catch (error) {
    if (
      !isRuntimeAvailable() ||
      (error instanceof Error && error.message.includes("context invalidated"))
    ) {
      shutdownComposerTranslator()
      return
    }
    settings = undefined
  }
  if (!isUsable()) closePanel()
  scheduleRender()
}

function isUsable(): boolean {
  return Boolean(settings?.extensionEnabled && settings.privacyConsent && settings.configured)
}

function isIgnoredComposerElement(element: HTMLElement): boolean {
  return (
    element.classList.contains("ql-clipboard") ||
    Boolean(element.closest(".ql-clipboard")) ||
    element.getAttribute("aria-hidden") === "true" ||
    Boolean(element.closest("[aria-hidden='true']")) ||
    element.hasAttribute("inert") ||
    Boolean(element.closest("[inert]")) ||
    element.getAttribute("contenteditable") === "false"
  )
}

function findComposer(target: HTMLElement): HTMLElement | undefined {
  if (isIgnoredComposerElement(target)) return undefined
  const composer = target.matches(COMPOSER_SELECTOR)
    ? target
    : target.closest<HTMLElement>(COMPOSER_SELECTOR)
  if (
    !composer ||
    isIgnoredComposerElement(composer) ||
    composer.closest(MESSAGE_EDITOR_SELECTOR)
  ) {
    return undefined
  }
  return composer
}

function isOwnElement(element: HTMLElement): boolean {
  return element === host
}

function readComposerText(composer: HTMLElement): string {
  return extractComposerDomText(composer, "text")
}

function scheduleRender(): void {
  if (isTerminated || renderQueued) return
  renderQueued = true
  requestAnimationFrame(() => {
    renderQueued = false
    if (!isTerminated) render()
  })
}

function restoreTipTargetTitle(): void {
  if (!activeTipTarget) return
  if (!activeTipTarget.hasAttribute("title") && activeTipTarget.dataset.tip) {
    activeTipTarget.title = activeTipTarget.dataset.tip
  }
  activeTipTarget = undefined
}

function handleTipEnter(event: Event): void {
  if (!tipEl || !(event.target instanceof Element)) return
  // The target can be the svg inside the button, so resolve the button itself.
  const target = event.target.closest<HTMLElement>("[data-tip]")
  const text = target?.dataset.tip
  if (!target || !text || (target instanceof HTMLButtonElement && target.disabled)) {
    hideTip()
    return
  }
  if (activeTipTarget && activeTipTarget !== target) {
    restoreTipTargetTitle()
  }
  if (target.hasAttribute("title")) {
    target.removeAttribute("title")
  }
  activeTipTarget = target
  tipEl.textContent = text
  tipEl.style.display = "block"
  const anchor = target.getBoundingClientRect()
  const tip = tipEl.getBoundingClientRect()
  const above = anchor.top - tip.height - 6
  const top = above >= 4 ? above : anchor.bottom + 6
  const left = Math.min(
    Math.max(4, anchor.left + anchor.width / 2 - tip.width / 2),
    window.innerWidth - tip.width - 4,
  )
  tipEl.style.top = `${top}px`
  tipEl.style.left = `${left}px`
}

function hideTip(event?: Event): void {
  // Moving from a button onto its own icon fires mouseout; keep the tooltip then.
  if (event instanceof MouseEvent && event.relatedTarget instanceof Element) {
    const from = event.target instanceof Element ? event.target.closest("[data-tip]") : null
    if (from && from.contains(event.relatedTarget)) return
  }
  restoreTipTargetTitle()
  if (tipEl) tipEl.style.display = "none"
}

function ensureHost(): ShadowRoot {
  if (shadow && host?.isConnected) return shadow
  host = document.createElement("div")
  host.setAttribute("data-slacktor-composer-ui", "")
  host.className = "notranslate"
  shadow = host.attachShadow({ mode: "open" })
  const style = document.createElement("style")
  style.textContent = STYLES
  shadow.append(style)
  tipEl = document.createElement("div")
  tipEl.className = "tip"
  tipEl.setAttribute("aria-hidden", "true")
  shadow.append(tipEl)
  shadow.addEventListener("mouseover", handleTipEnter)
  shadow.addEventListener("mouseout", hideTip)
  shadow.addEventListener("focusin", handleTipEnter)
  shadow.addEventListener("focusout", hideTip)
  shadow.addEventListener("click", hideTip)
  shadow.addEventListener("scroll", hideTip, { capture: true, passive: true })
  document.body.append(host)
  triggerEl = undefined
  panelEl = undefined
  return shadow
}

function setStyleIfChanged(
  el: HTMLElement,
  prop: "top" | "left" | "width" | "bottom" | "maxHeight",
  value: string,
): boolean {
  if (el.style[prop] !== value) {
    el.style[prop] = value
    return true
  }
  return false
}

function render(): void {
  if (!isUsable() || !activeComposer || !activeComposer.isConnected) {
    if (activeComposer && !activeComposer.isConnected) {
      detachComposerObservers()
      activeComposer = undefined
    }
    if (host) {
      hideTip()
      triggerEl?.remove()
      panelEl?.remove()
      triggerEl = undefined
      panelEl = undefined
    }
    return
  }
  const composer = activeComposer
  const layout = computeComposerLayout(composer)
  const hasText = layout ? Boolean(readComposerText(composer)) : false
  if (!applying && view?.source && !hasText) {
    closePanel()
    return
  }
  const visible = Boolean(layout && (hasText || view))
  if (!visible || !layout) {
    if (host) {
      hideTip()
      triggerEl?.remove()
      panelEl?.remove()
      triggerEl = undefined
      panelEl = undefined
    }
    return
  }

  const root = ensureHost()

  const shortcutLabel = getTranslateShortcutLabel()
  const triggerTip = `Translate draft (${shortcutLabel})`
  if (!triggerEl) {
    triggerEl = document.createElement("button")
    triggerEl.type = "button"
    triggerEl.className = "trigger"
    triggerEl.innerHTML = ICONS.SlacktorLogo
    triggerEl.title = triggerTip
    triggerEl.dataset.tip = triggerTip
    triggerEl.setAttribute(
      "aria-label",
      `Translate the Slack draft with Slacktor (${shortcutLabel})`,
    )
    triggerEl.setAttribute("aria-keyshortcuts", "Control+Q")
    triggerEl.addEventListener("mousedown", (event) => event.preventDefault())
    triggerEl.addEventListener("click", () => void translateDraft())
    root.append(triggerEl)
  } else if (triggerEl.dataset.tip !== triggerTip) {
    triggerEl.dataset.tip = triggerTip
    if (activeTipTarget !== triggerEl) {
      triggerEl.title = triggerTip
    }
    triggerEl.setAttribute(
      "aria-label",
      `Translate the Slack draft with Slacktor (${shortcutLabel})`,
    )
  }
  triggerEl.classList.toggle("in-footer", layout.inFooter)
  const triggerTopChanged = setStyleIfChanged(triggerEl, "top", `${layout.triggerTop}px`)
  const triggerLeftChanged = setStyleIfChanged(triggerEl, "left", `${layout.triggerLeft}px`)
  const triggerMoved = triggerTopChanged || triggerLeftChanged
  const nextTriggerDisabled = Boolean(view?.loading || applying)
  const triggerDisabledChanged = triggerEl.disabled !== nextTriggerDisabled
  triggerEl.disabled = nextTriggerDisabled
  if (
    activeTipTarget === triggerEl &&
    (triggerMoved || (triggerDisabledChanged && triggerEl.disabled))
  ) {
    hideTip()
  }

  if (!view) {
    if (panelEl) {
      if (activeTipTarget && panelEl.contains(activeTipTarget)) {
        hideTip()
      }
      panelEl.remove()
      panelEl = undefined
    }
    return
  }

  const width = Math.min(440, Math.max(280, layout.panelRect.width))
  const edge = layout.inFooter ? layout.panelRect.top - PANEL_GAP : layout.triggerTop - PANEL_GAP
  const isNewPanel = !panelEl
  if (!panelEl) {
    panelEl = document.createElement("section")
    panelEl.className = "panel"
    panelEl.tabIndex = -1
    panelEl.setAttribute("role", "dialog")
    panelEl.setAttribute("aria-label", "Slacktor translation")
    root.append(panelEl)
  }
  const panelWidthChanged = setStyleIfChanged(panelEl, "width", `${width}px`)
  const panelLeftChanged = setStyleIfChanged(
    panelEl,
    "left",
    `${Math.max(4, layout.panelRect.right - width)}px`,
  )
  const panelBottomChanged = setStyleIfChanged(
    panelEl,
    "bottom",
    `${Math.max(0, window.innerHeight - edge)}px`,
  )
  const panelMaxHeightChanged = setStyleIfChanged(
    panelEl,
    "maxHeight",
    `${Math.max(120, edge - 8)}px`,
  )
  if (
    (panelWidthChanged || panelLeftChanged || panelBottomChanged || panelMaxHeightChanged) &&
    activeTipTarget &&
    panelEl.contains(activeTipTarget)
  ) {
    hideTip()
  }
  renderPanel(panelEl, composer)
  if (isNewPanel) {
    panelEl.focus({ preventScroll: true })
  }
}

type RectBox = {
  top: number
  left: number
  right: number
  bottom: number
  width: number
  height: number
}

type ComposerLayout = {
  triggerTop: number
  triggerLeft: number
  inFooter: boolean
  panelRect: RectBox
}

function isVisibleRect(rect: DOMRect): boolean {
  return rect.width > 0 && rect.height > 0
}

function findComposerBox(composer: HTMLElement): HTMLElement {
  const inputContainer = composer.closest<HTMLElement>(COMPOSER_CONTAINER_SELECTOR) ?? composer
  const matched = composer.closest<HTMLElement>(COMPOSER_BOX_SELECTOR)
  if (matched && !matched.querySelector("[data-qa='message_container']")) {
    return matched
  }
  let curr = inputContainer.parentElement
  for (let depth = 0; depth < 6 && curr; depth += 1) {
    if (
      curr === document.body ||
      curr === document.documentElement ||
      curr.matches(DEDICATED_THREAD_PANEL_SELECTOR) ||
      curr.matches(THREAD_PANEL_SELECTOR) ||
      curr.querySelector("[data-qa='message_container']")
    ) {
      break
    }
    if (
      curr.querySelector(COMPOSER_SEND_BUTTON_SELECTOR) ||
      curr.querySelector(COMPOSER_FOOTER_SELECTOR)
    ) {
      return curr
    }
    curr = curr.parentElement
  }
  return inputContainer
}

function getPanelAnchorRect(composerBox: HTMLElement, boxRect: DOMRect): RectBox {
  let top = boxRect.top
  const left = boxRect.left
  const right = boxRect.right
  const bottom = boxRect.bottom

  const outerContainer = composerBox.closest<HTMLElement>(COMPOSER_OUTER_CONTAINER_SELECTOR)
  if (outerContainer && !outerContainer.querySelector("[data-qa='message_container']")) {
    const topBanner = outerContainer.querySelector<HTMLElement>(COMPOSER_TOP_BANNER_SELECTOR)
    if (topBanner && !composerBox.contains(topBanner)) {
      const bannerRect = topBanner.getBoundingClientRect()
      if (isVisibleRect(bannerRect) && bannerRect.top < top && top - bannerRect.top <= 96) {
        top = bannerRect.top
      }
    }
  }

  const prev = composerBox.previousElementSibling
  if (prev instanceof HTMLElement && !prev.querySelector("[data-qa='message_container']")) {
    const prevRect = prev.getBoundingClientRect()
    if (
      isVisibleRect(prevRect) &&
      prevRect.height <= 64 &&
      Math.abs(prevRect.bottom - top) <= 8 &&
      prevRect.width >= boxRect.width * 0.7
    ) {
      top = Math.min(top, prevRect.top)
    }
  }

  let curr = composerBox.parentElement
  for (let depth = 0; depth < 3 && curr; depth += 1) {
    if (
      curr === document.body ||
      curr === document.documentElement ||
      curr.matches(DEDICATED_THREAD_PANEL_SELECTOR) ||
      curr.matches(THREAD_PANEL_SELECTOR) ||
      curr.querySelector("[data-qa='message_container']")
    ) {
      break
    }
    const currRect = curr.getBoundingClientRect()
    if (
      isVisibleRect(currRect) &&
      currRect.top < top &&
      top - currRect.top <= 72 &&
      currRect.bottom - bottom <= 24 &&
      currRect.width <= boxRect.width + 48
    ) {
      top = currRect.top
    }
    curr = curr.parentElement
  }

  return {
    top,
    left,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  }
}

function collectVisibleFooterButtons(
  scope: HTMLElement,
  composer: HTMLElement,
): Array<{ el: HTMLElement; rect: DOMRect }> {
  const result: Array<{ el: HTMLElement; rect: DOMRect }> = []
  for (const el of Array.from(scope.querySelectorAll<HTMLElement>("button, [role='button']"))) {
    if (composer.contains(el) || el.contains(composer) || isIgnoredComposerElement(el)) continue
    const rect = el.getBoundingClientRect()
    if (!isVisibleRect(rect)) continue
    result.push({ el, rect })
  }
  return result
}

function computeComposerLayout(composer: HTMLElement): ComposerLayout | undefined {
  const inputContainer = composer.closest<HTMLElement>(COMPOSER_CONTAINER_SELECTOR) ?? composer
  const inputRect = inputContainer.getBoundingClientRect()
  if (!isVisibleRect(inputRect)) return undefined

  const composerBox = findComposerBox(composer)
  const rawBoxRect = composerBox.getBoundingClientRect()
  const effectiveBoxRect = isVisibleRect(rawBoxRect) ? rawBoxRect : inputRect
  const panelRect = getPanelAnchorRect(composerBox, effectiveBoxRect)

  const footerEl = composerBox.querySelector<HTMLElement>(COMPOSER_FOOTER_SELECTOR)
  const suffixEl = footerEl?.querySelector<HTMLElement>(COMPOSER_SUFFIX_SELECTOR) ?? null

  if (footerEl && suffixEl) {
    const suffixButtons = collectVisibleFooterButtons(suffixEl, composer)
    if (suffixButtons.length > 0) {
      let rightClusterLeft = Infinity
      let centerYSum = 0
      for (const { rect } of suffixButtons) {
        rightClusterLeft = Math.min(rightClusterLeft, rect.left)
        centerYSum += (rect.top + rect.bottom) / 2
      }
      const rowCenterY = centerYSum / suffixButtons.length

      let leftClusterRight = effectiveBoxRect.left
      for (const { el, rect } of collectVisibleFooterButtons(footerEl, composer)) {
        if (suffixEl.contains(el)) continue
        if (Math.abs((rect.top + rect.bottom) / 2 - rowCenterY) <= FOOTER_ROW_TOLERANCE) {
          leftClusterRight = Math.max(leftClusterRight, rect.right)
        }
      }

      const candidateLeft = Math.round(rightClusterLeft - BUTTON_SIZE - FOOTER_BUTTON_GAP)
      const candidateTop = Math.round(rowCenterY - BUTTON_SIZE / 2)
      if (candidateLeft >= leftClusterRight + 4 && candidateLeft >= effectiveBoxRect.left + 4) {
        return {
          triggerTop: Math.max(4, candidateTop),
          triggerLeft: Math.max(4, candidateLeft),
          inFooter: true,
          panelRect,
        }
      }

      return {
        triggerTop: Math.max(4, panelRect.top - BUTTON_SIZE - 4),
        triggerLeft: Math.max(4, panelRect.right - BUTTON_SIZE - 4),
        inFooter: false,
        panelRect,
      }
    }
  }

  const buttonScope = footerEl ?? composerBox
  const buttons = collectVisibleFooterButtons(buttonScope, composer)
  const sendCandidates = buttons.filter(
    ({ el, rect }) =>
      el.matches(COMPOSER_SEND_BUTTON_SELECTOR) &&
      (Boolean(footerEl) ||
        composerBox === inputContainer ||
        rect.top >= inputRect.bottom - FOOTER_ROW_TOLERANCE),
  )

  let seed = sendCandidates.sort((a, b) => b.rect.right - a.rect.right)[0]
  if (!seed && footerEl) {
    seed = buttons.sort((a, b) => b.rect.right - a.rect.right)[0]
  }
  if (!seed && composerBox !== inputContainer) {
    seed = buttons
      .filter(({ rect }) => rect.top >= inputRect.bottom - 4)
      .sort((a, b) => b.rect.right - a.rect.right)[0]
  }

  if (seed) {
    const rowCenterY = (seed.rect.top + seed.rect.bottom) / 2
    const rowButtons = buttons
      .filter(
        ({ rect }) => Math.abs((rect.top + rect.bottom) / 2 - rowCenterY) <= FOOTER_ROW_TOLERANCE,
      )
      .sort((a, b) => a.rect.left - b.rect.left)

    const seedIndex = rowButtons.findIndex(({ el }) => el === seed!.el)
    if (seedIndex >= 0) {
      let clusterStart = seedIndex
      while (clusterStart > 0) {
        const currentLeft = rowButtons[clusterStart]!.rect.left
        const prevRight = rowButtons[clusterStart - 1]!.rect.right
        if (currentLeft - prevRight <= RIGHT_CLUSTER_MAX_GAP) {
          clusterStart -= 1
        } else {
          break
        }
      }

      let rightClusterLeft = rowButtons[clusterStart]!.rect.left
      for (let i = clusterStart; i < rowButtons.length; i += 1) {
        rightClusterLeft = Math.min(rightClusterLeft, rowButtons[i]!.rect.left)
      }

      let leftClusterRight = effectiveBoxRect.left
      for (let i = 0; i < clusterStart; i += 1) {
        leftClusterRight = Math.max(leftClusterRight, rowButtons[i]!.rect.right)
      }

      const candidateLeft = Math.round(rightClusterLeft - BUTTON_SIZE - FOOTER_BUTTON_GAP)
      const candidateTop = Math.round(rowCenterY - BUTTON_SIZE / 2)
      if (candidateLeft >= leftClusterRight + 4 && candidateLeft >= effectiveBoxRect.left + 4) {
        return {
          triggerTop: Math.max(4, candidateTop),
          triggerLeft: Math.max(4, candidateLeft),
          inFooter: true,
          panelRect,
        }
      }
    }
  }

  return {
    triggerTop: Math.max(4, panelRect.top - BUTTON_SIZE - 4),
    triggerLeft: Math.max(4, panelRect.right - BUTTON_SIZE - 4),
    inFooter: false,
    panelRect,
  }
}

function renderPanel(panel: HTMLElement, composer: HTMLElement): void {
  if (!view) return
  const current = view
  const resultSource = current.resultSource ?? current.source
  const resultHasFormatting = current.resultHasFormatting ?? current.hasFormatting
  const resultPreservedTokens = current.resultPreservedTokens ?? current.preservedTokens
  const outdated = Boolean(
    current.result && !current.loading && extractComposerDraft(composer).markdown !== resultSource,
  )
  const signature = JSON.stringify([current, outdated, copiedKey, applying])
  // Rebuilding on every tick would drop hover state and hide tooltips.
  if (panel.dataset.signature === signature) return
  panel.dataset.signature = signature
  hideTip()
  const scrollTop = panel.querySelector<HTMLElement>(".body")?.scrollTop ?? 0
  const focusedAction =
    shadow?.activeElement instanceof HTMLElement && panel.contains(shadow.activeElement)
      ? shadow.activeElement.dataset.action
      : undefined
  const panelHadFocus = Boolean(
    shadow?.activeElement &&
    (shadow.activeElement === panel || panel.contains(shadow.activeElement)),
  )
  panel.replaceChildren()

  const head = document.createElement("div")
  head.className = "head"
  const brand = document.createElement("span")
  brand.className = "brand"
  brand.textContent = "Slacktor"
  const hints = getComposerPanelShortcutHints()
  const actions = document.createElement("div")
  actions.className = "actions"
  actions.append(
    iconButton({
      action: "retranslate",
      icon: current.loading ? ICONS.LoaderCircle : ICONS.RotateCw,
      title: "Translate again",
      label: "Translate the current draft again",
      shortcut: hints.retranslate,
      disabled: current.loading || applying,
      onClick: () => void translateDraft(),
    }),
    iconButton({
      action: "close",
      icon: ICONS.X,
      title: "Close",
      label: "Close the Slacktor translation",
      shortcut: hints.close,
      onClick: closePanel,
    }),
  )
  head.append(brand, actions)

  const body = document.createElement("div")
  body.className = `body${outdated || current.loading ? " stale" : ""}`

  const result = current.result
  if (current.loading && !result) {
    body.append(statusRow("Translating…", true))
  }
  if (result) {
    const allowedUrls = extractUrlsFromMarkdown(resultSource)
    body.append(
      section({
        key: "translation",
        label: `Translate to · ${result.targetLanguage}`,
        text: result.translation,
        preservedTokens: resultPreservedTokens,
        allowedUrls,
        copyLabel: `Copy ${result.targetLanguage} translation`,
        copyShortcut: hints.copy,
        apply: {
          label: `Replace Slack draft with ${result.targetLanguage} translation`,
          shortcut: hints.apply,
          disabled: current.loading || applying,
          onClick: () =>
            void applyTranslation(
              composer,
              result,
              resultPreservedTokens,
              resultHasFormatting,
              allowedUrls,
            ),
        },
        copyDisabled: current.loading,
      }),
      divider(),
      section({
        key: "back",
        label: `Then translate back to · ${result.backTranslationLanguage}`,
        text: result.backTranslation,
        preservedTokens: resultPreservedTokens,
        allowedUrls,
        copyLabel: `Copy ${result.backTranslationLanguage} translation`,
        copyShortcut: hints.copyBack,
        copyDisabled: current.loading,
      }),
    )
    if (outdated) body.append(noticeRow("Draft changed since this translation. Translate again."))
    else if (!current.loading && !current.error) body.append(savedRow(result.historySaved))
  }
  if (current.error) body.append(errorRow(current.error, Boolean(result)))
  if (current.applyError)
    body.append(errorRow({ message: current.applyError, retryable: false }, true))

  panel.append(head, body)
  body.scrollTop = scrollTop

  if (focusedAction) {
    const targetBtn = panel.querySelector<HTMLButtonElement>(
      `button[data-action="${focusedAction}"]`,
    )
    if (targetBtn && !targetBtn.disabled) {
      targetBtn.focus({ preventScroll: true })
    } else if (panelHadFocus) {
      panel.focus({ preventScroll: true })
    }
  } else if (panelHadFocus) {
    panel.focus({ preventScroll: true })
  }
}

function iconButton(options: {
  action: string
  icon: string
  title: string
  label: string
  shortcut?: ComposerPanelShortcutHint
  disabled?: boolean
  onClick: () => void
}): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.dataset.action = options.action
  button.innerHTML = options.icon
  const tooltip = options.shortcut ? `${options.title} (${options.shortcut.label})` : options.title
  button.title = tooltip
  button.dataset.tip = tooltip
  button.setAttribute("aria-label", options.label)
  if (options.shortcut) {
    button.setAttribute("aria-keyshortcuts", options.shortcut.aria)
  }
  button.disabled = Boolean(options.disabled)
  button.addEventListener("click", options.onClick)
  return button
}

function section(options: {
  key: string
  label: string
  text: string
  preservedTokens: ComposerPreservedToken[]
  allowedUrls: ReadonlySet<string>
  copyLabel: string
  copyShortcut?: ComposerPanelShortcutHint
  copyDisabled?: boolean
  apply?: {
    label: string
    shortcut?: ComposerPanelShortcutHint
    disabled?: boolean
    onClick: () => void
  }
}): HTMLElement {
  const wrapper = document.createElement("div")
  const head = document.createElement("div")
  head.className = "section-head"
  const label = document.createElement("span")
  label.className = "label"
  label.textContent = options.label
  const actions = document.createElement("div")
  actions.className = "actions"
  actions.append(
    iconButton({
      action: `copy-${options.key}`,
      icon: copiedKey === options.key ? ICONS.Check : ICONS.Copy,
      title: "Copy",
      label: options.copyLabel,
      shortcut: options.copyShortcut,
      disabled: options.copyDisabled,
      onClick: () => void copyText(options.key, options.text),
    }),
  )
  if (options.apply) {
    actions.append(
      iconButton({
        action: `apply-${options.key}`,
        icon: ICONS.TextCursorInput,
        title: "Replace draft with translation",
        label: options.apply.label,
        shortcut: options.apply.shortcut,
        disabled: options.apply.disabled,
        onClick: options.apply.onClick,
      }),
    )
  }
  head.append(label, actions)
  const text = document.createElement("div")
  text.className = "text"
  const { html } = markdownToComposerHtml(options.text, options.preservedTokens, {
    forceBlockWrapper: true,
    previewLinks: true,
    allowedUrls: options.allowedUrls,
  })
  text.innerHTML = html
  wrapper.append(head, text)
  return wrapper
}

function divider(): HTMLElement {
  const element = document.createElement("div")
  element.className = "divider"
  return element
}

function statusRow(message: string, spinner: boolean): HTMLElement {
  const row = document.createElement("div")
  row.className = "status"
  row.setAttribute("role", "status")
  if (spinner) row.insertAdjacentHTML("beforeend", ICONS.LoaderCircle)
  row.append(document.createTextNode(message))
  return row
}

function savedRow(historySaved: boolean): HTMLElement {
  const row = document.createElement("div")
  row.className = historySaved ? "saved" : "saved warn"
  row.setAttribute("role", "status")
  if (historySaved) row.insertAdjacentHTML("beforeend", ICONS.Check)
  row.append(
    document.createTextNode(
      historySaved
        ? "Translated successfully and saved to History. Open the Slacktor popup to review it."
        : "Translated successfully, but it could not be saved to History.",
    ),
  )
  return row
}

function noticeRow(message: string): HTMLElement {
  const row = document.createElement("div")
  row.className = "notice"
  row.textContent = message
  return row
}

function errorRow(error: { message: string; retryable: boolean }, hasResult: boolean): HTMLElement {
  const row = document.createElement("div")
  row.className = "error"
  row.setAttribute("role", "alert")
  row.textContent =
    error.retryable && !hasResult
      ? `${error.message} Use the refresh icon to retry.`
      : error.message
  return row
}

async function translateDraft(): Promise<void> {
  const composer = activeComposer
  if (!composer || view?.loading || applying) return
  const draft = extractComposerDraft(composer)
  if (!draft.plainText || !draft.markdown.trim()) return

  const requestId = crypto.randomUUID()
  currentRequestId = requestId
  view = {
    source: draft.markdown,
    hasFormatting: draft.hasFormatting,
    preservedTokens: draft.preservedTokens,
    result: view?.result,
    resultSource: view?.result ? (view.resultSource ?? view.source) : undefined,
    resultHasFormatting: view?.result
      ? (view.resultHasFormatting ?? view.hasFormatting)
      : undefined,
    resultPreservedTokens: view?.result
      ? (view.resultPreservedTokens ?? view.preservedTokens)
      : undefined,
    loading: true,
  }
  scheduleRender()

  const request: ComposerTranslateRequest = {
    type: "composer-translate",
    requestId,
    text: draft.markdown,
    thread: findThreadInfo(composer),
  }
  try {
    const response = (await chrome.runtime.sendMessage(request)) as
      ComposerTranslateResponse | undefined
    if (currentRequestId !== requestId) return
    if (!response) {
      failRequest(draft, "Slacktor did not respond. Try again.", true)
    } else if (response.ok) {
      view = {
        source: draft.markdown,
        hasFormatting: draft.hasFormatting,
        preservedTokens: draft.preservedTokens,
        result: response,
        resultSource: draft.markdown,
        resultHasFormatting: draft.hasFormatting,
        resultPreservedTokens: draft.preservedTokens,
        loading: false,
      }
    } else if (response.cancelled) {
      closePanel()
      return
    } else {
      failRequest(draft, response.error, true)
    }
  } catch (error) {
    if (currentRequestId !== requestId) return
    const invalidated = error instanceof Error && error.message.includes("context invalidated")
    failRequest(
      draft,
      invalidated
        ? "Slacktor was updated. Reload Slack to continue."
        : "Could not reach Slacktor. Try again.",
      !invalidated,
    )
  }
  scheduleRender()
}

function failRequest(draft: ComposerDraft, message: string, retryable: boolean): void {
  // Only keep the previous result when the failed refresh was for the exact same draft;
  // otherwise clear it so a stale translation is never shown as current or applied.
  const canKeepPreviousResult =
    Boolean(view?.result) && (view?.resultSource ?? view?.source) === draft.markdown
  view = {
    source: draft.markdown,
    hasFormatting: draft.hasFormatting,
    preservedTokens: draft.preservedTokens,
    result: canKeepPreviousResult ? view?.result : undefined,
    resultSource: canKeepPreviousResult ? (view?.resultSource ?? view?.source) : undefined,
    resultHasFormatting: canKeepPreviousResult
      ? (view?.resultHasFormatting ?? view?.hasFormatting)
      : undefined,
    resultPreservedTokens: canKeepPreviousResult
      ? (view?.resultPreservedTokens ?? view?.preservedTokens)
      : undefined,
    loading: false,
    error: { message, retryable },
  }
}

function extractRawConversationId(root: ParentNode): string | undefined {
  for (const node of findMessageNodes(root)) {
    const direct =
      node.dataset.msgChannelId ??
      node.dataset.channelId ??
      node.querySelector<HTMLElement>("[data-message-channel]")?.dataset.messageChannel
    if (direct) return direct
    const permalink = node.querySelector<HTMLAnchorElement>("a[href*='/archives/']")?.href
    const match = permalink?.match(/\/archives\/([A-Z0-9]+)(?:\/|$|\?)/i)
    if (match?.[1]) return match[1]
  }
  return undefined
}

function extractRawThreadRootTs(root: ParentNode): string | undefined {
  const nodes = findMessageNodes(root)
  for (const node of nodes) {
    const direct = node.dataset.threadTs ?? node.dataset.threadRootTs
    if (direct && !direct.includes("x")) return normalizeSlackMessageId(direct)
    const threadHref = node.querySelector<HTMLAnchorElement>("a[href*='thread_ts=']")?.href
    if (threadHref) {
      const match = threadHref.match(/[?&]thread_ts=([0-9.]+)/)
      if (match?.[1]) return match[1]
    }
  }
  const firstNode = nodes[0]
  if (firstNode) {
    const permalink = firstNode.querySelector<HTMLAnchorElement>(
      "a.c-timestamp[href*='/p'], a[href*='/archives/'][href*='/p']",
    )?.href
    const permalinkMatch = permalink?.match(/\/p(\d{10})(\d{6})(?:\/|$|\?)/)
    if (permalinkMatch) return `${permalinkMatch[1]}.${permalinkMatch[2]}`
    const rawTs = firstNode.dataset.msgTs ?? firstNode.dataset.ts
    if (rawTs && !rawTs.includes("x")) return normalizeSlackMessageId(rawTs)
  }
  return undefined
}

function findThreadInfo(composer: HTMLElement): ComposerTranslateRequest["thread"] {
  const routeWorkspaceMatch = window.location.pathname.match(/\/client\/([A-Z0-9]+)/i)
  const threadPanel = composer.closest<HTMLElement>(DEDICATED_THREAD_PANEL_SELECTOR)
  if (threadPanel) {
    // Read the thread from the messages shown in the panel first, falling back to
    // raw container attributes or the /thread/<cid>-<ts> URL when the root has no text.
    const messages = findMessageNodes(threadPanel).flatMap((node) => extractMessage(node) ?? [])
    const threadRouteMatch = window.location.pathname.match(
      /\/thread\/([A-Z0-9]+)-(\d{10}\.\d{6})/i,
    )
    const workspaceId =
      messages.find((message) => message.workspaceId)?.workspaceId ?? routeWorkspaceMatch?.[1]
    const conversationId =
      messages.find((message) => message.conversationId)?.conversationId ??
      extractRawConversationId(threadPanel) ??
      threadRouteMatch?.[1]
    const threadRootTs =
      messages.find((message) => message.threadRootTs)?.threadRootTs ??
      messages[0]?.timestamp ??
      extractRawThreadRootTs(threadPanel) ??
      threadRouteMatch?.[2]
    if (conversationId && threadRootTs) {
      return {
        workspaceId,
        conversationId,
        threadRootTs,
      }
    }
    return undefined
  }

  // Non-thread flexpane (e.g. split-view DM/channel or huddle chat): resolve strictly
  // from messages inside that flexpane without fabricating threadRootTs or leaking main channel.
  const flexpane = composer.closest<HTMLElement>(THREAD_PANEL_SELECTOR)
  if (flexpane) {
    const flexpaneMessages = findMessageNodes(flexpane)
      .slice(-5)
      .flatMap((node) => extractMessage(node) ?? [])
    const conversationId =
      flexpaneMessages.find((message) => message.conversationId)?.conversationId ??
      extractRawConversationId(flexpane)
    if (!conversationId) return undefined
    const workspaceId =
      flexpaneMessages.find((message) => message.workspaceId)?.workspaceId ??
      routeWorkspaceMatch?.[1]
    return {
      workspaceId,
      conversationId,
    }
  }

  // Main channel or DM composer: resolve conversationId and workspaceId from
  // visible main-pane messages first, falling back to the Slack client URL route.
  const channelMessages = findMessageNodes(document)
    .filter((node) => !node.closest(THREAD_PANEL_SELECTOR))
    .slice(-5)
    .flatMap((node) => extractMessage(node) ?? [])
  const routeMatch = window.location.pathname.match(/\/client\/([A-Z0-9]+)\/([A-Z0-9]+)/i)
  const workspaceId =
    channelMessages.find((message) => message.workspaceId)?.workspaceId ?? routeMatch?.[1]
  const conversationId =
    channelMessages.find((message) => message.conversationId)?.conversationId ?? routeMatch?.[2]
  if (!conversationId) return undefined
  return {
    workspaceId,
    conversationId,
  }
}

async function applyTranslation(
  composer: HTMLElement,
  result: TranslationResult,
  preservedTokens: ComposerPreservedToken[],
  hasFormatting: boolean,
  allowedUrls: ReadonlySet<string>,
): Promise<void> {
  if (applying) return
  if (!composer.isConnected) {
    closePanel()
    return
  }
  applying = true
  scheduleRender()
  try {
    const outcome = await replaceComposerText(composer, result.translation, {
      preservedTokens,
      hasFormatting,
      allowedUrls,
    })
    if (outcome.ok) {
      closePanel()
      return
    }
    if (view) view = { ...view, applyError: outcome.error }
    if (panelEl?.isConnected) panelEl.focus({ preventScroll: true })
  } finally {
    applying = false
  }
  scheduleRender()
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 30)))
}

function normalizeText(text: string): string {
  return text
    .replace(/[\u200b\uFEFF]/g, "")
    .replace(/\uFE0F/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

const SLACK_SHORTCODE_RE =
  /(?<![a-zA-Z0-9/]):[a-zA-Z0-9_+-]+(?:::skin-tone-[1-6])?:(?![a-zA-Z0-9/])/g
const UNICODE_EMOJI_SEQUENCE_RE =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\u2640|\u2642|\u2695|\u2696|\u2708)(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu

function replaceEmojisWithPlaceholder(text: string): string {
  return text.replace(SLACK_SHORTCODE_RE, "\uFFFC").replace(UNICODE_EMOJI_SEQUENCE_RE, "\uFFFC")
}

function doesComposerMatchInsertedText(composer: HTMLElement, expectedText: string): boolean {
  const expected = normalizeText(expectedText)
  const actualByText = normalizeText(extractComposerDomText(composer, "text"))
  if (actualByText === expected) return true

  const actualByShortcode = normalizeText(extractComposerDomText(composer, "shortcode"))
  if (actualByShortcode === expected) return true

  let canonicalExpected = expectedText
  for (const img of Array.from(composer.querySelectorAll<HTMLImageElement>("img"))) {
    const shortcode = img.dataset.stringifyEmoji
    const alt = img.getAttribute("alt")
    if (shortcode && alt && shortcode !== alt) {
      canonicalExpected = canonicalExpected.split(shortcode).join(alt)
    }
  }
  if (actualByText === normalizeText(canonicalExpected)) return true

  const actualWithPlaceholders = normalizeText(
    replaceEmojisWithPlaceholder(extractComposerDomText(composer, "placeholder")),
  )
  const expectedWithPlaceholders = normalizeText(replaceEmojisWithPlaceholder(expectedText))
  return actualWithPlaceholders === expectedWithPlaceholders
}

function selectComposerContents(composer: HTMLElement): boolean {
  composer.focus()
  const selection = window.getSelection()
  if (!selection) return false
  const range = document.createRange()
  range.selectNodeContents(composer)
  selection.removeAllRanges()
  selection.addRange(range)
  return true
}

async function replaceComposerText(
  composer: HTMLElement,
  text: string,
  options: {
    preservedTokens: ComposerPreservedToken[]
    hasFormatting: boolean
    allowedUrls: ReadonlySet<string>
  },
): Promise<{ ok: boolean; error?: string }> {
  const previousText = readComposerText(composer)
  const { html, plainText } = markdownToComposerHtml(text, options.preservedTokens, {
    allowedUrls: options.allowedUrls,
  })
  const isPlainTextOnly = composer.getAttribute("contenteditable") === "plaintext-only"
  const shouldInsertHtml =
    !isPlainTextOnly &&
    (options.hasFormatting ||
      hasMarkdownFormatting(text) ||
      text.includes("\n") ||
      options.preservedTokens.length > 0)
  const expectedHtmlPlain = extractPlainTextFromHtml(html)

  const insertPlainPaste = () => {
    const data = new DataTransfer()
    data.setData("text/plain", plainText)
    composer.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }

  const attempts: Array<{ run: () => void; expected: string[] }> = shouldInsertHtml
    ? [
        {
          // Rich paste with text/html + text/plain preserves Quill formatting, lists, links, and mentions.
          run: () => {
            const data = new DataTransfer()
            data.setData("text/html", html)
            data.setData("text/plain", plainText)
            composer.dispatchEvent(
              new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
            )
          },
          expected: [expectedHtmlPlain, plainText],
        },
        {
          run: () => void document.execCommand("insertHTML", false, html),
          expected: [expectedHtmlPlain, plainText],
        },
        {
          run: () => void document.execCommand("insertText", false, plainText),
          expected: [plainText, expectedHtmlPlain],
        },
        {
          run: insertPlainPaste,
          expected: [plainText, expectedHtmlPlain],
        },
      ]
    : [
        {
          // insertText keeps the editor undo stack, so Cmd/Ctrl+Z restores the draft.
          run: () => void document.execCommand("insertText", false, plainText),
          expected: [plainText],
        },
        {
          run: insertPlainPaste,
          expected: [plainText],
        },
      ]

  for (const attempt of attempts) {
    if (!selectComposerContents(composer)) {
      return { ok: false, error: "Slack composer could not receive focus." }
    }
    // Rich editors sync their own selection model asynchronously. Inserting
    // before that happens replaces the wrong range or nothing at all.
    await nextFrame()
    try {
      attempt.run()
    } catch {
      // ClipboardEvent / DataTransfer may be unavailable in non-standard environments; fall through.
    }
    await nextFrame()
    if (attempt.expected.some((exp) => doesComposerMatchInsertedText(composer, exp))) {
      return { ok: true }
    }
    // A failed attempt may have cleared the draft. Restore it before retrying.
    if (!doesComposerMatchInsertedText(composer, previousText)) {
      try {
        document.execCommand("undo")
      } catch {
        // Best-effort undo.
      }
      await nextFrame()
    }
  }
  return { ok: false, error: "Slack rejected the inserted text. Copy the translation instead." }
}

async function copyText(key: string, text: string): Promise<void> {
  const prevFocus = shadow?.activeElement instanceof HTMLElement ? shadow.activeElement : undefined
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    fallbackCopy(text)
    prevFocus?.focus({ preventScroll: true })
  }
  copiedKey = key
  if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copiedKey = undefined
    scheduleRender()
  }, 1500)
  scheduleRender()
}

function fallbackCopy(text: string): void {
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.style.position = "fixed"
  textarea.style.opacity = "0"
  document.body.append(textarea)
  textarea.select()
  try {
    document.execCommand("copy")
  } catch {
    // Copy is best effort.
  }
  textarea.remove()
}

function closePanel(): void {
  const shouldRestoreFocus =
    !isTerminated &&
    Boolean(panelEl) &&
    Boolean(activeComposer?.isConnected) &&
    (document.activeElement === host ||
      Boolean(shadow?.activeElement) ||
      document.activeElement === document.body ||
      document.activeElement === null)
  const requestId = currentRequestId
  if (view?.loading && requestId) {
    // Stop the provider request so a closed popover does not keep spending tokens.
    try {
      void Promise.resolve(
        chrome.runtime.sendMessage({ type: "cancel-translation", requestId }),
      ).catch(() => undefined)
    } catch {
      // The extension was reloaded; the background request is already gone.
    }
  }
  currentRequestId = undefined
  view = undefined
  if (panelEl) {
    if (activeTipTarget && panelEl.contains(activeTipTarget)) {
      hideTip()
    }
    panelEl.remove()
    panelEl = undefined
  }
  if (shouldRestoreFocus) {
    activeComposer?.focus({ preventScroll: true })
  }
  scheduleRender()
}
