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
