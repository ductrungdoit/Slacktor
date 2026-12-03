import { useCallback, useEffect, useState } from "react"

import {
  DEFAULT_PROVIDER_SETTINGS,
  getProviderSettings,
  type ProviderSettings,
  saveProviderSettings,
} from "../../shared/settings"
import { sendExtensionMessage } from "../lib/messaging"
import { requestProviderPermission, revokeStaleProviderPermissions } from "../lib/permissions"

function hasProviderConnection(settings: ProviderSettings): boolean {
  return Boolean(settings.baseUrl.trim() && settings.model.trim() && settings.apiKey.trim())
}

export function useProviderSettings() {
  const [draft, setDraft] = useState<ProviderSettings>(DEFAULT_PROVIDER_SETTINGS)
  const [saved, setSaved] = useState<ProviderSettings>(DEFAULT_PROVIDER_SETTINGS)
  const [loaded, setLoaded] = useState(false)

  const configured = hasProviderConnection(draft)
  const savedConfigured = hasProviderConnection(saved)
  const savedTargetLanguage = saved.targetLanguage

  const updateDraft = useCallback((patch: Partial<ProviderSettings>) => {
    setDraft((current) => ({ ...current, ...patch }))
  }, [])

  const resetDraft = useCallback(() => {
    setDraft(saved)
  }, [saved])

  /** Saves the provider draft: endpoint, model, API key, target language and
   * custom prompt. Requests the AI endpoint host permission first. */
  const save = useCallback(
    async (overrides?: Partial<ProviderSettings>): Promise<ProviderSettings> => {
      const source = { ...draft, ...overrides }
      const prevEnabled = saved.extensionEnabled
      const next: ProviderSettings = {
        ...source,
        extensionEnabled: savedConfigured ? source.extensionEnabled : true,
        baseUrl: source.baseUrl.trim(),
        apiKey: source.apiKey.trim(),
        model: source.model.trim(),
        targetLanguage: source.targetLanguage.trim(),
        customPrompt: source.customPrompt.trim(),
      }
      if (!next.baseUrl || !next.apiKey || !next.model || !next.targetLanguage) {
        throw new Error("Enter endpoint, model, API key, and target language first.")
      }
      await requestProviderPermission(next.baseUrl)
      await saveProviderSettings(next)
      if (saved.baseUrl !== next.baseUrl) {
        await revokeStaleProviderPermissions(next.baseUrl)
      }
      setSaved(next)
      setDraft(next)
      if (prevEnabled !== next.extensionEnabled) {
        await sendExtensionMessage({
          type: "set-extension-enabled",
          enabled: next.extensionEnabled,
        })
      }
      return next
    },
    [draft, saved.baseUrl, saved.extensionEnabled, savedConfigured],
  )

  const testProvider = useCallback(
    async (overrides?: Partial<ProviderSettings>): Promise<void> => {
      const source = { ...draft, ...overrides }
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
      await requestProviderPermission(next.baseUrl)
      const response = await sendExtensionMessage<{ ok: boolean; error?: string }>({
        type: "test-provider",
        settings: next,
      })
      if (!response?.ok) throw new Error(response?.error ?? "Provider test failed.")
    },
    [draft],
  )

  /** Persists immediately and notifies the background so open Slack tabs react
   * without waiting for the "Save configuration" submit. */
  const setExtensionEnabled = useCallback(async (enabled: boolean): Promise<void> => {
    const current = await getProviderSettings()
    const next = { ...current, extensionEnabled: enabled }
    await saveProviderSettings(next)
    setSaved(next)
    setDraft((draftState) => ({ ...draftState, extensionEnabled: enabled }))
    await sendExtensionMessage({ type: "set-extension-enabled", enabled })
  }, [])

  const setShowTranslations = useCallback(async (visible: boolean): Promise<void> => {
    const current = await getProviderSettings()
    const next = { ...current, showTranslations: visible }
    await saveProviderSettings(next)
    setSaved(next)
    setDraft((draftState) => ({ ...draftState, showTranslations: visible }))
    await sendExtensionMessage({ type: "set-translation-visibility", visible })
  }, [])

  /** Persists immediately. The background watches storage and tells open Slack
   * tabs to reload their public settings. */
  const setAutoTranslate = useCallback(async (enabled: boolean): Promise<void> => {
    const current = await getProviderSettings()
    const next = { ...current, autoTranslate: enabled }
    await saveProviderSettings(next)
    setSaved(next)
    setDraft((draftState) => ({ ...draftState, autoTranslate: enabled }))
  }, [])

  const acceptPrivacyConsent = useCallback(async (): Promise<void> => {
    const current = await getProviderSettings()
    const next = { ...current, privacyConsent: true }
    await saveProviderSettings(next)
    setSaved(next)
    setDraft((draftState) => ({ ...draftState, privacyConsent: true }))
  }, [])

  const clearTranslationCache = useCallback(async (): Promise<void> => {
    const response = await sendExtensionMessage<{ ok: boolean }>({
      type: "clear-translation-cache",
    })
    if (!response?.ok) throw new Error("Could not clear the translation cache.")
  }, [])

  const importSettings = useCallback(
    async (imported: ProviderSettings): Promise<ProviderSettings> => {
      if (imported.baseUrl) await requestProviderPermission(imported.baseUrl)
      const current = await getProviderSettings()
      const next: ProviderSettings = {
        ...imported,
        extensionEnabled: hasProviderConnection(imported) ? imported.extensionEnabled : false,
        privacyConsent: current.privacyConsent,
      }
      await saveProviderSettings(next)
      await revokeStaleProviderPermissions(next.baseUrl)
      setSaved(next)
      setDraft(next)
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
    },
    [],
  )

  useEffect(() => {
    void getProviderSettings().then((settings) => {
      setSaved(settings)
      setDraft(settings)
      setLoaded(true)
    })
  }, [])

  return {
    draft,
    saved,
    loaded,
    configured,
    savedConfigured,
    savedTargetLanguage,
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
