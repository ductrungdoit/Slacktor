import { getChromeMock } from "@test/chrome-mock"
import { describe, expect, it } from "vitest"

import {
  clearProviderDraft,
  loadProviderDraft,
  PROVIDER_DRAFT_KEY,
  sameProviderDraftValues,
  saveProviderDraft,
  toProviderDraftValues,
} from "@/lib/provider-draft"

import { makeProviderSettings } from "../../common/fixtures"

describe("popup/lib/provider-draft", () => {
  it("maps ProviderSettings and compares draft values exactly without trimming", () => {
    const settings = makeProviderSettings({ customPrompt: undefined as unknown as string })
    const mapped = toProviderDraftValues(settings)
    expect(mapped).toEqual({
      baseUrl: settings.baseUrl,
      model: settings.model,
      apiKey: settings.apiKey,
      targetLanguage: settings.targetLanguage,
      customPrompt: "",
    })

    expect(sameProviderDraftValues(mapped, { ...mapped })).toBe(true)
    expect(sameProviderDraftValues(mapped, { ...mapped, model: `${mapped.model} ` })).toBe(false)
    expect(sameProviderDraftValues(mapped, { ...mapped, customPrompt: "note" })).toBe(false)
  })

  it("persists drafts in chrome.storage.session only and ignores malformed or missing values", async () => {
    const chromeMock = getChromeMock()
    const draft = toProviderDraftValues(makeProviderSettings({ model: "draft-model" }))

    expect(await loadProviderDraft()).toBeUndefined()

    await saveProviderDraft(draft)
    expect(chromeMock.storage.session.__getData()[PROVIDER_DRAFT_KEY]).toEqual(draft)
    expect(chromeMock.storage.local.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined()
    expect(await loadProviderDraft()).toEqual(draft)

    chromeMock.storage.session.__seed({ [PROVIDER_DRAFT_KEY]: { model: 1 } })
    expect(await loadProviderDraft()).toBeUndefined()

    chromeMock.storage.session.__seed({ [PROVIDER_DRAFT_KEY]: ["not-an-object"] })
    expect(await loadProviderDraft()).toBeUndefined()

    await saveProviderDraft(draft)
    await clearProviderDraft()
    expect(chromeMock.storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined()
    expect(await loadProviderDraft()).toBeUndefined()
  })

  it("no-ops safely when chrome.storage.session is unavailable", async () => {
    const chromeMock = getChromeMock()
    const originalSession = chromeMock.storage.session
    const draft = toProviderDraftValues(makeProviderSettings({ model: "draft-model" }))

    try {
      delete (chromeMock.storage as { session?: unknown }).session
      await expect(loadProviderDraft()).resolves.toBeUndefined()
      await expect(saveProviderDraft(draft)).resolves.toBeUndefined()
      await expect(clearProviderDraft()).resolves.toBeUndefined()
    } finally {
      chromeMock.storage.session = originalSession
    }
  })

  it("serializes save and clear operations so an earlier slow save cannot overwrite a later clear", async () => {
    const chromeMock = getChromeMock()
    const draft = toProviderDraftValues(makeProviderSettings({ apiKey: "sk-race-secret" }))
    const origSet = chromeMock.storage.session.set.getMockImplementation()
    let releaseSet!: () => void
    chromeMock.storage.session.set.mockImplementationOnce(
      async (items: Record<string, unknown>) => {
        await new Promise<void>((resolve) => {
          releaseSet = resolve
        })
        return origSet ? origSet(items) : undefined
      },
    )

    const savePromise = saveProviderDraft(draft)
    const clearPromise = clearProviderDraft()
    await Promise.resolve()
    releaseSet()
    await Promise.all([savePromise, clearPromise])

    expect(chromeMock.storage.session.__getData()[PROVIDER_DRAFT_KEY]).toBeUndefined()
  })
})
