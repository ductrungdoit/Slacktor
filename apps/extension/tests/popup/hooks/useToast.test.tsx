import "@testing-library/jest-dom/vitest"

import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { toast, useToast } from "../../../src/popup/hooks/useToast"

describe("popup/hooks/useToast", () => {
  it("dispatches toasts globally and locally with variant-specific durations and supports dismissal", () => {
    const { result } = renderHook(() => useToast())

    act(() => {
      toast({ title: "Saved", variant: "success" })
      toast({ title: "Failed", description: "Check key", variant: "destructive" })
      toast({ title: "Careful", variant: "warning" })
      toast.success("Helper success")
      toast.error("Helper error")
      toast.warning("Helper warning")
    })

    expect(result.current.toasts).toHaveLength(6)
    expect(result.current.toasts[0]).toMatchObject({
      title: "Saved",
      variant: "success",
      duration: 4000,
    })
    expect(result.current.toasts[1]).toMatchObject({
      title: "Failed",
      description: "Check key",
      variant: "destructive",
      duration: Number.POSITIVE_INFINITY,
    })
    expect(result.current.toasts[2]).toMatchObject({
      title: "Careful",
      variant: "warning",
      duration: 6000,
    })
    expect(result.current.toasts[3]).toMatchObject({
      title: "Helper success",
      variant: "success",
      duration: 4000,
    })
    expect(result.current.toasts[4]).toMatchObject({
      title: "Helper error",
      variant: "destructive",
      duration: Number.POSITIVE_INFINITY,
    })
    expect(result.current.toasts[5]).toMatchObject({
      title: "Helper warning",
      variant: "warning",
      duration: 6000,
    })

    const firstId = result.current.toasts[0]!.id
    act(() => {
      result.current.dismiss(firstId)
    })
    expect(result.current.toasts).toHaveLength(5)

    let customId = ""
    act(() => {
      customId = result.current.toast({ title: "Custom", duration: 1000 })
    })
    expect(result.current.toasts.some((item) => item.id === customId)).toBe(true)
  })
})
