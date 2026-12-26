import "@testing-library/jest-dom/vitest"

import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { LogsDialog } from "@/components/LogsDialog"
import type { useLogs } from "@/hooks/useLogs"
import * as toastModule from "@/hooks/useToast"

describe("popup/components/LogsDialog", () => {
  it("renders empty state when no logs are present", async () => {
    const logsState: ReturnType<typeof useLogs> = {
      logs: [],
      refresh: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    }

    render(<LogsDialog open={true} onOpenChange={vi.fn()} logsState={logsState} />)

    await waitFor(() => expect(logsState.refresh).toHaveBeenCalledTimes(1))
    expect(screen.getByText("No logs yet.")).toBeInTheDocument()
  })

  it("refreshes, displays log entries with details, copies JSON, and clears logs", async () => {
    const user = userEvent.setup()
    const writeTextSpy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    const logsState: ReturnType<typeof useLogs> = {
      logs: [
        {
          id: "l1",
          createdAt: 1700000000000,
          level: "error",
          scope: "translation",
          message: "Failed 500",
          details: { status: 500 },
        },
        {
          id: "l2",
          createdAt: 1700000001000,
          level: "info",
          scope: "summary",
          message: "Summary completed",
        },
      ],
      refresh: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    }

    render(<LogsDialog open={true} onOpenChange={vi.fn()} logsState={logsState} />)

    await waitFor(() => expect(logsState.refresh).toHaveBeenCalledTimes(1))
    expect(screen.getByText("Failed 500")).toBeInTheDocument()
    expect(screen.getByText("Summary completed")).toBeInTheDocument()
    expect(screen.getByText(/"status": 500/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Refresh" }))
    await waitFor(() => expect(logsState.refresh).toHaveBeenCalledTimes(2))

    await user.click(screen.getByRole("button", { name: "Copy" }))
    expect(writeTextSpy).toHaveBeenCalledWith(JSON.stringify(logsState.logs, null, 2))

    await user.click(screen.getByRole("button", { name: "Clear" }))
    await user.click(screen.getByRole("button", { name: "Clear logs" }))
    expect(logsState.clear).toHaveBeenCalledTimes(1)
  })

  it("shows error toasts when refreshing or clearing logs fails", async () => {
    const user = userEvent.setup()
    const errorSpy = vi.spyOn(toastModule.toast, "error")
    const logsState: ReturnType<typeof useLogs> = {
      logs: [],
      refresh: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("Refresh failed")),
      clear: vi.fn().mockRejectedValueOnce(new Error("Clear failed")),
    }

    render(<LogsDialog open={true} onOpenChange={vi.fn()} logsState={logsState} />)
    await waitFor(() => expect(logsState.refresh).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole("button", { name: "Refresh" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Refresh failed"))

    await user.click(screen.getByRole("button", { name: "Clear" }))
    await user.click(screen.getByRole("button", { name: "Clear logs" }))
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Clear failed"))
  })
})
