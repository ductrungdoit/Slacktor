import { DEFAULT_SETTINGS_TARGET_LANGUAGE } from "../shared/languages"
import type { ContentRequest, ObserveMessageResponse, PublicSettings } from "../shared/messages"
import { normalizeSlackMessageId, type RawSlackMessage } from "../shared/types"
import {
  extractMessage,
  findClosestMessageNode,
  findFollowingAdjacentMessages,
  findMessageNodes,
  getMessageTimestampNumber,
  getTranslationAnchor,
  isAdjacentMessageNode,
  isMessageCandidate,
  NON_TEXT_MUTATION_ZONE_SELECTOR,
  THREAD_PANEL_SELECTOR,
} from "./slack-adapter"
export { THREAD_PANEL_SELECTOR } from "./slack-adapter"
import { startSlackThemeSync, stopSlackThemeSync } from "./slack-theme"
import type { TranslationController } from "./translation-renderer"
import { renderPlaceholder, setTranslationLanguage } from "./translation-renderer"

let settings: PublicSettings = {
  extensionEnabled: false,
  targetLanguage: DEFAULT_SETTINGS_TARGET_LANGUAGE,
  configured: false,
  autoTranslate: true,
  showTranslations: true,
  privacyConsent: false,
}
// Message jobs are drained into the background batch collector. Provider
// request concurrency and rate limiting belong to the background service.
type QueuedTranslation = {
  messageId: string
  targets: Map<TranslationController, (priority?: boolean) => Promise<string | undefined>>
  activeController?: TranslationController
  starting?: boolean
  started: boolean
  forceRefresh: boolean
  result?: Promise<string | undefined>
  usesBackgroundSlot: boolean
  manualPriority: boolean
  threadPanelPriority: boolean
  recentPriority: boolean
  automaticPriority: boolean
  timestamp: number
  sequence: number
  requestGeneration: number
}

const autoTranslationQueue: QueuedTranslation[] = []
const queuedTranslations = new Map<string, QueuedTranslation>()
const controllers = new Map<string, Set<TranslationController>>()
const controllersByRequestId = new Map<
  string,
  { controller: TranslationController; messageKey: string }
>()
const MAX_MESSAGE_STATE_ENTRIES = 1000
export const MAX_RECENT_MESSAGE_ALIASES = 500

const completedTranslationsByMessage = new Map<string, string>()
const stoppedMessageKeys = new Set<string>()
const failedMessageKeys = new Map<string, string>()
const outdatedMessageKeys = new Set<string>()
const manuallyRequestedMessageKeys = new Set<string>()
type MessageLifecycleState = {
  sourceText: string
  firstSeenAt: number
  lastUpdatedAt: number
  wasEdited: boolean
  wasExpanded: boolean
  stabilizationTimer?: number
}

function setBoundedMap<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  maxSize = MAX_MESSAGE_STATE_ENTRIES,
): void {
  if (map.has(key)) {
    map.delete(key)
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value
    if (oldestKey !== undefined) {
      map.delete(oldestKey)
    }
  }
  map.set(key, value)
}

function addBoundedSet<K>(set: Set<K>, key: K, maxSize = MAX_MESSAGE_STATE_ENTRIES): void {
  if (set.has(key)) {
    set.delete(key)
  } else if (set.size >= maxSize) {
    const oldestKey = set.keys().next().value
    if (oldestKey !== undefined) {
      set.delete(oldestKey)
    }
  }
  set.add(key)
}
const messageLifecycleByKey = new Map<string, MessageLifecycleState>()
const STREAM_STABILIZATION_DELAY_MS = 450
const INITIAL_HYDRATION_WINDOW_MS = 3_000
const ACTIVE_STREAM_WINDOW_MS = 2_000
const recentMessageAliases = new Map<
  string,
  {
    messageKey: string
    authorMemberId?: string
    timestamp: number
    lastSeenAt: number
  }
>()
const MESSAGE_ALIAS_WINDOW_MS = 15_000
const NEW_MESSAGE_WINDOW_SECONDS = 30
let queueSequence = 0
let cacheEpoch = 0
let queueRunTimer: number | undefined
let activeObserver: MutationObserver | undefined
let isObserverTerminated = false

function clearStabilizationTimer(messageKey: string): void {
  const state = messageLifecycleByKey.get(messageKey)
  if (state?.stabilizationTimer !== undefined) {
    window.clearTimeout(state.stabilizationTimer)
    state.stabilizationTimer = undefined
  }
}

function clearAllStabilizationTimers(): void {
  for (const state of messageLifecycleByKey.values()) {
    if (state.stabilizationTimer !== undefined) {
      window.clearTimeout(state.stabilizationTimer)
      state.stabilizationTimer = undefined
    }
  }
}

function enqueueStabilizedControllers(
  messageKey: string,
  node: HTMLElement,
  message: RawSlackMessage,
  clickedCtrl: TranslationController,
  fallbackControllers: Set<TranslationController>,
): void {
  clearStabilizationTimer(messageKey)
  const activeControllers = controllers.get(messageKey) ?? fallbackControllers
  const threadPriority = isInThreadPanel(node)
  if (clickedCtrl.isConnected()) {
    enqueueTranslation(messageKey, clickedCtrl, clickedCtrl.run, message, threadPriority)
  }
  for (const targetCtrl of activeControllers) {
    if (targetCtrl !== clickedCtrl && targetCtrl.isConnected()) {
      enqueueTranslation(messageKey, targetCtrl, targetCtrl.run, message, threadPriority)
    }
  }
  const job = queuedTranslations.get(messageKey)
  if (job) prioritize(job)
}

function scheduleStabilization(
  messageKey: string,
  node: HTMLElement,
  message: RawSlackMessage,
  lifecycle: MessageLifecycleState,
  messageControllers: Set<TranslationController>,
): void {
  for (const ctrl of messageControllers) {
    ctrl.markQueued(() =>
      enqueueStabilizedControllers(messageKey, node, message, ctrl, messageControllers),
    )
  }
  publishQueueStats()
  lifecycle.stabilizationTimer = window.setTimeout(() => {
    lifecycle.stabilizationTimer = undefined
    if (isObserverTerminated || !isRuntimeAvailable()) {
      shutdownObserver()
      return
    }
    if (node.isConnected) {
      void inspect(node)
      return
    }
    const currentControllers = controllers.get(messageKey)
    if (!currentControllers) return
    for (const ctrl of currentControllers) {
      if (!ctrl.isConnected()) {
        ctrl.cancel()
        currentControllers.delete(ctrl)
      }
    }
    if (currentControllers.size === 0) {
      controllers.delete(messageKey)
    } else {
      reconcileOrphanedMirroredControllers(messageKey, currentControllers)
    }
    publishQueueStats()
  }, STREAM_STABILIZATION_DELAY_MS)
}

function isRuntimeAvailable(): boolean {
  try {
    return Boolean(typeof chrome !== "undefined" && chrome.runtime?.id)
  } catch {
    return false
  }
}

function shutdownObserver(): void {
  if (isObserverTerminated) return
  isObserverTerminated = true
  activeObserver?.disconnect()
  activeObserver = undefined
  stopSlackThemeSync()
  if (queueRunTimer !== undefined) {
    window.clearTimeout(queueRunTimer)
    queueRunTimer = undefined
  }
  if (reconcileTimer !== undefined) {
    window.clearTimeout(reconcileTimer)
    reconcileTimer = undefined
  }
  clearAllStabilizationTimers()
  const translatingControllers: TranslationController[] = []
  for (const messageControllers of controllers.values()) {
    for (const ctrl of messageControllers) {
      if (ctrl.isTranslating?.()) {
        translatingControllers.push(ctrl)
      }
    }
  }
  cancelAllTranslationJobs()
  autoTranslationQueue.length = 0
  controllersByRequestId.clear()

  for (const ctrl of translatingControllers) {
    ctrl.showRetry?.("Extension reloaded. Please refresh Slack (F5).")
  }
}

type InspectOptions = {
  skipAutoEnqueue?: boolean
  ignoreCachedTranslation?: boolean
}

async function inspect(node: HTMLElement, options?: InspectOptions): Promise<void> {
  try {
    if (isObserverTerminated || !isRuntimeAvailable()) {
      shutdownObserver()
      return
    }
    if (!settings.extensionEnabled || !settings.privacyConsent) return
    const message = extractMessage(node)
    const anchor = getTranslationAnchor(node)
    if (message && anchor) {
      const inspectEpoch = cacheEpoch
      const messageKey = resolveMessageKey(message)
      const now = Date.now()
      let lifecycle = messageLifecycleByKey.get(messageKey)
      let isNewLifecycle = false
      if (!lifecycle) {
        isNewLifecycle = true
        lifecycle = {
          sourceText: message.sourceText,
          firstSeenAt: now,
          lastUpdatedAt: now,
          wasEdited: Boolean(message.isEdited),
          wasExpanded: Boolean(message.isExpanded),
        }
        messageLifecycleByKey.set(messageKey, lifecycle)
        if (messageLifecycleByKey.size > 1000) {
          const oldestKey = messageLifecycleByKey.keys().next().value
          if (oldestKey) {
            clearStabilizationTimer(oldestKey)
            messageLifecycleByKey.delete(oldestKey)
          }
        }
      }

      const existingJob = queuedTranslations.get(messageKey)
      if (existingJob && !existingJob.started && isInThreadPanel(node)) {
        existingJob.threadPanelPriority = true
        sortAutoTranslationQueue()
      }
      // Persist in the background and check for cached translation.
      // Rendering and queueing must not wait for an IndexedDB write when Slack initially loads a large channel.
      const persisted = sendMessageSafely<ObserveMessageResponse>({
        type: "observe-message",
        message,
      })
      const waitForPersist = async () => {
        await persisted
      }
      const controller = renderPlaceholder(
        node,
        anchor,
        message,
        waitForPersist,
        (translation) => {
          failedMessageKeys.delete(messageKey)
          outdatedMessageKeys.delete(messageKey)
          setBoundedMap(completedTranslationsByMessage, messageKey, translation)
          const messageControllers = controllers.get(messageKey)
          if (messageControllers) {
            for (const ctrl of messageControllers) {
              if (ctrl !== controller) ctrl.applyTranslation(translation)
            }
          }
          publishQueueStats()
        },
        (forceRefresh, urgent = false, manual = false, requestId) => {
          clearStabilizationTimer(messageKey)
          if (requestId && controller) {
            controllersByRequestId.set(requestId, { controller, messageKey })
          }
          if (manual) {
            addBoundedSet(manuallyRequestedMessageKeys, messageKey)
          }
          if (forceRefresh || urgent || manual) {
            completedTranslationsByMessage.delete(messageKey)
            failedMessageKeys.delete(messageKey)
            stoppedMessageKeys.delete(messageKey)
            outdatedMessageKeys.delete(messageKey)
            const activeJob = queuedTranslations.get(messageKey)
            if (!(activeJob && activeJob.activeController === controller && activeJob.starting)) {
              cancelTranslationJobForMessage(messageKey, controller)
            }
          }
          const messageControllers = controllers.get(messageKey)
          if (messageControllers) {
            for (const ctrl of messageControllers) {
              if (ctrl !== controller) ctrl.markPrioritized(urgent, urgent, forceRefresh)
            }
          }
          publishQueueStats()
        },
        (error) => {
          completedTranslationsByMessage.delete(messageKey)
          setBoundedMap(failedMessageKeys, messageKey, error)
          const messageControllers = controllers.get(messageKey)
          if (messageControllers) {
            for (const ctrl of messageControllers) {
              if (ctrl !== controller) ctrl.showRetry?.(error)
            }
          }
          publishQueueStats()
        },
        (requestId) => {
          if (requestId) {
            controllersByRequestId.delete(requestId)
          }
          const messageControllers = controllers.get(messageKey)
          if (messageControllers) {
            reconcileOrphanedMirroredControllers(messageKey, messageControllers)
          }
          publishQueueStats()
        },
      )
      if (controller) {
        const messageControllers = controllers.get(messageKey) ?? new Set<TranslationController>()
        for (const existingCtrl of messageControllers) {
          if (existingCtrl !== controller && !existingCtrl.isConnected()) {
            existingCtrl.cancel()
            messageControllers.delete(existingCtrl)
          }
        }
        messageControllers.add(controller)
        controllers.set(messageKey, messageControllers)
        const existingJob = queuedTranslations.get(messageKey)
        if (existingJob) {
          reconcileJobTargets(existingJob)
        }
        reconcileOrphanedMirroredControllers(messageKey, messageControllers)

        if (!options?.ignoreCachedTranslation) {
          void persisted
            .then((response) => {
              if (inspectEpoch !== cacheEpoch) return
              if (!response?.cachedTranslation) return
              if (queuedTranslations.get(messageKey)?.forceRefresh) return
              if (message.skipAutoTranslateReason && !manuallyRequestedMessageKeys.has(messageKey))
                return
              if (controller.getSourceText() !== message.sourceText) return
              const currentControllers = controllers.get(messageKey)
              const isAnyTranslating = currentControllers
                ? Array.from(currentControllers).some((ctrl) => ctrl.isTranslating?.())
                : Boolean(controller.isTranslating?.())
              if (isAnyTranslating) return
              setBoundedMap(completedTranslationsByMessage, messageKey, response.cachedTranslation)
              cancelTranslationJobForMessage(messageKey)
              if (currentControllers) {
                for (const ctrl of currentControllers) {
                  ctrl.applyTranslation(response.cachedTranslation)
                }
              } else {
                controller.applyTranslation(response.cachedTranslation)
              }
              publishQueueStats()
            })
            .catch(() => undefined)
        }

        const previousSourceText = isNewLifecycle
          ? controller.getSourceText()
          : lifecycle.sourceText
        const isSourceTextChanged = previousSourceText !== message.sourceText

        if (isSourceTextChanged) {
          clearStabilizationTimer(messageKey)
          const isExpansionToggle = Boolean(message.isExpanded) !== lifecycle.wasExpanded
          const isProgressiveHydrationOrStream =
            Boolean(message.isStreaming) ||
            isExpansionToggle ||
            (!message.isEdited &&
              (now - lifecycle.firstSeenAt <= INITIAL_HYDRATION_WINDOW_MS ||
                now - lifecycle.lastUpdatedAt <= ACTIVE_STREAM_WINDOW_MS ||
                message.sourceText.startsWith(previousSourceText)))

          lifecycle.sourceText = message.sourceText
          lifecycle.lastUpdatedAt = now
          lifecycle.wasEdited = Boolean(message.isEdited)
          lifecycle.wasExpanded = Boolean(message.isExpanded)

          completedTranslationsByMessage.delete(messageKey)
          failedMessageKeys.delete(messageKey)
          stoppedMessageKeys.delete(messageKey)
          cancelTranslationJobForMessage(messageKey)

          for (const ctrl of messageControllers) {
            ctrl.updateMessage(message, waitForPersist)
          }

          if (message.skipAutoTranslateReason && !manuallyRequestedMessageKeys.has(messageKey)) {
            outdatedMessageKeys.delete(messageKey)
            for (const ctrl of messageControllers) {
              ctrl.markSkipped(message.skipAutoTranslateReason)
            }
            publishQueueStats()
          } else if (isProgressiveHydrationOrStream) {
            // Progressive token streaming, late forwarded-card hydration, or "See more" expansion:
            // do not mark as "Message edited". Instead, debounce while streaming or enqueue immediately on expansion.
            outdatedMessageKeys.delete(messageKey)
            if (
              !options?.skipAutoEnqueue &&
              settings.configured &&
              (settings.autoTranslate || manuallyRequestedMessageKeys.has(messageKey))
            ) {
              if (isExpansionToggle && !message.isStreaming) {
                const threadPriority = isInThreadPanel(node)
                for (const ctrl of messageControllers) {
                  if (!ctrl.isConnected()) {
                    ctrl.cancel()
                    messageControllers.delete(ctrl)
                    continue
                  }
                  enqueueTranslation(messageKey, ctrl, ctrl.run, message, threadPriority)
                }
              } else {
                scheduleStabilization(messageKey, node, message, lifecycle, messageControllers)
              }
            } else if (!options?.skipAutoEnqueue) {
              for (const ctrl of messageControllers) {
                if (!ctrl.isConnected()) {
                  ctrl.cancel()
                  messageControllers.delete(ctrl)
                  continue
                }
                ctrl.reset()
              }
              if (messageControllers.size === 0) controllers.delete(messageKey)
              publishQueueStats()
            }
          } else {
            manuallyRequestedMessageKeys.delete(messageKey)
            addBoundedSet(outdatedMessageKeys, messageKey)
            for (const ctrl of messageControllers) {
              ctrl.markOutdated?.()
            }
            publishQueueStats()
          }
        } else if (
          message.skipAutoTranslateReason &&
          !manuallyRequestedMessageKeys.has(messageKey)
        ) {
          clearStabilizationTimer(messageKey)
          completedTranslationsByMessage.delete(messageKey)
          failedMessageKeys.delete(messageKey)
          stoppedMessageKeys.delete(messageKey)
          outdatedMessageKeys.delete(messageKey)
          cancelTranslationJobForMessage(messageKey)
          for (const ctrl of messageControllers) {
            ctrl.markSkipped(message.skipAutoTranslateReason)
          }
          publishQueueStats()
          if (message.isBot && !isAdjacentMessageNode(node)) {
            for (const adjacentNode of findFollowingAdjacentMessages(node)) {
              if (adjacentNode.isConnected) {
                void inspect(adjacentNode, options)
              }
            }
          }
        } else if (message.isStreaming) {
          // Message mounted while still actively streaming tokens: wait for stabilization before translating.
          if (!options?.skipAutoEnqueue && settings.configured && settings.autoTranslate) {
            if (lifecycle.stabilizationTimer === undefined) {
              scheduleStabilization(messageKey, node, message, lifecycle, messageControllers)
            } else {
              for (const ctrl of messageControllers) {
                if (!ctrl.isQueued?.()) {
                  ctrl.markQueued(() =>
                    enqueueStabilizedControllers(
                      messageKey,
                      node,
                      message,
                      ctrl,
                      messageControllers,
                    ),
                  )
                }
              }
              publishQueueStats()
            }
          }
        } else if (lifecycle.stabilizationTimer === undefined) {
          if (controller.isTranslating?.()) {
            return
          }
          const activeTranslatingController = Array.from(messageControllers).find(
            (c) => c !== controller && c.isTranslating?.(),
          )
          if (activeTranslatingController) {
            const activeJob = queuedTranslations.get(messageKey)
            if (activeJob && !activeJob.targets.has(controller)) {
              activeJob.targets.set(controller, controller.run)
            }
            controller.markPrioritized(
              Boolean(activeTranslatingController.isUrgent?.() || activeJob?.manualPriority),
              Boolean(activeTranslatingController.isApiStarted?.() || activeJob?.manualPriority),
            )
            return
          }

          const completedTranslation = completedTranslationsByMessage.get(messageKey)
          const failedError = failedMessageKeys.get(messageKey)
          if (completedTranslation !== undefined) controller.applyTranslation(completedTranslation)
          else if (failedError !== undefined) controller.showRetry?.(failedError)
          else if (stoppedMessageKeys.has(messageKey)) controller.markStopped()
          else if (outdatedMessageKeys.has(messageKey)) controller.markOutdated?.()
          else if (
            message.skipAutoTranslateReason &&
            !manuallyRequestedMessageKeys.has(messageKey)
          ) {
            controller.markSkipped(message.skipAutoTranslateReason)
          } else if (
            !options?.skipAutoEnqueue &&
            !completedTranslationsByMessage.has(messageKey) &&
            !failedMessageKeys.has(messageKey) &&
            !stoppedMessageKeys.has(messageKey) &&
            !outdatedMessageKeys.has(messageKey) &&
            (!message.skipAutoTranslateReason || manuallyRequestedMessageKeys.has(messageKey)) &&
            settings.configured &&
            (settings.autoTranslate || manuallyRequestedMessageKeys.has(messageKey))
          ) {
            enqueueTranslation(
              messageKey,
              controller,
              controller.run,
              message,
              isInThreadPanel(node),
            )
          }
        }
      }
    }
  } catch (error) {
    // Reloading an unpacked extension destroys its old content-script context.
    // The refreshed Slack tab receives a new script; the old one should stop
    // quietly instead of producing an uncaught console error.
    if (isContextInvalidated(error)) {
      shutdownObserver()
      return
    }
    throw error
  }
}

function isContextInvalidated(error: unknown): boolean {
  if (!error) return false
  if (typeof error === "string") return error.includes("Extension context invalidated")
  return error instanceof Error && error.message.includes("Extension context invalidated")
}

function prioritize(job: QueuedTranslation): void {
  const generation = ++job.requestGeneration
  job.manualPriority = true
  const primaryController = Array.from(job.targets.keys()).find((ctrl) => ctrl.isConnected())
  if (!primaryController) return

  if (!job.started) {
    const queueIndex = autoTranslationQueue.indexOf(job)
    if (queueIndex >= 0) autoTranslationQueue.splice(queueIndex, 1)
    job.started = true
    job.usesBackgroundSlot = false
  }
  job.activeController = primaryController
  job.starting = true
  let urgentResult: Promise<string | undefined>
  try {
    urgentResult = primaryController.runUrgent(job.forceRefresh)
    job.result = urgentResult
  } finally {
    job.starting = false
  }

  void urgentResult
    .then((translation) => {
      if (generation !== job.requestGeneration) return
      if (translation === undefined) {
        handleUndefinedJobResult(job, generation)
        return
      }
      failedMessageKeys.delete(job.messageId)
      outdatedMessageKeys.delete(job.messageId)
      setBoundedMap(completedTranslationsByMessage, job.messageId, translation)
      for (const controller of job.targets.keys()) {
        if (controller !== primaryController) controller.applyTranslation(translation)
      }
    })
    .finally(() => {
      if (generation !== job.requestGeneration) return
      finishTranslationJob(job)
    })
  publishQueueStats()
}

function runAutoTranslationQueue(): void {
  sortAutoTranslationQueue()
  markAutomaticPriorityJobs()
  while (autoTranslationQueue.length > 0) {
    const [job] = autoTranslationQueue.splice(0, 1)
    if (!job) return

    const cached = job.forceRefresh ? undefined : completedTranslationsByMessage.get(job.messageId)
    if (cached !== undefined) {
      for (const controller of job.targets.keys()) {
        controller.applyTranslation(cached)
      }
      finishTranslationJob(job)
      continue
    }

    const connectedEntry = Array.from(job.targets.entries()).find(([ctrl]) => ctrl.isConnected())
    if (!connectedEntry) {
      finishTranslationJob(job)
      continue
    }

    job.started = true
    job.usesBackgroundSlot = false
    const generation = job.requestGeneration
    const [primaryController, run] = connectedEntry
    job.activeController = primaryController
    job.starting = true
    try {
      job.result = run(job.automaticPriority)
    } finally {
      job.starting = false
    }
    void job.result
      .then((translation) => {
        if (generation !== job.requestGeneration) return
        if (translation === undefined) {
          handleUndefinedJobResult(job, generation)
          return
        }
        failedMessageKeys.delete(job.messageId)
        outdatedMessageKeys.delete(job.messageId)
        setBoundedMap(completedTranslationsByMessage, job.messageId, translation)
        for (const controller of job.targets.keys()) {
          if (controller !== primaryController) controller.applyTranslation(translation)
        }
      })
      .finally(() => {
        if (generation !== job.requestGeneration) return
        finishTranslationJob(job)
      })
  }
  publishQueueStats()
}

function isNonTextMutationNode(node: Node): boolean {
  if (node instanceof Element) {
    return Boolean(
      node.matches(NON_TEXT_MUTATION_ZONE_SELECTOR) ||
      node.closest(NON_TEXT_MUTATION_ZONE_SELECTOR),
    )
  }
  if (node instanceof Comment) return true
  return Boolean(node.parentElement?.closest(NON_TEXT_MUTATION_ZONE_SELECTOR))
}

function hasRelevantMutationNode(nodes: NodeList): boolean {
  for (let i = 0; i < nodes.length; i += 1) {
    if (!isNonTextMutationNode(nodes[i]!)) return true
  }
  return false
}

export function startMessageObserver(): MutationObserver {
  startSlackThemeSync()
  publishQueueStats()
  void loadSettingsAndInspect()

  const pendingInspectContainers = new Set<HTMLElement>()
  let inspectFlushScheduled = false

  const flushPendingInspections = () => {
    inspectFlushScheduled = false
    if (isObserverTerminated || !isRuntimeAvailable()) {
      pendingInspectContainers.clear()
      shutdownObserver()
      return
    }
    const batch = sortNodesByTimestampAscending(Array.from(pendingInspectContainers))
    pendingInspectContainers.clear()
    for (const container of batch) {
      if (container.isConnected) {
        void inspect(container)
      }
    }
  }

  const scheduleInspect = (container: HTMLElement | undefined) => {
    if (!container || pendingInspectContainers.has(container)) return
    pendingInspectContainers.add(container)
    if (!inspectFlushScheduled) {
      inspectFlushScheduled = true
      queueMicrotask(flushPendingInspections)
    }
  }

  const observer = new MutationObserver((records) => {
    if (isObserverTerminated || !isRuntimeAvailable()) {
      shutdownObserver()
      return
    }

    for (const record of records) {
      if (record.type === "childList" && record.target instanceof HTMLElement) {
        if (!record.target.closest(NON_TEXT_MUTATION_ZONE_SELECTOR)) {
          if (
            hasRelevantMutationNode(record.addedNodes) ||
            hasRelevantMutationNode(record.removedNodes)
          ) {
            const container = isMessageCandidate(record.target)
              ? record.target
              : findClosestMessageNode(record.target)
            scheduleInspect(container)
          }
        }
      }
      for (let i = 0; i < record.addedNodes.length; i += 1) {
        const addedNode = record.addedNodes[i]
        if (!(addedNode instanceof HTMLElement)) continue
        if (addedNode.closest(NON_TEXT_MUTATION_ZONE_SELECTOR)) continue
        if (isMessageCandidate(addedNode)) scheduleInspect(addedNode)
        const container = findClosestMessageNode(addedNode)
        scheduleInspect(container)
        for (const node of findMessageNodes(addedNode)) scheduleInspect(node)
      }
      if (record.type === "attributes" && record.target instanceof HTMLElement) {
        if (!record.target.closest(NON_TEXT_MUTATION_ZONE_SELECTOR)) {
          const container = isMessageCandidate(record.target)
            ? record.target
            : findClosestMessageNode(record.target)
          scheduleInspect(container)
        }
      }
      if (record.type === "characterData") {
        const parent = record.target.parentElement
        if (parent && !parent.closest(NON_TEXT_MUTATION_ZONE_SELECTOR)) {
          const container = isMessageCandidate(parent) ? parent : findClosestMessageNode(parent)
          scheduleInspect(container)
        }
      }
    }
    scheduleReconcile()
  })

  activeObserver = observer
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: [
      "data-message-id",
      "data-msg-ts",
      "data-ts",
      "data-qa-placeholder",
      "data-qa-unprocessed",
      "aria-expanded",
    ],
    childList: true,
    characterData: true,
    subtree: true,
  })
  window.addEventListener(
    "pagehide",
    () => {
      isObserverTerminated = true
      observer.disconnect()
      activeObserver = undefined
      stopSlackThemeSync()
      if (queueRunTimer !== undefined) {
        window.clearTimeout(queueRunTimer)
        queueRunTimer = undefined
      }
      if (reconcileTimer !== undefined) {
        window.clearTimeout(reconcileTimer)
        reconcileTimer = undefined
      }
      clearAllStabilizationTimers()
      cancelAllTranslationJobs()
      autoTranslationQueue.length = 0
      queuedTranslations.clear()
      controllersByRequestId.clear()
      if (isRuntimeAvailable()) {
        void Promise.resolve(
          chrome.runtime.sendMessage({
            type: "update-slack-translation-stats",
            waiting: 0,
            active: 0,
          }),
        ).catch(() => undefined)
      }
    },
    { once: true },
  )

  chrome.runtime.onMessage.addListener((request: ContentRequest, _sender, sendResponse) => {
    if (request.type === "translation-api-started") {
      for (const requestId of request.requestIds) {
        const entry = controllersByRequestId.get(requestId)
        if (!entry) continue
        entry.controller.markApiStarted()
        const messageControllers = controllers.get(entry.messageKey)
        if (messageControllers) {
          for (const ctrl of messageControllers) {
            if (ctrl !== entry.controller) ctrl.markApiStarted()
          }
        }
      }
      publishQueueStats()
      sendResponse?.({ ok: true })
      return
    }

    if (request.type === "retranslate-visible") {
      void (async () => {
        await syncPublicSettings()
        if (!settings.extensionEnabled || !settings.privacyConsent) {
          sendResponse?.({ ok: false, queued: 0 })
          return
        }
        if (request.force) {
          cacheEpoch += 1
          clearAllStabilizationTimers()
          cancelAllTranslationJobs()
          autoTranslationQueue.length = 0
          queuedTranslations.clear()
          completedTranslationsByMessage.clear()
          failedMessageKeys.clear()
          outdatedMessageKeys.clear()
        }
        if (!settings.configured) {
          if (request.force) {
            for (const [messageKey, messageControllers] of controllers.entries()) {
              stoppedMessageKeys.delete(messageKey)
              for (const controller of messageControllers) {
                if (!controller.isConnected()) {
                  controller.cancel()
                  messageControllers.delete(controller)
                  continue
                }
                controller.reset()
              }
              if (messageControllers.size === 0) controllers.delete(messageKey)
            }
          }
          publishQueueStats()
          sendResponse?.({ ok: false, queued: 0 })
          return
        }

        const queuedMessageKeys = new Set<string>()
        const visibleMessageKeys = new Set<string>()
        // Batch-read layout visibility for all candidate nodes before mutating DOM in inspect().
        const nodeVisibility = findMessageNodes().map((node) => ({
          node,
          isVisible: node.getBoundingClientRect().height > 0,
        }))
        const visibleNodes: HTMLElement[] = []
        const hiddenNodes: HTMLElement[] = []
        for (const entry of nodeVisibility) {
          if (entry.isVisible) visibleNodes.push(entry.node)
          else hiddenNodes.push(entry.node)
        }

        for (const node of visibleNodes) {
          await inspect(node, {
            skipAutoEnqueue: true,
            ignoreCachedTranslation: Boolean(request.force),
          })
          const message = extractMessage(node)
          if (!message) continue
          const messageKey = resolveMessageKey(message)
          visibleMessageKeys.add(messageKey)
          stoppedMessageKeys.delete(messageKey)
          const messageControllers = controllers.get(messageKey)
          if (!messageControllers) continue
          for (const controller of messageControllers) {
            if (!controller.isConnected()) {
              controller.cancel()
              messageControllers.delete(controller)
              continue
            }
            if (message.skipAutoTranslateReason && !manuallyRequestedMessageKeys.has(messageKey)) {
              controller.markSkipped(message.skipAutoTranslateReason)
              continue
            }
            if (
              !settings.autoTranslate &&
              !manuallyRequestedMessageKeys.has(messageKey) &&
              !controller.isTranslated?.() &&
              !queuedMessageKeys.has(messageKey)
            ) {
              if (request.force) controller.reset()
              continue
            }
            enqueueTranslation(
              messageKey,
              controller,
              controller.retranslate,
              message,
              isInThreadPanel(node),
              true,
            )
            queuedMessageKeys.add(messageKey)
          }
          if (messageControllers.size === 0) controllers.delete(messageKey)
        }

        if (request.force) {
          for (const node of hiddenNodes) {
            await inspect(node, { skipAutoEnqueue: true, ignoreCachedTranslation: true })
            const hiddenMessage = extractMessage(node)
            if (!hiddenMessage) continue
            const hiddenKey = resolveMessageKey(hiddenMessage)
            if (visibleMessageKeys.has(hiddenKey)) continue
            stoppedMessageKeys.delete(hiddenKey)
            const hiddenControllers = controllers.get(hiddenKey)
            if (!hiddenControllers) continue
            for (const ctrl of hiddenControllers) {
              if (!ctrl.isConnected()) {
                ctrl.cancel()
                hiddenControllers.delete(ctrl)
                continue
              }
              if (
                hiddenMessage.skipAutoTranslateReason &&
                !manuallyRequestedMessageKeys.has(hiddenKey)
              ) {
                ctrl.markSkipped(hiddenMessage.skipAutoTranslateReason)
              } else {
                ctrl.reset()
              }
            }
            if (hiddenControllers.size === 0) controllers.delete(hiddenKey)
          }
        }
        const queued = queuedMessageKeys.size
        publishQueueStats()
        runAutoTranslationQueue()
        sendResponse?.({ ok: queued > 0, queued })
      })().catch((error) => {
        if (isContextInvalidated(error)) {
          shutdownObserver()
        }
        sendResponse?.({ ok: false, queued: 0 })
      })
      return true
    }

    if (request.type === "terminate-slack-translations") {
      clearAllStabilizationTimers()
      for (const job of autoTranslationQueue) {
        job.requestGeneration += 1
        addBoundedSet(stoppedMessageKeys, job.messageId)
        queuedTranslations.delete(job.messageId)
        for (const controller of job.targets.keys()) {
          controller.cancel()
          controller.markStopped()
        }
      }
      autoTranslationQueue.length = 0

      for (const [messageKey, messageControllers] of controllers.entries()) {
        const isApiStarted = Array.from(messageControllers).some(
          (ctrl) => ctrl.isTranslating?.() && ctrl.isApiStarted?.(),
        )
        if (isApiStarted) continue
        const isWaiting = Array.from(messageControllers).some(
          (ctrl) => ctrl.isQueued?.() || (ctrl.isTranslating?.() && !ctrl.isApiStarted?.()),
        )
        if (!isWaiting) continue
        const existingJob = queuedTranslations.get(messageKey)
        if (existingJob) {
          existingJob.requestGeneration += 1
          queuedTranslations.delete(messageKey)
        }
        addBoundedSet(stoppedMessageKeys, messageKey)
        for (const ctrl of messageControllers) {
          ctrl.cancel()
          ctrl.markStopped()
        }
      }
      publishQueueStats()
      sendResponse?.({ ok: true })
    }

    if (request.type === "set-translation-visibility") {
      settings.showTranslations = request.visible
      applyTranslationVisibility(request.visible)
      sendResponse?.({ ok: true })
    }

    if (request.type === "public-settings-changed") {
      void loadSettingsAndInspect()
      sendResponse?.({ ok: true })
    }

    if (request.type === "set-extension-enabled") {
      settings.extensionEnabled = request.enabled
      if (request.enabled) {
        void loadSettingsAndInspect()
      } else {
        cacheEpoch += 1
        clearAllStabilizationTimers()
        cancelAllTranslationJobs()
        autoTranslationQueue.length = 0
        queuedTranslations.clear()
        controllersByRequestId.clear()
        for (const host of Array.from(document.querySelectorAll("[data-slacktor-translation]")))
          host.remove()
        for (const node of Array.from(document.querySelectorAll("[data-slacktor-rendered]")))
          node.removeAttribute("data-slacktor-rendered")
        controllers.clear()
        completedTranslationsByMessage.clear()
        failedMessageKeys.clear()
        stoppedMessageKeys.clear()
        outdatedMessageKeys.clear()
        manuallyRequestedMessageKeys.clear()
        messageLifecycleByKey.clear()
        publishQueueStats()
      }
      sendResponse?.({ ok: true })
    }
  })

  return observer
}

function getMessageKey(message: RawSlackMessage): string {
  // Slack can expose different container IDs and incomplete channel metadata
  // for the same message in the channel list and thread panel. Its timestamp
  // remains stable across those DOM copies, so use it as the queue identity.
  return normalizeSlackMessageId(message.timestamp ?? message.messageId)
}

function recordRecentMessageAlias(
  aliasKey: string,
  entry: {
    messageKey: string
    authorMemberId?: string
    timestamp: number
    lastSeenAt: number
  },
  now: number,
): void {
  if (recentMessageAliases.has(aliasKey)) {
    recentMessageAliases.delete(aliasKey)
  }
  recentMessageAliases.set(aliasKey, entry)
  if (recentMessageAliases.size > MAX_RECENT_MESSAGE_ALIASES) {
    for (const [key, value] of recentMessageAliases) {
      if (now - value.lastSeenAt > MESSAGE_ALIAS_WINDOW_MS) {
        recentMessageAliases.delete(key)
      }
    }
    while (recentMessageAliases.size > MAX_RECENT_MESSAGE_ALIASES) {
      const oldestKey = recentMessageAliases.keys().next().value
      if (oldestKey === undefined) break
      recentMessageAliases.delete(oldestKey)
    }
  }
}

export function resolveMessageKey(message: RawSlackMessage): string {
  const messageKey = getMessageKey(message)
  // Slack's optimistic and confirmed DOM versions can disagree about author
  // metadata. For newly sent messages, source text is the stable bridge. The
  // recency guard prevents historical messages with identical text from being
  // merged when Slack virtualizes or initially scans a channel.
  // Scope by workspace and conversation to prevent identical short messages
  // in different channels or workspaces from colliding.
  const aliasKey = [
    message.workspaceId ?? "",
    message.conversationId ?? "",
    message.sourceText,
  ].join(":")
  const timestamp = Number.parseFloat(message.timestamp ?? "")
  const now = Date.now()
  const authorMemberId = message.author.status === "resolved" ? message.author.memberId : undefined
  const existing = recentMessageAliases.get(aliasKey)
  const nowSeconds = now / 1000
  const isRecentTimestamp = (value: number) =>
    Number.isFinite(value) && Math.abs(nowSeconds - value) <= NEW_MESSAGE_WINDOW_SECONDS

  const isAuthorMismatch = Boolean(
    existing?.authorMemberId && authorMemberId && existing.authorMemberId !== authorMemberId,
  )
  const isTimestampCompatible =
    !existing ||
    !Number.isFinite(timestamp) ||
    !Number.isFinite(existing.timestamp) ||
    Math.abs(timestamp - existing.timestamp) <= 1

  if (
    existing &&
    !isAuthorMismatch &&
    isTimestampCompatible &&
    now - existing.lastSeenAt <= MESSAGE_ALIAS_WINDOW_MS &&
    (isRecentTimestamp(timestamp) || isRecentTimestamp(existing.timestamp))
  ) {
    existing.lastSeenAt = now
    if (!Number.isFinite(existing.timestamp) && Number.isFinite(timestamp)) {
      existing.timestamp = timestamp
    }
    if (!existing.authorMemberId && authorMemberId) {
      existing.authorMemberId = authorMemberId
    }
    return existing.messageKey
  }

  if (!Number.isFinite(timestamp)) {
    recordRecentMessageAlias(
      aliasKey,
      { messageKey, authorMemberId, timestamp, lastSeenAt: now },
      now,
    )
    return messageKey
  }
  if (!isRecentTimestamp(timestamp)) return messageKey

  recordRecentMessageAlias(
    aliasKey,
    { messageKey, authorMemberId, timestamp, lastSeenAt: now },
    now,
  )
  return messageKey
}

function enqueueTranslation(
  messageId: string,
  controller: TranslationController,
  run: (priority?: boolean) => Promise<string | undefined>,
  message: RawSlackMessage,
  threadPanelPriority: boolean,
  forceRefresh = false,
): void {
  if (message.skipAutoTranslateReason && !manuallyRequestedMessageKeys.has(messageId)) {
    controller.markSkipped(message.skipAutoTranslateReason)
    return
  }

  const existing = queuedTranslations.get(messageId)
  if (existing && forceRefresh && !existing.forceRefresh && existing.started) {
    cancelTranslationJobForMessage(messageId)
  } else if (existing) {
    if (existing.targets.has(controller)) {
      if (forceRefresh && !existing.started) {
        existing.targets.set(controller, run)
        existing.forceRefresh = true
      }
      return
    }
    existing.targets.set(controller, run)
    existing.forceRefresh ||= forceRefresh
    existing.threadPanelPriority ||= threadPanelPriority
    existing.recentPriority ||= isRecentMessage(message)
    existing.timestamp = Math.max(existing.timestamp, getMessageTimestamp(message))
    if (existing.started) {
      const startedController = Array.from(existing.targets.keys()).find(
        (c) => c !== controller && c.isTranslating?.(),
      )
      controller.markPrioritized(
        Boolean(startedController?.isUrgent?.() || existing.manualPriority),
        Boolean(startedController?.isApiStarted?.() || existing.manualPriority),
        existing.forceRefresh,
      )
    } else controller.markQueued(() => prioritize(existing))
    sortAutoTranslationQueue()
    publishQueueStats()
    return
  }

  const job: QueuedTranslation = {
    messageId,
    targets: new Map([[controller, run]]),
    started: false,
    forceRefresh,
    usesBackgroundSlot: false,
    manualPriority: false,
    threadPanelPriority,
    recentPriority: isRecentMessage(message),
    automaticPriority: false,
    timestamp: getMessageTimestamp(message),
    sequence: queueSequence++,
    requestGeneration: 0,
  }
  queuedTranslations.set(messageId, job)
  autoTranslationQueue.push(job)
  sortAutoTranslationQueue()
  controller.markQueued(() => prioritize(job))
  publishQueueStats()
  scheduleQueueRun()
}

function finishTranslationJob(job: QueuedTranslation): void {
  if (queuedTranslations.get(job.messageId) !== job || !job.started) return
  queuedTranslations.delete(job.messageId)
  publishQueueStats()
  runAutoTranslationQueue()
}

function isInThreadPanel(node: HTMLElement): boolean {
  return Boolean(node.closest(THREAD_PANEL_SELECTOR))
}

function getMessageTimestamp(message: RawSlackMessage): number {
  const timestamp = Number.parseFloat(message.timestamp ?? "")
  return Number.isFinite(timestamp) ? timestamp : 0
}

function isRecentMessage(message: RawSlackMessage): boolean {
  const timestamp = getMessageTimestamp(message)
  return timestamp > 0 && Math.abs(Date.now() / 1000 - timestamp) <= NEW_MESSAGE_WINDOW_SECONDS
}

function sortAutoTranslationQueue(): void {
  autoTranslationQueue.sort((left, right) => {
    if (left.manualPriority !== right.manualPriority) return left.manualPriority ? -1 : 1
    if (left.threadPanelPriority !== right.threadPanelPriority)
      return left.threadPanelPriority ? -1 : 1
    if (left.recentPriority !== right.recentPriority) return left.recentPriority ? -1 : 1
    if (left.timestamp !== right.timestamp) return right.timestamp - left.timestamp
    return left.sequence - right.sequence
  })
}

function scheduleQueueRun(): void {
  if (queueRunTimer !== undefined) window.clearTimeout(queueRunTimer)
  // Slack appends a virtualized message list over several mutation batches.
  // Wait for a short quiet period so recent and thread messages can reach the
  // queue before older visible history consumes the background slots.
  queueRunTimer = window.setTimeout(() => {
    queueRunTimer = undefined
    runAutoTranslationQueue()
  }, 80)
}

function markAutomaticPriorityJobs(): void {
  for (const job of autoTranslationQueue) job.automaticPriority = false
  const newest = [...autoTranslationQueue]
    .sort((left, right) => right.timestamp - left.timestamp)
    .slice(0, 3)
  for (const job of newest) job.automaticPriority = true
}

let reconcileTimer: number | undefined

function scheduleReconcile(): void {
  if (reconcileTimer !== undefined) window.clearTimeout(reconcileTimer)
  reconcileTimer = window.setTimeout(() => {
    reconcileTimer = undefined
    reconcileDisconnectedJobs()
  }, 100)
}

function handleUndefinedJobResult(job: QueuedTranslation, generation: number): void {
  if (
    isObserverTerminated ||
    failedMessageKeys.has(job.messageId) ||
    stoppedMessageKeys.has(job.messageId)
  ) {
    return
  }
  if (!reconcileJobTargets(job) || generation !== job.requestGeneration) {
    return
  }
  for (const controller of job.targets.keys()) {
    if (controller.isTranslating?.()) {
      controller.reset()
    }
  }
}

function reconcileJobTargets(job: QueuedTranslation): boolean {
  for (const controller of job.targets.keys()) {
    if (!controller.isConnected()) {
      controller.cancel()
      job.targets.delete(controller)
    }
  }
  if (job.targets.size === 0) {
    job.requestGeneration += 1
    const queueIndex = autoTranslationQueue.indexOf(job)
    if (queueIndex >= 0) autoTranslationQueue.splice(queueIndex, 1)
    if (queuedTranslations.get(job.messageId) === job) {
      queuedTranslations.delete(job.messageId)
    }
    return false
  }
  if (job.started && job.activeController && !job.targets.has(job.activeController)) {
    job.activeController = undefined
    job.result = undefined
    job.started = false
    job.requestGeneration += 1
    if (job.manualPriority) {
      prioritize(job)
    } else {
      if (!autoTranslationQueue.includes(job)) {
        autoTranslationQueue.push(job)
        sortAutoTranslationQueue()
      }
      for (const ctrl of job.targets.keys()) {
        ctrl.markQueued(() => prioritize(job))
      }
      scheduleQueueRun()
    }
  }
  return true
}

function reconcileOrphanedMirroredControllers(
  messageKey: string,
  messageControllers: Set<TranslationController>,
): void {
  if (queuedTranslations.has(messageKey)) return
  const connected = Array.from(messageControllers).filter((ctrl) => ctrl.isConnected())
  const hasStabilizationTimer =
    messageLifecycleByKey.get(messageKey)?.stabilizationTimer !== undefined
  const hasTranslating = connected.some((ctrl) => ctrl.isTranslating?.())
  const hasOrphanedQueued = !hasStabilizationTimer && connected.some((ctrl) => ctrl.isQueued?.())
  if (!hasTranslating && !hasOrphanedQueued) return
  if (hasTranslating) {
    const hasOwner = connected.some((ctrl) => ctrl.isOwningTranslation?.())
    if (hasOwner) return
  }

  const completedTranslation = completedTranslationsByMessage.get(messageKey)
  const failedError = failedMessageKeys.get(messageKey)
  for (const ctrl of connected) {
    if (!ctrl.isTranslating?.() && !(hasOrphanedQueued && ctrl.isQueued?.())) continue
    if (completedTranslation !== undefined) ctrl.applyTranslation(completedTranslation)
    else if (failedError !== undefined) ctrl.showRetry?.(failedError)
    else if (stoppedMessageKeys.has(messageKey)) ctrl.markStopped()
    else if (outdatedMessageKeys.has(messageKey)) ctrl.markOutdated?.()
    else ctrl.reset()
  }
}

function reconcileDisconnectedJobs(): void {
  for (const [messageKey, messageControllers] of controllers.entries()) {
    for (const controller of messageControllers) {
      if (!controller.isConnected()) {
        controller.cancel()
        messageControllers.delete(controller)
      }
    }
    if (messageControllers.size === 0) {
      controllers.delete(messageKey)
    }
  }

  for (const job of [...queuedTranslations.values()]) {
    reconcileJobTargets(job)
  }

  for (const [messageKey, messageControllers] of controllers.entries()) {
    reconcileOrphanedMirroredControllers(messageKey, messageControllers)
  }

  publishQueueStats()
}

function cancelTranslationJobForMessage(
  messageId: string,
  excludeController?: TranslationController,
): void {
  const messageControllers = controllers.get(messageId)
  if (messageControllers) {
    for (const controller of messageControllers) {
      if (controller !== excludeController) {
        controller.cancel()
      }
    }
  }

  const job = queuedTranslations.get(messageId)
  if (!job) return

  job.requestGeneration += 1

  for (const controller of job.targets.keys()) {
    if (controller !== excludeController) {
      controller.cancel()
    }
  }
  const queueIndex = autoTranslationQueue.indexOf(job)
  if (queueIndex >= 0) {
    autoTranslationQueue.splice(queueIndex, 1)
  }
  queuedTranslations.delete(messageId)
  publishQueueStats()
}

function cancelAllTranslationJobs(): void {
  for (const messageControllers of controllers.values()) {
    for (const controller of messageControllers) {
      controller.cancel()
    }
  }
  for (const job of queuedTranslations.values()) {
    for (const controller of job.targets.keys()) controller.cancel()
  }
}

let queueStatsScheduled = false

function publishQueueStats(): void {
  if (queueStatsScheduled) return
  queueStatsScheduled = true
  queueMicrotask(() => {
    queueStatsScheduled = false
    flushQueueStats()
  })
}

function flushQueueStats(): void {
  let waiting = 0
  let active = 0
  const countedMessages = new Set<string>()

  for (const [messageKey, messageControllers] of controllers.entries()) {
    const hasConnectedController = Array.from(messageControllers).some((ctrl) => ctrl.isConnected())
    if (!hasConnectedController) continue

    let isMessageActive = false
    let isMessageWaiting = false
    for (const ctrl of messageControllers) {
      if (!ctrl.isConnected()) continue
      if (ctrl.isTranslating?.()) {
        if (ctrl.isApiStarted?.()) {
          isMessageActive = true
        } else {
          isMessageWaiting = true
        }
      } else if (ctrl.isQueued?.()) {
        isMessageWaiting = true
      }
    }

    if (isMessageActive) {
      active += 1
      countedMessages.add(messageKey)
    } else if (isMessageWaiting || queuedTranslations.has(messageKey)) {
      waiting += 1
      countedMessages.add(messageKey)
    }
  }

  for (const job of autoTranslationQueue) {
    if (!countedMessages.has(job.messageId)) {
      waiting += 1
      countedMessages.add(job.messageId)
    }
  }

  void sendMessageSafely({
    type: "update-slack-translation-stats",
    waiting,
    active,
  })
}

async function syncPublicSettings(): Promise<void> {
  const response = await sendMessageSafely<PublicSettings>({ type: "get-public-settings" })
  if (response) settings = response
  setTranslationLanguage(settings.targetLanguage)
  applyTranslationVisibility(settings.showTranslations)
}

function sortNodesByTimestampAscending(nodes: HTMLElement[]): HTMLElement[] {
  return nodes
    .map((node, index) => ({ node, ts: getMessageTimestampNumber(node), index }))
    .sort((a, b) => {
      if (a.ts !== undefined && b.ts !== undefined && a.ts !== b.ts) {
        return a.ts - b.ts
      }
      return a.index - b.index
    })
    .map((entry) => entry.node)
}

async function loadSettingsAndInspect(): Promise<void> {
  try {
    await syncPublicSettings()
    if (!settings.extensionEnabled || !settings.privacyConsent) return
    for (const node of sortNodesByTimestampAscending(findMessageNodes())) void inspect(node)
  } catch (error) {
    if (isContextInvalidated(error)) {
      shutdownObserver()
    }
  }
}

function applyTranslationVisibility(visible: boolean): void {
  document.documentElement.classList.toggle("slacktor-hide-translations", !visible)
  let style = document.querySelector<HTMLStyleElement>("#slacktor-visibility-style")
  if (!style) {
    style = document.createElement("style")
    style.id = "slacktor-visibility-style"
    style.textContent =
      ".slacktor-hide-translations [data-slacktor-translation] { display: none !important; }"
    document.documentElement.append(style)
  }
}

async function sendMessageSafely<T>(message: unknown): Promise<T | undefined> {
  if (isObserverTerminated || !isRuntimeAvailable()) {
    shutdownObserver()
    return undefined
  }
  try {
    return (await chrome.runtime.sendMessage(message)) as T | undefined
  } catch (error) {
    if (isContextInvalidated(error)) {
      shutdownObserver()
      return undefined
    }
    throw error
  }
}
