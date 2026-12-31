// What a state starts, follows and loads is asked from the fields its `from` names, and `args` is given those fields
// and no other: one for each key of a field is given its key first. Each refusal is under the `@ts-expect-error` that
// fails the build if it compiles. Nothing here runs.
import { given } from '../contract/index.ts'
import { state, defineNet } from '../door/index.ts'

type Items = {
  here: {}
  peers: {}
  views: { items: { list: { args: { ids: readonly string[] }; rows: number }; all: { rows: number } } }
}
type S = { data: { ids: string[]; byId: Record<string, string>; rev: number; note: string } }
const data: S['data'] = { ids: [], byId: {}, rev: 0, note: '' }
const define = defineNet<Items>().state<S>()
const plain = state<S>()
const kid = state<{ given: { id: string } }>()({ data: { id: given } })

declare const worked: readonly 'ids'[]
declare const some: boolean
declare const untypedFrom: any
declare const heldRev: readonly 'rev'[]
declare const maybeRev: readonly 'rev'[] | undefined
// Options held in a constant of a type written out, one of them left out. A `from` that may be left out says it may be
// `undefined`, which is what an optional field's type leaves out under `exactOptionalPropertyTypes`
type Ids = { ids: readonly string[] }
declare const heldOptions: {
  feature: 'items'
  view: 'all'
  each: 'ids'
  args?: (id: string) => undefined
  updated: () => void
}
declare const heldOptionsFrom: {
  feature: 'items'
  view: 'list'
  each: 'ids'
  from: readonly 'rev'[]
  args: (id: string, from: { readonly rev: number }) => Ids
  updated: () => void
}
declare const heldOptionsMaybeFrom: {
  feature: 'items'
  view: 'list'
  each: 'ids'
  from?: readonly 'rev'[] | undefined
  args: (id: string, from: { readonly rev: number } | undefined) => Ids
  updated: () => void
}
declare const heldOptionsMaybeFromRead: {
  feature: 'items'
  view: 'list'
  each: 'ids'
  from?: readonly 'rev'[] | undefined
  args: (id: string, from: { readonly rev: number }) => Ids
  updated: () => void
}
declare const heldOptionsUnkeyed: {
  feature: 'items'
  view: 'list'
  from: readonly 'rev'[]
  args: (from: { readonly rev: number }) => Ids
  updated: () => void
}

// A view the net names
// holds: reconcile.from-narrows-args
export const followed = [
  define({
    data,
    follows: (follow) => ({
      list: follow({ feature: 'items', view: 'list', from: ['ids'], args: ({ ids }) => ({ ids }), updated: () => {} }),
      allFrom: follow({ feature: 'items', view: 'all', from: ['rev'], updated: () => {} }),
      allEach: follow({ feature: 'items', view: 'all', each: 'ids', updated: () => {} }),
      allTable: follow({ feature: 'items', view: 'all', each: 'byId', updated: () => {} }),
      // One for each key, asked again when a field it names changes: the key comes first, typed, and then those fields
      both: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'],
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: (_rows, { key }) => void key.toUpperCase(),
      }),
      // A key there is nothing to follow for is skipped as a single view is: `args` gives nothing
      skipped: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        args: (id) => (id ? { ids: [id] } : null),
        updated: () => {},
      }),
      // One for each key that says it names fields, and names none, is given its key and then an empty table
      eachNone: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: [],
        args: (id, from) => ({ ids: [id, ...Object.keys(from)] }),
        updated: () => {},
      }),
      // A `from` written as `undefined` is no `from`: one for each key is given its key alone
      eachUndefined: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: undefined,
        args: (id) => ({ ids: [id] }),
        updated: () => {},
      }),
      // A `from` that may be `undefined` gives the fields it names where it is there, and `undefined` where it is not
      eachMaybe: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: some ? ['rev'] : undefined,
        args: (id, from) => ({ ids: [id, from === undefined ? '' : from.rev.toFixed()] }),
        updated: () => {},
      }),
      eachMaybeAlone: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: some ? ['rev'] : undefined,
        args: (id) => ({ ids: [id] }),
        updated: () => {},
      }),
      // The fields named are held in a constant: it is given its key and then those fields
      eachHeld: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: heldRev,
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: () => {},
      }),
      eachMaybeHeld: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: maybeRev,
        args: (id, from) => ({ ids: [id, from ? from.rev.toFixed() : ''] }),
        updated: () => {},
      }),
      // A `from` of type `any` says nothing of there being fields, so one for each key is given its key alone
      eachUntyped: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: untypedFrom,
        args: (id) => ({ ids: [id] }),
        updated: () => {},
      }),
      // Fields named in a tuple that cannot be written to are named all the same
      eachFixed: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'] as const,
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: () => {},
      }),
      // Options held in a constant are taken as they are typed, what they leave out included
      eachOptions: follow(heldOptions),
      eachOptionsFrom: follow(heldOptionsFrom),
      eachOptionsMaybeFrom: follow(heldOptionsMaybeFrom),
      options: follow(heldOptionsUnkeyed),
      // Given its type arguments outright: the feature, the view, the fields it may name, and the field of its keys
      eachOutrightNamed: follow<'items', 'list', 'rev' | 'ids', 'ids'>({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'],
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: () => {},
      }),
      eachOutrightAlone: follow<'items', 'list', never, 'ids'>({
        feature: 'items',
        view: 'list',
        each: 'ids',
        args: (id) => ({ ids: [id] }),
        updated: () => {},
      }),
      outright: follow<'items', 'list', 'ids'>({
        feature: 'items',
        view: 'list',
        from: ['ids'],
        args: ({ ids }) => ({ ids }),
        updated: () => {},
      }),
      outrightNull: follow<'items', 'list', 'ids'>({
        feature: 'items',
        view: 'list',
        from: ['ids'],
        args: ({ ids }) => (ids.length > 0 ? { ids } : null),
        updated: () => {},
      }),
      outrightNothing: follow<'items', 'list', 'ids'>({
        feature: 'items',
        view: 'list',
        from: ['ids'],
        args: ({ ids }) => (ids.length > 0 ? { ids } : undefined),
        updated: () => {},
      }),
      // One asked from fields alone is given a table whatever its `from`: with none, an empty one
      undefinedFrom: follow({
        feature: 'items',
        view: 'list',
        from: undefined,
        args: (from) => ({ ids: Object.keys(from) }),
        updated: () => {},
      }),
      noFrom: follow({
        feature: 'items',
        view: 'list',
        args: (from) => ({ ids: Object.keys(from) }),
        updated: () => {},
      }),
      held: follow({
        feature: 'items',
        view: 'list',
        from: heldRev,
        args: ({ rev }) => ({ ids: [rev.toFixed()] }),
        updated: () => {},
      }),
      maybe: follow({
        feature: 'items',
        view: 'list',
        from: some ? ['rev'] : undefined,
        args: ({ rev }) => ({ ids: [rev === undefined ? '' : rev.toFixed()] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error a note is neither a list nor a table, so it cannot say which to follow
      noted: follow({ feature: 'items', view: 'list', each: 'note', args: (id) => ({ ids: [id] }), updated: () => {} }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      unnamed: follow({
        feature: 'items',
        view: 'list',
        from: ['rev'],
        // @ts-expect-error it reads the note, which it did not name: a field it does not name is not there to read
        args: ({ note }) => ({ ids: [note] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error the state has no such field to ask from
      missing: follow({ feature: 'items', view: 'all', from: ['locale'], updated: () => {} }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error one for each key is asked again from fields the state has, and it has no locale
      eachMissing: follow({ feature: 'items', view: 'all', each: 'ids', from: ['locale'], updated: () => {} }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachUnnamed: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'],
        // @ts-expect-error one for each key reads the note, which it did not name
        args: (id, { note }) => ({ ids: [id, note] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachAlone: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        // @ts-expect-error one for each key that names no fields is given its key alone
        args: (id, from) => ({ ids: [id, ...Object.keys(from)] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error one for each key of a field is not also asked again from that same field
      eachTwice: follow({ feature: 'items', view: 'all', each: 'ids', from: ['ids'], updated: () => {} }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error nor where the fields it names are worked out
      eachTwiceWorkedOut: follow({ feature: 'items', view: 'all', each: 'ids', from: worked, updated: () => {} }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachMaybeTwice: follow({
        feature: 'items',
        view: 'all',
        each: 'ids',
        // @ts-expect-error nor where they may be `undefined`
        from: some ? ['ids'] : undefined,
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error whether there is one view or one for each key cannot go by a value
      eachMaybe: follow({ feature: 'items', view: 'all', each: some ? 'ids' : undefined, updated: () => {} }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachNoneRead: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: [],
        // @ts-expect-error one for each key that names none of its fields has none of them to read
        args: (id, { rev }) => ({ ids: [id, String(rev)] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachUndefinedRead: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: undefined,
        // @ts-expect-error one for each key whose `from` is `undefined` names no fields, and is given its key alone
        args: (id, from) => ({ ids: [id, ...Object.keys(from)] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachMaybeRead: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: some ? ['rev'] : undefined,
        // @ts-expect-error one whose `from` may be `undefined` may be given no fields, so they are not read unasked
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachMaybeUnasked: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: some ? ['rev'] : undefined,
        // @ts-expect-error fields that may not be there are not read as though they were
        args: (id, from) => ({ ids: [id, from.rev.toFixed()] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachMaybeHeldRead: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: maybeRev,
        // @ts-expect-error fields named in a constant that may be `undefined` may not be given
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachMaybeMissing: follow({
        feature: 'items',
        view: 'all',
        each: 'ids',
        // @ts-expect-error a `from` that may be `undefined` is held to the fields the state has all the same
        from: some ? ['revision'] : undefined,
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachUntypedRead: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: untypedFrom,
        // @ts-expect-error a `from` of type `any` does not say there are fields, so none are read
        args: (id, { rev }) => ({ ids: [id, String(rev)] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachUntypedAfter: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: untypedFrom,
        // @ts-expect-error nor is anything given after the key
        args: (id: string, _after: unknown) => ({ ids: [id] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      // @ts-expect-error options whose `from` may be left out have an `args` that may be given no fields
      eachOptionsMaybeFromRead: follow(heldOptionsMaybeFromRead),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachMisspelt: follow({
        feature: 'items',
        view: 'all',
        each: 'ids',
        from: [],
        // @ts-expect-error a view has no such option, with fields named or with none
        udpated: () => {},
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachOutright: follow<'items', 'list', 'rev' | 'ids', 'ids'>({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'],
        // @ts-expect-error given its type arguments outright, one for each key is not given the field its keys come from
        args: (id, { ids }) => ({ ids: [id, ...ids] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachOutrightAloneRead: follow<'items', 'list', never, 'ids'>({
        feature: 'items',
        view: 'list',
        each: 'ids',
        // @ts-expect-error given its type arguments outright with no fields to name, it has none to be given
        args: (id, from) => ({ ids: [id, ...Object.keys(from)] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      eachOutrightUndefined: follow<'items', 'list', 'rev', 'ids'>({
        feature: 'items',
        view: 'list',
        each: 'ids',
        // @ts-expect-error given the fields it names outright, it is written with them: `undefined` would give none
        from: undefined,
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: () => {},
      }),
    }),
  }),
  define({
    data,
    follows: (follow) => ({
      maybeRead: follow({
        feature: 'items',
        view: 'list',
        from: some ? ['rev'] : undefined,
        // @ts-expect-error fields whose `from` may be `undefined` may each not be there
        args: ({ rev }) => ({ ids: [rev.toFixed()] }),
        updated: () => {},
      }),
    }),
  }),
]

// holds: reconcile.from-narrows-args
export const listOfText = [
  state<{ data: { ids: number[] } }>()({
    data: { ids: [] },
    // @ts-expect-error a list of numbers gives no keys
    follows: (follow) => ({ f: follow({ feature: 'x', view: 'v', each: 'ids', updated: () => {} }) }),
  }),
]

// A view of a definition that says nothing of what it can reach: what it is given is what `args` gives
// holds: reconcile.from-narrows-args
export const followedUntyped = [
  plain({
    data,
    follows: (follow) => ({
      both: follow({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'],
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: (_rows, { key }) => void key.toUpperCase(),
      }),
      outright: follow<{ ids: readonly string[] }, number, 'rev', 'ids'>({
        feature: 'items',
        view: 'list',
        each: 'ids',
        from: ['rev'],
        args: (id, { rev }) => ({ ids: [id, rev.toFixed()] }),
        updated: (rows) => void rows.toFixed(),
      }),
    }),
  }),
  plain({
    data,
    follows: (follow) => ({
      // @ts-expect-error it reads the note, which it did not name
      unnamed: follow({ feature: 'items', view: 'list', from: ['rev'], args: ({ note }) => note, updated: () => {} }),
    }),
  }),
  plain({
    data,
    follows: (follow) => ({
      // @ts-expect-error one for each key that names no fields is given its key alone
      alone: follow({ feature: 'items', view: 'list', each: 'ids', args: (id, from) => [id, from], updated: () => {} }),
    }),
  }),
]

// A read of the state's own
// holds: reconcile.from-narrows-args
export const loaded = [
  plain({
    data,
    loads: (load) => ({
      single: load({ from: ['ids'], args: ({ ids }) => ids, work: (ids) => ids.length, done: () => {} }),
      // One for each key, asked again when a field it names changes: the key comes first, typed, and then those fields
      both: load({
        each: 'ids',
        from: ['rev'],
        args: (id, { rev }) => `${id}@${rev}`,
        work: (asked) => asked.length,
        done: (_outcome, { key }) => void key.toUpperCase(),
      }),
      alone: load({ each: 'byId', args: (id) => id, work: (id) => id.length, done: () => {} }),
      eachNone: load({
        each: 'ids',
        from: [],
        args: (id, from) => [id, ...Object.keys(from)],
        work: () => 1,
        done: () => {},
      }),
      eachUndefined: load({ each: 'ids', from: undefined, args: (id) => id, work: () => 1, done: () => {} }),
      eachMaybe: load({
        each: 'ids',
        from: some ? ['rev'] : undefined,
        args: (id, from) => (from === undefined ? id : `${id}@${from.rev}`),
        work: () => 1,
        done: () => {},
      }),
      eachHeld: load({
        each: 'ids',
        from: heldRev,
        args: (id, { rev }) => `${id}@${rev}`,
        work: () => 1,
        done: () => {},
      }),
      eachUntyped: load({ each: 'ids', from: untypedFrom, args: (id) => id, work: () => 1, done: () => {} }),
      eachFixed: load({
        each: 'ids',
        from: ['rev'] as const,
        args: (_id, { rev }) => rev,
        work: () => 1,
        done: () => {},
      }),
      // Given its type arguments outright: what work takes, gives and reports, then the fields and the field of keys
      outright: load<string, number, never, 'rev' | 'ids', 'ids'>({
        each: 'ids',
        from: ['rev'],
        args: (id, { rev }) => `${id}@${rev}`,
        work: (asked) => asked.length,
        done: () => {},
      }),
      undefinedFrom: load({ from: undefined, args: (from) => Object.keys(from), work: () => 1, done: () => {} }),
      noFrom: load({ args: (from) => Object.keys(from), work: () => 1, done: () => {} }),
      maybe: load({ from: maybeRev, args: ({ rev }) => rev ?? 0, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error it reads the note, which it did not name
      unnamed: load({ from: ['rev'], args: ({ note }) => note, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error a note is neither a list nor a table, so it cannot say which to read
      noted: load({ each: 'note', args: (id) => id, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error one for each key that names no fields is given its key alone
      alone: load({ each: 'ids', args: (id, from) => [id, from], work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error one for each key is given its key first, which is text, and the fields it named after it
      keyless: load({ each: 'ids', from: ['rev'], args: ({ rev }) => rev, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error one for each key of a field is not also asked again from that same field
      twice: load({ each: 'ids', from: ['ids'], work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error whether there is one read or one for each key cannot go by a value
      maybeKeyed: load({ each: some ? 'ids' : undefined, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error fields whose `from` may be `undefined` may each not be there
      maybeRead: load({ from: maybeRev, args: ({ rev }) => rev.toFixed(), work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error a `from` of type `any` gives no fields to one asked once either
      untypedRead: load({ from: untypedFrom, args: ({ rev }) => rev, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      // @ts-expect-error a read has no such option
      misspelt: load({ each: 'ids', from: [], dnoe: () => {}, work: () => 1, done: () => {} }),
    }),
  }),
  plain({
    data,
    loads: (load) => ({
      outrightUnnamed: load<string, number, never, 'rev' | 'ids', 'ids'>({
        each: 'ids',
        from: ['rev'],
        // @ts-expect-error given its type arguments outright, one for each key is not given the field its keys come from
        args: (_id, { ids }) => ids.join(),
        work: (asked) => asked.length,
        done: () => {},
      }),
    }),
  }),
]

// A state this one starts is given what it starts with once, so it reads its starter's data, all of it, as it is then:
// one for each key is given its key first. `from` says only what starts it again.
type Kid = { given: { id: string } }
// holds: reconcile.from-narrows-args
export const started = [
  plain({
    data,
    starts: (start) => ({
      one: start({ args: (data) => ({ id: data.note }), state: kid }),
      each: start({ each: 'ids', args: (id, data) => ({ id: data.byId[id] ?? id }), state: kid }),
      alone: start({ each: 'byId', args: (id) => ({ id }), state: kid }),
      again: start({ from: ['rev'], args: (data) => ({ id: `${data.note}@${data.rev}` }), state: kid }),
      eachAgain: start({ each: 'ids', from: ['rev'], args: (id, data) => ({ id: `${id}@${data.rev}` }), state: kid }),
      // Given its type arguments outright: the started state's types first, then the fields that start it again
      outright: start<Kid, never, {}, { id: string }, 'rev'>({
        from: ['rev'],
        args: (data) => ({ id: data.note }),
        state: kid,
      }),
    }),
  }),
  plain({
    data,
    starts: (start) => ({
      // @ts-expect-error what it reads of its starter's data it cannot change
      pushes: start({ args: (data) => ({ id: String(data.ids.push('x')) }), state: kid }),
    }),
  }),
  plain({
    data,
    starts: (start) => ({
      // @ts-expect-error one for each key is given its key first, which is text, and the data after it
      keyless: start({ each: 'ids', args: ({ note }) => ({ id: note }), state: kid }),
    }),
  }),
  plain({
    data,
    starts: (start) => ({
      // @ts-expect-error what starts it again is a field the state has
      missing: start({ from: ['locale'], args: () => ({ id: '' }), state: kid }),
    }),
  }),
  plain({
    data,
    starts: (start) => ({
      // @ts-expect-error and not the field of its keys, which starts and ends them by itself
      twice: start({ each: 'ids', from: ['ids'], args: (id) => ({ id }), state: kid }),
    }),
  }),
  plain({
    data,
    starts: (start) => ({
      // @ts-expect-error given the fields that start it again outright, it names them
      unnamed: start<Kid, never, {}, { id: string }, 'rev'>({ args: (data) => ({ id: data.note }), state: kid }),
    }),
  }),
  plain({
    data,
    starts: (start) => ({
      // @ts-expect-error a revision is neither a list nor a table, so it cannot say which to start
      counted: start({ each: 'rev', args: (id) => ({ id }), state: kid }),
    }),
  }),
]

// An `each` written `undefined` is no `each`: one view, or one read, as one with none
// holds: reconcile.from-narrows-args
export const eachUndefined = [
  define({
    data,
    follows: (follow) => ({
      one: follow({ feature: 'items', view: 'all', each: undefined, updated: () => {} }),
    }),
    loads: (load) => ({
      one: load({ each: undefined, work: () => 1, done: (_ended, scope) => void scope }),
    }),
  }),
  define({
    data,
    loads: (load) => ({
      // @ts-expect-error so it has no key to read
      one: load({ each: undefined, work: () => 1, done: (_ended, { key }) => void key }),
    }),
  }),
]
