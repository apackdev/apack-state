// These are the actual shallow constructors used to install running state and its nested tables.
import { own, type Fields, type History, type Reader } from '../contract/ownership.ts'

declare const reader: Reader
declare const history: History
const data = { entry: { n: 0 } }
const checked = history.take(data)
const fields: Fields = { entry: checked.entry }
own(reader, { data: own(reader, fields) })
history.own({ entry: history.take(data.entry), n: 1 })
// @ts-expect-error A field added during a state change must already be captured too.
fields['other'] = data.entry
// @ts-expect-error The running state cannot adopt a caller's nested data.
own(reader, data)
// @ts-expect-error Freezing the caller's container does not establish ownership of its children.
own(reader, { data: Object.freeze(data) })
// @ts-expect-error The history's constructor cannot bless a newly inserted mutable child.
history.own({ entry: data.entry })
// @ts-expect-error A spread produces a new, unchecked object.
own(reader, { data: { ...checked, entry: data.entry } })
