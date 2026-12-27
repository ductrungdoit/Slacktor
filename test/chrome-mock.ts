import { vi } from "vitest"

type StorageChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) => void

type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | void

type InstalledListener = (details: chrome.runtime.InstalledDetails) => void
type TabRemovedInfo = { windowId: number; isWindowClosing: boolean }
type TabRemovedListener = (tabId: number, removeInfo: TabRemovedInfo) => void

function cloneValue<T>(value: T): T {
  if (value === undefined) return value
  return structuredClone(value)
}

export function createChromeMock() {
  const storageListeners = new Set<StorageChangeListener>()
  const messageListeners = new Set<RuntimeMessageListener>()
  const installedListeners = new Set<InstalledListener>()
  const tabRemovedListeners = new Set<TabRemovedListener>()

  const dispatchStorageChanges = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName = "local",
  ) => {
    if (Object.keys(changes).length === 0) return
    for (const listener of Array.from(storageListeners)) {
      listener(changes, areaName)
    }
  }

  let defaultSender: Partial<chrome.runtime.MessageSender> = {}

  const dispatchRuntimeMessageWithMeta = (
    message: unknown,
    sender: Partial<chrome.runtime.MessageSender> = defaultSender,
  ): Promise<{ response: unknown; responded: boolean; hasListeners: boolean }> => {
    const fullSender = sender as chrome.runtime.MessageSender
    const listeners = Array.from(messageListeners)
    if (listeners.length === 0) {
      return Promise.resolve({ response: undefined, responded: false, hasListeners: false })
    }

    return new Promise((resolve) => {
      let settled = false
      const finish = (response?: unknown, responded = true) => {
        if (settled) return
        settled = true
        resolve({ response, responded, hasListeners: true })
      }

      let hasAsync = false
      for (const listener of listeners) {
        const result = listener(message, fullSender, (resp?: unknown) => finish(resp, true))
        if (result === true) {
          hasAsync = true
        }
      }

      if (!hasAsync && !settled) {
        finish(undefined, false)
      }
    })
  }

  const dispatchRuntimeMessage = (
    message: unknown,
    sender: Partial<chrome.runtime.MessageSender> = defaultSender,
  ): Promise<unknown> => dispatchRuntimeMessageWithMeta(message, sender).then((r) => r.response)

  const createStorageArea = (areaName: "local" | "session") => {
    const storageData = new Map<string, unknown>()
    return {
      get: vi.fn(
        async (
          keys?: string | string[] | Record<string, unknown> | null,
        ): Promise<Record<string, unknown>> => {
          if (keys === undefined || keys === null) {
            const all: Record<string, unknown> = {}
            for (const [key, value] of storageData.entries()) {
              all[key] = cloneValue(value)
            }
            return all
          }
          if (typeof keys === "string") {
            return storageData.has(keys) ? { [keys]: cloneValue(storageData.get(keys)) } : {}
          }
          if (Array.isArray(keys)) {
            const result: Record<string, unknown> = {}
            for (const key of keys) {
              if (storageData.has(key)) {
                result[key] = cloneValue(storageData.get(key))
              }
            }
            return result
          }
          const result: Record<string, unknown> = {}
          for (const [key, defaultValue] of Object.entries(keys)) {
            result[key] = storageData.has(key)
              ? cloneValue(storageData.get(key))
              : cloneValue(defaultValue)
          }
          return result
        },
      ),
      set: vi.fn(async (items: Record<string, unknown>): Promise<void> => {
        const changes: Record<string, chrome.storage.StorageChange> = {}
        for (const [key, newValue] of Object.entries(items)) {
          const oldValue = storageData.has(key) ? cloneValue(storageData.get(key)) : undefined
          const clonedNew = cloneValue(newValue)
          storageData.set(key, clonedNew)
          changes[key] = { oldValue, newValue: cloneValue(clonedNew) }
        }
        dispatchStorageChanges(changes, areaName)
      }),
      remove: vi.fn(async (keys: string | string[]): Promise<void> => {
        const keyList = Array.isArray(keys) ? keys : [keys]
        const changes: Record<string, chrome.storage.StorageChange> = {}
        for (const key of keyList) {
          if (storageData.has(key)) {
            const oldValue = cloneValue(storageData.get(key))
            storageData.delete(key)
            changes[key] = { oldValue, newValue: undefined }
          }
        }
        dispatchStorageChanges(changes, areaName)
      }),
      clear: vi.fn(async (): Promise<void> => {
        const changes: Record<string, chrome.storage.StorageChange> = {}
        for (const [key, value] of storageData.entries()) {
          changes[key] = { oldValue: cloneValue(value), newValue: undefined }
        }
        storageData.clear()
        dispatchStorageChanges(changes, areaName)
      }),
      setAccessLevel: vi.fn(async () => undefined),
      __seed(data: Record<string, unknown>) {
        storageData.clear()
        for (const [key, value] of Object.entries(data)) {
          storageData.set(key, cloneValue(value))
        }
      },
      __getData(): Record<string, unknown> {
        const all: Record<string, unknown> = {}
        for (const [key, value] of storageData.entries()) {
          all[key] = cloneValue(value)
        }
        return all
      },
    }
  }

  const runtime = {
    id: "test-extension-id" as string | undefined,
    lastError: undefined as chrome.runtime.LastError | undefined,
    getURL: vi.fn(
      (assetPath: string) => `chrome-extension://test-extension-id/${assetPath.replace(/^\//, "")}`,
    ),
    __setDefaultSender(sender: Partial<chrome.runtime.MessageSender>) {
      defaultSender = sender
    },
    sendMessage: vi.fn((message: unknown, callback?: (response: unknown) => void) => {
      const promise = dispatchRuntimeMessageWithMeta(message, defaultSender)
      if (typeof callback === "function") {
        void promise.then(({ response, responded, hasListeners }) => {
          if (!responded) {
            runtime.lastError = {
              message: hasListeners
                ? "The message port closed before a response was received."
                : "Could not establish connection. Receiving end does not exist.",
            }
          }
          try {
            callback(response)
          } finally {
            if (!responded) {
              runtime.lastError = undefined
            }
          }
        })
        return undefined
      }
      return promise.then(({ response }) => response)
    }),
    onMessage: {
      addListener: vi.fn((listener: RuntimeMessageListener) => {
        messageListeners.add(listener)
      }),
      removeListener: vi.fn((listener: RuntimeMessageListener) => {
        messageListeners.delete(listener)
      }),
      hasListener: vi.fn((listener: RuntimeMessageListener) => messageListeners.has(listener)),
      __dispatch: dispatchRuntimeMessage,
    },
    onInstalled: {
      addListener: vi.fn((listener: InstalledListener) => {
        installedListeners.add(listener)
      }),
      removeListener: vi.fn((listener: InstalledListener) => {
        installedListeners.delete(listener)
      }),
      hasListener: vi.fn((listener: InstalledListener) => installedListeners.has(listener)),
      __dispatch: (details: chrome.runtime.InstalledDetails = { reason: "install" }) => {
        for (const listener of Array.from(installedListeners)) {
          listener(details)
        }
      },
    },
  }

  const storage = {
    local: createStorageArea("local"),
    session: createStorageArea("session"),
    onChanged: {
      addListener: vi.fn((listener: StorageChangeListener) => {
        storageListeners.add(listener)
      }),
      removeListener: vi.fn((listener: StorageChangeListener) => {
        storageListeners.delete(listener)
      }),
      hasListener: vi.fn((listener: StorageChangeListener) => storageListeners.has(listener)),
      __dispatch: dispatchStorageChanges,
    },
  }

  const tabs = {
    query: vi.fn(async () => [] as chrome.tabs.Tab[]),
    sendMessage: vi.fn(async () => undefined as unknown),
    onRemoved: {
      addListener: vi.fn((listener: TabRemovedListener) => {
        tabRemovedListeners.add(listener)
      }),
      removeListener: vi.fn((listener: TabRemovedListener) => {
        tabRemovedListeners.delete(listener)
      }),
      hasListener: vi.fn((listener: TabRemovedListener) => tabRemovedListeners.has(listener)),
      __dispatch: (
        tabId: number,
        removeInfo: TabRemovedInfo = { windowId: 1, isWindowClosing: false },
      ) => {
        for (const listener of Array.from(tabRemovedListeners)) {
          listener(tabId, removeInfo)
        }
      },
    },
  }

  const action = {
    setBadgeBackgroundColor: vi.fn(async () => undefined),
    setBadgeText: vi.fn(async () => undefined),
    setTitle: vi.fn(async () => undefined),
  }

  const permissions = {
    request: vi.fn(async () => true),
  }

  return {
    storage,
    runtime,
    tabs,
    action,
    permissions,
  }
}

export type ChromeMock = ReturnType<typeof createChromeMock>

let activeMock: ChromeMock | undefined

export function installChromeMock(): ChromeMock {
  activeMock = createChromeMock()
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    writable: true,
    value: activeMock,
  })
  return activeMock
}

export function getChromeMock(): ChromeMock {
  if (!activeMock) {
    return installChromeMock()
  }
  return activeMock
}
