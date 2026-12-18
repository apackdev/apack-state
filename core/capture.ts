// Open ancestors store their stack index. An object already completed contributes the same sample
// on every later edge. Flat inputs and inputs whose children are owned need no lookup table.
import { capturePrototype, shareSamples } from '../contract/mirrors.ts'
import {
  Sample,
  inspect,
  type Adapter,
  check,
  invalid,
  nonPlain,
  failedRead,
  owned,
  type Reader,
} from '../contract/ownership.ts'

function enter(
  value: object,
  root: string,
  open: Sample[],
  parent?: object,
  adapter?: Adapter,
  visited?: Map<object, Sample | number>,
): Sample {
  if (value === parent) throw invalid(root, open, 'holds itself, so it is not plain data')
  check(value)
  const header = adapter?.header?.(value)
  let proto: object | null
  try {
    proto = header ? header.proto : capturePrototype(value)
  } catch {
    throw invalid(root, open, 'is not plain data (non-plain object)')
  }
  if (
    ArrayBuffer.isView(value) ||
    (!header?.fields && Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
  ) {
    throw nonPlain(root, open, value, proto, adapter, visited, parent)
  }
  return inspect(reader, value, proto, adapter, header)
}

export const reader: Reader = (source, root, adapter, parent) => {
  let open: Sample[] = []
  let visited: Map<object, Sample | number> | undefined
  let done: Sample[] | undefined
  try {
    open = [enter(source, root, open, parent, adapter)]
    // Resolving the very first edge may read a projection of the root
    // itself, before a second outside node warrants a visited index.
    if (adapter?.keys) shareSamples(undefined, open)
    while (true) {
      const node = open[open.length - 1]!
      if (node.next === node.keys.length) {
        node.finish(root, open)
        if (!visited) return open
        open.pop()
        visited.set(node.source, node)
        ;(done ??= []).push(node)
        if (!open.length) return done
        continue
      }
      const key = node.keys[node.next++]!
      const field = node.descriptor(key)
      if (!field) {
        node.missing()
        continue
      }
      if (!('value' in field))
        throw invalid(root, open, 'reads ' + String(key) + ' through a getter, so it is not one value')
      let child: unknown = field.value
      if (typeof child === 'function') throw invalid(root, open, 'is not plain data (function)', key === 'then')
      if (typeof child === 'object' && child !== null) {
        const object = node.resolve(child, field, adapter, parent)
        if (ours.has(object)) child = object
        else {
          if (!visited) {
            visited = new Map([[source, 0]])
            if (adapter?.keys) shareSamples(visited, open)
          }
          const known = visited.get(object)
          if (typeof known === 'number') throw invalid(root, open, 'holds itself, so it is not plain data')
          if (known) child = known
          else {
            const next = enter(object, root, open, parent, adapter, visited)
            visited.set(object, open.length)
            open.push(next)
            child = next
          }
        }
      }
      if (node.count !== node.next - 1) node.keys[node.count] = key
      node.add(key, child, !!field.enumerable)
    }
  } catch (error) {
    return failedRead(root, open, error)
  }
}
const ours = owned(reader)
