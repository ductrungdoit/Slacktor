import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { SlackMessagePreview } from "../../src/components/SlackMessagePreview"

describe("site/components/SlackMessagePreview", () => {
  it("renders channel header, accessible caption, and Japanese/Vietnamese preview messages with English translations", () => {
    render(<SlackMessagePreview />)

    expect(screen.getByText("release-planning")).toBeInTheDocument()
    expect(
      screen.getByText(
        /Example Slack channel where Slacktor shows an English translation under messages/,
      ),
    ).toBeInTheDocument()

    expect(screen.getByText("Haruka Sato")).toBeInTheDocument()
    expect(screen.getByText("Minh Tran")).toBeInTheDocument()
    expect(
      screen.getByText("Tomorrow's release is moving to 3 PM. QA hasn't finished checking yet."),
    ).toHaveAttribute("lang", "en")
    expect(
      screen.getByText("OK, I'll let the client know. Do we need to move the demo too?"),
    ).toHaveAttribute("lang", "en")
  })
})
