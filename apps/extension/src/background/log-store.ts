export type SlacktorLogEntry = {
  id: string
  createdAt: number
  level: "info" | "error"
  scope: "translation" | "summary" | "quick-translation" | "background"
  message: string
  details?: Record<string, string | number | boolean | undefined>
}

const LOG_KEY = "slacktor-logs"
const MAX_LOG_ENTRIES = 200
let logQueue: Promise<void> = Promise.resolve()

export function writeLog(
  entry: Omit<SlacktorLogEntry, "id" | "createdAt">,
  options?: { apiKey?: string },
): Promise<void> {
  const next = logQueue.then(async () => {
    const stored = await chrome.storage.local.get(LOG_KEY)
    const logs = Array.isArray(stored[LOG_KEY]) ? (stored[LOG_KEY] as SlacktorLogEntry[]) : []
    logs.unshift({
      ...entry,
      message: redactSecrets(entry.message, options?.apiKey),
      ...(entry.details ? { details: redactDetails(entry.details, options?.apiKey) } : {}),
      id: crypto.randomUUID(),
      createdAt: Date.now(),
    })
    await chrome.storage.local.set({ [LOG_KEY]: logs.slice(0, MAX_LOG_ENTRIES) })
  })
  logQueue = next.catch(() => undefined)
  return logQueue
}

function redactDetails(
  details: NonNullable<SlacktorLogEntry["details"]>,
  apiKey?: string,
): NonNullable<SlacktorLogEntry["details"]> {
  const sanitized: NonNullable<SlacktorLogEntry["details"]> = {}
  for (const [key, value] of Object.entries(details)) {
    sanitized[key] = typeof value === "string" ? redactSecrets(value, apiKey) : value
  }
  return sanitized
}

export async function getLogs(): Promise<SlacktorLogEntry[]> {
  await logQueue
  const stored = await chrome.storage.local.get(LOG_KEY)
  return Array.isArray(stored[LOG_KEY]) ? (stored[LOG_KEY] as SlacktorLogEntry[]) : []
}

export function clearLogs(): Promise<void> {
  const next = logQueue.then(async () => {
    await chrome.storage.local.set({ [LOG_KEY]: [] })
  })
  logQueue = next.catch(() => undefined)
  return next
}

export function redactSecrets(value: string, apiKey?: string): string {
  let sanitized = value
  const trimmedKey = apiKey?.trim()
  if (trimmedKey && trimmedKey.length >= 4) {
    sanitized = sanitized.replaceAll(trimmedKey, "[REDACTED]")
  }
  return sanitized
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[REDACTED]")
}

export function safeEndpoint(value: string): string {
  try {
    const url = new URL(value)
    return `${url.origin}${url.pathname}`
  } catch {
    return "invalid-endpoint"
  }
}
