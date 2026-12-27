import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { Header } from "@/components/Header"
import { TooltipProvider } from "@/components/ui/tooltip"

import { CHANGELOG_URL, SITE_URL } from "../../../src/shared/links"
import { APP_VERSION } from "../../../src/shared/version"

describe("popup/components/Header", () => {
  it("renders version, status badge, links, visibility switch, and logs trigger", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()
    const onOpenLogs = vi.fn()

    render(
      <TooltipProvider>
        <Header
          status={{ state: "error", message: "Provider error" }}
          showTranslations={true}
          onToggleShowTranslations={onToggle}
          onOpenLogs={onOpenLogs}
          hasProviderError={true}
        />
      </TooltipProvider>,
    )

    const changelogLink = screen.getByRole("link", {
      name: `Version ${APP_VERSION}, view changelog`,
    })
    expect(changelogLink).toHaveAttribute("href", CHANGELOG_URL)

    const docsLink = screen.getByRole("link", { name: "Open Slacktor docs" })
    expect(docsLink).toHaveAttribute("href", SITE_URL)

    expect(screen.getByRole("status", { name: "Provider error" })).toBeInTheDocument()

    await user.click(screen.getByRole("switch", { name: "Hide translations" }))
    expect(onToggle).toHaveBeenCalledWith(false)

    const logsButton = screen.getByRole("button", { name: "Logs" })
    expect(logsButton.className).toContain("text-destructive")
    await user.click(logsButton)
    expect(onOpenLogs).toHaveBeenCalledTimes(1)
  })

  it("renders Show translations label when hidden and unconfigured status", () => {
    render(
      <TooltipProvider>
        <Header
          status={{ state: "unconfigured", message: "Provider is not configured" }}
          showTranslations={false}
          onToggleShowTranslations={vi.fn()}
          onOpenLogs={vi.fn()}
          hasProviderError={false}
        />
      </TooltipProvider>,
    )

    const statusDot = screen.getByRole("status", { name: "Provider is not configured" })
    expect(statusDot).toBeInTheDocument()
    expect(statusDot.className).toContain("border-muted-foreground")
    expect(statusDot.className).toContain("bg-transparent")
    expect(statusDot.className).not.toContain("bg-muted-foreground")
    expect(screen.getByRole("switch", { name: "Show translations" })).not.toBeChecked()
  })
})
