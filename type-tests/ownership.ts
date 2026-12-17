// A top-level freeze or a structurally equal object from a caller is no proof of capture.
import type { Data } from '../contract/index.ts'
import type { History, Owned } from '../contract/ownership.ts'

declare const history: History
declare const accept: (data: Owned<Data>) => void
const data = { entry: { n: 0 } }
accept(history.take(data))
// @ts-expect-error An unchecked object cannot become a running state's data.
accept(data)
// @ts-expect-error Freezing the caller's container does not establish ownership of its children.
accept(Object.freeze(data))
