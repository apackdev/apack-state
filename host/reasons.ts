// Why something failed, as text, whatever it threw: reading it never throws and never runs twice.

/**
 * Has an error keep nothing but its text. An engine keeps every function an error was made under until the stack is
 * first read, and whoever is handed one can keep it for ever.
 */
export const detachError = (error: unknown): void => {
  try {
    void (error as { readonly stack?: unknown } | null | undefined)?.stack
  } catch {
    // What formats a stack is the program's to replace, and it can throw
  }
}

export const safeText = (value: unknown): string => {
  try {
    return String(value)
  } catch {
    try {
      return Object.prototype.toString.call(value)
    } catch {
      return '[unprintable]'
    }
  }
}

export const safeReason = (value: unknown): string => {
  try {
    if (value instanceof Error) return safeText(value.message)
  } catch {
    // Revoked proxy or throwing instanceof / message getter
  }
  return safeText(value)
}
