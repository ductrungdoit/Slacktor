import { useCallback, useEffect, useRef } from "react"
import type { UseFormReturn } from "react-hook-form"

import type { ProviderFormValues } from "@/components/ProviderSettingsPanel"
import {
  clearProviderDraft,
  loadProviderDraft,
  PROVIDER_DRAFT_FIELDS,
  sameProviderDraftValues,
  saveProviderDraft,
  toProviderDraftValues,
} from "@/lib/provider-draft"

import type { ProviderSettings } from "../../shared/settings"

type UseProviderDraftPersistenceOptions = {
  form: UseFormReturn<ProviderFormValues>
  saved: ProviderSettings
  loaded: boolean
}

export function useProviderDraftPersistence({
  form,
  saved,
  loaded,
}: UseProviderDraftPersistenceOptions): {
  discardDraft: () => void
  clearDraft: (nextSaved?: ProviderSettings) => void
} {
  const savedRef = useRef(saved)
  const readyRef = useRef(false)

  useEffect(() => {
    savedRef.current = saved
  }, [saved])

  const persist = useCallback(() => {
    if (!readyRef.current) return
    const values = form.getValues()
    if (sameProviderDraftValues(values, toProviderDraftValues(savedRef.current))) {
      void clearProviderDraft()
    } else {
      void saveProviderDraft(values)
    }
  }, [form])

  useEffect(() => {
    const sub = form.watch(() => persist())
    return () => sub.unsubscribe()
  }, [form, persist])

  useEffect(() => {
    if (!loaded || readyRef.current) return
    let cancelled = false
    void loadProviderDraft().then((draft) => {
      if (cancelled) return
      const savedValues = toProviderDraftValues(savedRef.current)
      if (draft && !sameProviderDraftValues(draft, savedValues)) {
        if (sameProviderDraftValues(form.getValues(), savedValues)) {
          for (const key of PROVIDER_DRAFT_FIELDS) {
            form.setValue(key, draft[key], { shouldDirty: true })
          }
        }
      } else if (draft) {
        void clearProviderDraft()
      }
      readyRef.current = true
      persist()
    })
    return () => {
      cancelled = true
    }
  }, [loaded, form, persist])

  const clearDraft = useCallback((nextSaved?: ProviderSettings) => {
    if (nextSaved) {
      savedRef.current = nextSaved
    }
    void clearProviderDraft()
  }, [])

  const discardDraft = useCallback(() => {
    form.reset(toProviderDraftValues(savedRef.current))
    void clearProviderDraft()
  }, [form])

  return { discardDraft, clearDraft }
}
