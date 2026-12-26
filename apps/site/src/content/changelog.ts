// Release history shown on changelog.html. Newest first.
// 0.1.2, 0.1.3 and 0.1.6 were not published with release notes.

export type ChangelogSection = {
  title: string
  items: string[]
}

export type ChangelogRelease = {
  version: string
  summary: string
  sections: ChangelogSection[]
}

export const CHANGELOG: ChangelogRelease[] = [
  {
    version: "0.2.1",
    summary:
      "Rich formatting, footer placement, and a keyboard shortcut for Slack message box drafts, an independent back-translation language picker, more resilient translation, stronger security and log privacy, and wide reliability fixes.",
    sections: [
      {
        title: "New",
        items: [
          "Keyboard shortcut (Ctrl+Q, or ⌃Q on macOS) to translate your draft directly from the Slack message box.",
          "Independent Then translate back to language picker in Quick Translator, shared with the Slack message box translator and included in configuration export and import.",
        ],
      },
      {
        title: "Improved",
        items: [
          "The Translate button in the Slack message box now sits inline in the composer footer toolbar beside the Send button, with fallback placement when no footer row is available.",
          "Slack message box translation preserves rich Slack formatting—bold, italic, strikethrough, inline code, code blocks, quotes, nested lists, links, mentions, and emojis—both in the popover preview and when applying back to Slack, while keeping editor undo history.",
          "Single and oversized messages use a dedicated translation path with tighter batch size limits, automatic fallback to smaller requests when a batch fails, and clearer errors when a provider truncates output.",
          "Saving a provider for the first time turns on Enable Slacktor automatically, while Test provider checks your current form values without overwriting saved settings.",
          "Settings > Provider connects labels to inputs cleanly, trims whitespace before validating, reverts unsaved edits when discarded, preserves custom target languages, validates imported configurations, and revokes unused endpoint permissions when you switch providers.",
          "Diagnostic logs record request metadata and failure status without raw provider response bodies, and redact API keys and bearer tokens from surfaced error messages.",
          "Hardened provider requests and extension messaging with stricter endpoint URL validation, sender origin checks, disabled redirects/credentials on AI requests, and clearer prompt delimiters.",
          "Quick Translator waits for saved state to load before enabling actions, debounces draft saves while guarding against edits during active translations, shows feedback if clipboard copying fails, and improves keyboard and reduced-motion accessibility across popup and Slack controls.",
        ],
      },
      {
        title: "Fixed",
        items: [
          "Applying a translation in the Slack message box preserves emojis and shortcodes, respects IME composition, and picks up thread-panel context accurately.",
          "Retranslate visible messages, cache clearing, custom instruction updates, and shared in-flight requests no longer leave duplicate spinners or stale translations behind when Slack recycles message views, and disabling Slacktor aborts active requests immediately.",
          "Bot, system, consecutive clustered messages, and message permalink previews are detected accurately without misclassifying message links as channels.",
          "Quick Translator history stays in sync across popup edits, deletions, and Slack message box translations, matches target languages when reusing saved translations in Slack, and clipboard configuration import works reliably in the popup.",
        ],
      },
    ],
  },
  {
    version: "0.2.0",
    summary:
      "Translate your Slack draft before sending it, a rebuilt popup with dark mode, rich Slack formatting in translations, smarter conversation context, and a documentation site.",
    sections: [
      {
        title: "New",
        items: [
          "Translate button in the Slack message box. It translates your draft and translates it back for verification, using recent thread or channel context.",
          "Copy or apply the translation to the message box from a popover. Each translation is saved to History.",
          "Rebuilt the popup with Translate, History and Settings tabs.",
          "Light, dark and system themes for the popup. Translations inside Slack now follow Slack's own light or dark theme.",
          "Settings are split into Provider, which you save with a button, and App, which applies instantly.",
          "Retranslate visible messages button in the popup footer, and automatic retranslation when you change the target language.",
          "Documentation site with an about page, this changelog, and the privacy policy, linked from the popup.",
        ],
      },
      {
        title: "Improved",
        items: [
          "Translations preserve rich Slack formatting—bold, italic, strikethrough, inline code, code blocks, quotes, lists, custom emojis, and native link and mention colors—and detect edited or forwarded messages.",
          "Channel and thread context now includes recent translations and rolling summaries, resolved right when each request starts so terminology stays consistent.",
          "Priority translation (⚡) bypasses the batch queue immediately, hides once the API request starts, and reports live waiting and active counts in the popup.",
          "The back translation always uses the Translate to language from Settings, which is also shown in the popup.",
          "AI requests stop with a clear message after 180 seconds instead of waiting forever, and transient failures are retried for every request.",
          "Quick Translator errors are now shown in the popup.",
          "New purple theme and app icon.",
          "Better text contrast for translations in Slack's dark theme.",
        ],
      },
      {
        title: "Removed",
        items: [
          "The Move to Slack input button in the popup, replaced by the Translate button in Slack. The scripting permission it needed is no longer requested.",
        ],
      },
    ],
  },
  {
    version: "0.1.5",
    summary:
      "More reliable translation, a per-installation on/off switch, and configuration import and export.",
    sections: [
      {
        title: "New",
        items: [
          "Enable Slacktor setting that fully turns off one installation, avoiding conflicts between Chrome Web Store and development builds.",
          "Import and export configuration through a JSON file or the clipboard. Exports include your API key, so store them securely.",
          "Move either Quick Translator result straight into the Slack message box.",
          "Translation of Slack message permalink previews.",
        ],
      },
      {
        title: "Improved",
        items: [
          "Translations keep the original tone, urgency and directness instead of softening them.",
          "Messages already in the target language are left untranslated.",
          "Recent messages are prioritized, and duplicate requests from Slack's re-rendering are avoided.",
          "Malformed JSON from AI providers is repaired when it is safe to do so.",
          "Translation visibility moved to a compact toggle in the popup header.",
        ],
      },
      {
        title: "Notes",
        items: [
          "Adds the scripting, clipboardRead and clipboardWrite permissions. Chrome may ask you to approve the update.",
        ],
      },
    ],
  },
  {
    version: "0.1.4",
    summary: "Batched translation requests and custom translation instructions.",
    sections: [
      {
        title: "New",
        items: [
          "Custom translation instructions for terminology and style, applied on top of Slacktor's own rules.",
          "Show translations in Slack switch, so you can copy only the original messages.",
          "Daily counts of translated messages and AI requests.",
        ],
      },
      {
        title: "Improved",
        items: [
          "Messages that arrive close together are batched into one AI request, with a safety limit on request size.",
          "Requests to the provider are paced to reduce rate-limit errors, and retries are shown on the message.",
          "Clearer installation steps for release downloads.",
        ],
      },
    ],
  },
  {
    version: "0.1.1",
    summary: "First public test release.",
    sections: [
      {
        title: "Highlights",
        items: [
          "Translate Slack messages manually or automatically, below the original text.",
          "Thread context for more accurate references and terminology.",
          "Messages in the open thread and newly posted messages are translated first.",
          "Translations are cached locally for seven days across reloads.",
          "Quick Translator in the popup, with local history.",
          "Any HTTPS OpenAI-compatible endpoint, or a local provider on localhost.",
        ],
      },
      {
        title: "Improved",
        items: [
          "Stop translations and Clear translation cache are separate controls.",
          "Test provider checks the values in the form and saves them when the test succeeds.",
        ],
      },
    ],
  },
]
