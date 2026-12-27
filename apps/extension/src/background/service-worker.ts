import type {
  ComposerTranslateResponse,
  ContentRequest,
  ExtensionRequest,
  PublicSettings,
  QuickTranslateResponse,
  SimpleResponse,
  TranslateResponse,
} from "../shared/messages"
import {
  DEFAULT_PROVIDER_SETTINGS,
  getProviderSettings,
  hasConfiguredProvider,
  hasControlCharacters,
  type ProviderSettings,
  validateProviderBaseUrl,
} from "../shared/settings"
import { composerTranslate } from "./composer-translation-service"
import {
  abortAllSummaryRefreshes,
  buildThreadContextPlan,
  clearContextStore,
  clearThreadSummaries,
  saveContextMessage,
} from "./context-store"
import { isAbortError, LocalGuardError } from "./errors"
import { clearLogs, getLogs, redactSecrets, writeLog } from "./log-store"
import { appendQuickHistory } from "./quick-history-store"
import { quickTranslate, testProvider } from "./quick-translation-service"
import { summarizeThread } from "./summary-service"
import {
  checkAndMigrateTranslationCache,
  clearTranslationCache,
  ensureCacheMigrated,
  getCachedTranslation,
} from "./translation-cache"
import { clearRecentTranslations, translateMessage } from "./translation-service"
import { getDailyUsageStats } from "./usage-stats"

type SlackTranslationStats = {
  waiting: number
  active: number
  retrying: number
}
const slackTranslationStats = new Map<number, SlackTranslationStats>()
const activeTranslationRequests = new Map<number, Set<AbortController>>()
const translationRequestsById = new Map<string, AbortController>()
const pendingApiStartedByTab = new Map<number, Set<string>>()

function getTranslationRequestKey(tabId: number | undefined, requestId: string): string {
  return `${tabId ?? "ext"}:${requestId}`
}

function notifyTabTranslationApiStarted(
  tabId: number | undefined,
  requestId: string | undefined,
): void {
  if (tabId === undefined || !requestId) return
  let requestIds = pendingApiStartedByTab.get(tabId)
  if (!requestIds) {
    requestIds = new Set<string>()
    pendingApiStartedByTab.set(tabId, requestIds)
    queueMicrotask(() => {
      const ids = Array.from(pendingApiStartedByTab.get(tabId) ?? [])
      pendingApiStartedByTab.delete(tabId)
      if (ids.length > 0 && typeof chrome.tabs?.sendMessage === "function") {
        void chrome.tabs
          .sendMessage(tabId, {
            type: "translation-api-started",
            requestIds: ids,
          } satisfies ContentRequest)
          .catch(() => undefined)
      }
    })
  }
  requestIds.add(requestId)
}
type ProviderRuntimeStatus = {
  state: "unconfigured" | "ready" | "error"
  message: string
}
let providerRuntimeStatus: ProviderRuntimeStatus = {
  state: "unconfigured",
  message: "Provider is not configured",
}

void Promise.resolve(
  chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }),
).catch(() => undefined)
void Promise.resolve(
  chrome.storage.session?.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }),
).catch(() => undefined)
void updateActionBadge().catch(() => undefined)

async function broadcastToSlackTabs(message: ContentRequest): Promise<void> {
  const tabs = await chrome.tabs.query({ url: "https://app.slack.com/*" })
  await Promise.all(
    tabs.flatMap((tab) =>
      tab.id === undefined || typeof chrome.tabs.sendMessage !== "function"
        ? []
        : [chrome.tabs.sendMessage(tab.id, message).catch(() => undefined)],
    ),
  )
}

function abortAllActiveTranslations(reason: string): void {
  for (const controllers of activeTranslationRequests.values()) {
    for (const controller of controllers) {
      controller.abort(new DOMException(reason, "AbortError"))
    }
  }
  activeTranslationRequests.clear()
  translationRequestsById.clear()
  slackTranslationStats.clear()
  pendingApiStartedByTab.clear()
  abortAllSummaryRefreshes(reason)
}

let activeMigrationTask: Promise<void> | undefined

function runStartupMigration(): Promise<void> {
  if (activeMigrationTask) return activeMigrationTask
  const task = checkAndMigrateTranslationCache()
    .then(async ({ cacheCleared, contextCleared, summariesCleared, isVersionUpgrade }) => {
      if (cacheCleared) {
        clearRecentTranslations()
      }
      if (cacheCleared || contextCleared || summariesCleared) {
        await writeLog({
          level: "info",
          scope: "background",
          message: "Extension stores reset for version milestone",
        })
      }
      if (cacheCleared || isVersionUpgrade) {
        await broadcastToSlackTabs({ type: "retranslate-visible", force: true })
      }
    })
    .catch((error: unknown) => {
      void writeLog({
        level: "error",
        scope: "background",
        message: error instanceof Error ? error.message : "Cache migration failed",
      })
    })
    .finally(() => {
      if (activeMigrationTask === task) activeMigrationTask = undefined
    })
  activeMigrationTask = task
  return task
}

void runStartupMigration()

chrome.runtime.onInstalled.addListener(() => {
  void runStartupMigration()
})

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return
  if (changes["provider-settings"]) {
    const oldSettings = changes["provider-settings"].oldValue as
      Partial<ProviderSettings> | undefined
    const newSettings = changes["provider-settings"].newValue as
      Partial<ProviderSettings> | undefined
    const prev = { ...DEFAULT_PROVIDER_SETTINGS, ...oldSettings }
    const next = { ...DEFAULT_PROVIDER_SETTINGS, ...newSettings }
    const prevConfigured = hasConfiguredProvider(prev)
    const nextConfigured = hasConfiguredProvider(next)
    const credentialsChanged =
      prev.baseUrl !== next.baseUrl || prev.apiKey !== next.apiKey || prev.model !== next.model

    if (!nextConfigured) {
      providerRuntimeStatus = { state: "unconfigured", message: "Provider is not configured" }
    } else if (
      providerRuntimeStatus.state === "unconfigured" ||
      (providerRuntimeStatus.state === "error" && credentialsChanged)
    ) {
      providerRuntimeStatus = { state: "ready", message: "Provider configured" }
    }

    if (!next.extensionEnabled || !next.privacyConsent) {
      abortAllActiveTranslations(
        !next.extensionEnabled
          ? "Slacktor is disabled."
          : "Accept the privacy notice in the Slacktor popup first.",
      )
    }

    void updateActionBadge().catch(() => undefined)

    const corePublicSettingsChanged =
      prev.extensionEnabled !== next.extensionEnabled ||
      prev.privacyConsent !== next.privacyConsent ||
      prev.autoTranslate !== next.autoTranslate ||
      prev.showTranslations !== next.showTranslations ||
      prevConfigured !== nextConfigured
    const shouldForceRetranslate =
      next.extensionEnabled &&
      next.privacyConsent &&
      (prev.targetLanguage !== next.targetLanguage || prev.customPrompt !== next.customPrompt)

    if (
      corePublicSettingsChanged ||
      (!shouldForceRetranslate && prev.targetLanguage !== next.targetLanguage)
    ) {
      void broadcastToSlackTabs({ type: "public-settings-changed" }).catch(() => undefined)
    }

    if (shouldForceRetranslate) {
      void broadcastToSlackTabs({ type: "retranslate-visible", force: true }).catch(() => undefined)
    }
  }
})

const POPUP_ADMIN_MESSAGE_TYPES = new Set<ExtensionRequest["type"]>([
  "quick-translate",
  "get-logs",
  "clear-logs",
  "get-slack-translation-stats",
  "get-provider-runtime-status",
  "test-provider",
  "retranslate-visible-from-popup",
  "terminate-slack-translations",
  "set-translation-visibility",
  "set-extension-enabled",
  "clear-translation-cache",
  "clear-context-data",
])

const SLACK_CONTENT_MESSAGE_TYPES = new Set<ExtensionRequest["type"]>([
  "translate",
  "cancel-translation",
  "observe-message",
  "get-thread-context",
  "composer-translate",
  "update-slack-translation-stats",
])

function isExtensionPageSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.tab !== undefined) return false
  if (!chrome.runtime.id) return false
  const extensionOrigin = `chrome-extension://${chrome.runtime.id}/`
  return Boolean(sender.url?.startsWith(extensionOrigin))
}

function isSlackContentSender(sender: chrome.runtime.MessageSender): boolean {
  return Boolean(
    sender.tab?.url?.startsWith("https://app.slack.com/") &&
    sender.url?.startsWith("https://app.slack.com/") &&
    sender.frameId === 0,
  )
}

function isAuthorizedSender(
  request: ExtensionRequest,
  sender: chrome.runtime.MessageSender,
): boolean {
  if (!chrome.runtime.id || sender.id !== chrome.runtime.id) {
    return false
  }
  if (POPUP_ADMIN_MESSAGE_TYPES.has(request.type)) {
    return isExtensionPageSender(sender)
  }
  if (SLACK_CONTENT_MESSAGE_TYPES.has(request.type)) {
    return isSlackContentSender(sender)
  }
  if (request.type === "get-public-settings") {
    return isExtensionPageSender(sender) || isSlackContentSender(sender)
  }
  return false
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error || error instanceof DOMException) {
    return error.message || fallback
  }
  return fallback
}

function getErrorName(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : "UnknownError"
}

function isValidRawSlackMessage(value: unknown): boolean {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.messageId === "string" &&
    candidate.messageId.length > 0 &&
    typeof candidate.sourceText === "string" &&
    Boolean(candidate.author && typeof candidate.author === "object")
  )
}

function isValidThreadContextPlan(value: unknown): boolean {
  if (value === undefined) return true
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  if (!Array.isArray(candidate.recentMessages)) return false
  if (candidate.summary !== undefined && typeof candidate.summary !== "string") return false
  if (
    candidate.channelBridgeMessages !== undefined &&
    !Array.isArray(candidate.channelBridgeMessages)
  ) {
    return false
  }
  return true
}

function isValidComposerThread(value: unknown): boolean {
  if (value === undefined) return true
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.conversationId === "string" &&
    candidate.conversationId.length > 0 &&
    (candidate.workspaceId === undefined || typeof candidate.workspaceId === "string") &&
    (candidate.threadRootTs === undefined || typeof candidate.threadRootTs === "string")
  )
}

chrome.runtime.onMessage.addListener((request: ExtensionRequest, _sender, sendResponse) => {
  if (!request || typeof request !== "object" || typeof request.type !== "string") {
    return false
  }
  if (!isAuthorizedSender(request, _sender)) {
    sendResponse({ ok: false, error: "Unauthorized sender." } satisfies SimpleResponse)
    return false
  }

  if (request.type === "get-public-settings") {
    void getProviderSettings()
      .then((settings) => {
        const response: PublicSettings = {
          extensionEnabled: settings.extensionEnabled,
          targetLanguage: settings.targetLanguage,
          configured: hasConfiguredProvider(settings),
          autoTranslate: settings.autoTranslate,
          showTranslations: settings.showTranslations,
          privacyConsent: settings.privacyConsent,
        }
        if (!response.configured) {
          providerRuntimeStatus = { state: "unconfigured", message: "Provider is not configured" }
        } else if (providerRuntimeStatus.state === "unconfigured") {
          providerRuntimeStatus = { state: "ready", message: "Provider configured" }
        }
        sendResponse(response)
      })
      .catch((error: unknown) => {
        void writeLog({
          level: "error",
          scope: "background",
          message: redactSecrets(getErrorMessage(error, "Failed to load public settings")),
          details: { handler: "get-public-settings", errorName: getErrorName(error) },
        })
        sendResponse({
          extensionEnabled: DEFAULT_PROVIDER_SETTINGS.extensionEnabled,
          targetLanguage: DEFAULT_PROVIDER_SETTINGS.targetLanguage,
          configured: false,
          autoTranslate: DEFAULT_PROVIDER_SETTINGS.autoTranslate,
          showTranslations: DEFAULT_PROVIDER_SETTINGS.showTranslations,
          privacyConsent: DEFAULT_PROVIDER_SETTINGS.privacyConsent,
        } satisfies PublicSettings)
      })
    return true
  }

  if (request.type === "translate") {
    if (!isValidRawSlackMessage(request.message) || !isValidThreadContextPlan(request.context)) {
      sendResponse({ ok: false, error: "Invalid message payload." } satisfies TranslateResponse)
      return false
    }
    const tabId = _sender.tab?.id
    const controller = new AbortController()
    if (tabId !== undefined) {
      const controllers = activeTranslationRequests.get(tabId) ?? new Set<AbortController>()
      controllers.add(controller)
      activeTranslationRequests.set(tabId, controllers)
    }
    const requestKey =
      typeof request.requestId === "string" && request.requestId
        ? getTranslationRequestKey(tabId, request.requestId)
        : undefined
    if (requestKey) translationRequestsById.set(requestKey, controller)
    let settingsApiKey: string | undefined
    let requestRetrying = false
    const handleRetryStateChange = (retrying: boolean) => {
      if (tabId === undefined) return
      if (retrying) {
        if (
          requestRetrying ||
          controller.signal.aborted ||
          !activeTranslationRequests.get(tabId)?.has(controller)
        ) {
          return
        }
        requestRetrying = true
        const stats = slackTranslationStats.get(tabId) ?? {
          waiting: 0,
          active: 0,
          retrying: 0,
        }
        stats.retrying += 1
        slackTranslationStats.set(tabId, stats)
        return
      }
      if (!requestRetrying) return
      requestRetrying = false
      const stats = slackTranslationStats.get(tabId)
      if (!stats) return
      stats.retrying = Math.max(0, stats.retrying - 1)
    }
    void getProviderSettings()
      .then(async (settings) => {
        settingsApiKey = settings.apiKey
        if (!settings.extensionEnabled) {
          throw new DOMException("Slacktor is disabled.", "AbortError")
        }
        if (!settings.privacyConsent) {
          throw new LocalGuardError("Accept the privacy notice in the Slacktor popup first.")
        }
        await ensureCacheMigrated()
        const translation = await translateMessage(
          request.message,
          request.context,
          request.forceRefresh,
          controller.signal,
          handleRetryStateChange,
          request.urgent,
          request.priority,
          () => {
            notifyTabTranslationApiStarted(tabId, request.requestId)
          },
        )
        return {
          translation,
          configured: hasConfiguredProvider(settings),
        }
      })
      .then(({ translation, configured }) => {
        if (configured) {
          providerRuntimeStatus = { state: "ready", message: "Provider configured and responding" }
        }
        sendResponse({ ok: true, translation } satisfies TranslateResponse)
      })
      .catch((error: unknown) => {
        const message = redactSecrets(getErrorMessage(error, "Translation failed."), settingsApiKey)
        const cancelled = isAbortError(error)
        updateRuntimeStatusFromError(error, message)
        sendResponse({ ok: false, error: message, cancelled } satisfies TranslateResponse)
      })
      .finally(() => {
        handleRetryStateChange(false)
        if (tabId !== undefined) {
          const controllers = activeTranslationRequests.get(tabId)
          controllers?.delete(controller)
          if (controllers?.size === 0) activeTranslationRequests.delete(tabId)
        }
        if (requestKey && translationRequestsById.get(requestKey) === controller) {
          translationRequestsById.delete(requestKey)
        }
      })
    return true
  }

  if (request.type === "cancel-translation") {
    if (typeof request.requestId === "string" && request.requestId) {
      const requestKey = getTranslationRequestKey(_sender.tab?.id, request.requestId)
      translationRequestsById
        .get(requestKey)
        ?.abort(new DOMException("Translation no longer visible.", "AbortError"))
      translationRequestsById.delete(requestKey)
    }
    sendResponse({ ok: true })
    return false
  }

  if (request.type === "observe-message") {
    if (!isValidRawSlackMessage(request.message)) {
      sendResponse({ ok: false })
      return false
    }
    let settingsApiKey: string | undefined
    void getProviderSettings()
      .then(async (settings) => {
        settingsApiKey = settings.apiKey
        if (!settings.extensionEnabled || !settings.privacyConsent) return { ok: true }
        await ensureCacheMigrated()
        const cachedTranslation = await getCachedTranslation(request.message, settings).catch(
          (error: unknown) => {
            void writeLog(
              {
                level: "error",
                scope: "background",
                message: redactSecrets(
                  getErrorMessage(error, "Failed to read cached translation"),
                  settings.apiKey,
                ),
                details: {
                  handler: "observe-message",
                  stage: "cache-read",
                  errorName: getErrorName(error),
                },
              },
              { apiKey: settings.apiKey },
            )
            return undefined
          },
        )
        await saveContextMessage(
          request.message,
          cachedTranslation
            ? { translation: cachedTranslation, targetLanguage: settings.targetLanguage }
            : undefined,
        ).catch((error: unknown) => {
          void writeLog(
            {
              level: "error",
              scope: "background",
              message: redactSecrets(
                getErrorMessage(error, "Failed to save context message"),
                settings.apiKey,
              ),
              details: {
                handler: "observe-message",
                stage: "context-save",
                errorName: getErrorName(error),
              },
            },
            { apiKey: settings.apiKey },
          )
        })
        return { ok: true, cachedTranslation }
      })
      .then((response) => sendResponse(response ?? { ok: true }))
      .catch((error: unknown) => {
        void writeLog(
          {
            level: "error",
            scope: "background",
            message: redactSecrets(
              getErrorMessage(error, "Failed to observe message"),
              settingsApiKey,
            ),
            details: { handler: "observe-message", errorName: getErrorName(error) },
          },
          { apiKey: settingsApiKey },
        )
        sendResponse({ ok: false })
      })
    return true
  }

  if (request.type === "get-thread-context") {
    if (!isValidRawSlackMessage(request.message)) {
      sendResponse({ recentMessages: [] })
      return false
    }
    let settingsApiKey: string | undefined
    void getProviderSettings()
      .then(async (settings) => {
        settingsApiKey = settings.apiKey
        if (!settings.extensionEnabled || !settings.privacyConsent) return { recentMessages: [] }
        await ensureCacheMigrated()
        return buildThreadContextPlan(request.message, summarizeThread, settings.targetLanguage)
      })
      .then((context) => sendResponse(context))
      .catch((error: unknown) => {
        void writeLog(
          {
            level: "error",
            scope: "background",
            message: redactSecrets(
              getErrorMessage(error, "Failed to load thread context"),
              settingsApiKey,
            ),
            details: { handler: "get-thread-context", errorName: getErrorName(error) },
          },
          { apiKey: settingsApiKey },
        )
        sendResponse({ recentMessages: [] })
      })
    return true
  }

  if (request.type === "quick-translate") {
    let settingsApiKey: string | undefined
    void getProviderSettings()
      .then(async (settings) => {
        settingsApiKey = settings.apiKey
        if (!settings.extensionEnabled) throw new LocalGuardError("Slacktor is disabled.")
        if (!settings.privacyConsent) {
          throw new LocalGuardError("Accept the privacy notice in the Slacktor popup first.")
        }
        const source = typeof request.text === "string" ? request.text.trim() : ""
        if (!source) throw new LocalGuardError("Write a message first.")
        const result = await quickTranslate(
          source,
          request.targetLanguage,
          request.backTranslationLanguage,
        )
        try {
          await appendQuickHistory({
            source,
            translation: result.translation,
            backTranslation: result.backTranslation,
            targetLanguage: result.targetLanguage,
            backTranslationLanguage: result.backTranslationLanguage,
          })
        } catch (error) {
          await writeLog(
            {
              level: "error",
              scope: "quick-translation",
              message: getErrorMessage(error, "Could not save Quick history"),
            },
            { apiKey: settings.apiKey },
          )
        }
        return result
      })
      .then((result) => {
        providerRuntimeStatus = { state: "ready", message: "Provider configured and responding" }
        sendResponse({ ok: true, ...result } satisfies QuickTranslateResponse)
      })
      .catch((error: unknown) => {
        const message = redactSecrets(
          getErrorMessage(error, "Quick translation failed."),
          settingsApiKey,
        )
        updateRuntimeStatusFromError(error, message)
        sendResponse({ ok: false, error: message } satisfies QuickTranslateResponse)
      })
    return true
  }

  if (request.type === "composer-translate") {
    if (typeof request.text !== "string" || !isValidComposerThread(request.thread)) {
      sendResponse({
        ok: false,
        error: "Invalid composer translation payload.",
      } satisfies ComposerTranslateResponse)
      return false
    }
    const tabId = _sender.tab?.id
    const controller = new AbortController()
    if (tabId !== undefined) {
      const controllers = activeTranslationRequests.get(tabId) ?? new Set<AbortController>()
      controllers.add(controller)
      activeTranslationRequests.set(tabId, controllers)
    }
    const requestKey =
      typeof request.requestId === "string" && request.requestId
        ? getTranslationRequestKey(tabId, request.requestId)
        : undefined
    if (requestKey) translationRequestsById.set(requestKey, controller)
    void ensureCacheMigrated()
      .then(() => {
        if (controller.signal.aborted) {
          throw (
            controller.signal.reason ?? new DOMException("Translation terminated.", "AbortError")
          )
        }
        return composerTranslate(request, controller.signal)
      })
      .then((result) => {
        providerRuntimeStatus = { state: "ready", message: "Provider configured and responding" }
        sendResponse({ ok: true, ...result } satisfies ComposerTranslateResponse)
      })
      .catch(async (error: unknown) => {
        const settings = await getProviderSettings().catch(() => undefined)
        const message = redactSecrets(
          getErrorMessage(error, "Translation failed."),
          settings?.apiKey,
        )
        const cancelled = isAbortError(error)
        updateRuntimeStatusFromError(error, message)
        sendResponse({ ok: false, error: message, cancelled } satisfies ComposerTranslateResponse)
      })
      .finally(() => {
        if (tabId !== undefined) {
          const controllers = activeTranslationRequests.get(tabId)
          controllers?.delete(controller)
          if (controllers?.size === 0) activeTranslationRequests.delete(tabId)
        }
        if (requestKey && translationRequestsById.get(requestKey) === controller) {
          translationRequestsById.delete(requestKey)
        }
      })
    return true
  }

  if (request.type === "get-logs") {
    void getLogs()
      .then(sendResponse)
      .catch(() => sendResponse([]))
    return true
  }

  if (request.type === "clear-logs") {
    void clearLogs()
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: getErrorMessage(error, "Could not clear logs."),
        } satisfies SimpleResponse),
      )
    return true
  }

  if (request.type === "update-slack-translation-stats") {
    if (_sender.tab?.id !== undefined) {
      const waiting =
        typeof request.waiting === "number" && Number.isFinite(request.waiting)
          ? Math.max(0, Math.floor(request.waiting))
          : 0
      const active =
        typeof request.active === "number" && Number.isFinite(request.active)
          ? Math.max(0, Math.floor(request.active))
          : 0
      slackTranslationStats.set(_sender.tab.id, {
        waiting,
        active,
        retrying: slackTranslationStats.get(_sender.tab.id)?.retrying ?? 0,
      })
      void updateActionBadge().catch(() => undefined)
    }
    sendResponse({ ok: true })
    return false
  }

  if (request.type === "get-slack-translation-stats") {
    const stats = request.tabId === undefined ? undefined : slackTranslationStats.get(request.tabId)
    void getDailyUsageStats()
      .then((usage) =>
        sendResponse({
          waiting: stats?.waiting ?? 0,
          active: stats?.active ?? 0,
          retrying: stats?.retrying ?? 0,
          translatedToday: usage.translatedMessages,
          requestsToday: usage.llmRequests,
        }),
      )
      .catch((error: unknown) => {
        void writeLog({
          level: "error",
          scope: "background",
          message: redactSecrets(getErrorMessage(error, "Failed to load translation stats")),
          details: { handler: "get-slack-translation-stats", errorName: getErrorName(error) },
        })
        sendResponse({
          waiting: stats?.waiting ?? 0,
          active: stats?.active ?? 0,
          retrying: stats?.retrying ?? 0,
          translatedToday: 0,
          requestsToday: 0,
        })
      })
    return true
  }

  if (request.type === "get-provider-runtime-status") {
    void getProviderSettings()
      .then((settings) => {
        const configured = hasConfiguredProvider(settings)
        if (!configured)
          sendResponse({ state: "unconfigured", message: "Provider is not configured" })
        else
          sendResponse(
            providerRuntimeStatus.state === "unconfigured"
              ? { state: "ready", message: "Provider configured" }
              : providerRuntimeStatus,
          )
      })
      .catch((error: unknown) => {
        void writeLog({
          level: "error",
          scope: "background",
          message: redactSecrets(getErrorMessage(error, "Failed to read provider runtime status")),
          details: { handler: "get-provider-runtime-status", errorName: getErrorName(error) },
        })
        sendResponse({ state: "error", message: "Could not read provider status" })
      })
    return true
  }

  if (request.type === "test-provider") {
    void (async () => {
      let matchesSavedConnection = false
      const candidateSettings = request.settings
      try {
        if (
          !candidateSettings ||
          typeof candidateSettings.baseUrl !== "string" ||
          typeof candidateSettings.model !== "string" ||
          typeof candidateSettings.apiKey !== "string"
        ) {
          throw new LocalGuardError("Configure endpoint, model, and API key first.", "unconfigured")
        }
        const saved = await getProviderSettings()
        matchesSavedConnection =
          saved.baseUrl.trim() === candidateSettings.baseUrl.trim() &&
          saved.model.trim() === candidateSettings.model.trim() &&
          saved.apiKey.trim() === candidateSettings.apiKey.trim()
        const baseUrlValidation = validateProviderBaseUrl(candidateSettings.baseUrl)
        if (!baseUrlValidation.ok) {
          throw new LocalGuardError(baseUrlValidation.error)
        }
        const trimmedApiKey = candidateSettings.apiKey.trim()
        const trimmedModel = candidateSettings.model.trim()
        if (hasControlCharacters(trimmedApiKey)) {
          throw new LocalGuardError("API key contains invalid control characters.")
        }
        if (hasControlCharacters(trimmedModel)) {
          throw new LocalGuardError("Model name contains invalid control characters.")
        }
        await testProvider({
          ...candidateSettings,
          baseUrl: candidateSettings.baseUrl.trim(),
          model: trimmedModel,
          apiKey: trimmedApiKey,
        })
        if (matchesSavedConnection) {
          providerRuntimeStatus = { state: "ready", message: "Provider test succeeded" }
        }
        sendResponse({ ok: true })
      } catch (error: unknown) {
        const message = redactSecrets(
          getErrorMessage(error, "Provider test failed."),
          typeof candidateSettings?.apiKey === "string" ? candidateSettings.apiKey : undefined,
        )
        if (matchesSavedConnection) {
          updateRuntimeStatusFromError(error, message)
        }
        sendResponse({ ok: false, error: message })
      }
    })()
    return true
  }

  if (request.type === "retranslate-visible-from-popup") {
    void sendToActiveSlackTab<{ ok: boolean; queued: number }>({
      type: "retranslate-visible",
      force: true,
    })
      .then((response) => sendResponse(response))
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : "Could not reach a Slack tab.",
        } satisfies SimpleResponse),
      )
    return true
  }

  if (request.type === "terminate-slack-translations") {
    void chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        if (!tab?.id || !tab.url?.startsWith("https://app.slack.com/"))
          throw new Error("No active Slack tab.")
        await chrome.tabs.sendMessage(tab.id, { type: "terminate-slack-translations" })
        sendResponse({ ok: true })
      })
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: getErrorMessage(error, "Could not reach a Slack tab."),
        } satisfies SimpleResponse),
      )
    return true
  }

  if (request.type === "set-translation-visibility") {
    if (typeof request.visible !== "boolean") {
      sendResponse({ ok: false, error: "Invalid visibility payload." } satisfies SimpleResponse)
      return false
    }
    const visibilityMessage: ContentRequest = {
      type: "set-translation-visibility",
      visible: request.visible,
    }
    void broadcastToSlackTabs(visibilityMessage)
      .then(async () => {
        await updateActionBadge(request.visible)
        sendResponse({ ok: true })
      })
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: getErrorMessage(error, "Could not reach a Slack tab."),
        } satisfies SimpleResponse),
      )
    return true
  }

  if (request.type === "set-extension-enabled") {
    if (typeof request.enabled !== "boolean") {
      sendResponse({
        ok: false,
        error: "Invalid extension state payload.",
      } satisfies SimpleResponse)
      return false
    }
    if (!request.enabled) {
      abortAllActiveTranslations("Slacktor is disabled.")
    }
    const enabledMessage: ContentRequest = {
      type: "set-extension-enabled",
      enabled: request.enabled,
    }
    void broadcastToSlackTabs(enabledMessage)
      .then(async () => {
        await updateActionBadge(undefined, request.enabled)
        sendResponse({ ok: true })
      })
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: getErrorMessage(error, "Could not reach a Slack tab."),
        } satisfies SimpleResponse),
      )
    return true
  }

  if (request.type === "clear-translation-cache") {
    void clearTranslationCache()
      .then(() => {
        clearRecentTranslations()
        sendResponse({ ok: true })
      })
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: getErrorMessage(error, "Could not clear translation cache."),
        } satisfies SimpleResponse),
      )
    return true
  }

  if (request.type === "clear-context-data") {
    void Promise.all([clearContextStore(), clearThreadSummaries()])
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: getErrorMessage(error, "Could not clear Slack context data."),
        } satisfies SimpleResponse),
      )
    return true
  }

  return false
})

async function sendToActiveSlackTab<T>(message: ContentRequest): Promise<T> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url?.startsWith("https://app.slack.com/"))
    throw new Error("No active Slack tab.")
  return (await chrome.tabs.sendMessage(tab.id, message)) as T
}

async function updateActionBadge(
  showTranslations?: boolean,
  extensionEnabled?: boolean,
): Promise<void> {
  let total = 0
  for (const stats of slackTranslationStats.values()) {
    total += stats.waiting + stats.active
  }

  const settings = await getProviderSettings()
  const enabled = (extensionEnabled ?? settings.extensionEnabled) && settings.privacyConsent
  const translationsVisible = showTranslations ?? settings.showTranslations
  const disabled = (!enabled || !translationsVisible) && total === 0
  await chrome.action.setBadgeBackgroundColor({ color: disabled ? "#616061" : "#7b2fd0" })
  await chrome.action.setBadgeText({
    text: total > 0 ? (total > 99 ? "99+" : String(total)) : disabled ? "−" : "",
  })
  await chrome.action.setTitle({
    title:
      total > 0
        ? `Slacktor - ${total} Slack translations active or waiting`
        : !enabled
          ? "Slacktor - extension disabled"
          : disabled
            ? "Slacktor - translations hidden"
            : "Slacktor",
  })
}

chrome.tabs.onRemoved.addListener((tabId) => {
  slackTranslationStats.delete(tabId)
  pendingApiStartedByTab.delete(tabId)
  for (const controller of activeTranslationRequests.get(tabId) ?? []) {
    controller.abort(new DOMException("Tab closed.", "AbortError"))
  }
  activeTranslationRequests.delete(tabId)
  void updateActionBadge().catch(() => undefined)
})

function updateRuntimeStatusFromError(error: unknown, safeMessage: string): void {
  if (isAbortError(error)) return
  if (error instanceof LocalGuardError) {
    if (error.kind === "unconfigured") {
      providerRuntimeStatus = { state: "unconfigured", message: "Provider is not configured" }
    }
    return
  }
  providerRuntimeStatus = { state: "error", message: conciseStatusMessage(safeMessage) }
}

function conciseStatusMessage(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, 160) || "Provider request failed"
}
