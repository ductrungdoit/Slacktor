import "@testing-library/jest-dom/vitest"

import { CONTACT_EMAIL, ISSUES_URL, REPOSITORY_URL } from "@slacktor/ui"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PageHeader, SiteLayout } from "../../src/components/SiteLayout"

describe("site/components/SiteLayout", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("renders skip link, logo, navigation with active aria-current, and footer links", () => {
    vi.stubEnv("BASE_URL", "/Slacktor/")

    render(
      <SiteLayout activePage="about">
        <PageHeader title="About Slacktor">Details about the extension.</PageHeader>
        <PageHeader title="No Subtitle" />
      </SiteLayout>,
    )

    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main")
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current")
    expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", REPOSITORY_URL)
    expect(screen.getByRole("link", { name: "Report an issue" })).toHaveAttribute(
      "href",
      ISSUES_URL,
    )
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute(
      "href",
      `mailto:${CONTACT_EMAIL}`,
    )

    expect(screen.getByRole("heading", { level: 1, name: "About Slacktor" })).toBeInTheDocument()
    expect(screen.getByText("Details about the extension.")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "No Subtitle" })).toBeInTheDocument()
  })
})
