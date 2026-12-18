// Read a graph in depth-first order without using the call stack. An entry in seen is
// either an active ancestor or a finished observation. Only finished entries can be shared.
import { capturePrototype, shareSamples } from '../contract/mirrors.ts'
import { Sample, inspect, check, failedRead, invalid, nonPlain, owned, type Reader } from '../contract/ownership.ts'

export const reader: Reader = (source, root, adapter, parent) => {
  const seen = new Map<object, Sample>()
  const visiting = new Set<object>()
  if (adapter?.keys) shareSamples(seen)
  const stack: Sample[] = []
  const result: Sample[] = []
  const ours = owned(reader)
  function visit(item: object): object {
    if (ours.has(item)) return item
    check(item)
    if (item === parent || visiting.has(item)) throw invalid(root, stack, 'holds itself, so it is not plain data')
    const prior = seen.get(item)
    if (prior) return prior
    const header = adapter?.header?.(item)
    let prototype: object | null
    try {
      prototype = header ? header.proto : capturePrototype(item)
    } catch {
      throw invalid(root, stack, 'is not plain data (non-plain object)')
    }
    const plain =
      !header?.fields && Array.isArray(item)
        ? prototype === Array.prototype
        : prototype === null || prototype === Object.prototype
    if (!plain || ArrayBuffer.isView(item)) {
      throw nonPlain(root, stack, item, prototype, adapter, seen, parent)
    }
    const entry = inspect(reader, item, prototype, adapter, header)
    seen.set(item, entry)
    visiting.add(item)
    stack.push(entry)
    return entry
  }
  try {
    visit(source)
    while (stack.length > 0) {
      const entry = stack[stack.length - 1]!
      if (entry.next === entry.keys.length) {
        entry.finish(root, stack)
        visiting.delete(entry.source)
        stack.pop()
        result.push(entry)
        continue
      }
      const key = entry.keys[entry.next++]!
      const field = entry.descriptor(key)
      if (!field) {
        entry.missing()
        continue
      }
      if (!('value' in field))
        throw invalid(root, stack, 'reads ' + String(key) + ' through a getter, so it is not one value')
      const child: unknown = field.value
      if (typeof child === 'function') throw invalid(root, stack, 'is not plain data (function)', key === 'then')
      // Compact missing descriptors as we go. Moving the whole tail after each gap would be quadratic.
      entry.keys[entry.count] = key
      const value =
        child !== null && typeof child === 'object' ? visit(entry.resolve(child, field, adapter, parent)) : child
      entry.add(key, value, !!field.enumerable)
    }
    return result
  } catch (error) {
    return failedRead(root, stack, error)
  }
}
