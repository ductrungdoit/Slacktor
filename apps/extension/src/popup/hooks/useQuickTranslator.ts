import { useCallback, useEffect, useRef, useState } from "react"

import {
  DEFAULT_QUICK_BACK_TRANSLATION_LANGUAGE,
  DEFAULT_QUICK_TARGET_LANGUAGE,
} from "../../shared/languages"
import type { QuickTranslateResponse } from "../../shared/messages"
import {
  QUICK_UI_KEY,
  type QuickHistoryEntry,
  type QuickResultKey,
  retainRecentHistory,
} from "../../shared/quick-history"
import { type ProviderSettings, SETTINGS_KEY } from "../../shared/settings"
import { sendExtensionMessage } from "../lib/messaging"

export type { QuickHistoryEntry }

export type QuickResults = {
  translation: string
  backTranslation: string
  /** Languages of the two results. Unknown for entries saved by older versions. */
  targetLanguage?: string
  backTranslationLanguage?: string
}

type QuickUiState = {
  draft: string
  targetLanguage: string
  backTranslationLanguage: string
  clearAfterClose: boolean
  lastTranslatedSource?: string
  history: QuickHistoryEntry[]
}

const INITIAL_STATE: QuickUiState = {
  draft: "",
  targetLanguage: DEFAULT_QUICK_TARGET_LANGUAGE,
  backTranslationLanguage: DEFAULT_QUICK_BACK_TRANSLATION_LANGUAGE,
  clearAfterClose: false,
  history: [],
}

const DRAFT_PERSIST_DEBOUNCE_MS = 250

function areHistoryListsEqual(a: QuickHistoryEntry[], b: QuickHistoryEntry[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!
    const right = b[i]!
    if (
      left.id !== right.id ||
      left.createdAt !== right.createdAt ||
      left.source !== right.source ||
      left.translation !== right.translation ||
      left.backTranslation !== right.backTranslation
    ) {
      return false
    }
  }
  return true
}

export function useQuickTranslator() {
  const [state, setState] = useState<QuickUiState>(INITIAL_STATE)
  const [loaded, setLoaded] = useState(false)
  const [results, setResults] = useState<QuickResults | undefined>(undefined)
  const [translating, setTranslating] = useState(false)
  const stateRef = useRef<QuickUiState>(INITIAL_STATE)
  const loadedRef = useRef(false)
  const mountedRef = useRef(true)
  const draftVersionRef = useRef(0)
  const resultGenerationRef = useRef(0)
  const translatingRef = useRef(false)
  const deletedIdsRef = useRef(new Set<string>())
  const clearedBeforeRef = useRef(0)
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve())
  const draftSaveTimerRef = useRef<number | undefined>(undefined)

  const filterLocalHistory = useCallback((rawHistory: unknown): QuickHistoryEntry[] => {
    return retainRecentHistory(rawHistory).filter(
      (entry) =>
        !deletedIdsRef.current.has(entry.id) &&
        (clearedBeforeRef.current === 0 || entry.createdAt > clearedBeforeRef.current),
    )
  }, [])

  const enqueuePersist = useCallback(
    (buildNext?: (latestHistory: QuickHistoryEntry[]) => QuickUiState): Promise<void> => {
      const task = writeQueueRef.current.then(async () => {
        if (!loadedRef.current) return
        const stored = await chrome.storage.local.get(QUICK_UI_KEY)
        const storedState = (stored[QUICK_UI_KEY] ?? {}) as Partial<QuickUiState>
        const latestHistory = filterLocalHistory(storedState.history ?? stateRef.current.history)
        const next = buildNext
          ? buildNext(latestHistory)
          : { ...stateRef.current, history: latestHistory }
        const historyChanged = !areHistoryListsEqual(stateRef.current.history, next.history)
        stateRef.current = next
        if (mountedRef.current && (buildNext || historyChanged)) {
          setState(next)
        }
        await chrome.storage.local.set({ [QUICK_UI_KEY]: next })
      })
      writeQueueRef.current = task.catch(() => undefined)
      return task
    },
    [filterLocalHistory],
  )

  const clearDraftPersistTimer = useCallback(() => {
    if (draftSaveTimerRef.current !== undefined) {
      window.clearTimeout(draftSaveTimerRef.current)
      draftSaveTimerRef.current = undefined
    }
  }, [])

  const persistImmediate = useCallback(
    (updater: (current: QuickUiState) => QuickUiState) => {
      if (!loadedRef.current) return
      clearDraftPersistTimer()
      const next = updater(stateRef.current)
      stateRef.current = next
      setState(next)
      void enqueuePersist((latestHistory) => ({
        ...stateRef.current,
        history: latestHistory,
      }))
    },
    [clearDraftPersistTimer, enqueuePersist],
  )

  const setDraft = useCallback(
    (draft: string) => {
      if (!loadedRef.current) return
      draftVersionRef.current += 1
      // Any edit after a successful translation means the user is preparing new
      // text. Preserve that draft on next popup open, even if it's later
      // changed back to the same value.
      const next: QuickUiState = {
        ...stateRef.current,
        draft,
        clearAfterClose: false,
        lastTranslatedSource: undefined,
      }
      stateRef.current = next
      setState(next)
      clearDraftPersistTimer()
      draftSaveTimerRef.current = window.setTimeout(() => {
        draftSaveTimerRef.current = undefined
        void enqueuePersist()
      }, DRAFT_PERSIST_DEBOUNCE_MS)
    },
    [clearDraftPersistTimer, enqueuePersist],
  )

  const setTargetLanguage = useCallback(
    (targetLanguage: string) => persistImmediate((current) => ({ ...current, targetLanguage })),
    [persistImmediate],
  )

  const setBackTranslationLanguage = useCallback(
    (backTranslationLanguage: string) =>
      persistImmediate((current) => ({ ...current, backTranslationLanguage })),
    [persistImmediate],
  )

  const setLanguages = useCallback(
    (languages: { targetLanguage: string; backTranslationLanguage: string }) =>
      persistImmediate((current) => ({
        ...current,
        targetLanguage: languages.targetLanguage,
        backTranslationLanguage: languages.backTranslationLanguage,
      })),
    [persistImmediate],
  )

  const clearSource = useCallback(() => {
    draftVersionRef.current += 1
    resultGenerationRef.current += 1
    persistImmediate((current) => ({
      ...current,
      draft: "",
      clearAfterClose: false,
      lastTranslatedSource: undefined,
    }))
    setResults(undefined)
  }, [persistImmediate])

  const clearHistory = useCallback(() => {
    clearedBeforeRef.current = Date.now()
    persistImmediate((current) => ({ ...current, history: [] }))
  }, [persistImmediate])

  const deleteHistoryEntry = useCallback(
    (id: string) => {
      deletedIdsRef.current.add(id)
      persistImmediate((current) => ({
        ...current,
        history: current.history.filter((entry) => entry.id !== id),
      }))
    },
    [persistImmediate],
  )

  const restoreFromHistory = useCallback(
    (entry: QuickHistoryEntry) => {
      draftVersionRef.current += 1
      resultGenerationRef.current += 1
      const restoredDraft = entry.source ?? ""
      setResults({
        translation: entry.translation,
        backTranslation: entry.backTranslation,
        targetLanguage: entry.targetLanguage,
        backTranslationLanguage: entry.backTranslationLanguage,
      })
      persistImmediate((current) => ({
        ...current,
        draft: restoredDraft,
        clearAfterClose: true,
        lastTranslatedSource: restoredDraft,
      }))
    },
    [persistImmediate],
  )

  const translate = useCallback(async (): Promise<void> => {
    if (!loadedRef.current || translatingRef.current) return
    translatingRef.current = true
    let submittedResultGeneration: number | undefined
    try {
      if (draftSaveTimerRef.current !== undefined) {
        clearDraftPersistTimer()
        await enqueuePersist()
      }
      const submittedDraftVersion = draftVersionRef.current
      const text = stateRef.current.draft.trim()
      const targetLanguage = stateRef.current.targetLanguage.trim()
      const backTranslationLanguage = stateRef.current.backTranslationLanguage.trim()
      if (!text || !targetLanguage || !backTranslationLanguage) return

      resultGenerationRef.current += 1
      submittedResultGeneration = resultGenerationRef.current
      setTranslating(true)
      setResults(undefined)
      const response = await sendExtensionMessage<QuickTranslateResponse>({
        type: "quick-translate",
        text,
        targetLanguage,
        backTranslationLanguage,
      })
      if (!response?.ok) throw new Error(response?.error ?? "Quick translation failed.")
      const isCurrentGeneration = resultGenerationRef.current === submittedResultGeneration
      if (isCurrentGeneration && mountedRef.current) {
        setResults({
          translation: response.translation,
          backTranslation: response.backTranslation,
          targetLanguage: response.targetLanguage,
          backTranslationLanguage: response.backTranslationLanguage,
        })
      }
      await enqueuePersist((latestHistory) => {
        const current = stateRef.current
        const inputIsUnchanged =
          isCurrentGeneration &&
          draftVersionRef.current === submittedDraftVersion &&
          current.draft.trim() === text
        return {
          ...current,
          history: latestHistory,
          lastTranslatedSource: inputIsUnchanged ? current.draft : current.lastTranslatedSource,
          clearAfterClose: inputIsUnchanged ? true : current.clearAfterClose,
        }
      })
    } finally {
      translatingRef.current = false
      // The source text stays intact on failure so retry always works. The error
      // propagates to the caller, which shows it to the user.
      if (submittedResultGeneration !== undefined && mountedRef.current) {
        setTranslating(false)
      }
    }
  }, [clearDraftPersistTimer, enqueuePersist])

  const copyResult = useCallback(
    async (which: QuickResultKey): Promise<void> => {
      const text = results?.[which] ?? ""
      await navigator.clipboard.writeText(text)
    },
    [results],
  )

  useEffect(() => {
    mountedRef.current = true
    void chrome.storage.local
      .get([QUICK_UI_KEY, SETTINGS_KEY])
      .then((stored) => {
        if (!mountedRef.current) return
        const storedQuick = (stored[QUICK_UI_KEY] ?? {}) as Partial<QuickUiState>
        const storedSettings = stored[SETTINGS_KEY] as Partial<ProviderSettings> | undefined
        const fallbackBackLanguage =
          typeof storedSettings?.targetLanguage === "string" && storedSettings.targetLanguage.trim()
            ? storedSettings.targetLanguage.trim()
            : DEFAULT_QUICK_BACK_TRANSLATION_LANGUAGE
        const backTranslationLanguage =
          typeof storedQuick.backTranslationLanguage === "string" &&
          storedQuick.backTranslationLanguage.trim()
            ? storedQuick.backTranslationLanguage.trim()
            : fallbackBackLanguage
        let next: QuickUiState = { ...INITIAL_STATE, ...storedQuick, backTranslationLanguage }
        const retainedHistory = retainRecentHistory(next.history)
        const shouldClearDraft =
          next.clearAfterClose &&
          next.lastTranslatedSource !== undefined &&
          next.draft === next.lastTranslatedSource
        if (shouldClearDraft) {
          next = {
            ...next,
            draft: "",
            clearAfterClose: false,
            lastTranslatedSource: undefined,
            history: retainedHistory,
          }
          stateRef.current = next
          loadedRef.current = true
          void enqueuePersist()
        } else if (retainedHistory.length !== next.history.length) {
          next = { ...next, history: retainedHistory }
          stateRef.current = next
          loadedRef.current = true
          void enqueuePersist()
        } else {
          next = { ...next, history: retainedHistory }
          stateRef.current = next
          loadedRef.current = true
        }
        setState(next)
        setLoaded(true)
      })
      .catch(() => {
        if (!mountedRef.current) return
        stateRef.current = INITIAL_STATE
        loadedRef.current = true
        setState(INITIAL_STATE)
        setLoaded(true)
      })
    return () => {
      mountedRef.current = false
      if (draftSaveTimerRef.current !== undefined) {
        window.clearTimeout(draftSaveTimerRef.current)
        draftSaveTimerRef.current = undefined
        void enqueuePersist()
      }
    }
  }, [enqueuePersist])

  useEffect(() => {
    // The background writes history (from both Quick Translate and the Slack
    // composer). Mirror it so a later popup write does not discard those entries.
    const handleChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== "local" || !loadedRef.current) return
      const change = changes[QUICK_UI_KEY]
      if (!change?.newValue) return
      const history = filterLocalHistory((change.newValue as QuickUiState).history)
      if (areHistoryListsEqual(stateRef.current.history, history)) return
      const next = { ...stateRef.current, history }
      stateRef.current = next
      setState(next)
    }
    chrome.storage.onChanged.addListener(handleChanged)
    return () => chrome.storage.onChanged.removeListener(handleChanged)
  }, [filterLocalHistory])

  return {
    loaded,
    draft: state.draft,
    targetLanguage: state.targetLanguage,
    backTranslationLanguage: state.backTranslationLanguage,
    history: state.history,
    results,
    translating,
    setDraft,
    setTargetLanguage,
    setBackTranslationLanguage,
    setLanguages,
    translate,
    clearSource,
    clearHistory,
    deleteHistoryEntry,
    restoreFromHistory,
    copyResult,
  }
}
