import type { ProviderSettings } from "../../shared/settings"

export const PROVIDER_DRAFT_KEY = "provider-settings-draft"

export type ProviderDraftValues = {
  baseUrl: string
  model: string
  apiKey: string
  targetLanguage: string
  customPrompt: string
}

export const PROVIDER_DRAFT_FIELDS = [
  "baseUrl",
  "model",
  "apiKey",
  "targetLanguage",
  "customPrompt",
] as const

export function toProviderDraftValues(settings: ProviderSettings): ProviderDraftValues {
  return {
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiKey: settings.apiKey,
    targetLanguage: settings.targetLanguage,
    customPrompt: settings.customPrompt ?? "",
  }
}

export function sameProviderDraftValues(a: ProviderDraftValues, b: ProviderDraftValues): boolean {
  return PROVIDER_DRAFT_FIELDS.every((field) => a[field] === b[field])
}

function getSessionArea(): chrome.storage.StorageArea | undefined {
  try {
    return chrome.storage?.session
  } catch {
    return undefined
  }
}

let draftWriteQueue: Promise<void> = Promise.resolve()

function enqueueDraftWrite(operation: () => Promise<void>): Promise<void> {
  const next = draftWriteQueue.then(operation)
  draftWriteQueue = next.catch(() => undefined)
  return draftWriteQueue
}

export async function loadProviderDraft(): Promise<ProviderDraftValues | undefined> {
  const session = getSessionArea()
  if (!session) return undefined
  try {
    const stored = await session.get(PROVIDER_DRAFT_KEY)
    const raw = stored[PROVIDER_DRAFT_KEY]
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
    const record = raw as Record<string, unknown>
    for (const field of PROVIDER_DRAFT_FIELDS) {
      if (typeof record[field] !== "string") return undefined
    }
    return {
      baseUrl: record.baseUrl as string,
      model: record.model as string,
      apiKey: record.apiKey as string,
      targetLanguage: record.targetLanguage as string,
      customPrompt: record.customPrompt as string,
    }
  } catch {
    return undefined
  }
}

export function saveProviderDraft(values: ProviderDraftValues): Promise<void> {
  const draft: ProviderDraftValues = {
    baseUrl: values.baseUrl,
    model: values.model,
    apiKey: values.apiKey,
    targetLanguage: values.targetLanguage,
    customPrompt: values.customPrompt,
  }
  return enqueueDraftWrite(async () => {
    const session = getSessionArea()
    if (!session) return
    try {
      await session.set({ [PROVIDER_DRAFT_KEY]: draft })
    } catch {
      // Draft persistence is best-effort and never falls back to disk storage.
    }
  })
}

export function clearProviderDraft(): Promise<void> {
  return enqueueDraftWrite(async () => {
    const session = getSessionArea()
    if (!session) return
    try {
      await session.remove(PROVIDER_DRAFT_KEY)
    } catch {
      // Ignore session storage errors during cleanup.
    }
  })
}
