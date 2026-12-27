import "@testing-library/jest-dom/vitest"

import { getChromeMock } from "@test/chrome-mock"
import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useQuickTranslator } from "../../../src/popup/hooks/useQuickTranslator"
import { QUICK_UI_KEY, QuickResultKey } from "../../../src/shared/quick-history"
import { SETTINGS_KEY } from "../../../src/shared/settings"

describe("popup/hooks/useQuickTranslator", () => {
  it("auto-clears previously translated draft on reopen and retains valid history", async () => {
    const now = Date.now()
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      [SETTINGS_KEY]: { targetLanguage: "English" },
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
    expect(result.current.backTranslationLanguage).toBe("English")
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

    let capturedRequest:
      | { type: string; text: string; targetLanguage: string; backTranslationLanguage: string }
      | undefined
    const onSend = (msg: unknown, cb?: (res: unknown) => void) => {
      const req = msg as {
        type: string
        text: string
        targetLanguage: string
        backTranslationLanguage: string
      }
      if (req.type === "quick-translate") {
        capturedRequest = req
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
                backTranslationLanguage: req.backTranslationLanguage,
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
          backTranslationLanguage: req.backTranslationLanguage,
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
      result.current.setBackTranslationLanguage("English")
    })

    await act(async () => {
      await result.current.translate()
    })

    expect(capturedRequest).toEqual({
      type: "quick-translate",
      text: "Hello",
      targetLanguage: "Japanese",
      backTranslationLanguage: "English",
    })
    expect(result.current.results).toEqual({
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "English",
    })
    expect(result.current.history.map((e) => e.id)).toEqual(["entry-new"])

    act(() => {
      result.current.setLanguages({
        targetLanguage: "English",
        backTranslationLanguage: "Vietnamese",
      })
    })
    expect(result.current.targetLanguage).toBe("English")
    expect(result.current.backTranslationLanguage).toBe("Vietnamese")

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

  it("recovers cleanly when mount storage read fails", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.get.mockRejectedValueOnce(new Error("Storage read error"))

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    expect(result.current.draft).toBe("")
    expect(result.current.history).toEqual([])
  })

  it("resets translating and preserves draft on failure, and guards in-flight translate races", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      [QUICK_UI_KEY]: {
        draft: "Hello",
        targetLanguage: "Japanese",
        clearAfterClose: false,
        history: [],
      },
    })

    chromeMock.runtime.sendMessage.mockImplementationOnce(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: false, error: "Provider rate limited" })
        return undefined
      },
    )

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    await act(async () => {
      await expect(result.current.translate()).rejects.toThrow("Provider rate limited")
    })
    expect(result.current.translating).toBe(false)
    expect(result.current.draft).toBe("Hello")
    expect(result.current.results).toBeUndefined()

    const makeDeferredSend = () => {
      let resolveCb!: (res: unknown) => void
      chromeMock.runtime.sendMessage.mockImplementationOnce(
        (_msg: unknown, cb?: (res: unknown) => void) => {
          resolveCb = (res: unknown) => cb?.(res)
          return undefined
        },
      )
      return () => resolveCb
    }

    // 1. Concurrent draft edit during in-flight translate preserves edited draft and clearAfterClose=false
    const getResolve1 = makeDeferredSend()
    let translatePromise!: Promise<void>
    act(() => {
      translatePromise = result.current.translate()
    })
    await waitFor(() => expect(result.current.translating).toBe(true))
    act(() => {
      result.current.setDraft("Edited mid-flight")
    })
    await act(async () => {
      getResolve1()({
        ok: true,
        translation: "こんにちは",
        backTranslation: "Hello",
        targetLanguage: "Japanese",
        backTranslationLanguage: "English",
      })
      await translatePromise
    })
    expect(result.current.draft).toBe("Edited mid-flight")
    const storedAfterEdit = chromeMock.storage.local.__getData()[QUICK_UI_KEY] as {
      clearAfterClose?: boolean
      lastTranslatedSource?: string
    }
    expect(storedAfterEdit.clearAfterClose).toBe(false)
    expect(storedAfterEdit.lastTranslatedSource).toBeUndefined()

    // 2. Concurrent clearSource during in-flight translate suppresses stale results
    const getResolve2 = makeDeferredSend()
    act(() => {
      translatePromise = result.current.translate()
    })
    await waitFor(() => expect(result.current.translating).toBe(true))
    act(() => {
      result.current.clearSource()
    })
    await act(async () => {
      getResolve2()({
        ok: true,
        translation: "Stale result",
        backTranslation: "Stale",
        targetLanguage: "Japanese",
        backTranslationLanguage: "English",
      })
      await translatePromise
    })
    expect(result.current.draft).toBe("")
    expect(result.current.results).toBeUndefined()

    // 3. Concurrent restoreFromHistory during in-flight translate preserves restored entry
    act(() => {
      result.current.setDraft("New query")
    })
    const getResolve3 = makeDeferredSend()
    act(() => {
      translatePromise = result.current.translate()
    })
    await waitFor(() => expect(result.current.translating).toBe(true))
    act(() => {
      result.current.restoreFromHistory({
        id: "hist-1",
        source: "Restored source",
        translation: "Restored translation",
        backTranslation: "Restored back",
        targetLanguage: "Japanese",
        backTranslationLanguage: "English",
        createdAt: Date.now(),
      })
    })
    await act(async () => {
      getResolve3()({
        ok: true,
        translation: "Stale overwrite",
        backTranslation: "Stale",
        targetLanguage: "Japanese",
        backTranslationLanguage: "English",
      })
      await translatePromise
    })
    expect(result.current.draft).toBe("Restored source")
    expect(result.current.results?.translation).toBe("Restored translation")
  })

  it("preserves concurrent background history when mount clearAfterClose flushes", async () => {
    const now = Date.now()
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      [QUICK_UI_KEY]: {
        draft: "Sent",
        targetLanguage: "Japanese",
        clearAfterClose: true,
        lastTranslatedSource: "Sent",
        history: [],
      },
    })

    const originalGet = chromeMock.storage.local.get.getMockImplementation()
    let getCount = 0
    chromeMock.storage.local.get.mockImplementation(
      async (keys?: string | string[] | Record<string, unknown> | null) => {
        getCount += 1
        if (getCount === 2) {
          // Simulate background appending a composer entry right before mount persist runs
          await chromeMock.storage.local.set({
            [QUICK_UI_KEY]: {
              draft: "Sent",
              targetLanguage: "Japanese",
              clearAfterClose: true,
              lastTranslatedSource: "Sent",
              history: [
                {
                  id: "bg-concurrent",
                  source: "Concurrent",
                  translation: "同時",
                  backTranslation: "Concurrent",
                  createdAt: now,
                },
              ],
            },
          })
        }
        return originalGet ? originalGet(keys) : chromeMock.storage.local.__getData()
      },
    )

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))
    await waitFor(() => expect(result.current.history.map((e) => e.id)).toEqual(["bg-concurrent"]))
    expect(result.current.draft).toBe("")
  })

  it("prevents duplicate concurrent quick-translate calls while flushing debounced draft persistence", async () => {
    const chromeMock = getChromeMock()
    let resolveDelayedStorageSet: (() => void) | undefined
    const origSet = chromeMock.storage.local.set.getMockImplementation()
    chromeMock.storage.local.set.mockImplementation(async (items: Record<string, unknown>) => {
      if (!resolveDelayedStorageSet) {
        await new Promise<void>((resolve) => {
          resolveDelayedStorageSet = resolve
        })
      }
      return origSet ? origSet(items) : undefined
    })

    let quickTranslateCalls = 0
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string }
        if (req.type === "quick-translate") {
          quickTranslateCalls += 1
          cb?.({
            ok: true,
            translation: "Xin chào",
            backTranslation: "Hello",
            targetLanguage: "Vietnamese",
            backTranslationLanguage: "English",
          })
        } else {
          cb?.({ ok: true })
        }
        return undefined
      },
    )

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    act(() => {
      result.current.setDraft("Hello world")
    })

    let p1!: Promise<void>
    let p2!: Promise<void>
    act(() => {
      p1 = result.current.translate()
      p2 = result.current.translate()
    })

    await waitFor(() => expect(resolveDelayedStorageSet).toBeDefined())
    resolveDelayedStorageSet?.()
    await act(async () => {
      await Promise.all([p1, p2])
    })

    expect(quickTranslateCalls).toBe(1)
  })

  it("clears translating state when Clear or History restore runs mid-flight", async () => {
    const chromeMock = getChromeMock()
    let resolveTranslate: ((res: unknown) => void) | undefined
    chromeMock.runtime.sendMessage.mockImplementation(
      (msg: unknown, cb?: (res: unknown) => void) => {
        const req = msg as { type: string }
        if (req.type === "quick-translate") {
          resolveTranslate = (value) => cb?.(value)
        } else {
          cb?.({ ok: true })
        }
        return undefined
      },
    )

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    act(() => {
      result.current.setDraft("Hello mid-flight")
    })

    let translatePromise!: Promise<void>
    act(() => {
      translatePromise = result.current.translate()
    })
    await waitFor(() => expect(resolveTranslate).toBeTypeOf("function"))
    expect(result.current.translating).toBe(true)

    // Increment resultGenerationRef via clearSource while request is still in flight
    act(() => {
      result.current.clearSource()
    })

    resolveTranslate?.({
      ok: true,
      translation: "Xin chào",
      backTranslation: "Hello",
      targetLanguage: "Vietnamese",
      backTranslationLanguage: "English",
    })
    await act(async () => {
      await translatePromise
    })

    expect(result.current.translating).toBe(false)
    expect(result.current.results).toBeUndefined()
  })

  it("avoids default language conflict when Settings targetLanguage matches default Quick targetLanguage", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": { targetLanguage: "Japanese" },
    })

    const { result } = renderHook(() => useQuickTranslator())
    await waitFor(() => expect(result.current.loaded).toBe(true))

    expect(result.current.backTranslationLanguage).toBe("Japanese")
    expect(result.current.targetLanguage).toBe("English")
    expect(result.current.targetLanguage).not.toBe(result.current.backTranslationLanguage)
  })
})
