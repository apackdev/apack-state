import type { Value } from '../contract/index.ts'

/** Only a route-driven send asks the host to retain its own result across a flush. */
export interface Delivery {
  published?: { readonly value: Value | undefined; readonly changed: boolean; readonly run: number | undefined }
  /** Last visible value in a grouped publication, before any subscriber inputs run. */
  batchEnd?: Value | undefined
}

// Match the next synchronous dispatch on this reader, even when a decorator wraps its promise.
// Consume before calling out so a reentrant user send never inherits the route's receipt.
const observing = new WeakMap<object, Delivery>()

export const observeDelivery = <T>(reader: object, receipt: Delivery, send: () => T): T => {
  const outer = observing.get(reader)
  observing.set(reader, receipt)
  try {
    return send()
  } finally {
    if (outer) observing.set(reader, outer)
    else observing.delete(reader)
  }
}

export const takeDelivery = (reader: object): Delivery | undefined => {
  const receipt = observing.get(reader)
  if (receipt) observing.delete(reader)
  return receipt
}
