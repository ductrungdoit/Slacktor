import "@testing-library/jest-dom/vitest"

import { CONTACT_EMAIL, ISSUES_URL, REPOSITORY_URL } from "@slacktor/ui"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PageHeader, SiteLayout } from "../../src/components/SiteLayout"

describe("site/components/SiteLayout", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("renders skip link targeting #main, BASE_URL-resolved nav hrefs and logo, and optional PageHeader subtitle", () => {
    vi.stubEnv("BASE_URL", "/Slacktor/")

    const { container } = render(
      <SiteLayout activePage="about">
        <PageHeader title="About Slacktor">Details about the extension.</PageHeader>
        <PageHeader title="No Subtitle" />
      </SiteLayout>,
    )

    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main")
    expect(screen.getByRole("main")).toHaveAttribute("id", "main")
    expect(container.querySelector("header img")).toHaveAttribute(
      "src",
      "/Slacktor/icons/icon-128.png",
    )
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/Slacktor/")
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current")
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute(
      "href",
      "/Slacktor/about.html",
    )
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", REPOSITORY_URL)
    const reportLink = screen.getByRole("link", { name: "Report an issue" })
    const contactLink = screen.getByRole("link", { name: "Contact" })
    expect(reportLink).toHaveAttribute("href", ISSUES_URL)
    expect(reportLink.className).toContain("focus-visible:ring")
    expect(contactLink).toHaveAttribute("href", `mailto:${CONTACT_EMAIL}`)
    expect(contactLink.className).toContain("focus-visible:ring")

    expect(screen.getByRole("heading", { level: 1, name: "About Slacktor" })).toBeInTheDocument()
    expect(screen.getByText("Details about the extension.")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "No Subtitle" })).toBeInTheDocument()
  })
})
