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

// A table can also appear in data, where its values must stay untouched. Give each
// interpretation its own lookup, local to this walk so it cannot retain a graph.
const tables = (read?: (value: unknown, key: string) => unknown) => {
  let seen: Map<Table, Table> | undefined
  return (source: unknown): unknown => {
    if (!table(source)) return source
    const prior = seen?.get(source)
    if (prior) return prior
    const out: Table = Object.create(null)
    for (const key of Object.keys(source)) out[key] = read ? read(source[key], key) : source[key]
    ;(seen ??= new Map()).set(source, out)
    return Object.freeze(out)
  }
}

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
  // Lists in data can have their own iterator or 'every'. Only share the
  // indexed copy across declarations, leaving the public list alone.
  let lists: Map<unknown[], readonly unknown[]> | undefined
  function list(source: unknown): unknown {
    if (!Array.isArray(source)) return source
    const prior = lists?.get(source)
    if (prior) return prior
    const copy = Object.freeze(Array.from({ length: source.length }, (_, i) => source[i]))
    ;(lists ??= new Map()).set(source, copy)
    return copy
  }
  const flat = tables()
  const children = tables(state)
  const entries = tables(flat)
  const from = (held: unknown, field: string) => (field === 'from' ? list(held) : held)
  const starts = tables(tables((held, field) => (field === 'state' ? state(held) : from(held, field))))
  const withFrom = tables(tables(from))
  const loads = tables(tables((held, field) => (field === 'every' ? flat(held) : from(held, field))))
  const result = state(root)
  // Map iteration includes states discovered along the way. Queue each
  // shell once, even when a child starts its parent or itself.
  for (const [source, out] of building) {
    for (const key of Object.keys(source)) {
      const value = source[key]
      if (key === 'states') out[key] = children(value)
      else if (key === 'postpones') out[key] = list(value)
      else if (key === 'data' || key === 'on' || key === 'internal' || key === 'write' || key === 'run')
        out[key] = flat(value)
      else if (key === 'starts') out[key] = starts(value)
      else if (key === 'follows' || key === 'holds') out[key] = withFrom(value)
      else if (key === 'loads') out[key] = loads(value)
      else if (entryTables.includes(key)) out[key] = entries(value)
      else out[key] = value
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
