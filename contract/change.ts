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
  static known(value: object): value is Change {
    return #read in value
  }
}
