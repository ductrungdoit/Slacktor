import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { Checkbox } from "../../../src/components/ui/checkbox"
import { Input } from "../../../src/components/ui/input"
import { Label } from "../../../src/components/ui/label"
import { Separator } from "../../../src/components/ui/separator"
import { Switch } from "../../../src/components/ui/switch"
import { Textarea } from "../../../src/components/ui/textarea"

describe("ui/inputs-and-controls", () => {
  it("renders Input, Textarea, and Label and accepts user input", async () => {
    const user = userEvent.setup()

    render(
      <>
        <Label htmlFor="name-input">Name</Label>
        <Input id="name-input" type="text" placeholder="Alice" />
        <Textarea aria-label="Bio" placeholder="Notes" />
      </>,
    )

    const input = screen.getByLabelText("Name")
    expect(input).toHaveAttribute("data-slot", "input")
    await user.type(input, "Bob")
    expect(input).toHaveValue("Bob")

    const textarea = screen.getByLabelText("Bio")
    expect(textarea).toHaveAttribute("data-slot", "textarea")
    await user.type(textarea, "Hello")
    expect(textarea).toHaveValue("Hello")
  })

  it("toggles Checkbox and Switch and renders Separator orientations", async () => {
    const user = userEvent.setup()
    const onCheck = vi.fn()
    const onSwitch = vi.fn()

    const { container } = render(
      <>
        <Checkbox aria-label="Agree" onCheckedChange={onCheck} />
        <Switch aria-label="Enabled" size="sm" onCheckedChange={onSwitch} />
        <Separator orientation="vertical" decorative={false} />
      </>,
    )

    const checkbox = screen.getByRole("checkbox", { name: "Agree" })
    await user.click(checkbox)
    expect(onCheck).toHaveBeenCalledWith(true)
    expect(checkbox).toHaveAttribute("data-state", "checked")

    const toggle = screen.getByRole("switch", { name: "Enabled" })
    expect(toggle).toHaveAttribute("data-size", "sm")
    await user.click(toggle)
    expect(onSwitch).toHaveBeenCalledWith(true)

    const separator = container.querySelector('[data-slot="separator"]')!
    expect(separator).toHaveAttribute("data-orientation", "vertical")
    expect(separator).toHaveAttribute("role", "separator")
  })
})
