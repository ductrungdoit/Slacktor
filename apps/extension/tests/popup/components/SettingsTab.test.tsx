import "@testing-library/jest-dom/vitest"

import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { RefObject } from "react"
import { describe, expect, it, vi } from "vitest"

import { SettingsTab } from "@/components/SettingsTab"
import { TooltipProvider } from "@/components/ui/tooltip"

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
          quickLanguages={{ targetLanguage: "Japanese" }}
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

    await user.type(screen.getByLabelText("Model"), "-edited")
    expect(screen.getByText("Unsaved provider changes — remember to save.")).toBeInTheDocument()
    expect(onDirtyChange).toHaveBeenCalledWith(true)

    await user.click(screen.getByRole("tab", { name: "App" }))
    expect(
      screen.getByText("Slacktor behavior, appearance and data. Changes apply instantly."),
    ).toBeInTheDocument()

    resetRef.current?.()
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
  })

  it("switches to Provider and focuses target language when focusTargetLanguage is true", async () => {
    const user = userEvent.setup()
    const provider = makeProviderHookMock()
    const onTargetLanguageFocused = vi.fn()

    const { rerender } = render(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
          focusTargetLanguage={false}
          onTargetLanguageFocused={onTargetLanguageFocused}
        />
      </TooltipProvider>,
    )

    await user.click(screen.getByRole("tab", { name: "App" }))
    expect(screen.getByRole("tab", { name: "App" })).toHaveAttribute("aria-selected", "true")

    rerender(
      <TooltipProvider>
        <SettingsTab
          provider={provider}
          quickLanguages={{ targetLanguage: "Japanese" }}
          onImportQuickLanguages={vi.fn()}
          themeMode="system"
          onThemeModeChange={vi.fn(async () => undefined)}
          focusTargetLanguage={true}
          onTargetLanguageFocused={onTargetLanguageFocused}
        />
      </TooltipProvider>,
    )

    await waitFor(() => expect(onTargetLanguageFocused).toHaveBeenCalledTimes(1))
    expect(screen.getByRole("tab", { name: /Provider/ })).toHaveAttribute("aria-selected", "true")
    expect(document.getElementById("target-language")).toHaveFocus()
  })
})
