// Open ancestors use a null entry. An object already completed contributes the same sample
// on every later edge. Flat inputs and inputs whose children are owned need no lookup table.
import {
  Sample,
  inspect,
  type Adapter,
  check,
  invalid,
  kindOf,
  asynchronous,
  failedRead,
  owned,
  type Reader,
} from '../contract/ownership.ts'

function enter(value: object, root: string, open: Sample[], adapter?: Adapter): Sample {
  check(value)
  let proto: object | null
  try {
    proto = Object.getPrototypeOf(value)
  } catch {
    throw invalid(root, open, 'is not plain data (non-plain object)')
  }
  if (
    ArrayBuffer.isView(value) ||
    (Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
  ) {
    const kind = kindOf(value, proto)
    throw invalid(root, open, 'is not plain data (' + kind + ')', kind === 'Promise' || asynchronous(proto))
  }
  return inspect(reader, value, proto, adapter)
}

export const reader: Reader = (source, root, adapter) => {
  const open: Sample[] = []
  let visited: Map<object, Sample | null> | undefined
  let done: Sample[] | undefined
  try {
    open.push(enter(source, root, open, adapter))
    while (true) {
      const node = open[open.length - 1]!
      if (node.next === node.keys.length) {
        // A trap can report a key with no descriptor. Compact once, even for a long run of missing fields.
        if (node.fields.length < node.keys.length) node.keys.length = node.fields.length
        node.finish(root, open)
        if (!visited) return open
        open.pop()
        visited.set(node.source, node)
        ;(done ??= []).push(node)
        if (!open.length) return done
        continue
      }
      const key = node.keys[node.next++]!
      const field = Reflect.getOwnPropertyDescriptor(node.source, key)
      if (!field) continue
      if (!('value' in field))
        throw invalid(root, open, 'reads ' + String(key) + ' through a getter, so it is not one value')
      let child: unknown = field.value
      if (typeof child === 'function') throw invalid(root, open, 'is not plain data (function)', key === 'then')
      if (typeof child === 'object' && child !== null) {
        const object = adapter ? adapter.resolve(child) : child
        if (ours.has(object)) child = object
        else {
          visited ??= new Map([[source, null]])
          const known = visited.get(object)
          if (known === null) throw invalid(root, open, 'holds itself, so it is not plain data')
          if (known) child = known
          else {
            const next = enter(object, root, open, adapter)
            visited.set(object, null)
            open.push(next)
            child = next
          }
        }
      }
      if (node.fields.length !== node.next - 1) node.keys[node.fields.length] = key
      node.add(key, child, !!field.enumerable)
    }
  } catch (error) {
    return failedRead(root, open, error)
  }
}
const ours = owned(reader)
