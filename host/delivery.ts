// A route-driven send can publish alongside a later UI event in one durability flush. By the time
// its Promise callback runs, read() already returns the later value. Only snapshot observed sends.
import type { Value } from '../contract/index.ts'

type Delivery = { value?: Value | undefined; changed?: boolean }
const deliveries = new WeakMap<PromiseLike<unknown>, Delivery>()
const readers = new WeakSet<object>()

/** Identify readers of the host's frozen Value. Custom projections may have a completely different shape. */
export const snapshotReader = <T extends object>(reader: T): T => {
  readers.add(reader)
  return reader
}

export const observeDelivery = (reader: object, sent: PromiseLike<unknown>): Delivery | undefined => {
  if (!readers.has(reader)) return undefined
  const delivery: Delivery = {}
  deliveries.set(sent, delivery)
  return delivery
}

export const takeDelivery = (sent: Promise<void>): Delivery | undefined => {
  const delivery = deliveries.get(sent)
  if (delivery) deliveries.delete(sent)
  return delivery
}
