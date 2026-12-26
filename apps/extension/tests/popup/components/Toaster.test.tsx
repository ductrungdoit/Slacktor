import "@testing-library/jest-dom/vitest"

import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import { Toaster } from "@/components/Toaster"
import { toast } from "@/hooks/useToast"

describe("popup/components/Toaster", () => {
  it("renders dispatched toasts and dismisses them via close button", async () => {
    const user = userEvent.setup()
    render(<Toaster />)

    act(() => {
      toast({
        title: "Settings saved",
        description: "Provider configuration is active.",
        variant: "success",
      })
      toast({
        title: "Connection failed",
        variant: "destructive",
      })
    })

    expect(await screen.findByText("Settings saved")).toBeInTheDocument()
    expect(screen.getByText("Provider configuration is active.")).toBeInTheDocument()
    expect(screen.getByText("Connection failed")).toBeInTheDocument()

    const closeButtons = screen.getAllByRole("button", { name: "Dismiss notification" })
    expect(closeButtons).toHaveLength(2)

    await user.click(closeButtons[0]!)
    await waitFor(() => expect(screen.queryByText("Settings saved")).not.toBeInTheDocument())
    expect(screen.getByText("Connection failed")).toBeInTheDocument()
  })
})
