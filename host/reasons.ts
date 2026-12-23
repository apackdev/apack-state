// Why something failed, as text, whatever it threw: reading it never throws and never runs twice.

/**
 * Has why a signal was aborted keep nothing but its text. An engine keeps every function an error was made under until
 * the stack is first read, and whoever is handed a signal can keep it for ever.
 */
export const detachReason = (signal: object | undefined): void => {
  try {
    void (signal as { readonly reason?: { readonly stack?: unknown } } | undefined)?.reason?.stack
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
