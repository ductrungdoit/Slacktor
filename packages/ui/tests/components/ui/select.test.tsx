import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../../../src/components/ui/select"

describe("ui/Select", () => {
  it("renders trigger sizes, opens options, and fires onValueChange", async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()

    render(
      <Select defaultValue="en" onValueChange={onValueChange}>
        <SelectTrigger size="sm" aria-label="Language">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectGroup>
            <SelectLabel>Supported</SelectLabel>
            <SelectItem value="en">English</SelectItem>
            <SelectSeparator />
            <SelectItem value="vi">Vietnamese</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>,
    )

    const trigger = screen.getByRole("combobox", { name: "Language" })
    expect(trigger).toHaveAttribute("data-size", "sm")
    expect(trigger).toHaveTextContent("English")

    await user.click(trigger)
    expect(screen.getByText("Supported")).toBeInTheDocument()
    expect(document.querySelector('[data-slot="select-separator"]')).toBeInTheDocument()

    await user.click(screen.getByRole("option", { name: "Vietnamese" }))
    expect(onValueChange).toHaveBeenCalledWith("vi")
  })
})
