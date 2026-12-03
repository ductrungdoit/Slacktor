import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useQuickTranslator } from "../../../src/popup/hooks/useQuickTranslator"
import { QUICK_UI_KEY, QuickResultKey } from "../../../src/shared/quick-history"

describe("popup/hooks/useQuickTranslator", () => {
  it("auto-clears previously translated draft on reopen and retains valid history", async () => {
    const now = Date.now()
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      [QUICK_UI_KEY]: {
        draft: "Hello",
        targetLanguage: "Japanese",
        clearAfterClose: true,
        lastTranslatedSource: "Hello",
        history: [
          {
            id: "h1",
            source: "Hello",
            translation: "こんにちは",
            backTranslation: "Xin chào",
            targetLanguage: "Japanese",
            backTranslationLanguage: "Vietnamese",
            createdAt: now,
          },
          {
            id: "expired",
            source: "Old",
            translation: "Old",
            backTranslation: "Old",
            createdAt: now - 3 * 24 * 60 * 60 * 1000,
          },
        ],
      },
    })

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    expect(result.current.draft).toBe("")
    expect(result.current.history.map((e) => e.id)).toEqual(["h1"])
  })

  it("translates, copies results, restores, deletes, and syncs storage changes without resurrecting deleted entries", async () => {
    const now = Date.now()
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      [QUICK_UI_KEY]: {
        draft: "",
        targetLanguage: "Japanese",
        clearAfterClose: false,
        history: [],
      },
    })

    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as { type: string; text: string; targetLanguage: string }
      if (req.type === "quick-translate") {
        const current = (chromeMock.storage.local.__getData()[QUICK_UI_KEY] ?? {}) as Record<
          string,
          unknown
        >
        void chromeMock.storage.local.set({
          [QUICK_UI_KEY]: {
            ...current,
            history: [
              {
                id: "entry-new",
                source: req.text,
                translation: "こんにちは",
                backTranslation: "Xin chào",
                targetLanguage: req.targetLanguage,
                backTranslationLanguage: "Vietnamese",
                createdAt: now,
              },
            ],
          },
        })
        cb?.({
          ok: true,
          translation: "こんにちは",
          backTranslation: "Xin chào",
          targetLanguage: "Japanese",
          backTranslationLanguage: "Vietnamese",
        })
      }
      return undefined
    }
    chromeMock.runtime.sendMessage.mockImplementation(onSend)

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    act(() => {
      result.current.setDraft("Hello")
      result.current.setTargetLanguage("Japanese")
    })

    await act(async () => {
      await result.current.translate()
    })

    expect(result.current.results).toEqual({
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })
    expect(result.current.history.map((e) => e.id)).toEqual(["entry-new"])

    await act(async () => {
      await result.current.copyResult(QuickResultKey.Translation)
    })
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("こんにちは")

    act(() => {
      result.current.deleteHistoryEntry("entry-new")
    })
    expect(result.current.history).toEqual([])

    // External storage update containing old entry should not bring back deleted entry
    act(() => {
      chromeMock.storage.onChanged.__dispatch(
        {
          [QUICK_UI_KEY]: {
            newValue: {
              history: [
                {
                  id: "entry-new",
                  source: "Hello",
                  translation: "こんにちは",
                  backTranslation: "Xin chào",
                  createdAt: now,
                },
                {
                  id: "entry-other",
                  source: "Thanks",
                  translation: "ありがとう",
                  backTranslation: "Cảm ơn",
                  createdAt: now + 10,
                },
              ],
            },
          },
        },
        "local",
      )
    })
    expect(result.current.history.map((e) => e.id)).toEqual(["entry-other"])

    act(() => {
      result.current.restoreFromHistory(result.current.history[0]!)
    })
    expect(result.current.draft).toBe("Thanks")
    expect(result.current.results?.translation).toBe("ありがとう")

    act(() => {
      result.current.clearSource()
      result.current.clearHistory()
    })
    expect(result.current.draft).toBe("")
    expect(result.current.results).toBeUndefined()
    expect(result.current.history).toEqual([])
  })

  it("debounces draft persistence, merges concurrent history before writing, and ignores unchanged onChanged history", async () => {
    vi.useFakeTimers()
    const now = Date.now()
    const chromeMock = getChromeMock()
    const bgEntry = {
      id: "bg-1",
      source: "Composer msg",
      translation: "翻訳",
      backTranslation: "Translated",
      createdAt: now,
    }
    chromeMock.storage.local.__seed({
      [QUICK_UI_KEY]: {
        draft: "",
        targetLanguage: "Japanese",
        clearAfterClose: false,
        history: [],
      },
    })

    let renderCount = 0
    const { result, unmount } = renderHook(() => {
      renderCount += 1
      return useQuickTranslator()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.loaded).toBe(true)

    const setsBeforeTyping = chromeMock.storage.local.set.mock.calls.length
    act(() => {
      result.current.setDraft("H")
      result.current.setDraft("He")
      result.current.setDraft("Hel")
    })
    // Debounced: should not write synchronously per keystroke
    expect(chromeMock.storage.local.set.mock.calls.length).toBe(setsBeforeTyping)

    // Simulate background writing a composer history entry while draft debounce is pending
    await act(async () => {
      await chromeMock.storage.local.set({
        [QUICK_UI_KEY]: {
          draft: "",
          targetLanguage: "Japanese",
          clearAfterClose: false,
          history: [bgEntry],
        },
      })
    })
    expect(result.current.history.map((e) => e.id)).toEqual(["bg-1"])

    // Advance debounce timer -> should persist draft "Hel" while preserving bg-1 in history
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
      await Promise.resolve()
      await Promise.resolve()
    })
    const storedAfterDebounce = chromeMock.storage.local.__getData()[QUICK_UI_KEY] as {
      draft: string
      history: Array<{ id: string }>
    }
    expect(storedAfterDebounce.draft).toBe("Hel")
    expect(storedAfterDebounce.history.map((e) => e.id)).toEqual(["bg-1"])

    // Dispatching unchanged history in storage.onChanged must not trigger re-render
    const rendersBeforeEcho = renderCount
    act(() => {
      chromeMock.storage.onChanged.__dispatch(
        {
          [QUICK_UI_KEY]: {
            newValue: storedAfterDebounce,
          },
        },
        "local",
      )
    })
    expect(renderCount).toBe(rendersBeforeEcho)

    // Pending draft flushes on unmount
    act(() => {
      result.current.setDraft("Flushed on unmount")
    })
    unmount()
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const storedAfterUnmount = chromeMock.storage.local.__getData()[QUICK_UI_KEY] as {
      draft: string
    }
    expect(storedAfterUnmount.draft).toBe("Flushed on unmount")
    vi.useRealTimers()
  })
})
