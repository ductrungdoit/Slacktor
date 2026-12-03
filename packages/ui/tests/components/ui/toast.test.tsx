import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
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

describe("ui/Toast", () => {
  it("renders all toast variants with title, description, action, and close button", async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()

    render(
      <ToastProvider>
        <Toast open={true} variant="default">
          <ToastTitle>Info toast</ToastTitle>
          <ToastDescription>Neutral notice</ToastDescription>
          <ToastClose />
        </Toast>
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

    expect(screen.getByText("Info toast")).toBeInTheDocument()
    expect(screen.getByText("Neutral notice")).toBeInTheDocument()
    expect(screen.getByText("Success toast")).toBeInTheDocument()
    expect(screen.getByText("Warning toast")).toBeInTheDocument()
    expect(screen.getByText("Error toast")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Dismiss notification" })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(onAction).toHaveBeenCalledTimes(1)
  })
})
