import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { AppSettingsPanel } from "@/components/AppSettingsPanel"
import { TooltipProvider } from "@/components/ui/tooltip"
import * as toastModule from "@/hooks/useToast"

import { DEFAULT_PROVIDER_SETTINGS } from "../../../src/shared/settings"
import { makeProviderHookMock } from "../../common/fixtures"

describe("popup/components/AppSettingsPanel", () => {
  it("locks Enable Slacktor when no provider is saved and warns before exporting invalid state", async () => {
    const user = userEvent.setup()
    const warningSpy = vi.spyOn(toastModule.toast, "warning")
    const provider = makeProviderHookMock({
      draft: DEFAULT_PROVIDER_SETTINGS,
      saved: DEFAULT_PROVIDER_SETTINGS,
      configured: false,
      savedConfigured: false,
    })

    const { rerender } = render(
      <TooltipProvider>
        <AppSettingsPanel
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          providerDirty={false}
          onProviderImported={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
        />
      </TooltipProvider>,
    )

    expect(screen.getByRole("switch", { name: "Enable Slacktor" })).toBeDisabled()
    await user.click(screen.getAllByRole("button", { name: "File" })[0]!)
    expect(warningSpy).toHaveBeenCalledWith("Save a provider before exporting the configuration.")

    rerender(
      <TooltipProvider>
        <AppSettingsPanel
          provider={makeProviderHookMock()}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={vi.fn()}
          providerDirty={true}
          onProviderImported={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
        />
      </TooltipProvider>,
    )

    await user.click(screen.getAllByRole("button", { name: "Clipboard" })[0]!)
    expect(warningSpy).toHaveBeenCalledWith(
      "Save or discard your provider changes before exporting.",
    )
  })

  it("updates switches, theme, cache clearing, file export/import, and clipboard import/export", async () => {
    const user = userEvent.setup()
    const writeTextSpy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    const readTextSpy = vi.spyOn(navigator.clipboard, "readText")
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined)
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:slacktor-config"),
    })
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    })

    const provider = makeProviderHookMock()
    const onImportQuick = vi.fn()
    const onProviderImported = vi.fn()
    const onThemeChange = vi.fn(async () => undefined)

    getChromeMock().storage.local.__seed({
      "provider-settings": provider.saved,
    })

    render(
      <TooltipProvider>
        <AppSettingsPanel
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese", backTranslationLanguage: "Vietnamese" }}
          onImportQuickLanguages={onImportQuick}
          providerDirty={false}
          onProviderImported={onProviderImported}
          themeMode="system"
          onThemeModeChange={onThemeChange}
        />
      </TooltipProvider>,
    )

    await user.click(screen.getByRole("switch", { name: "Enable Slacktor" }))
    expect(provider.setExtensionEnabled).toHaveBeenCalledWith(false)

    await user.click(screen.getByRole("switch", { name: "Auto-translate member messages" }))
    expect(provider.setAutoTranslate).toHaveBeenCalledWith(false)

    await user.click(screen.getByRole("radio", { name: "Dark theme" }))
    expect(onThemeChange).toHaveBeenCalledWith("dark")

    // WAI-ARIA radiogroup roving tabindex and arrow-key navigation
    const lightRadio = screen.getByRole("radio", { name: "Light theme" })
    const darkRadio = screen.getByRole("radio", { name: "Dark theme" })
    const systemRadio = screen.getByRole("radio", { name: "System theme" })
    expect(systemRadio).toHaveAttribute("tabindex", "0")
    expect(lightRadio).toHaveAttribute("tabindex", "-1")
    expect(darkRadio).toHaveAttribute("tabindex", "-1")
    systemRadio.focus()
    await user.keyboard("{ArrowRight}")
    expect(onThemeChange).toHaveBeenCalledWith("light")
    expect(lightRadio).toHaveFocus()
    await user.keyboard("{ArrowLeft}")
    expect(onThemeChange).toHaveBeenCalledWith("system")
    expect(systemRadio).toHaveFocus()

    // Export to file
    await user.click(screen.getAllByRole("button", { name: "File" })[0]!)
    await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:slacktor-config")

    // Export to clipboard and import back from clipboard
    const clipboardButtons = screen.getAllByRole("button", { name: "Clipboard" })
    await user.click(clipboardButtons[0]!)
    await waitFor(() => expect(writeTextSpy).toHaveBeenCalledTimes(1))

    const exportedJson = writeTextSpy.mock.calls[0]?.[0] as string
    readTextSpy.mockResolvedValueOnce(exportedJson)
    await user.click(clipboardButtons[1]!)
    await waitFor(() => expect(provider.importSettings).toHaveBeenCalledTimes(1))
    expect(onImportQuick).toHaveBeenCalledWith({
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })
    expect(onProviderImported).toHaveBeenCalledTimes(1)

    // Clipboard failure shows error toast (TEST-09)
    const errorSpy = vi.spyOn(toastModule.toast, "error")
    readTextSpy.mockRejectedValueOnce(new Error("Clipboard blocked"))
    await user.click(clipboardButtons[1]!)
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Clipboard blocked"))

    // Import from file via visible button click + file input
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const fileInputClickSpy = vi.spyOn(fileInput, "click")
    await user.click(screen.getAllByRole("button", { name: "File" })[1]!)
    expect(fileInputClickSpy).toHaveBeenCalledTimes(1)
    const file = new File([exportedJson], "slacktor-config.json", { type: "application/json" })
    Object.defineProperty(file, "text", { value: async () => exportedJson })
    await user.upload(fileInput, file)
    await waitFor(() => expect(provider.importSettings).toHaveBeenCalledTimes(2))

    // Clear cache confirmation + success toast
    const successSpy = vi.spyOn(toastModule.toast, "success")
    await user.click(screen.getByRole("button", { name: "Clear translation cache" }))
    await user.click(screen.getByRole("button", { name: "Clear cache" }))
    expect(provider.clearTranslationCache).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith(
        "Translation cache cleared. Active translations were not stopped.",
      ),
    )

    // Rejection paths surface error toasts
    vi.mocked(provider.setExtensionEnabled).mockRejectedValueOnce(new Error("Toggle failed"))
    await user.click(screen.getByRole("switch", { name: "Enable Slacktor" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Toggle failed"))

    vi.mocked(provider.clearTranslationCache).mockRejectedValueOnce(new Error("Clear failed"))
    await user.click(screen.getByRole("button", { name: "Clear translation cache" }))
    await user.click(screen.getByRole("button", { name: "Clear cache" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Clear failed"))

    // Accessible grouping for Export/Import configuration rows + pre-read size guard
    expect(screen.getByRole("group", { name: "Export configuration" })).toBeInTheDocument()
    expect(screen.getByRole("group", { name: "Import configuration" })).toBeInTheDocument()

    const oversizedTextSpy = vi.fn(async () => "{}")
    const oversizedFile = new File(["{}"], "huge.json", { type: "application/json" })
    Object.defineProperty(oversizedFile, "size", { value: 512 * 1024 })
    Object.defineProperty(oversizedFile, "text", { value: oversizedTextSpy })
    errorSpy.mockClear()
    await user.upload(fileInput, oversizedFile)
    expect(oversizedTextSpy).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith("Configuration file is too large.")
  })
})
