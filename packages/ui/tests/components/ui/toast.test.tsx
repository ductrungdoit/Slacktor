import "@testing-library/jest-dom/vitest"

import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "../../../src/components/ui/toast"

function DismissableToast() {
  const [open, setOpen] = useState(true)
  return (
    <ToastProvider>
      <Toast open={open} onOpenChange={setOpen} variant="default">
        <ToastTitle>Info toast</ToastTitle>
        <ToastDescription>Neutral notice</ToastDescription>
        <ToastClose />
      </Toast>
      <ToastViewport />
    </ToastProvider>
  )
}

describe("ui/Toast", () => {
  it("renders variant styling, icons, action handler, and supports dismissing via ToastClose", async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()

    const { rerender } = render(
      <ToastProvider>
        <Toast open={true} variant="success">
          <ToastTitle>Success toast</ToastTitle>
        </Toast>
        <Toast open={true} variant="warning">
          <ToastTitle>Warning toast</ToastTitle>
        </Toast>
        <Toast open={true} variant="destructive">
          <ToastTitle>Error toast</ToastTitle>
          <ToastAction altText="Retry request" onClick={onAction}>
            Retry
          </ToastAction>
        </Toast>
        <ToastViewport />
      </ToastProvider>,
    )

    const successToast = screen.getByText("Success toast").closest("[data-state='open']")
    const warningToast = screen.getByText("Warning toast").closest("[data-state='open']")
    const errorToast = screen.getByText("Error toast").closest("[data-state='open']")
    expect(successToast?.className).toContain("bg-success")
    expect(successToast?.querySelector("svg")).not.toBeNull()
    expect(warningToast?.className).toContain("bg-warning")
    expect(warningToast?.querySelector("svg")).not.toBeNull()
    expect(errorToast?.className).toContain("bg-destructive")
    expect(errorToast?.querySelector("svg")).not.toBeNull()

    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(onAction).toHaveBeenCalledTimes(1)

    rerender(<DismissableToast />)
    const description = screen.getByText("Neutral notice")
    expect(description).toBeInTheDocument()
    expect(description.className).not.toContain("opacity-85")
    const dismissButton = screen.getByRole("button", { name: "Dismiss notification" })
    expect(dismissButton.className).not.toContain("opacity-60")
    expect(dismissButton.className).toContain("opacity-80")
    await user.click(dismissButton)
    await waitFor(() => expect(screen.queryByText("Info toast")).not.toBeInTheDocument())
  })
})
