import "@testing-library/jest-dom/vitest"

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../../../src/components/ui/card"
import { ScrollArea, ScrollBar } from "../../../src/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../src/components/ui/tabs"

describe("ui/layout-and-navigation", () => {
  it("renders all Card slots cleanly", () => {
    render(
      <Card>
        <CardHeader>
          <CardTitle>Title</CardTitle>
          <CardDescription>Description</CardDescription>
          <CardAction>Action</CardAction>
        </CardHeader>
        <CardContent>Body</CardContent>
        <CardFooter>Footer</CardFooter>
      </Card>,
    )

    expect(screen.getByText("Title")).toHaveAttribute("data-slot", "card-title")
    expect(screen.getByText("Description")).toHaveAttribute("data-slot", "card-description")
    expect(screen.getByText("Action")).toHaveAttribute("data-slot", "card-action")
    expect(screen.getByText("Body")).toHaveAttribute("data-slot", "card-content")
    expect(screen.getByText("Footer")).toHaveAttribute("data-slot", "card-footer")
  })

  it("switches Tabs panels and supports line variant and vertical orientation", async () => {
    const user = userEvent.setup()

    render(
      <Tabs defaultValue="one" orientation="vertical">
        <TabsList variant="line">
          <TabsTrigger value="one">Tab 1</TabsTrigger>
          <TabsTrigger value="two">Tab 2</TabsTrigger>
        </TabsList>
        <TabsContent value="one">Content 1</TabsContent>
        <TabsContent value="two">Content 2</TabsContent>
      </Tabs>,
    )

    const tablist = screen.getByRole("tablist")
    expect(tablist).toHaveAttribute("data-variant", "line")
    expect(tablist).toHaveAttribute("aria-orientation", "vertical")
    expect(screen.getByText("Content 1")).toBeVisible()

    const tab1 = screen.getByRole("tab", { name: "Tab 1" })
    expect(tab1.className).toContain("text-muted-foreground")
    expect(tab1.className).not.toContain("text-foreground/60")

    await user.click(screen.getByRole("tab", { name: "Tab 2" }))
    expect(screen.getByText("Content 2")).toBeVisible()
  })

  it("defaults ScrollArea scrollbars to always visible and renders horizontal ScrollBar", () => {
    const { container } = render(
      <ScrollArea className="h-20 w-40">
        <div>Scrollable body</div>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>,
    )

    expect(container.querySelector('[data-slot="scroll-area"]')).toBeInTheDocument()
    expect(container.querySelector('[data-slot="scroll-area-viewport"]')).toHaveTextContent(
      "Scrollable body",
    )
    expect(
      container.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]'),
    ).toBeInTheDocument()
    expect(
      container.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="horizontal"]'),
    ).toBeInTheDocument()
  })
})
