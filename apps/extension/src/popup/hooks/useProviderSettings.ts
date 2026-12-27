import { useCallback, useEffect, useRef, useState } from "react"

import {
  DEFAULT_PROVIDER_SETTINGS,
  getProviderSettings,
  hasConfiguredProvider,
  hasControlCharacters,
  type ProviderSettings,
  saveProviderSettings,
} from "../../shared/settings"
import { sendExtensionMessage } from "../lib/messaging"
import { requestProviderPermission, revokeStaleProviderPermissions } from "../lib/permissions"

export function useProviderSettings() {
  const [draft, setDraft] = useState<ProviderSettings>(DEFAULT_PROVIDER_SETTINGS)
  const [saved, setSaved] = useState<ProviderSettings>(DEFAULT_PROVIDER_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const draftRef = useRef<ProviderSettings>(DEFAULT_PROVIDER_SETTINGS)
  const savedRef = useRef<ProviderSettings>(DEFAULT_PROVIDER_SETTINGS)
  const mountedRef = useRef(true)
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve())

  const configured = hasConfiguredProvider(draft)
  const savedConfigured = hasConfiguredProvider(saved)

  const enqueueMutation = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    const run = mutationQueueRef.current.then(task)
    mutationQueueRef.current = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }, [])

  const updateDraft = useCallback((patch: Partial<ProviderSettings>) => {
    const next = { ...draftRef.current, ...patch }
    draftRef.current = next
    setDraft(next)
  }, [])

  const resetDraft = useCallback(() => {
    draftRef.current = savedRef.current
    setDraft(savedRef.current)
    void revokeStaleProviderPermissions(savedRef.current.baseUrl)
  }, [])

  /** Saves the provider draft: endpoint, model, API key, target language and
   * custom prompt. Requests the AI endpoint host permission first. */
  const save = useCallback(
    async (overrides?: Partial<ProviderSettings>): Promise<ProviderSettings> => {
      const source = { ...draftRef.current, ...overrides }
      const baseUrl = source.baseUrl.trim()
      const apiKey = source.apiKey.trim()
      const model = source.model.trim()
      const targetLanguage = source.targetLanguage.trim()
      const customPrompt = source.customPrompt.trim()
      if (!baseUrl || !apiKey || !model || !targetLanguage) {
        throw new Error("Enter endpoint, model, API key, and target language first.")
      }
      if (hasControlCharacters(apiKey)) {
        throw new Error("API key contains invalid control characters.")
      }
      if (hasControlCharacters(model)) {
        throw new Error("Model name contains invalid control characters.")
      }
      await requestProviderPermission(baseUrl)
      return enqueueMutation(async () => {
        const current = await getProviderSettings()
        const prevEnabled = current.extensionEnabled
        const next: ProviderSettings = {
          ...current,
          baseUrl,
          apiKey,
          model,
          targetLanguage,
          customPrompt,
          extensionEnabled:
            overrides?.extensionEnabled !== undefined
              ? overrides.extensionEnabled
              : hasConfiguredProvider(current)
                ? current.extensionEnabled
                : true,
          ...(overrides?.autoTranslate !== undefined
            ? { autoTranslate: overrides.autoTranslate }
            : {}),
          ...(overrides?.showTranslations !== undefined
            ? { showTranslations: overrides.showTranslations }
            : {}),
          ...(overrides?.privacyConsent !== undefined
            ? { privacyConsent: overrides.privacyConsent }
            : {}),
        }
        await saveProviderSettings(next)
        await revokeStaleProviderPermissions(next.baseUrl)
        savedRef.current = next
        draftRef.current = next
        if (mountedRef.current) {
          setSaved(next)
          setDraft(next)
        }
        if (prevEnabled !== next.extensionEnabled) {
          await sendExtensionMessage({
            type: "set-extension-enabled",
            enabled: next.extensionEnabled,
          })
        }
        if (current.showTranslations !== next.showTranslations) {
          await sendExtensionMessage({
            type: "set-translation-visibility",
            visible: next.showTranslations,
          })
        }
        return next
      })
    },
    [enqueueMutation],
  )

  const testProvider = useCallback(async (overrides?: Partial<ProviderSettings>): Promise<void> => {
    const source = { ...draftRef.current, ...overrides }
    const next: ProviderSettings = {
      ...source,
      baseUrl: source.baseUrl.trim(),
      apiKey: source.apiKey.trim(),
      model: source.model.trim(),
      targetLanguage: source.targetLanguage.trim(),
      customPrompt: source.customPrompt.trim(),
    }
    if (!next.baseUrl || !next.apiKey || !next.model) {
      throw new Error("Enter endpoint, model, and API key first.")
    }
    if (hasControlCharacters(next.apiKey)) {
      throw new Error("API key contains invalid control characters.")
    }
    if (hasControlCharacters(next.model)) {
      throw new Error("Model name contains invalid control characters.")
    }
    await requestProviderPermission(next.baseUrl)
    const response = await sendExtensionMessage<{ ok: boolean; error?: string }>({
      type: "test-provider",
      settings: next,
    })
    if (!response?.ok) throw new Error(response?.error ?? "Provider test failed.")
  }, [])

  const updateStoredFlag = useCallback(
    async <K extends "extensionEnabled" | "showTranslations" | "autoTranslate" | "privacyConsent">(
      key: K,
      value: ProviderSettings[K],
      message?:
        | { type: "set-extension-enabled"; enabled: boolean }
        | { type: "set-translation-visibility"; visible: boolean },
    ): Promise<void> => {
      await enqueueMutation(async () => {
        const current = await getProviderSettings()
        const next: ProviderSettings = { ...current, [key]: value }
        await saveProviderSettings(next)
        savedRef.current = next
        draftRef.current = { ...draftRef.current, [key]: value }
        if (mountedRef.current) {
          setSaved(next)
          setDraft(draftRef.current)
        }
        if (message) {
          await sendExtensionMessage(message)
        }
      })
    },
    [enqueueMutation],
  )

  /** Persists immediately and notifies the background so open Slack tabs react
   * without waiting for the "Save configuration" submit. */
  const setExtensionEnabled = useCallback(
    (enabled: boolean): Promise<void> =>
      updateStoredFlag("extensionEnabled", enabled, {
        type: "set-extension-enabled",
        enabled,
      }),
    [updateStoredFlag],
  )

  const setShowTranslations = useCallback(
    (visible: boolean): Promise<void> =>
      updateStoredFlag("showTranslations", visible, {
        type: "set-translation-visibility",
        visible,
      }),
    [updateStoredFlag],
  )

  /** Persists immediately. The background watches storage and tells open Slack
   * tabs to reload their public settings. */
  const setAutoTranslate = useCallback(
    (enabled: boolean): Promise<void> => updateStoredFlag("autoTranslate", enabled),
    [updateStoredFlag],
  )

  const acceptPrivacyConsent = useCallback(
    (): Promise<void> => updateStoredFlag("privacyConsent", true),
    [updateStoredFlag],
  )

  const clearTranslationCache = useCallback(async (): Promise<void> => {
    const response = await sendExtensionMessage<{ ok: boolean }>({
      type: "clear-translation-cache",
    })
    if (!response?.ok) throw new Error("Could not clear the translation cache.")
  }, [])

  const importSettings = useCallback(
    async (imported: ProviderSettings): Promise<ProviderSettings> => {
      if (imported.baseUrl) await requestProviderPermission(imported.baseUrl)
      return enqueueMutation(async () => {
        const current = await getProviderSettings()
        const next: ProviderSettings = {
          ...imported,
          extensionEnabled: hasConfiguredProvider(imported) ? imported.extensionEnabled : false,
          privacyConsent: current.privacyConsent,
        }
        await saveProviderSettings(next)
        await revokeStaleProviderPermissions(next.baseUrl)
        savedRef.current = next
        draftRef.current = next
        if (mountedRef.current) {
          setSaved(next)
          setDraft(next)
        }
        if (current.extensionEnabled !== next.extensionEnabled) {
          await sendExtensionMessage({
            type: "set-extension-enabled",
            enabled: next.extensionEnabled,
          })
        }
        if (current.showTranslations !== next.showTranslations) {
          await sendExtensionMessage({
            type: "set-translation-visibility",
            visible: next.showTranslations,
          })
        }
        return next
      })
    },
    [enqueueMutation],
  )

  useEffect(() => {
    mountedRef.current = true
    void enqueueMutation(async () => {
      const settings = await getProviderSettings()
      if (!mountedRef.current) return
      savedRef.current = settings
      draftRef.current = settings
      setSaved(settings)
      setDraft(settings)
      setLoaded(true)
    }).catch(() => {
      if (!mountedRef.current) return
      setLoaded(true)
    })
    return () => {
      mountedRef.current = false
    }
  }, [enqueueMutation])

  return {
    draft,
    saved,
    loaded,
    configured,
    savedConfigured,
    updateDraft,
    resetDraft,
    save,
    testProvider,
    setExtensionEnabled,
    setShowTranslations,
    setAutoTranslate,
    acceptPrivacyConsent,
    clearTranslationCache,
    importSettings,
  }
}
