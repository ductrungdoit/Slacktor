import "@testing-library/jest-dom/vitest"

import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { QuickTranslateTab } from "@/components/QuickTranslateTab"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { useQuickTranslator } from "@/hooks/useQuickTranslator"
import * as toastModule from "@/hooks/useToast"

function makeQuickMock(
  overrides: Partial<ReturnType<typeof useQuickTranslator>> = {},
): ReturnType<typeof useQuickTranslator> {
  return {
    loaded: true,
    draft: "Hello",
    targetLanguage: "Japanese",
    history: [],
    results: {
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    },
    translating: false,
    setDraft: vi.fn(),
    setTargetLanguage: vi.fn(),
    translate: vi.fn(async () => undefined),
    clearSource: vi.fn(),
    clearHistory: vi.fn(),
    deleteHistoryEntry: vi.fn(),
    restoreFromHistory: vi.fn(),
    copyResult: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe("popup/components/QuickTranslateTab", () => {
  it("handles typing, translating, copying both results, opening Settings, and clearing", async () => {
    const user = userEvent.setup()
    const quick = makeQuickMock()
    const onOpenSettings = vi.fn()
    const successSpy = vi.spyOn(toastModule.toast, "success")

    render(
      <TooltipProvider>
        <QuickTranslateTab
          quick={quick}
          settingsLanguage="Vietnamese"
          onOpenSettings={onOpenSettings}
        />
      </TooltipProvider>,
    )

    await user.type(screen.getByLabelText("Source text"), "!")
    expect(quick.setDraft).toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Translate" }))
    expect(quick.translate).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "Copy Japanese translation" }))
    expect(quick.copyResult).toHaveBeenCalledWith("translation")
    await waitFor(() => expect(successSpy).toHaveBeenCalledWith("Copied"))

    await user.click(screen.getByRole("button", { name: "Copy Vietnamese back translation" }))
    expect(quick.copyResult).toHaveBeenCalledWith("backTranslation")

    await user.click(
      screen.getByRole("button", {
        name: "Back translation uses Vietnamese from Settings. Open Settings to change it",
      }),
    )
    expect(onOpenSettings).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "Clear" }))
    expect(quick.clearSource).toHaveBeenCalledTimes(1)
  })

  it("shows conflict alert when languages match and displays error toast on failure", async () => {
    const user = userEvent.setup()
    const errorSpy = vi.spyOn(toastModule.toast, "error")
    const quick = makeQuickMock({
      results: undefined,
      translate: vi.fn(async () => {
        throw new Error("Provider offline")
      }),
    })

    const { rerender } = render(
      <TooltipProvider>
        <QuickTranslateTab quick={quick} settingsLanguage="Vietnamese" onOpenSettings={vi.fn()} />
      </TooltipProvider>,
    )

    await user.click(screen.getByRole("button", { name: "Translate" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Provider offline"))

    rerender(
      <TooltipProvider>
        <QuickTranslateTab
          quick={{ ...quick, targetLanguage: "Vietnamese" }}
          settingsLanguage="Vietnamese"
          onOpenSettings={vi.fn()}
        />
      </TooltipProvider>,
    )

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a Translate to language different from your Settings language (Vietnamese).",
    )
    expect(screen.getByRole("button", { name: "Translate" })).toBeDisabled()
  })
})
