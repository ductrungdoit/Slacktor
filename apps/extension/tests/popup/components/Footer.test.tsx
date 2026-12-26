import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { Footer } from "@/components/Footer"
import { TooltipProvider } from "@/components/ui/tooltip"
import * as toastModule from "@/hooks/useToast"

describe("popup/components/Footer", () => {
  it("displays queue and daily stats and handles successful retranslate and terminate actions", async () => {
    const user = userEvent.setup()
    const successSpy = vi.spyOn(toastModule.toast, "success")
    const chromeMock = getChromeMock()
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string }
      if (req.type === "retranslate-visible-from-popup") cb?.({ ok: true, queued: 4 })
      else cb?.({ ok: true })
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    render(
      <TooltipProvider>
        <Footer
          stats={{
            waiting: 1,
            active: 2,
            retrying: 1,
            translatedToday: 12,
            requestsToday: 5,
          }}
          unavailable={false}
        />
      </TooltipProvider>,
    )

    expect(screen.getByText("1 waiting · 2 active · 1 retrying")).toBeInTheDocument()
    expect(screen.getByText("12 translated today · 5 LLM requests")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Retranslate visible Slack messages" }))
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith("4 visible messages queued for retranslation."),
    )

    await user.click(screen.getByRole("button", { name: "Stop Slack translations" }))
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith(
        "Queued translations stopped. Active translations will finish.",
      ),
    )
  })

  it("renders unavailable state and shows error toasts when actions fail or reject", async () => {
    const user = userEvent.setup()
    const errorSpy = vi.spyOn(toastModule.toast, "error")
    const chromeMock = getChromeMock()
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string }
      if (req.type === "retranslate-visible-from-popup") {
        cb?.({ ok: false, error: "No active Slack tab." })
      } else {
        cb?.({ ok: false, error: "Stop failed on tab." })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    render(
      <TooltipProvider>
        <Footer unavailable={true} />
      </TooltipProvider>,
    )

    expect(screen.getByText("Stats unavailable")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Retranslate visible Slack messages" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("No active Slack tab."))

    await user.click(screen.getByRole("button", { name: "Stop Slack translations" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Stop failed on tab."))

    // Also falls back cleanly when runtime sets lastError with undefined response
    chromeMock.runtime.sendMessage.mockImplementationOnce(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        chromeMock.runtime.lastError = { message: "Tab disconnected" }
        cb?.(undefined)
        chromeMock.runtime.lastError = undefined
        return undefined
      },
    )
    await user.click(screen.getByRole("button", { name: "Stop Slack translations" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Tab disconnected"))
  })
})
