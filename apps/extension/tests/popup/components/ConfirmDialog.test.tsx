import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Button } from "@/components/ui/button"

describe("popup/components/ConfirmDialog", () => {
  it("opens on trigger click, supports cancelling, and invokes onConfirm on confirm", async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()

    render(
      <ConfirmDialog
        trigger={<Button>Delete all</Button>}
        title="Confirm deletion"
        description="This cannot be undone."
        confirmLabel="Yes, delete"
        onConfirm={onConfirm}
      />,
    )

    await user.click(screen.getByRole("button", { name: "Delete all" }))
    expect(screen.getByText("Confirm deletion")).toBeInTheDocument()
    expect(screen.getByText("This cannot be undone.")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onConfirm).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Delete all" }))
    await user.click(screen.getByRole("button", { name: "Yes, delete" }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
