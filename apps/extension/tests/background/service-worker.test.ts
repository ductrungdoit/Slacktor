import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { RawSlackMessage } from "../../src/shared/types"
import { flushMicrotasks, makeMessage, makeProviderSettings } from "../common/fixtures"

const translateMessageMock = vi.fn()
const clearRecentTranslationsMock = vi.fn()
const quickTranslateMock = vi.fn()
const testProviderMock = vi.fn()
const composerTranslateMock = vi.fn()
const abortAllSummaryRefreshesMock = vi.fn()
const buildThreadContextPlanMock = vi.fn()
const saveContextMessageMock = vi.fn()
const clearContextStoreMock = vi.fn()
const clearThreadSummariesMock = vi.fn()
const checkAndMigrateMock = vi.fn()
const clearTranslationCacheMock = vi.fn()
const ensureCacheMigratedMock = vi.fn()
const getCachedTranslationMock = vi.fn()
const appendQuickHistoryMock = vi.fn()
const getDailyUsageStatsMock = vi.fn()
const getLogsMock = vi.fn()
const clearLogsMock = vi.fn()
const writeLogMock = vi.fn()

vi.mock("../../src/background/translation-service", () => ({
  translateMessage: (...args: unknown[]) => translateMessageMock(...args),
  clearRecentTranslations: (...args: unknown[]) => clearRecentTranslationsMock(...args),
}))

vi.mock("../../src/background/quick-translation-service", () => ({
  quickTranslate: (...args: unknown[]) => quickTranslateMock(...args),
  testProvider: (...args: unknown[]) => testProviderMock(...args),
}))

vi.mock("../../src/background/composer-translation-service", () => ({
  composerTranslate: (...args: unknown[]) => composerTranslateMock(...args),
}))

vi.mock("../../src/background/context-store", () => ({
  abortAllSummaryRefreshes: (...args: unknown[]) => abortAllSummaryRefreshesMock(...args),
  buildThreadContextPlan: (...args: unknown[]) => buildThreadContextPlanMock(...args),
  saveContextMessage: (...args: unknown[]) => saveContextMessageMock(...args),
  clearContextStore: (...args: unknown[]) => clearContextStoreMock(...args),
  clearThreadSummaries: (...args: unknown[]) => clearThreadSummariesMock(...args),
}))

vi.mock("../../src/background/translation-cache", () => ({
  checkAndMigrateTranslationCache: (...args: unknown[]) => checkAndMigrateMock(...args),
  clearTranslationCache: (...args: unknown[]) => clearTranslationCacheMock(...args),
  ensureCacheMigrated: (...args: unknown[]) => ensureCacheMigratedMock(...args),
  getCachedTranslation: (...args: unknown[]) => getCachedTranslationMock(...args),
}))

vi.mock("../../src/background/quick-history-store", () => ({
  appendQuickHistory: (...args: unknown[]) => appendQuickHistoryMock(...args),
}))

vi.mock("../../src/background/usage-stats", () => ({
  getDailyUsageStats: (...args: unknown[]) => getDailyUsageStatsMock(...args),
}))

vi.mock("../../src/background/summary-service", () => ({
  summarizeThread: vi.fn(),
}))

vi.mock("../../src/background/log-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/background/log-store")>()
  return {
    ...actual,
    getLogs: (...args: unknown[]) => getLogsMock(...args),
    clearLogs: (...args: unknown[]) => clearLogsMock(...args),
    writeLog: (...args: unknown[]) => writeLogMock(...args),
  }
})

const sampleMessage = makeMessage({ sourceText: "Hello" })
const extensionPageSender: Partial<chrome.runtime.MessageSender> = {
  id: "test-extension-id",
  url: "chrome-extension://test-extension-id/src/popup/popup.html",
}
const slackTabSender: Partial<chrome.runtime.MessageSender> = {
  id: "test-extension-id",
  url: "https://app.slack.com/client/T1/C1",
  frameId: 0,
  tab: { id: 5, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
}
const slackTab7Sender: Partial<chrome.runtime.MessageSender> = {
  id: "test-extension-id",
  url: "https://app.slack.com/client/T1/C1",
  frameId: 0,
  tab: { id: 7, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
}

describe("background/service-worker", () => {
  beforeEach(() => {
    vi.resetModules()
    getChromeMock().runtime.__setDefaultSender(extensionPageSender)
    translateMessageMock.mockReset()
    clearRecentTranslationsMock.mockReset()
    quickTranslateMock.mockReset()
    testProviderMock.mockReset()
    composerTranslateMock.mockReset()
    buildThreadContextPlanMock.mockReset().mockResolvedValue({ recentMessages: [] })
    saveContextMessageMock.mockReset().mockResolvedValue(undefined)
    clearContextStoreMock.mockReset().mockResolvedValue(undefined)
    clearThreadSummariesMock.mockReset().mockResolvedValue(undefined)
    checkAndMigrateMock.mockReset().mockResolvedValue({
      cacheCleared: false,
      contextCleared: false,
      summariesCleared: false,
      isVersionUpgrade: false,
    })
    clearTranslationCacheMock.mockReset().mockResolvedValue(undefined)
    ensureCacheMigratedMock.mockReset().mockResolvedValue(undefined)
    getCachedTranslationMock.mockReset().mockResolvedValue(undefined)
    appendQuickHistoryMock.mockReset().mockResolvedValue(undefined)
    getDailyUsageStatsMock.mockReset().mockResolvedValue({
      date: "2026-11-28",
      translatedMessages: 7,
      llmRequests: 3,
    })
    getLogsMock.mockReset().mockResolvedValue([])
    clearLogsMock.mockReset().mockResolvedValue(undefined)
    writeLogMock.mockReset().mockResolvedValue(undefined)
  })

  it("initializes storage access level, runs startup migration, and handles public settings & status", async () => {
    checkAndMigrateMock.mockResolvedValueOnce({
      cacheCleared: true,
      contextCleared: false,
      summariesCleared: false,
      isVersionUpgrade: true,
    })
    const chromeMock = getChromeMock()
    chromeMock.tabs.query.mockResolvedValue([
      { id: 10, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
    ])
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    expect(chromeMock.storage.local.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    })
    expect(writeLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Extension stores reset for version milestone" }),
    )
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(10, {
      type: "retranslate-visible",
      force: true,
    })

    const publicSettings = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-public-settings",
    })
    expect(publicSettings).toEqual({
      extensionEnabled: true,
      targetLanguage: "Vietnamese",
      configured: true,
      autoTranslate: true,
      showTranslations: true,
      privacyConsent: true,
    })

    const status = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-provider-runtime-status",
    })
    expect(status).toEqual({ state: "ready", message: "Provider configured" })
  })

  it("handles translate, cancel-translation, api-started notifications, and error status updates", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    translateMessageMock.mockImplementationOnce(
      async (
        _msg: RawSlackMessage,
        _ctx: unknown,
        _force: unknown,
        _signal: AbortSignal,
        onRetry: (retrying: boolean) => void,
        _urgent: unknown,
        _priority: unknown,
        onApiStart: () => void,
      ) => {
        onApiStart()
        onRetry(true)
        onRetry(false)
        return "Xin chào"
      },
    )

    const okResponse = await chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage, requestId: "req-1" },
      slackTabSender,
    )
    expect(okResponse).toEqual({ ok: true, translation: "Xin chào" })
    await flushMicrotasks()
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(5, {
      type: "translation-api-started",
      requestIds: ["req-1"],
    })

    // Cancellation path
    translateMessageMock.mockImplementationOnce(
      (_msg: RawSlackMessage, _ctx: unknown, _force: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )
    const pendingPromise = chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage, requestId: "req-cancel" },
      slackTabSender,
    )
    await flushMicrotasks()
    await chromeMock.runtime.onMessage.__dispatch(
      {
        type: "cancel-translation",
        requestId: "req-cancel",
      },
      slackTabSender,
    )
    expect(await pendingPromise).toMatchObject({ ok: false, cancelled: true })

    // Non-abort error sets runtime status to error and redacts secrets (including Bearer and sk-)
    translateMessageMock.mockRejectedValueOnce(new Error("Failed with sk-secret12345678"))
    const errRes = await chromeMock.runtime.onMessage.__dispatch(
      {
        type: "translate",
        message: sampleMessage,
        requestId: "req-err",
      },
      slackTabSender,
    )
    expect(errRes).toEqual({
      ok: false,
      error: "Failed with [REDACTED]",
      cancelled: false,
    })
    const statusAfterErr = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-provider-runtime-status",
    })
    expect(statusAfterErr).toEqual({
      state: "error",
      message: "Failed with [REDACTED]",
    })

    // Unconfigured LocalGuardError resets internal state; status query re-reads configured settings as ready
    const { LocalGuardError } = await import("../../src/background/errors")
    translateMessageMock.mockRejectedValueOnce(
      new LocalGuardError("Missing config", "unconfigured"),
    )
    await chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage },
      slackTabSender,
    )
    const statusAfterGuard = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-provider-runtime-status",
    })
    expect(statusAfterGuard).toEqual({ state: "ready", message: "Provider configured" })
  })

  it("handles observe-message, get-thread-context, quick-translate, composer-translate, test-provider, and logs", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    getCachedTranslationMock.mockResolvedValueOnce("Đã dịch")
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "observe-message", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toEqual({ ok: true, cachedTranslation: "Đã dịch" })
    expect(saveContextMessageMock).toHaveBeenCalledWith(sampleMessage, {
      translation: "Đã dịch",
      targetLanguage: "Vietnamese",
    })

    buildThreadContextPlanMock.mockResolvedValueOnce({
      scopeType: "channel",
      recentMessages: [{ messageId: "1", timestamp: "1", sourceText: "Hi" }],
    })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        {
          type: "get-thread-context",
          message: sampleMessage,
        },
        slackTabSender,
      ),
    ).resolves.toMatchObject({ scopeType: "channel" })
    expect(buildThreadContextPlanMock).toHaveBeenCalledWith(
      sampleMessage,
      expect.any(Function),
      "Vietnamese",
    )

    quickTranslateMock.mockResolvedValueOnce({
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "quick-translate",
        text: "  Hello  ",
        targetLanguage: "Japanese",
        backTranslationLanguage: "Vietnamese",
      }),
    ).resolves.toEqual({
      ok: true,
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })
    expect(quickTranslateMock).toHaveBeenCalledWith("Hello", "Japanese", "Vietnamese")
    expect(appendQuickHistoryMock).toHaveBeenCalled()

    composerTranslateMock.mockResolvedValueOnce({
      translation: "Hi",
      backTranslation: "Chào",
      targetLanguage: "English",
      backTranslationLanguage: "Vietnamese",
      historySaved: true,
    })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        {
          type: "composer-translate",
          requestId: "comp-1",
          text: "Chào",
        },
        slackTabSender,
      ),
    ).resolves.toMatchObject({ ok: true, historySaved: true })
    expect(composerTranslateMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "composer-translate", requestId: "comp-1", text: "Chào" }),
      expect.any(AbortSignal),
    )

    testProviderMock.mockRejectedValueOnce(new Error("Invalid sk-worker-secret-1234"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "test-provider",
        settings: makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
      }),
    ).resolves.toEqual({ ok: false, error: "Invalid [REDACTED]" })

    getLogsMock.mockResolvedValueOnce([{ id: "l1" }])
    await expect(chromeMock.runtime.onMessage.__dispatch({ type: "get-logs" })).resolves.toEqual([
      { id: "l1" },
    ])
    await expect(chromeMock.runtime.onMessage.__dispatch({ type: "clear-logs" })).resolves.toEqual({
      ok: true,
    })
    expect(clearLogsMock).toHaveBeenCalled()
  })

  it("manages stats, badge formatting, tab forwarding, storage change broadcasts, and tab removal", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })
    chromeMock.tabs.query.mockResolvedValue([
      { id: 7, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
    ])

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    await chromeMock.runtime.onMessage.__dispatch(
      { type: "update-slack-translation-stats", waiting: 80, active: 25 },
      slackTab7Sender,
    )
    await flushMicrotasks()
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: "99+" })

    const stats = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-slack-translation-stats",
      tabId: 7,
    })
    expect(stats).toEqual({
      waiting: 80,
      active: 25,
      retrying: 0,
      translatedToday: 7,
      requestsToday: 3,
    })

    chromeMock.tabs.sendMessage.mockResolvedValueOnce({ ok: true, queued: 3 })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "retranslate-visible-from-popup" }),
    ).resolves.toEqual({ ok: true, queued: 3 })
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: "retranslate-visible",
      force: true,
    })

    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "terminate-slack-translations" }),
    ).resolves.toEqual({ ok: true })
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: "terminate-slack-translations",
    })

    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "set-translation-visibility",
        visible: false,
      }),
    ).resolves.toEqual({ ok: true })
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: "set-translation-visibility",
      visible: false,
    })

    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "set-extension-enabled", enabled: false }),
    ).resolves.toEqual({ ok: true })
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: "set-extension-enabled",
      enabled: false,
    })
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: "−" })

    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "clear-translation-cache" }),
    ).resolves.toEqual({ ok: true })
    expect(clearTranslationCacheMock).toHaveBeenCalled()
    expect(clearRecentTranslationsMock).toHaveBeenCalled()

    // Storage targetLanguage change triggers retranslate-visible broadcast
    chromeMock.tabs.sendMessage.mockClear()
    chromeMock.storage.onChanged.__dispatch(
      {
        "provider-settings": {
          oldValue: makeProviderSettings({
            apiKey: "sk-worker-secret-1234",
            targetLanguage: "Vietnamese",
          }),
          newValue: makeProviderSettings({
            apiKey: "sk-worker-secret-1234",
            targetLanguage: "Japanese",
          }),
        },
      },
      "local",
    )
    await flushMicrotasks()
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: "retranslate-visible",
      force: true,
    })

    // Tab removal clears stats and updates badge
    chromeMock.tabs.onRemoved.__dispatch(7)
    await flushMicrotasks()
    const statsAfterRemove = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-slack-translation-stats",
      tabId: 7,
    })
    expect(statsAfterRemove).toMatchObject({ waiting: 0, active: 0 })
  })

  it("enforces privacy/enabled guards, aborts on storage disable, tracks retrying stats without stale re-insertion, and isolates unsaved test-provider", async () => {
    const chromeMock = getChromeMock()
    const disabledSettings = makeProviderSettings({
      extensionEnabled: false,
      privacyConsent: true,
      apiKey: "custom-non-sk-secret",
    })
    chromeMock.storage.local.__seed({ "provider-settings": disabledSettings })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    // Disabled extension blocks translate, observe-message, get-thread-context, and quick-translate
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "translate", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toMatchObject({ ok: false, cancelled: true, error: "Slacktor is disabled." })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "observe-message", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toEqual({ ok: true })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "get-thread-context", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toEqual({ recentMessages: [] })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "quick-translate",
        text: "Hello",
        targetLanguage: "Japanese",
      }),
    ).resolves.toEqual({ ok: false, error: "Slacktor is disabled." })

    // No privacy consent blocks handlers too
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({
        extensionEnabled: true,
        privacyConsent: false,
        apiKey: "custom-non-sk-secret",
      }),
    })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "translate", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toMatchObject({
      ok: false,
      cancelled: false,
      error: "Accept the privacy notice in the Slacktor popup first.",
    })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "quick-translate",
        text: "Hello",
        targetLanguage: "Japanese",
      }),
    ).resolves.toEqual({
      ok: false,
      error: "Accept the privacy notice in the Slacktor popup first.",
    })

    // Enabled + consented: verify retrying stats, redaction of non-sk key, and abort on tab removal without stale stats
    const activeSettings = makeProviderSettings({
      extensionEnabled: true,
      privacyConsent: true,
      apiKey: "custom-non-sk-secret",
    })
    chromeMock.storage.local.__seed({ "provider-settings": activeSettings })

    let triggerRetry: ((retrying: boolean) => void) | undefined
    translateMessageMock.mockImplementationOnce(
      (
        _msg: RawSlackMessage,
        _ctx: unknown,
        _force: unknown,
        signal: AbortSignal,
        onRetry: (retrying: boolean) => void,
      ) =>
        new Promise((_resolve, reject) => {
          triggerRetry = onRetry
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )

    const inFlight = chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage, requestId: "retry-1" },
      slackTab7Sender,
    )
    await flushMicrotasks()
    triggerRetry?.(true)
    const retryingStats = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-slack-translation-stats",
      tabId: 7,
    })
    expect(retryingStats).toMatchObject({ retrying: 1 })

    // Removing the tab clears stats; late onRetry(false) must NOT re-insert a stale stats entry
    chromeMock.tabs.onRemoved.__dispatch(7)
    await flushMicrotasks()
    triggerRetry?.(false)
    await expect(inFlight).resolves.toMatchObject({ ok: false, cancelled: true })
    const afterRemoveStats = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-slack-translation-stats",
      tabId: 7,
    })
    expect(afterRemoveStats).toMatchObject({ waiting: 0, active: 0, retrying: 0 })

    // Non-sk API key and Bearer token are redacted in translate error
    translateMessageMock.mockRejectedValueOnce(
      new Error("Rejected custom-non-sk-secret and Bearer tok_xyz"),
    )
    const redactedErr = await chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage },
      slackTabSender,
    )
    expect(redactedErr).toEqual({
      ok: false,
      error: "Rejected [REDACTED] and Bearer [REDACTED]",
      cancelled: false,
    })

    // storage.onChanged disabling extension aborts active translation requests
    translateMessageMock.mockImplementationOnce(
      (_msg: RawSlackMessage, _ctx: unknown, _force: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )
    const abortedByStorage = chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage, requestId: "req-storage-abort" },
      slackTabSender,
    )
    await flushMicrotasks()
    chromeMock.storage.onChanged.__dispatch(
      {
        "provider-settings": {
          oldValue: activeSettings,
          newValue: { ...activeSettings, extensionEnabled: false },
        },
      },
      "local",
    )
    await expect(abortedByStorage).resolves.toMatchObject({ ok: false, cancelled: true })

    // test-provider with unsaved settings leaves providerRuntimeStatus unchanged
    const statusBeforeUnsavedTest = await chromeMock.runtime.onMessage.__dispatch({
      type: "get-provider-runtime-status",
    })
    testProviderMock.mockRejectedValueOnce(new Error("Unsaved endpoint error"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "test-provider",
        settings: makeProviderSettings({
          baseUrl: "https://other.example.com/v1",
          apiKey: "sk-unsaved-1234",
          model: "other-model",
        }),
      }),
    ).resolves.toEqual({ ok: false, error: "Unsaved endpoint error" })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "get-provider-runtime-status" }),
    ).resolves.toEqual(statusBeforeUnsavedTest)

    testProviderMock.mockResolvedValueOnce(undefined)
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "test-provider",
        settings: makeProviderSettings({
          baseUrl: "https://other.example.com/v1",
          apiKey: "sk-unsaved-1234",
          model: "other-model",
        }),
      }),
    ).resolves.toEqual({ ok: true })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "get-provider-runtime-status" }),
    ).resolves.toEqual(statusBeforeUnsavedTest)
  })

  it("enforces sender boundaries, validates test-provider URL, returns terminate errors, and clears context data", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })
    chromeMock.tabs.query.mockResolvedValue([])

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    // SEC-02: popup/admin handlers reject messages coming from a tab (even a Slack tab)
    for (const adminMsg of [
      { type: "get-logs" },
      { type: "clear-logs" },
      { type: "clear-translation-cache" },
      { type: "clear-context-data" },
      { type: "set-extension-enabled", enabled: false },
      { type: "set-translation-visibility", visible: false },
      { type: "retranslate-visible-from-popup" },
      { type: "terminate-slack-translations" },
      { type: "quick-translate", text: "Hi", targetLanguage: "Japanese" },
      { type: "test-provider", settings: makeProviderSettings() },
    ]) {
      await expect(
        chromeMock.runtime.onMessage.__dispatch(adminMsg, slackTabSender),
      ).resolves.toEqual({ ok: false, error: "Unauthorized sender." })
    }

    // SEC-02: content-script handlers reject messages without a Slack tab sender
    const nonSlackTab = { tab: { id: 9, url: "https://evil.example.com/" } as chrome.tabs.Tab }
    for (const contentMsg of [
      { type: "translate", message: sampleMessage },
      { type: "observe-message", message: sampleMessage },
      { type: "get-thread-context", message: sampleMessage },
      { type: "composer-translate", requestId: "c1", text: "Hi" },
      { type: "cancel-translation", requestId: "c1" },
      { type: "update-slack-translation-stats", waiting: 1, active: 0 },
    ]) {
      await expect(chromeMock.runtime.onMessage.__dispatch(contentMsg, {})).resolves.toEqual({
        ok: false,
        error: "Unauthorized sender.",
      })
      await expect(
        chromeMock.runtime.onMessage.__dispatch(contentMsg, nonSlackTab),
      ).resolves.toEqual({ ok: false, error: "Unauthorized sender." })
    }

    // SEC-01: test-provider rejects invalid baseUrl before calling testProvider
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "test-provider",
        settings: makeProviderSettings({ baseUrl: "http://api.example.com/v1" }),
      }),
    ).resolves.toEqual({
      ok: false,
      error: "Use an HTTPS endpoint, or HTTP on localhost only.",
    })
    expect(testProviderMock).not.toHaveBeenCalled()

    // CODE-07: terminate-slack-translations surfaces error when no active Slack tab exists
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "terminate-slack-translations" }),
    ).resolves.toEqual({ ok: false, error: "No active Slack tab." })

    // SEC-07: clear-context-data clears both context store and thread summaries
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "clear-context-data" }),
    ).resolves.toEqual({ ok: true })
    expect(clearContextStoreMock).toHaveBeenCalledTimes(1)
    expect(clearThreadSummariesMock).toHaveBeenCalledTimes(1)
  })

  it("fails closed on cross-extension, missing-url, and subframe senders (SEC-R1-02)", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    const evilExtSender = {
      id: "evil-extension-id",
      url: "chrome-extension://evil-extension-id/popup.html",
    }
    const missingUrlSender = { id: "test-extension-id" }
    const undefinedIdSender = { url: "chrome-extension://test-extension-id/src/popup/popup.html" }
    const subframeSlackSender = {
      id: "test-extension-id",
      url: "https://app.slack.com/client/T1/C1",
      frameId: 1,
      tab: { id: 5, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
    }
    const evilIframeSender = {
      id: "test-extension-id",
      url: "https://evil.example/embed",
      frameId: 0,
      tab: { id: 5, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
    }

    for (const sender of [evilExtSender, missingUrlSender, undefinedIdSender]) {
      await expect(
        chromeMock.runtime.onMessage.__dispatch({ type: "get-logs" }, sender),
      ).resolves.toEqual({ ok: false, error: "Unauthorized sender." })
      await expect(
        chromeMock.runtime.onMessage.__dispatch({ type: "get-public-settings" }, sender),
      ).resolves.toEqual({ ok: false, error: "Unauthorized sender." })
    }

    for (const sender of [subframeSlackSender, evilIframeSender]) {
      await expect(
        chromeMock.runtime.onMessage.__dispatch(
          { type: "translate", message: sampleMessage },
          sender,
        ),
      ).resolves.toEqual({ ok: false, error: "Unauthorized sender." })
      await expect(
        chromeMock.runtime.onMessage.__dispatch({ type: "get-public-settings" }, sender),
      ).resolves.toEqual({ ok: false, error: "Unauthorized sender." })
    }
  })

  it("handles async handler rejections without hanging sendResponse and logs safely (TEST-R1-02 & TEST-R1-05)", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({ apiKey: "sk-worker-secret-1234" }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    // 1. Storage rejection in get-public-settings and get-provider-runtime-status
    chromeMock.storage.local.get.mockRejectedValueOnce(new Error("Storage read failed"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "get-public-settings" }, slackTabSender),
    ).resolves.toMatchObject({
      extensionEnabled: false,
      configured: false,
      privacyConsent: false,
    })

    chromeMock.storage.local.get.mockRejectedValueOnce(new Error("Storage read failed"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "get-provider-runtime-status" }),
    ).resolves.toEqual({
      state: "error",
      message: "Could not read provider status",
    })
    expect(writeLogMock).toHaveBeenCalled()

    // 2. get-logs and clear-logs reject -> settle sendResponse without calling writeLog (no recursion)
    writeLogMock.mockClear()
    getLogsMock.mockRejectedValueOnce(new Error("Corrupt logs"))
    await expect(chromeMock.runtime.onMessage.__dispatch({ type: "get-logs" })).resolves.toEqual([])
    expect(writeLogMock).not.toHaveBeenCalled()

    clearLogsMock.mockRejectedValueOnce(new Error("Cannot clear logs"))
    await expect(chromeMock.runtime.onMessage.__dispatch({ type: "clear-logs" })).resolves.toEqual({
      ok: false,
      error: "Cannot clear logs",
    })
    expect(writeLogMock).not.toHaveBeenCalled()

    // 3. get-slack-translation-stats rejection settles with fallback zeros and logs
    getDailyUsageStatsMock.mockRejectedValueOnce(new Error("Stats unavailable"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "get-slack-translation-stats" }),
    ).resolves.toEqual({
      waiting: 0,
      active: 0,
      retrying: 0,
      translatedToday: 0,
      requestsToday: 0,
    })
    expect(writeLogMock).toHaveBeenCalledTimes(1)

    // 4. observe-message & get-thread-context log redacted diagnostics when cache/context reject
    writeLogMock.mockClear()
    getCachedTranslationMock.mockRejectedValueOnce(new Error("Cache DB down sk-worker-secret-1234"))
    saveContextMessageMock.mockRejectedValueOnce(new Error("Context DB down sk-worker-secret-1234"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "observe-message", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toEqual({ ok: true, cachedTranslation: undefined })
    expect(writeLogMock).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(writeLogMock.mock.calls.map((call) => call[0]))).not.toContain(
      "sk-worker-secret-1234",
    )

    writeLogMock.mockClear()
    buildThreadContextPlanMock.mockRejectedValueOnce(
      new Error("Plan query failed sk-worker-secret-1234"),
    )
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "get-thread-context", message: sampleMessage },
        slackTabSender,
      ),
    ).resolves.toEqual({ recentMessages: [] })
    expect(writeLogMock).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(writeLogMock.mock.calls.map((call) => call[0]))).not.toContain(
      "sk-worker-secret-1234",
    )

    // 5. composer-translate error, redaction, and cancel-translation abort
    composerTranslateMock.mockRejectedValueOnce(new Error("Failed with sk-worker-secret-1234"))
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "composer-translate", requestId: "comp-err", text: "Hi" },
        slackTabSender,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "Failed with [REDACTED]",
      cancelled: false,
    })

    composerTranslateMock.mockImplementationOnce(
      (_req: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )
    const pendingComposer = chromeMock.runtime.onMessage.__dispatch(
      { type: "composer-translate", requestId: "comp-cancel", text: "Hi" },
      slackTabSender,
    )
    await flushMicrotasks()
    await chromeMock.runtime.onMessage.__dispatch(
      { type: "cancel-translation", requestId: "comp-cancel" },
      slackTabSender,
    )
    await expect(pendingComposer).resolves.toMatchObject({ ok: false, cancelled: true })

    // 6. privacyConsent revocation via storage.onChanged aborts active translations
    const activeSettings = makeProviderSettings({ apiKey: "sk-worker-secret-1234" })
    translateMessageMock.mockImplementationOnce(
      (_msg: RawSlackMessage, _ctx: unknown, _force: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )
    const pendingConsentAbort = chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage, requestId: "req-consent-abort" },
      slackTabSender,
    )
    await flushMicrotasks()
    chromeMock.storage.onChanged.__dispatch(
      {
        "provider-settings": {
          oldValue: activeSettings,
          newValue: { ...activeSettings, privacyConsent: false },
        },
      },
      "local",
    )
    await expect(pendingConsentAbort).resolves.toEqual({
      ok: false,
      error: "Accept the privacy notice in the Slacktor popup first.",
      cancelled: true,
    })

    // 7. composer-translate awaits ensureCacheMigrated before invoking composerTranslate
    composerTranslateMock.mockClear()
    let resolveMigration!: () => void
    ensureCacheMigratedMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveMigration = resolve
        }),
    )
    composerTranslateMock.mockResolvedValueOnce({
      translation: "Hi",
      backTranslation: "Chào",
      targetLanguage: "English",
      backTranslationLanguage: "Vietnamese",
      historySaved: true,
    })
    const gatedComposer = chromeMock.runtime.onMessage.__dispatch(
      { type: "composer-translate", requestId: "comp-migrated", text: "Chào" },
      slackTabSender,
    )
    await flushMicrotasks()
    expect(ensureCacheMigratedMock).toHaveBeenCalled()
    expect(composerTranslateMock).not.toHaveBeenCalled()
    resolveMigration()
    await expect(gatedComposer).resolves.toMatchObject({ ok: true, translation: "Hi" })
    expect(composerTranslateMock).toHaveBeenCalledTimes(1)
  })

  it("isolates cancel-translation by tab, locks session storage access, trims credentials, and clamps stats", async () => {
    const chromeMock = getChromeMock()
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({
        baseUrl: "   ",
        apiKey: "   ",
        model: "   ",
      }),
    })

    await import("../../src/background/service-worker")
    await flushMicrotasks()

    // Defense-in-depth: both local and session storage restricted to TRUSTED_CONTEXTS
    expect(chromeMock.storage.local.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    })
    expect(chromeMock.storage.session.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    })

    // Whitespace-only credentials must report configured: false
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "get-public-settings" }, slackTabSender),
    ).resolves.toMatchObject({ configured: false })

    // Cross-tab cancel-translation must NOT abort another tab's in-flight request with the same requestId
    chromeMock.storage.local.__seed({
      "provider-settings": makeProviderSettings({
        extensionEnabled: true,
        privacyConsent: true,
      }),
    })
    let resolveTab1!: (value: string) => void
    translateMessageMock.mockImplementationOnce(
      (_msg: RawSlackMessage, _ctx: unknown, _force: unknown, signal: AbortSignal) =>
        new Promise<string>((resolve, reject) => {
          resolveTab1 = resolve
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )

    const tab1Request = chromeMock.runtime.onMessage.__dispatch(
      { type: "translate", message: sampleMessage, requestId: "shared-req-id" },
      slackTabSender,
    )
    await flushMicrotasks()

    // Tab 7 attempts to cancel "shared-req-id" owned by tab 1
    await chromeMock.runtime.onMessage.__dispatch(
      { type: "cancel-translation", requestId: "shared-req-id" },
      slackTab7Sender,
    )
    resolveTab1("Tab 1 survived")
    await expect(tab1Request).resolves.toEqual({ ok: true, translation: "Tab 1 survived" })

    // Negative / NaN stats are clamped to 0
    await chromeMock.runtime.onMessage.__dispatch(
      { type: "update-slack-translation-stats", waiting: -5, active: Number.NaN },
      slackTabSender,
    )
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "get-slack-translation-stats",
        tabId: 1,
      }),
    ).resolves.toMatchObject({ waiting: 0, active: 0 })

    // Disabling extension aborts in-flight background summary refreshes too
    abortAllSummaryRefreshesMock.mockClear()
    await chromeMock.runtime.onMessage.__dispatch({
      type: "set-extension-enabled",
      enabled: false,
    })
    expect(abortAllSummaryRefreshesMock).toHaveBeenCalledWith("Slacktor is disabled.")

    // Malformed payloads are rejected cleanly without throwing TypeError
    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "translate", message: null }, slackTabSender),
    ).resolves.toEqual({ ok: false, error: "Invalid message payload." })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "translate", message: sampleMessage, context: { recentMessages: null } },
        slackTabSender,
      ),
    ).resolves.toEqual({ ok: false, error: "Invalid message payload." })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "observe-message", message: { messageId: "" } },
        slackTabSender,
      ),
    ).resolves.toEqual({ ok: false })
    await expect(
      chromeMock.runtime.onMessage.__dispatch(
        { type: "get-thread-context", message: undefined },
        slackTabSender,
      ),
    ).resolves.toEqual({ recentMessages: [] })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "quick-translate",
        text: undefined,
        targetLanguage: "Japanese",
        backTranslationLanguage: "English",
      }),
    ).resolves.toEqual({ ok: false, error: "Write a message first." })

    // Runtime payload validation for visibility, extension enabled, composer-translate thread, and test-provider control chars
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "set-translation-visibility",
        visible: "yes",
      }),
    ).resolves.toEqual({ ok: false, error: "Invalid visibility payload." })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "set-extension-enabled",
        enabled: 1,
      }),
    ).resolves.toEqual({ ok: false, error: "Invalid extension state payload." })

    composerTranslateMock.mockClear()
    for (const badPayload of [
      { type: "composer-translate", requestId: "c1", text: 123 },
      { type: "composer-translate", requestId: "c1", text: "Hi", thread: null },
      { type: "composer-translate", requestId: "c1", text: "Hi", thread: [] },
      { type: "composer-translate", requestId: "c1", text: "Hi", thread: { conversationId: "" } },
      {
        type: "composer-translate",
        requestId: "c1",
        text: "Hi",
        thread: { conversationId: "C1", workspaceId: 99 },
      },
      {
        type: "composer-translate",
        requestId: "c1",
        text: "Hi",
        thread: { conversationId: "C1", threadRootTs: {} },
      },
    ]) {
      await expect(
        chromeMock.runtime.onMessage.__dispatch(badPayload, slackTabSender),
      ).resolves.toEqual({ ok: false, error: "Invalid composer translation payload." })
    }
    expect(composerTranslateMock).not.toHaveBeenCalled()

    testProviderMock.mockClear()
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "test-provider",
        settings: makeProviderSettings({ apiKey: "sk-bad\r\nHeader: 1" }),
      }),
    ).resolves.toEqual({ ok: false, error: "API key contains invalid control characters." })
    await expect(
      chromeMock.runtime.onMessage.__dispatch({
        type: "test-provider",
        settings: makeProviderSettings({ model: "gpt-4o\u0000mini" }),
      }),
    ).resolves.toEqual({ ok: false, error: "Model name contains invalid control characters." })
    expect(testProviderMock).not.toHaveBeenCalled()
  })
})
