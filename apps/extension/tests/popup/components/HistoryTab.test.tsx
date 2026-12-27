import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { HistoryTab } from "@/components/HistoryTab"
import { TooltipProvider } from "@/components/ui/tooltip"

describe("popup/components/HistoryTab", () => {
  it("renders empty state when history is empty", () => {
    render(
      <TooltipProvider>
        <HistoryTab history={[]} onRestore={vi.fn()} onDelete={vi.fn()} onClear={vi.fn()} />
      </TooltipProvider>,
    )

    expect(screen.getByText("No translations yet.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear history" })).not.toBeInTheDocument()
  })

  it("restores, deletes individual entries, and clears all entries with confirmation", async () => {
    const user = userEvent.setup()
    const onRestore = vi.fn()
    const onDelete = vi.fn()
    const onClear = vi.fn()
    const entry = {
      id: "e1",
      source: "Hi",
      translation: "こんにちは",
      backTranslation: "Xin chào",
      createdAt: Date.now(),
    }

    render(
      <TooltipProvider>
        <HistoryTab history={[entry]} onRestore={onRestore} onDelete={onDelete} onClear={onClear} />
      </TooltipProvider>,
    )

    const restoreButton = screen.getByRole("button", { name: "Xin chào" })
    expect(restoreButton.className).toContain("focus-visible:ring")
    expect(restoreButton.closest(".grid")?.className).toContain("p-1")
    await user.click(restoreButton)
    expect(onRestore).toHaveBeenCalledWith(entry)

    await user.click(screen.getByRole("button", { name: "Delete history entry" }))
    expect(screen.getByText("Delete this entry?")).toBeInTheDocument()
    expect(onRestore).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Delete" }))
    expect(onDelete).toHaveBeenCalledWith("e1")
    expect(onRestore).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "Clear history" }))
    expect(screen.getByText("Clear all history?")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear history" }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })
})
