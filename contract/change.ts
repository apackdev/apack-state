import type { Adapter } from './ownership.ts'

// An edit can put draft proxies inside a caller's object. Resolve them during the
// kernel's capture, even when the state came from a second copy of the package.
// Only the fresh table of edited fields is a key, never the caller's object.
const DRAFTS = Symbol.for('@apackdev/state/drafts/v1')
const shared = globalThis as { [DRAFTS]?: WeakMap<object, Adapter> }
const drafts = (shared[DRAFTS] ??= new WeakMap<object, Adapter>())

export function registerDrafts(data: object, resolve: Adapter['resolve']): void {
  drafts.set(data, { resolve, untracked: (run) => run() })
}

export function draftsOf(data: unknown): Adapter | undefined {
  return typeof data === 'object' && data !== null ? drafts.get(data) : undefined
}

// A change inspected by the typed door while looking for a draft. It lives only until
// the kernel takes the result, and never marks a user-supplied object as inspected.
export class Change {
  // oxlint-disable-next-line no-unused-private-class-members -- the presence check below is the only read
  #read = true
  readonly at: unknown
  readonly data: unknown
  constructor(at: unknown, data: unknown) {
    this.at = at
    this.data = data
  }
  // A computed destination is executable control flow. Preserve its receiver, but
  // defer it until the handler scope is closed and the plain data has been captured.
  static computed(source: object, get: () => unknown, data: unknown): Change {
    const result = new Change(undefined, data)
    Object.defineProperty(result, 'at', { get: () => Reflect.apply(get, source, []) })
    return result
  }
  static known(value: object): value is Change {
    return #read in value
  }
}
