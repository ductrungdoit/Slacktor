import { vi } from "vitest"

import type { useProviderSettings } from "../../src/popup/hooks/useProviderSettings"
import type { PublicSettings } from "../../src/shared/messages"
import { DEFAULT_PROVIDER_SETTINGS, type ProviderSettings } from "../../src/shared/settings"
import type { RawSlackMessage } from "../../src/shared/types"

export function makeMessage(overrides: Partial<RawSlackMessage> = {}): RawSlackMessage {
  return {
    workspaceId: "T1",
    conversationId: "C1",
    messageId: "1700000000.000100",
    timestamp: "1700000000.000100",
    messageKind: "channel",
    author: { status: "resolved", memberId: "U1", displayName: "Alice" },
    sourceText: "Hello team",
    isBot: false,
    isSystemMessage: false,
    isDirectMessage: false,
    ...overrides,
  }
}

export function makeProviderSettings(overrides: Partial<ProviderSettings> = {}): ProviderSettings {
  return {
    ...DEFAULT_PROVIDER_SETTINGS,
    extensionEnabled: true,
    privacyConsent: true,
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test-1234",
    model: "gpt-4o-mini",
    targetLanguage: "Vietnamese",
    ...overrides,
  }
}

export function makePublicSettings(overrides: Partial<PublicSettings> = {}): PublicSettings {
  return {
    extensionEnabled: true,
    targetLanguage: "Vietnamese",
    configured: true,
    autoTranslate: true,
    showTranslations: true,
    privacyConsent: true,
    ...overrides,
  }
}

export function makeProviderHookMock(
  overrides: Partial<ReturnType<typeof useProviderSettings>> = {},
): ReturnType<typeof useProviderSettings> {
  const settings = makeProviderSettings()
  return {
    draft: settings,
    saved: settings,
    loaded: true,
    configured: true,
    savedConfigured: true,
    savedTargetLanguage: settings.targetLanguage,
    updateDraft: vi.fn(),
    resetDraft: vi.fn(),
    save: vi.fn(async (values) => ({ ...settings, ...values })),
    testProvider: vi.fn(async () => undefined),
    setExtensionEnabled: vi.fn(async () => undefined),
    setShowTranslations: vi.fn(async () => undefined),
    setAutoTranslate: vi.fn(async () => undefined),
    acceptPrivacyConsent: vi.fn(async () => undefined),
    clearTranslationCache: vi.fn(async () => undefined),
    importSettings: vi.fn(async (imported) => imported),
    ...overrides,
  }
}

export async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve()
  }
}
