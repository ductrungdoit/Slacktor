import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { PrivacyConsentDialog } from "@/components/PrivacyConsentDialog"

import { PRIVACY_POLICY_URL } from "../../../src/shared/links"

describe("popup/components/PrivacyConsentDialog", () => {
  it("shows privacy policy link and requires explicit checkbox confirmation before enabling", async () => {
    const user = userEvent.setup()
    const onAccept = vi.fn()

    render(<PrivacyConsentDialog open={true} onAccept={onAccept} />)

    const link = screen.getByRole("link", { name: "Privacy Policy" })
    expect(link).toHaveAttribute("href", PRIVACY_POLICY_URL)

    const dialog = screen.getByRole("dialog", { name: "Slack data disclosure" })
    expect(dialog).toHaveAccessibleDescription(
      /Slacktor reads user messages displayed in Slack Web/,
    )

    const enableButton = screen.getByRole("button", { name: "Enable Slack translation" })
    expect(enableButton).toBeDisabled()

    await user.click(screen.getByRole("checkbox"))
    expect(enableButton).toBeEnabled()

    await user.click(enableButton)
    expect(onAccept).toHaveBeenCalledTimes(1)
  })
})
