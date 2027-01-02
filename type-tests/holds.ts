// A changing hold gets its declared fields. An entry-only hold reads all visible data once.
import type { Hold } from '../contract/index.ts'
import { state } from '../door/index.ts'

type S = { data: { files: string[]; revision: number; note: string }; states: { active: { data: { local: boolean } } } }
type Report = { type: 'CHANGED'; count: number }
interface Watcher {
  sync(files: readonly string[], revision: number): Promise<void>
  close(): void
}
declare const open: (files: readonly string[]) => Promise<Watcher>
declare const sync: (current: number, target: number) => void
declare function syncBoth(current: number, target: number): void
declare function syncBoth(current: string, target: string): void
declare const close: (current: number) => void
declare const byAnything: <T>(of: T) => Promise<Watcher>
declare const byThing: (of: {}) => number
declare const noteLater: <Note>(data: { readonly note: Note }) => Promise<Note>
declare const byCount: (count: number) => Promise<Watcher>
declare const noteOf: <D extends { readonly note: unknown }>(data: D) => D['note']
declare const byKind: <K extends 'all' | 'some'>(kind: K) => Promise<Watcher>
declare const byTable: (of: { kind: 'all' | 'some' }) => Promise<Watcher>
declare const badHeld: (current: string, target: number) => void
declare const badInput: (current: number, target: string) => void
declare const syncEither: (current: number | string, target: number | string) => void
declare const narrow: (current: number, target: any) => void
declare const textOnly: (current: string, target: any) => void
declare const wide: readonly ('files' | 'note')[]
declare const either: readonly ['files', 'note'] | readonly ['revision', 'files']
declare const maybe: readonly [] | readonly ['revision']
declare const prefix: readonly ['files', ...'note'[]]
declare const suffix: readonly [...'note'[], 'revision']
declare const prefixOrSuffix: readonly ['revision', ...'note'[]] | typeof suffix
declare const mixed: typeof either | readonly [] | undefined
declare const uncertainName: 'files' | 'note'
declare const untyped: any
const existing = { acquire: () => 1, release: (_held: number) => {} }

// holds: held.follows-fields
export const watching = state<S, never, {}, Report>()({
  data: { files: [], revision: 0, note: '' },
  initial: 'active',
  holds: (hold) => ({
    watcher: hold({
      from: ['files', 'revision'],
      args: (data) => {
        // @ts-expect-error an unlisted sibling is invisible
        void data.note
        // @ts-expect-error a selected field is still read-only
        data.files.push('other')
        return { ...data }
      },
      acquire: (input, { signal, retiring, report }) => {
        const stop = () => report({ type: 'CHANGED', count: input.files.length })
        if (!signal.aborted) retiring.addEventListener('abort', stop, { once: true })
        retiring.removeEventListener('abort', stop)
        return open(input.files)
      },
      update: (watcher, input, scope) => {
        if (scope.signal.aborted) return
        // @ts-expect-error only acquire receives the generation's retirement signal
        void scope.retiring
        // @ts-expect-error a hold cannot launch work
        void scope.call
        // @ts-expect-error what update reports is an event the state accepts
        scope.report({ type: 'OTHER' })
        scope.report({ type: 'CHANGED', count: input.files.length })
        return watcher.sync(input.files, input.revision)
      },
      release: (watcher) => watcher.close(),
    }),
    replace: hold({ from: ['revision'], args: (data) => data.revision, ...existing }),
    named: hold({ from: ['revision'], args: (d) => d.revision, acquire: (n) => n, update: sync, release() {} }),
    overloaded: hold({
      from: ['revision'],
      args: (d) => d.revision,
      acquire: (n) => n,
      update: syncBoth,
      release() {},
    }),
    wideAcquire: hold({
      from: ['revision'],
      args: (d) => d.revision,
      acquire: (n: number | string) => n,
      update: (_held: number | string, _input: number) => {},
      release() {},
    }),
    annotatedFirst: hold({ from: ['revision'], acquire: (n: number) => n, args: (d) => d.revision, release() {} }),
    literal: hold({ from: ['note'], args: (_d) => 'all', acquire: byKind, release() {} }),
    literalLast: hold({ from: ['note'], acquire: byKind, release() {}, args: (_d) => 'all' }),
    inTable: hold({ from: ['note'], args: (_d) => ({ kind: 'all' }), acquire: byTable, release() {} }),
    // @ts-expect-error a kind that there is not
    notInTable: hold({ from: ['note'], args: (_d) => ({ kind: 'gone' }), acquire: byTable, release() {} }),
    asRest: hold({ from: ['revision'], args: (...all) => all[0].revision, acquire: byCount, release() {} }),
    // @ts-expect-error it is given the data and nothing else
    pastRest: hold({ from: ['revision'], args: (...all) => all[1].revision, acquire: byCount, release() {} }),
    generic: hold({ from: ['note'], args: noteOf, acquire: byAnything, release() {} }),
    genericToThing: hold({ from: ['note'], args: noteOf, acquire: byThing, release() {} }),
    // @ts-expect-error what it selects is promised
    genericLater: hold({ from: ['note'], args: noteLater, acquire: byThing, release() {} }),
    // @ts-expect-error what it selects is no number
    genericWrong: hold({ from: ['note'], args: noteOf, acquire: byCount, release() {} }),
    // @ts-expect-error a kind that there is not
    noLiteral: hold({ from: ['note'], args: (_d) => 'gone', acquire: byKind, release() {} }),
    overloadedString: hold({ from: ['note'], args: (d) => d.note, acquire: (s) => s, update: syncBoth, release() {} }),
    // @ts-expect-error neither overload updates a numeric handle from a string
    mismatched: hold({ from: ['note'], args: (d) => d.note, acquire: () => 1, update: syncBoth, release() {} }),
    annotated: hold({
      from: ['revision'],
      args: (d) => d.revision,
      acquire: (n: number) => n,
      update: sync,
      release() {},
    }),
    inline: hold({
      from: ['revision'],
      args: (d) => d.revision,
      acquire: (n) => n,
      update: (a, b) => sync(a, b),
      release() {},
    }),
    awaited: hold({
      from: ['revision'],
      args: (d) => d.revision,
      acquire: async (n) => n,
      update: sync,
      release: close,
    }),
    either: hold({
      from: ['revision', 'note'],
      args: (d) => d.revision || d.note,
      acquire: (value) => value,
      update: syncEither,
      release() {},
    }),
    tooNarrow: hold({
      from: ['revision', 'note'],
      args: (d) => d.revision || d.note,
      acquire: (value) => value,
      // @ts-expect-error accepting any target cannot hide a handle that could be a string
      update: narrow,
      release() {},
    }),
    // @ts-expect-error the acquired number cannot be passed to a string handle parameter
    badHeld: hold({ from: ['revision'], args: (d) => d.revision, acquire: (n) => n, update: badHeld, release() {} }),
    // @ts-expect-error the selected number cannot be passed to a string input parameter
    badInput: hold({ from: ['revision'], args: (d) => d.revision, acquire: (n) => n, update: badInput, release() {} }),
    // @ts-expect-error release also receives the awaited handle
    badRelease: hold({ from: ['note'], args: (d) => d.note, acquire: async (s) => s, release: close }),
    // Keep the undefined input default when TypeScript checks another callback before args.
    acquireFirst: hold({ acquire: (x) => x, args: (_d) => undefined, release() {} }),
    changingFirst: hold({ from: ['revision'], acquire: (x) => x, args: (d) => void d.revision, release() {} }),
    updateFirst: hold({
      from: ['revision'],
      update: (_held, _value) => {},
      args: (_d) => undefined,
      acquire: () => 1,
      release() {},
    }),
    // @ts-expect-error a broad update input cannot turn acquire's implicit input into any
    badOrder: hold({ from: ['revision'], acquire: (n) => n, args: (d) => d.revision, update: textOnly, release() {} }),
    // @ts-expect-error an update expecting a number cannot accept an undefined selection
    needsNumber: hold({ from: ['revision'], args: (_d) => undefined, acquire: () => 1, update: sync, release() {} }),
    explicit: hold({
      from: ['files'],
      args: () => undefined,
      acquire: (input) => input satisfies undefined,
      update: (held, input) => [held satisfies undefined, input satisfies undefined],
      release: (held) => held satisfies undefined,
    }),
    once: hold({ args: ({ files, revision, note }) => [files, revision, note], ...existing }),
    empty: hold({ from: [], args: ({ files, note }) => [files, note], ...existing }),
    noInput: hold({ from: [], ...existing }),
    noValue: hold({ from: ['revision'], args: () => {}, acquire: (_input: void) => 1, release: () => {} }),
    prefix: hold({
      from: prefix,
      args: (data) => {
        // @ts-expect-error the rest may be empty
        void data.note
        return data.files
      },
      ...existing,
    }),
    suffix: hold({ from: suffix, args: (data) => data.revision, ...existing, update() {} }),
    always: hold({ from: prefixOrSuffix, args: (data) => data.revision, ...existing, update() {} }),
    sometimes: hold({ from: maybe, args: (data) => data.revision, ...existing }),
    mixed: hold({
      from: mixed,
      args: (data) => {
        // @ts-expect-error an entry-only alternative cannot supply note to every changing alternative
        void data.note
        return data.files
      },
      ...existing,
    }),
    uncertainName: hold({
      from: [uncertainName],
      // @ts-expect-error a single tuple element need not name files
      args: (data) => data.files,
      ...existing,
    }),
    untyped: hold({
      from: untyped,
      // @ts-expect-error any guarantees no fields
      args: (data) => data.note,
      ...existing,
    }),
    union: hold({
      from: either,
      args: (data) => {
        // @ts-expect-error only one of the possible tuples includes note
        void data.note
        return data.files
      },
      acquire: open,
      update: (watcher, files) => watcher.sync(files, 0),
      release: (watcher) => watcher.close(),
    }),
    array: hold({
      from: wide,
      // @ts-expect-error a list of unknown length need not contain files
      args: (data) => data.files,
      ...existing,
    }),
    // @ts-expect-error a changing hold must select an input
    missing: hold({ from: ['revision'], ...existing }),
    // @ts-expect-error a field visible only in a child is unknown here
    hidden: hold({ from: ['local'], args: () => 0, ...existing }),
    // @ts-expect-error a changing selector must be synchronous
    async: hold({ from: ['files'], args: async () => 0, ...existing }),
    // @ts-expect-error a void acquire input cannot hide an async selector
    asyncVoid: hold({ from: ['revision'], args: async () => 1, acquire: (_v: void) => 1, update() {}, release() {} }),
    // @ts-expect-error an explicitly void selector must also be synchronous
    asyncExplicit: hold<void, number, readonly ['revision']>({ from: ['revision'], args: async () => 1, ...existing }),
    // @ts-expect-error an explicit any input still requires a synchronous selector
    asyncAny: hold<any, number>({ args: async () => 1, ...existing }),
    // @ts-expect-error an update needs a dependency
    noFrom: hold({ args: () => 0, ...existing, update: () => {} }),
    // @ts-expect-error an empty list cannot change
    noFields: hold({ from: [], args: () => 0, ...existing, update: () => {} }),
    // @ts-expect-error a wide list can be empty even if it contains only valid keys
    possiblyEmpty: hold({ from: wide, args: () => 0, ...existing, update() {} }),
    // @ts-expect-error the declaration may be entry-only
    uncertain: hold({ from: maybe, args: () => 0, ...existing, update: () => {} }),
    // @ts-expect-error update receives the awaited handle
    wrongHandle: hold({ from: ['files'], args: () => 1, ...existing, update: (_held: string) => {} }),
    // @ts-expect-error update receives the selected arguments
    wrongArgs: hold({ from: ['files'], args: () => 1, ...existing, update: (_held, _input: string) => {} }),
  }),
  states: {
    active: {
      data: { local: true },
      holds: (hold) => ({
        child: hold({ from: ['revision', 'local'], args: ({ revision, local }) => [revision, local], ...existing }),
      }),
    },
  },
})

// The raw contract also promises listeners without a DOM library.
export const raw: Hold = {
  acquire: (_, { retiring }) => {
    const stop = () => {}
    retiring.addEventListener('abort', stop, { once: true })
    retiring.removeEventListener('abort', stop)
  },
  release: () => {},
}

// What a selector is given is known where the `acquire` takes a `T` of a helper. A field that is a `T` is none to the
// compiler, and it says so of the `acquire`
export const heldInHelper = <Own extends { id: string }>(
  own: Own,
  byOwn: (of: Own) => Promise<Watcher>,
  byOwnOrCount: (of: Own | number | null) => Promise<Watcher>,
) =>
  state<{ data: { own: Own; n: number } }>()({
    data: { own, n: 0 },
    holds: (hold) => ({
      any: hold({ args: ({ own }) => own, acquire: byAnything, release() {} }),
      none: hold({ args: (_d) => null, acquire: byOwnOrCount, release() {} }),
      count: hold({ from: ['n'], args: ({ n }) => n, acquire: byOwnOrCount, release() {} }),
      own: hold({
        args: ({ own }) => own,
        // @ts-expect-error it may be any other `T`
        acquire: byOwn,
        release() {},
      }),
    }),
  })

// After a check that it is an object a `T` may still be a `null`. A field may be declared as what is left of a `T`
interface User {
  id: string
}
declare const byAny: (of: unknown) => Promise<Watcher>
declare const byUserIfAny: (of: User | null) => Promise<Watcher>
// holds: work.handed-fits
export const heldOfAHelper = <Perhaps extends User | null, Later extends User | Promise<User> | null>(
  perhaps: Perhaps,
  later: NonNullable<Later>,
  user: User,
) => [
  state<{ data: { perhaps: Perhaps; own: NonNullable<Perhaps> } }>()({
    data: { perhaps, own: perhaps! },
    holds: (hold) => ({
      checked: hold({
        args: ({ perhaps }) => (typeof perhaps === 'object' ? perhaps : user),
        acquire: byAny,
        release() {},
      }),
      orNone: hold({
        from: ['perhaps'],
        args: ({ perhaps }) => (typeof perhaps === 'object' ? perhaps : user),
        acquire: byUserIfAny,
        release() {},
      }),
      own: hold({ from: ['own'], args: ({ own }) => own, acquire: byThing, update() {}, release() {} }),
    }),
  }),
  state<{ data: { own: NonNullable<Later>; at: { own: NonNullable<Later> } } }>()({
    data: { own: later, at: { own: later } },
    holds: (hold) => ({
      // @ts-expect-error what is promised is not there yet
      own: hold({ args: ({ own }) => own, acquire: byThing, release() {} }),
      // @ts-expect-error nor where it may be updated
      updated: hold({ from: ['own'], args: ({ own }) => own, acquire: byAnything, update() {}, release() {} }),
      // @ts-expect-error nor further in
      further: hold({ from: ['at'], args: ({ at }) => at.own, acquire: byAny, release() {} }),
    }),
  }),
]

// What an `args` makes may have a function in it, also where the `update` is written first
declare const bySetting: (of: {}) => { set(of: unknown): void; close(): void }
export const updatedFirst = state<{ data: { n: number } }>()({
  data: { n: 0 },
  holds: (hold) => ({
    it: hold({
      from: ['n'],
      update: (watcher, of) => watcher.set(of),
      args: ({ n }) => ({ n, stop() {} }),
      acquire: bySetting,
      release: (watcher) => watcher.close(),
    }),
  }),
})

// It may be either of two things, one of them with a method that uses `this`, and is read as acquiring takes it
declare const chosen: boolean
declare const byCountOrText: (of: { n: number } | { text: string }) => number
declare const byCounted: (of: { n: number }) => number
declare const byCounting: (of: { n: number; up(): number }) => number
declare const byAsManyAs: <Of extends { n: number }>(of: Of) => Of
declare const byChosenKind: (of: { kind: 'a' | 'b' }) => number
// holds: work.handed-fits
export const selectedWithThis = state<{ data: { n: number } }>()({
  data: { n: 0 },
  holds: (hold) => ({
    either: hold({
      args: () =>
        chosen
          ? {
              n: 1,
              up() {
                return this.n
              },
            }
          : { text: 'a' },
      acquire: byCountOrText,
      release() {},
    }),
    kind: hold({
      args: () => ({
        kind: 'a',
        more: 1,
        up() {
          return this.more
        },
      }),
      acquire: byChosenKind,
      release() {},
    }),
    // Each of the two may have one, whether they are made by one function or by two
    each: hold({
      args: () =>
        chosen
          ? {
              n: 1,
              up() {
                return this.n
              },
            }
          : {
              n: 1,
              up() {
                return this.n
              },
            },
      acquire: byCounted,
      release() {},
    }),
    two: hold({
      args: chosen
        ? () => ({
            n: 1,
            up() {
              return this.n
            },
          })
        : () => ({
            n: 1,
            up() {
              return this.n
            },
          }),
      acquire: byCounted,
      release() {},
    }),
    // And acquiring may name it, or be generic itself and stand first
    named: hold({
      args: () => ({
        n: 1,
        up() {
          return this.n
        },
      }),
      acquire: byCounting,
      release() {},
    }),
    generic: hold({
      acquire: byAsManyAs,
      release() {},
      args: () =>
        chosen
          ? {
              n: 1,
              up() {
                return this.n
              },
            }
          : { n: 3 },
    }),
    // @ts-expect-error neither of the two is what acquiring takes
    wrong: hold({ args: () => (chosen ? { n: 'a', stop() {} } : { text: 1 }), acquire: byCountOrText, release() {} }),
  }),
})

// Of two functions each is held to what acquiring takes: one that gives nothing of it does not hide what is wrong with
// the other
declare const byPage: (of: { limit?: number }) => number
declare const byPageSeen: (of: { limit?: number; seen?: Set<string> }) => number
declare const anyObject: object
declare const byFlagOrPage: { (of: boolean): number; (of: { limit?: number }): number }
// holds: work.handed-fits
export const selectedByEach = state<{ data: { n: number; path: string } }>()({
  data: { n: 0, path: '' },
  holds: (hold) => ({
    right: hold({ args: chosen ? ({ n }) => ({ limit: n }) : () => ({}), acquire: byPage, release() {} }),
    updated: hold({
      from: ['n'],
      args: chosen ? () => ({}) : ({ n }) => ({ limit: n }),
      acquire: byPage,
      update() {},
      release() {},
    }),
    unfound: hold({
      args: chosen ? ({ n }) => ({ limit: n, seen: new Set() }) : () => ({}),
      acquire: byPageSeen,
      release() {},
    }),
    // @ts-expect-error an `object` may be no set
    object: hold({
      args: chosen ? ({ n }) => ({ limit: n, seen: anyObject }) : () => ({}),
      acquire: byPageSeen,
      release() {},
    }),
    // @ts-expect-error acquiring names no such field in either of its forms
    severalWrong: hold({
      args: chosen ? ({ n }) => ({ limti: n }) : () => ({}),
      acquire: byFlagOrPage,
      release() {},
    }),
    // @ts-expect-error acquiring names no such field
    misspelt: hold({ args: chosen ? ({ n }) => ({ limti: n }) : () => ({}), acquire: byPage, release() {} }),
    // @ts-expect-error nor takes a text for it
    text: hold({ args: chosen ? () => ({}) : ({ path }) => ({ limit: path }), acquire: byPage, release() {} }),
  }),
})
