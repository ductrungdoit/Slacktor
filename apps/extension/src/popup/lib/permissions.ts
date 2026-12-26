import { validateProviderBaseUrl } from "../../shared/settings"

const PROTECTED_HOST_ORIGINS = new Set(["https://app.slack.com/*"])

export function toProviderOriginPattern(endpoint: string): string {
  const validation = validateProviderBaseUrl(endpoint)
  if (!validation.ok) {
    throw new Error(validation.error)
  }
  return `${validation.url.protocol}//${validation.url.hostname}/*`
}

// Requests the optional host permission Slacktor needs to call a
// user-configured AI endpoint. Only HTTPS endpoints, or HTTP on localhost,
// are allowed (mirrors the manifest's optional_host_permissions).
export async function requestProviderPermission(endpoint: string): Promise<void> {
  const originPattern = toProviderOriginPattern(endpoint)
  const granted = await chrome.permissions.request({ origins: [originPattern] })
  if (!granted) throw new Error("Permission was not granted for this AI endpoint.")
}

export async function revokeStaleProviderPermissions(keepEndpoint?: string): Promise<void> {
  if (
    typeof chrome.permissions?.getAll !== "function" ||
    typeof chrome.permissions?.remove !== "function"
  ) {
    return
  }

  let keepOrigin: string | undefined
  if (keepEndpoint?.trim()) {
    try {
      keepOrigin = toProviderOriginPattern(keepEndpoint)
    } catch {
      keepOrigin = undefined
    }
  }

  try {
    const { origins = [] } = await chrome.permissions.getAll()
    const staleOrigins = origins.filter(
      (origin) =>
        !PROTECTED_HOST_ORIGINS.has(origin) &&
        origin !== keepOrigin &&
        (origin.startsWith("https://") ||
          origin.startsWith("http://localhost/") ||
          origin.startsWith("http://127.0.0.1/")),
    )
    if (staleOrigins.length > 0) {
      await chrome.permissions.remove({ origins: staleOrigins })
    }
  } catch {
    // Best-effort cleanup; ignore permission API errors when revoking stale origins.
  }
}
