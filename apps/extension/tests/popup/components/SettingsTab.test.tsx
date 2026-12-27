import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { RefObject } from "react"
import { describe, expect, it, vi } from "vitest"

import { SettingsTab } from "@/components/SettingsTab"
import { TooltipProvider } from "@/components/ui/tooltip"
import { buildConfigExport } from "@/lib/config-transfer"
import { PROVIDER_DRAFT_KEY, toProviderDraftValues } from "@/lib/provider-draft"

import { makeProviderHookMock } from "../../common/fixtures"

describe("popup/components/SettingsTab", () => {
  it("switches between Provider and App sections, tracks dirty state, and supports resetRef", async () => {
    const user = userEvent.setup()
    const provider = makeProviderHookMock()
    const onDirtyChange = vi.fn()
    const resetRef: RefObject<(() => void) | undefined> = { current: undefined }

    render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
          onDirtyChange={onDirtyChange}
          resetRef={resetRef}
        />
      </TooltipProvider>,
    )

    expect(
      screen.getByText("AI connection and translation. Changes apply after you save."),
    ).toBeInTheDocument()

    const bannerContainer = screen
      .getByText("Unsaved provider changes — remember to save.")
      .closest("[aria-hidden]")!
    expect(bannerContainer).toHaveAttribute("aria-hidden", "true")
    expect(screen.queryByText("(unsaved changes)")).not.toBeInTheDocument()

    await user.type(screen.getByLabelText("Model"), "-edited")
    expect(bannerContainer).toHaveAttribute("aria-hidden", "false")
    expect(screen.getByText("(unsaved changes)")).toBeInTheDocument()
    expect(onDirtyChange).toHaveBeenCalledWith(true)

    await user.click(screen.getByRole("tab", { name: "App" }))
    expect(
      screen.getByText("Slacktor behavior, appearance and data. Changes apply instantly."),
    ).toBeInTheDocument()

    resetRef.current?.()
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined(),
    )
    expect(bannerContainer).toHaveAttribute("aria-hidden", "true")
    expect(screen.queryByText("(unsaved changes)")).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: /Provider/ }))
    expect(screen.getByLabelText("Model")).toHaveValue(provider.saved.model)
  })

  it("resets the Provider form and dirty state after importing configuration in the App section", async () => {
    const user = userEvent.setup()
    const importedSettings = {
      ...makeProviderHookMock().saved,
      baseUrl: "https://imported.example.com/v1",
      model: "imported-model",
      apiKey: "sk-imported",
      targetLanguage: "English",
      customPrompt: "Imported prompt",
    }
    const provider = makeProviderHookMock({
      importSettings: vi.fn(async () => importedSettings),
    })
    const onImportQuick = vi.fn()
    const onDirtyChange = vi.fn()

    const configPayload = buildConfigExport(importedSettings, {
      targetLanguage: "Japanese",
      backTranslationLanguage: "English",
    })
    vi.spyOn(navigator.clipboard, "readText").mockResolvedValueOnce(configPayload)

    render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Vietnamese", backTranslationLanguage: "English" }}
          onImportQuickLanguages={onImportQuick}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
          onDirtyChange={onDirtyChange}
        />
      </TooltipProvider>,
    )

    // Make provider dirty, switch to App (value stays preserved), then import config
    await user.type(screen.getByLabelText("Model"), "-unsaved")
    expect(onDirtyChange).toHaveBeenCalledWith(true)
    await user.click(screen.getByRole("tab", { name: "App" }))
    await user.click(screen.getAllByRole("button", { name: "Clipboard" })[1]!)

    await waitFor(() => expect(provider.importSettings).toHaveBeenCalledTimes(1))
    expect(onImportQuick).toHaveBeenCalledWith({
      targetLanguage: "Japanese",
      backTranslationLanguage: "English",
    })
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined(),
    )

    await user.click(screen.getByRole("tab", { name: /Provider/ }))
    expect(screen.getByLabelText("Model")).toHaveValue("imported-model")
    expect(screen.getByLabelText("AI endpoint")).toHaveValue("https://imported.example.com/v1")
    expect(screen.getByLabelText("API key")).toHaveValue("sk-imported")
  })

  it("persists unsaved provider edits in session storage and clears when edited back", async () => {
    const user = userEvent.setup()
    const provider = makeProviderHookMock()

    render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
        />
      </TooltipProvider>,
    )

    const modelInput = screen.getByLabelText("Model")
    await user.type(modelInput, "-edited")
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toMatchObject({
        model: `${provider.saved.model}-edited`,
      }),
    )

    await user.clear(modelInput)
    await user.type(modelInput, provider.saved.model)
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined(),
    )
  })

  it("restores a differing session draft as dirty and removes stale matching drafts", async () => {
    const provider = makeProviderHookMock()
    const onDirtyChange = vi.fn()
    const savedDraft = toProviderDraftValues(provider.saved)
    getChromeMock().storage.session.__seed({
      [PROVIDER_DRAFT_KEY]: { ...savedDraft, model: "draft-model" },
    })

    const { unmount } = render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
          onDirtyChange={onDirtyChange}
        />
      </TooltipProvider>,
    )

    const bannerContainer = screen
      .getByText("Unsaved provider changes — remember to save.")
      .closest("[aria-hidden]")!
    await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("draft-model"))
    expect(bannerContainer).toHaveAttribute("aria-hidden", "false")
    expect(screen.getByText("(unsaved changes)")).toBeInTheDocument()
    expect(onDirtyChange).toHaveBeenCalledWith(true)

    unmount()

    const onDirtyChangeClean = vi.fn()
    getChromeMock().storage.session.__seed({ [PROVIDER_DRAFT_KEY]: savedDraft })
    render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
          onDirtyChange={onDirtyChangeClean}
        />
      </TooltipProvider>,
    )

    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined(),
    )
    expect(onDirtyChangeClean).not.toHaveBeenCalledWith(true)
  })

  it("clears the session draft on Discard banner click and on successful save", async () => {
    const user = userEvent.setup()
    const provider = makeProviderHookMock()

    render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
        />
      </TooltipProvider>,
    )

    const modelInput = screen.getByLabelText("Model")
    const bannerContainer = screen
      .getByText("Unsaved provider changes — remember to save.")
      .closest("[aria-hidden]")!

    await user.type(modelInput, "-discard")
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toMatchObject({
        model: `${provider.saved.model}-discard`,
      }),
    )

    await user.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() => expect(modelInput).toHaveValue(provider.saved.model))
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined(),
    )
    expect(bannerContainer).toHaveAttribute("aria-hidden", "true")

    await user.type(modelInput, "-saved")
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toMatchObject({
        model: `${provider.saved.model}-saved`,
      }),
    )

    getChromeMock().storage.session.set.mockClear()
    await user.click(screen.getByRole("button", { name: "Save provider settings" }))
    await waitFor(() => expect(provider.save).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(getChromeMock().storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined(),
    )
    // Saving must not spuriously re-write the saved API key into session storage during form.reset()
    expect(getChromeMock().storage.session.set).not.toHaveBeenCalled()
  })
})
