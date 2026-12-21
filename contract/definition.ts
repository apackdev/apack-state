// A public definition is also a value. Its data can alias a declaration, including
// hidden keys on it. Execution needs only enumerable names and no inherited entries.
// Keep that view private and share it across starts, including starts in another kernel.
import type { Def } from './index.ts'

export const entryTables: readonly string[] = Object.freeze([
  'answers',
  'arms',
  'calls',
  'holds',
  'starts',
  'follows',
  'loads',
])

const views = new WeakMap<object, Def>()
const declarations = new WeakSet<object>()

/** A configuration's size excludes the static declarations it points to. */
export const isDeclaration = (value: object): boolean => declarations.has(value)

type Table = Record<string, unknown>
// define has checked the prototypes. Leave malformed tables for the kernel to
// diagnose at the address being started, including arrays where a table belongs.
const table = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value)

const fields = (source: unknown, read?: (value: unknown, key: string) => unknown): unknown => {
  if (!table(source)) return source
  const out: Table = Object.create(null)
  for (const key of Object.keys(source)) out[key] = read ? read(source[key], key) : source[key]
  return Object.freeze(out)
}

// A declaration can also be an array in data, with its own iterator or 'every'.
// define has checked that each position is present and readable.
const list = (source: unknown): unknown =>
  Array.isArray(source) ? Object.freeze(Array.from({ length: source.length }, (_, i) => source[i])) : source

/** Called only for roots admitted by defined(). Neither addresses nor validation results are shared. */
export function declarationsOf(root: Def): Def {
  const ready = views.get(root)
  if (ready) return ready
  const building = new Map<Table, Table>()
  function state(source: unknown): Def {
    if (!table(source)) return source as Def
    const prior = building.get(source) ?? views.get(source)
    if (prior) return prior
    const out: Table = Object.create(null)
    building.set(source, out)
    return out as Def
  }
  const result = state(root)
  // Map iteration includes states discovered along the way. Queue each
  // shell once, even when a child starts its parent or itself.
  for (const [source, out] of building) {
    for (const key of Object.keys(source)) {
      const value = source[key]
      if (key === 'states') out[key] = fields(value, state)
      else if (key === 'postpones') out[key] = list(value)
      else if (key === 'data' || key === 'on' || key === 'internal' || key === 'write' || key === 'run')
        out[key] = fields(value)
      else if (entryTables.includes(key)) {
        out[key] = fields(value, (entry) =>
          fields(entry, (held, field) => {
            if (key === 'starts' && field === 'state') return state(held)
            if (field === 'from' && (key === 'starts' || key === 'follows' || key === 'loads')) return list(held)
            if (key === 'loads' && field === 'every') return fields(held)
            return held
          }),
        )
      } else out[key] = value
    }
    Object.freeze(out)
  }
  // A recursive start can already point back to its parent. Publish only
  // after every table in the graph is frozen, even if traversal throws.
  for (const [source, view] of building) {
    views.set(source, view)
    declarations.add(view)
  }
  return result
}
