import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import { App } from "@/App"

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
  it("shows PrivacyConsentDialog until accepted and persists consent", async () => {
    const user = userEvent.setup()
    getChromeMock().storage.local.__seed({
      "provider-settings": makeProviderSettings({ privacyConsent: false }),
    })
    setupRuntimeResponder()

    render(<App />)

    expect(await screen.findByText("Slack data disclosure")).toBeInTheDocument()
    const acceptBtn = screen.getByRole("button", { name: "Enable Slack translation" })
    expect(acceptBtn).toBeDisabled()

    await user.click(screen.getByRole("checkbox"))
    await user.click(acceptBtn)

    await waitFor(() => expect(screen.queryByText("Slack data disclosure")).not.toBeInTheDocument())
  })

  it("guards leaving Settings with unsaved edits and supports restoring History to Translate tab", async () => {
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

    // Edit Settings -> switching away opens discard confirmation
    await user.click(screen.getByRole("tab", { name: "Settings" }))
    await user.type(await screen.findByLabelText("Model"), "-next")
    expect(screen.getByText("Unsaved provider changes — remember to save.")).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Translate" }))
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument()

    // Cancel keeps user on Settings
    await user.click(screen.getByRole("button", { name: "Stay in Settings" }))
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true")

    // Discard navigates to Translate and resets draft
    await user.click(screen.getByRole("tab", { name: "Translate" }))
    await user.click(await screen.findByRole("button", { name: "Discard changes" }))
    await waitFor(() => expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument())
    expect(screen.getByRole("tab", { name: "Translate" })).toHaveAttribute("aria-selected", "true")
  })
})
