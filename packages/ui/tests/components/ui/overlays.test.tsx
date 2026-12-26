import "@testing-library/jest-dom/vitest"

import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../../../src/components/ui/alert-dialog"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../../src/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../../src/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../../../src/components/ui/tooltip"

describe("ui/overlays", () => {
  it("opens and closes Dialog with DialogFooter close button", async () => {
    const user = userEvent.setup()

    render(
      <Dialog>
        <DialogTrigger>Open dialog</DialogTrigger>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Dialog title</DialogTitle>
            <DialogDescription>Dialog description</DialogDescription>
          </DialogHeader>
          <DialogFooter showCloseButton={true}>
            <DialogClose>Done</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    )

    await user.click(screen.getByRole("button", { name: "Open dialog" }))
    expect(screen.getByText("Dialog title")).toBeInTheDocument()
    expect(screen.getByText("Dialog description")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Close" })).toBeInTheDocument()
    expect(document.querySelector('[data-slot="dialog-close"]')).toBeInTheDocument()
    // showCloseButton={false} removes the top-right X close button, leaving only the footer Close button
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1)

    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByText("Dialog title")).not.toBeInTheDocument())
  })

  it("opens AlertDialog with media and size variants", async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()

    render(
      <AlertDialog>
        <AlertDialogTrigger>Open alert</AlertDialogTrigger>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogMedia>!</AlertDialogMedia>
            <AlertDialogTitle>Alert title</AlertDialogTitle>
            <AlertDialogDescription>Alert description</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onAction}>
              Proceed
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    )

    await user.click(screen.getByRole("button", { name: "Open alert" }))
    const content = screen.getByRole("alertdialog")
    expect(content).toHaveAttribute("data-size", "sm")

    await user.click(screen.getByRole("button", { name: "Proceed" }))
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  it("renders DropdownMenu items, checkboxes, radio items, and submenu", async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const onCheck = vi.fn()
    const onRadio = vi.fn()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel inset>Options</DropdownMenuLabel>
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onSelect}>
              Rename <DropdownMenuShortcut>R</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem checked={true} onCheckedChange={onCheck}>
              Pinned
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value="a" onValueChange={onRadio}>
            <DropdownMenuRadioItem value="a">Mode A</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="b">Mode B</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem variant="destructive">Remove</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    )

    await user.click(screen.getByRole("button", { name: "Actions" }))
    expect(screen.getByText("Options")).toBeInTheDocument()

    await user.click(screen.getByRole("menuitemradio", { name: "Mode B" }))
    expect(onRadio).toHaveBeenCalledWith("b")

    await user.click(screen.getByRole("button", { name: "Actions" }))
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Pinned" }))
    expect(onCheck).toHaveBeenCalledWith(false)

    await user.click(screen.getByRole("button", { name: "Actions" }))
    await user.click(screen.getByRole("menuitem", { name: /Rename/ }))
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it("reveals TooltipContent on trigger hover", async () => {
    const user = userEvent.setup()

    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger>Hover me</TooltipTrigger>
          <TooltipContent>Helpful tip</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    )

    await user.hover(screen.getByRole("button", { name: "Hover me" }))
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Helpful tip")
  })
})
