import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { App } from "@/App"
import { PROVIDER_DRAFT_KEY, toProviderDraftValues } from "@/lib/provider-draft"

import { QUICK_UI_KEY } from "../../src/shared/quick-history"
import { makeProviderSettings } from "../common/fixtures"

function setupRuntimeResponder() {
  const chromeMock = getChromeMock()
  const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
    const req = msg as { type: string }
    if (req.type === "get-provider-runtime-status") {
      cb?.({ state: "ready", message: "Provider configured" })
    } else if (req.type === "get-slack-translation-stats") {
      cb?.({ waiting: 0, active: 0, retrying: 0, translatedToday: 2, requestsToday: 1 })
    } else if (req.type === "get-logs") {
      cb?.([])
    } else {
      cb?.({ ok: true })
    }
    return undefined
  }
  chromeMock.runtime.sendMessage.mockImplementation(onSend)
}

describe("popup/App", () => {
  it("shows PrivacyConsentDialog until accepted, persists consent, and surfaces consent error toasts", async () => {
    const user = userEvent.setup()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ privacyConsent: false }),
    })
    setupRuntimeResponder()
    document.body.classList.add("preload")

    render(<App />)

    expect(await screen.findByText("Slack data disclosure")).toBeInTheDocument()
    const acceptBtn = screen.getByRole("button", { name: "Enable Slack translation" })
    expect(acceptBtn).toBeDisabled()

    await user.click(screen.getByRole("checkbox"))

    // Rejection surfaces toast and keeps dialog open
    const setSpy = vi
      .spyOn(getChromeMock().storage.local, "set")
      .mockRejectedValueOnce(new Error("Storage write failed"))
    await user.click(acceptBtn)
    expect(await screen.findByText("Storage write failed")).toBeInTheDocument()
    expect(screen.getByText("Slack data disclosure")).toBeInTheDocument()
    setSpy.mockRestore()

    await user.click(acceptBtn)
    await waitFor(() => expect(screen.queryByText("Slack data disclosure")).not.toBeInTheDocument())
    expect(
      (
        getChromeMock().storage.local.__getData()["provider-settings"] as {
          privacyConsent?: boolean
        }
      ).privacyConsent,
    ).toBe(true)
    await waitFor(() => expect(document.body.classList.contains("preload")).toBe(false))
  })

  it("guards leaving Settings with unsaved edits, verifies discard resets Model, and supports restoring History", async () => {
    const user = userEvent.setup()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings(),
      [QUICK_UI_KEY]: {
        draft: "",
        targetLanguage: "Japanese",
        clearAfterClose: false,
        history: [
          {
            id: "h1",
            source: "Good morning",
            translation: "おはようございます",
            backTranslation: "Chào buổi sáng",
            targetLanguage: "Japanese",
            backTranslationLanguage: "Vietnamese",
            createdAt: Date.now(),
          },
        ],
      },
    })
    setupRuntimeResponder()

    render(<App />)

    // Navigate to History and restore entry -> switches to Translate tab
    await user.click(await screen.findByRole("tab", { name: "History" }))
    await user.click(await screen.findByRole("button", { name: "Chào buổi sáng" }))
    expect(screen.getByRole("tab", { name: "Translate" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByLabelText("Source text")).toHaveValue("Good morning")

    // Edit Settings -> dirty banner aria-hidden flips from "true" to "false"
    await user.click(screen.getByRole("tab", { name: "Settings" }))
    const bannerContainer = screen
      .getByText("Unsaved provider changes — remember to save.")
      .closest("[aria-hidden]")!
    expect(bannerContainer).toHaveAttribute("aria-hidden", "true")
    await user.type(await screen.findByLabelText("Model"), "-next")
    expect(bannerContainer).toHaveAttribute("aria-hidden", "false")
    expect(screen.getByText("(unsaved changes)")).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Translate" }))
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument()

    // Cancel keeps user on Settings
    await user.click(screen.getByRole("button", { name: "Stay in Settings" }))
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true")

    // Discard navigates to History and resets Model back to saved value
    await user.click(screen.getByRole("tab", { name: "History" }))
    await user.click(await screen.findByRole("button", { name: "Discard changes" }))
    await waitFor(() => expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument())
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true")

    await user.click(screen.getByRole("tab", { name: "Settings" }))
    expect(await screen.findByLabelText("Model")).toHaveValue("gpt-4o-mini")
    expect(bannerContainer).toHaveAttribute("aria-hidden", "true")
  })

  it("wires Header visibility toggle, Logs dialog, QuickTranslate settings jump, and History delete/clear", async () => {
    const user = userEvent.setup()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings(),
      [QUICK_UI_KEY]: {
        draft: "Hello",
        targetLanguage: "Japanese",
        clearAfterClose: false,
        history: [
          {
            id: "h1",
            source: "Good morning",
            translation: "おはようございます",
            backTranslation: "Chào buổi sáng",
            targetLanguage: "Japanese",
            backTranslationLanguage: "Vietnamese",
            createdAt: Date.now(),
          },
        ],
      },
    })
    setupRuntimeResponder()

    render(<App />)

    // Header visibility toggle persists change and shows toast on rejection
    const toggle = await screen.findByRole("switch", { name: "Hide translations" })
    const setSpy = vi
      .spyOn(getChromeMock().storage.local, "set")
      .mockRejectedValueOnce(new Error("Toggle denied"))
    await user.click(toggle)
    expect(await screen.findByText("Toggle denied")).toBeInTheDocument()
    setSpy.mockRestore()

    await user.click(toggle)
    await waitFor(() =>
      expect(
        (
          getChromeMock().storage.local.__getData()["provider-settings"] as {
            showTranslations?: boolean
          }
        ).showTranslations,
      ).toBe(false),
    )

    // Logs dialog opens and closes from Header
    await user.click(screen.getByRole("button", { name: "Logs" }))
    expect(await screen.findByText("Slacktor logs")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByText("Slacktor logs")).not.toBeInTheDocument())

    // QuickTranslate renders selectable back-translation language combobox
    expect(screen.getByRole("combobox", { name: "Then translate back to" })).toHaveTextContent(
      "Vietnamese",
    )

    // History deletion inside App updates rendered list
    await user.click(screen.getByRole("tab", { name: "History" }))
    await user.click(await screen.findByRole("button", { name: "Delete history entry" }))
    await user.click(screen.getByRole("button", { name: "Delete" }))
    expect(await screen.findByText("No translations yet.")).toBeInTheDocument()
  })

  it("auto-opens the Settings tab when an unsaved provider draft exists in session storage", async () => {
    const savedSettings = makeProviderSettings()
    getChromeMock().storage.local.__seed({
      "provider-settings": savedSettings,
    })
    getChromeMock().storage.session.__seed({
      [PROVIDER_DRAFT_KEY]: {
        ...toProviderDraftValues(savedSettings),
        model: "session-draft-model",
      },
    })
    setupRuntimeResponder()

    render(<App />)

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    )
    await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("session-draft-model"))
  })
})
