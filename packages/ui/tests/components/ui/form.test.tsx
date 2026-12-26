import "@testing-library/jest-dom/vitest"

import { zodResolver } from "@hookform/resolvers/zod"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  useFormField,
} from "../../../src/components/ui/form"
import { Input } from "../../../src/components/ui/input"

const schema = z.object({
  username: z.string().min(3, "Must be at least 3 chars."),
})

function FormHarness({ onSubmit = vi.fn() }: { onSubmit?: (v: { username: string }) => void }) {
  const form = useForm<{ username: string }>({
    resolver: zodResolver(schema),
    defaultValues: { username: "" },
  })

  return (
    <Form {...form}>
      <form onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}>
        <FormField
          control={form.control}
          name="username"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Username</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormDescription>Public handle</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <button type="submit">Submit</button>
      </form>
    </Form>
  )
}

describe("ui/Form", () => {
  it("wires accessible ids, descriptions, and validation errors across Form primitives", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<FormHarness onSubmit={onSubmit} />)

    const input = screen.getByLabelText("Username")
    const description = screen.getByText("Public handle")
    expect(input).toHaveAttribute("aria-invalid", "false")
    expect(input).toHaveAttribute("aria-describedby", description.id)

    await user.click(screen.getByRole("button", { name: "Submit" }))

    const errorMessage = await screen.findByText("Must be at least 3 chars.")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveAttribute("aria-describedby", `${description.id} ${errorMessage.id}`)
    expect(screen.getByText("Username").className).toContain("text-destructive")
    expect(onSubmit).not.toHaveBeenCalled()

    await user.type(input, "alice")
    await user.click(screen.getByRole("button", { name: "Submit" }))
    expect(onSubmit).toHaveBeenCalledWith({ username: "alice" }, expect.anything())
  })

  it("throws an explicit error when useFormField is called outside <FormField>", () => {
    function InvalidUsage() {
      useFormField()
      return null
    }
    function Wrapper() {
      const form = useForm({ defaultValues: { username: "" } })
      return (
        <Form {...form}>
          <InvalidUsage />
        </Form>
      )
    }
    expect(() => render(<Wrapper />)).toThrow("useFormField should be used within <FormField>")
  })
})
