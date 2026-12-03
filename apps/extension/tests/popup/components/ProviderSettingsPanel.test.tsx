import "@testing-library/jest-dom/vitest"

import { zodResolver } from "@hookform/resolvers/zod"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import {
  type ProviderFormValues,
  ProviderSettingsPanel,
  providerSettingsSchema,
  toProviderFormValues,
} from "@/components/ProviderSettingsPanel"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { useProviderSettings } from "@/hooks/useProviderSettings"
import { toast } from "@/hooks/useToast"

import { makeProviderHookMock } from "../../common/fixtures"

function PanelHarness({ provider }: { provider: ReturnType<typeof useProviderSettings> }) {
  const form = useForm<ProviderFormValues>({
    resolver: zodResolver(providerSettingsSchema),
    defaultValues: toProviderFormValues(provider.draft),
  })
  return (
    <TooltipProvider>
      <div data-testid="dirty-state">{String(form.formState.isDirty)}</div>
      <ProviderSettingsPanel form={form} provider={provider} />
    </TooltipProvider>
  )
}

describe("popup/components/ProviderSettingsPanel", () => {
  it("validates URLs, required fields, and custom prompt length with providerSettingsSchema", () => {
    expect(
      providerSettingsSchema.safeParse({
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-123",
        targetLanguage: "Vietnamese",
        customPrompt: "Keep terms",
      }).success,
    ).toBe(true)

    expect(
      providerSettingsSchema.safeParse({
        baseUrl: "http://localhost:11434/v1",
        model: "llama3",
        apiKey: "local",
        targetLanguage: "English",
        customPrompt: "",
      }).success,
    ).toBe(true)

    expect(
      providerSettingsSchema.safeParse({
        baseUrl: "http://insecure.example.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-123",
        targetLanguage: "Vietnamese",
        customPrompt: "",
      }).success,
    ).toBe(false)

    expect(
      providerSettingsSchema.safeParse({
        baseUrl: "https://user:pass@api.openai.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-123",
        targetLanguage: "Vietnamese",
        customPrompt: "",
      }).success,
    ).toBe(false)

    expect(
      providerSettingsSchema.safeParse({
        baseUrl: "https://api.openai.com/v1?x=1",
        model: "gpt-4o-mini",
        apiKey: "sk-123",
        targetLanguage: "Vietnamese",
        customPrompt: "",
      }).success,
    ).toBe(false)

    expect(
      providerSettingsSchema.safeParse({
        baseUrl: "https://api.openai.com/v1",
        model: " ",
        apiKey: "sk-123",
        targetLanguage: "Vietnamese",
        customPrompt: "a".repeat(2001),
      }).success,
    ).toBe(false)
  })

  it("toggles API key visibility, validates on submit, and calls save and testProvider", async () => {
    const user = userEvent.setup()
    const provider = makeProviderHookMock()
    render(<PanelHarness provider={provider} />)

    const apiKeyInput = screen.getByLabelText("API key") as HTMLInputElement
    expect(apiKeyInput.type).toBe("password")

    await user.type(screen.getByLabelText("Model"), "-local")
    // Intermediate edits must stay local and not trigger App-level updateDraft per keystroke
    expect(provider.updateDraft).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Show API key" }))
    expect(apiKeyInput.type).toBe("text")
    await user.click(screen.getByRole("button", { name: "Hide API key" }))
    expect(apiKeyInput.type).toBe("password")

    const successSpy = vi.spyOn(toast, "success")

    await user.type(screen.getByLabelText("Model"), "-next")
    expect(screen.getByTestId("dirty-state")).toHaveTextContent("true")

    await user.click(screen.getByRole("button", { name: "Test provider" }))
    await waitFor(() => expect(provider.testProvider).toHaveBeenCalledTimes(1))
    expect(provider.save).not.toHaveBeenCalled()
    expect(screen.getByTestId("dirty-state")).toHaveTextContent("true")
    expect(successSpy).toHaveBeenCalledWith(
      "Provider test succeeded. Save settings to apply changes.",
    )

    await user.click(screen.getByRole("button", { name: "Save provider settings" }))
    await waitFor(() => expect(provider.save).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId("dirty-state")).toHaveTextContent("false")
    successSpy.mockRestore()

    await user.clear(screen.getByLabelText("AI endpoint"))
    await user.click(screen.getByRole("button", { name: "Save provider settings" }))
    expect(await screen.findByText("AI endpoint is required.")).toBeInTheDocument()
    expect(provider.save).toHaveBeenCalledTimes(1)
  })
})
