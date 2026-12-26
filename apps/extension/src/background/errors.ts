export class LocalGuardError extends Error {
  readonly kind: "guard" | "unconfigured"

  constructor(message: string, kind: "guard" | "unconfigured" = "guard") {
    super(message)
    this.name = "LocalGuardError"
    this.kind = kind
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError"
}
