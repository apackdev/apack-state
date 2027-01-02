// Why something failed, as text, whatever it threw: reading it never throws and never runs twice.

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
