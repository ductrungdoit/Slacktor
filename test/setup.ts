import "@testing-library/jest-dom/vitest"

import { cleanup } from "@testing-library/react"
import { IDBFactory, IDBKeyRange } from "fake-indexeddb"
import { afterEach, beforeEach, vi } from "vitest"

import { installChromeMock } from "./chrome-mock"

Object.defineProperty(globalThis, "IDBKeyRange", {
  configurable: true,
  writable: true,
  value: IDBKeyRange,
})

class ResizeObserverStub {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

if (typeof globalThis.ResizeObserver === "undefined") {
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: ResizeObserverStub,
  })
}

if (typeof Element !== "undefined") {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
}

export function setMatchMediaMatches(matches: boolean): {
  dispatchChange: (nextMatches: boolean) => void
} {
  let currentMatches = matches
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  const matchMediaMock = vi.fn((query: string) => ({
    get matches() {
      return currentMatches
    },
    media: query,
    onchange: null,
    addListener: vi.fn((listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener)
    }),
    removeListener: vi.fn((listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener)
    }),
    addEventListener: vi.fn((_event: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener)
    }),
    removeEventListener: vi.fn((_event: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener)
    }),
    dispatchEvent: vi.fn(() => true),
  }))

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: matchMediaMock,
  })

  return {
    dispatchChange(nextMatches: boolean) {
      currentMatches = nextMatches
      const event = {
        matches: nextMatches,
        media: "(prefers-color-scheme: dark)",
      } as MediaQueryListEvent
      for (const listener of Array.from(listeners)) {
        listener(event)
      }
    },
  }
}

beforeEach(() => {
  installChromeMock()

  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    writable: true,
    value: new IDBFactory(),
  })

  localStorage.clear()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
  for (const attr of Array.from(document.documentElement.attributes)) {
    document.documentElement.removeAttribute(attr.name)
  }

  setMatchMediaMatches(false)

  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    writable: true,
    value: {
      writeText: vi.fn(async () => undefined),
      readText: vi.fn(async () => ""),
    },
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
