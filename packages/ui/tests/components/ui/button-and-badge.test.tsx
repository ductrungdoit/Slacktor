import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { Badge } from "../../../src/components/ui/badge"
import { Button } from "../../../src/components/ui/button"

describe("ui/Button & ui/Badge", () => {
  it("renders Button variants, sizes, disabled state, click handler, and asChild", async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()

    render(
      <>
        <Button variant="destructive" size="sm" onClick={onClick}>
          Delete
        </Button>
        <Button variant="outline" size="icon" aria-label="Settings" disabled>
          <span>*</span>
        </Button>
        <Button asChild variant="link">
          <a href="https://example.com">Docs</a>
        </Button>
      </>,
    )

    const del = screen.getByRole("button", { name: "Delete" })
    expect(del).toHaveAttribute("data-slot", "button")
    expect(del).toHaveAttribute("data-variant", "destructive")
    expect(del).toHaveAttribute("data-size", "sm")
    await user.click(del)
    expect(onClick).toHaveBeenCalledTimes(1)

    const iconBtn = screen.getByRole("button", { name: "Settings" })
    expect(iconBtn).toBeDisabled()
    expect(iconBtn).toHaveAttribute("data-size", "icon")

    const link = screen.getByRole("link", { name: "Docs" })
    expect(link).toHaveAttribute("data-slot", "button")
    expect(link).toHaveAttribute("data-variant", "link")
  })

  it("renders Badge variants and asChild", () => {
    render(
      <>
        <Badge variant="secondary">Beta</Badge>
        <Badge asChild variant="outline">
          <a href="#tag">Tag</a>
        </Badge>
      </>,
    )

    const badge = screen.getByText("Beta")
    expect(badge).toHaveAttribute("data-slot", "badge")
    expect(badge).toHaveAttribute("data-variant", "secondary")

    const linkBadge = screen.getByRole("link", { name: "Tag" })
    expect(linkBadge).toHaveAttribute("data-variant", "outline")
  })
})
