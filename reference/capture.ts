// Read a graph in depth-first order without using the call stack. An entry in seen is
// either an active ancestor or a finished observation. Only finished entries can be shared.
import { Sample, check, failedRead, invalid, kindOf, asynchronous, owned, type Reader } from '../contract/ownership.ts'

export const reader: Reader = (source, root, adapter) => {
  const seen = new Map<object, Sample>()
  const visiting = new Set<object>()
  const stack: Sample[] = []
  const result: Sample[] = []
  const ours = owned(reader)
  function visit(value: object): object {
    const item = adapter?.resolve(value) ?? value
    if (ours.has(item)) return item
    check(item)
    if (visiting.has(item)) throw invalid(root, stack, 'holds itself, so it is not plain data')
    const prior = seen.get(item)
    if (prior) return prior
    let prototype: object | null
    try {
      prototype = Object.getPrototypeOf(item)
    } catch {
      throw invalid(root, stack, 'is not plain data (non-plain object)')
    }
    const plain = Array.isArray(item)
      ? prototype === Array.prototype
      : prototype === null || prototype === Object.prototype
    if (!plain || ArrayBuffer.isView(item)) {
      const kind = kindOf(item, prototype)
      throw invalid(root, stack, 'is not plain data (' + kind + ')', kind === 'Promise' || asynchronous(prototype))
    }
    const entry = new Sample(item, prototype, Reflect.ownKeys(item))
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
        entry.finish()
        visiting.delete(entry.source)
        stack.pop()
        result.push(entry)
        continue
      }
      const key = entry.keys[entry.next++]!
      const field = Object.getOwnPropertyDescriptor(entry.source, key)
      if (!field) {
        entry.keys.splice(--entry.next, 1)
        continue
      }
      if (!('value' in field))
        throw invalid(root, stack, 'reads ' + String(key) + ' through a getter, so it is not one value')
      const child: unknown = field.value
      if (typeof child === 'function') throw invalid(root, stack, 'is not plain data (function)', key === 'then')
      entry.add(key, child !== null && typeof child === 'object' ? visit(child) : child, !!field.enumerable)
    }
    return result
  } catch (error) {
    return failedRead(root, stack, error)
  }
}
