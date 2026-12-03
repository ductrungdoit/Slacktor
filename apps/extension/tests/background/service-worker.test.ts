import { getChromeMock } from "@test/chrome-mock"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { RawSlackMessage } from "../../src/shared/types"
import { flushMicrotasks, makeMessage, makeProviderSettings } from "../common/fixtures"

const translateMessageMock = vi.fn()
const quickTranslateMock = vi.fn()
const testProviderMock = vi.fn()
const composerTranslateMock = vi.fn()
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
}))

vi.mock("../../src/background/quick-translation-service", () => ({
  quickTranslate: (...args: unknown[]) => quickTranslateMock(...args),
  testProvider: (...args: unknown[]) => testProviderMock(...args),
}))

vi.mock("../../src/background/composer-translation-service", () => ({
  composerTranslate: (...args: unknown[]) => composerTranslateMock(...args),
}))

vi.mock("../../src/background/context-store", () => ({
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
const slackTabSender = {
  tab: { id: 5, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
}
const slackTab7Sender = {
  tab: { id: 7, url: "https://app.slack.com/client/T1/C1" } as chrome.tabs.Tab,
}

describe("background/service-worker", () => {
  beforeEach(() => {
    vi.resetModules()
    translateMessageMock.mockReset()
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
      }),
    ).resolves.toEqual({
      ok: true,
      translation: "こんにちは",
      backTranslation: "Xin chào",
      targetLanguage: "Japanese",
      backTranslationLanguage: "Vietnamese",
    })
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

    await expect(
      chromeMock.runtime.onMessage.__dispatch({ type: "clear-translation-cache" }),
    ).resolves.toEqual({ ok: true })
    expect(clearTranslationCacheMock).toHaveBeenCalled()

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
    let rejectFlight: ((reason?: unknown) => void) | undefined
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
          rejectFlight = reject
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
    expect(rejectFlight).toBeDefined()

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
})
