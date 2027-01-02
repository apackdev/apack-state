// What a compiler says of a mistake in the work or a timer of a state ends with what does not fit: that a user is no
// number, and not that a form nobody wrote was not met. Whether each is refused is what `type-tests/work.ts` and
// `type-tests/calls.ts` hold.
//
// It is compiled as everything here is, and what may be missing is then not what may be `undefined`. A program may be
// compiled without that, and what it may write then is held here as well. So is a list that is too long to write out in
// `type-tests/beside.ts`.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

const DECLARED = `import { defineNet, state, type Outcome } from '../../door/index.ts'
type User = { id: string }
declare const user: (id: string) => Promise<User>
declare const userNow: () => Promise<User>
declare const page: (of: { limit?: number }) => Promise<number>
declare const either: boolean
declare const pageAt: (of: { n: number }) => Promise<number>
declare const ofKind: (of: { n: number; kind?: 'a' | 'b' }) => Promise<number>
declare const get: <T>(path: string) => Promise<T>
declare const copyOf: <T extends object>(input: T) => Promise<Readonly<T>>
declare const download: () => Promise<number> & { cancel(): void }
declare const mayDownload: () => { cancel(): void } | (Promise<number> & { cancel(): void })
declare const job: () => Promise<Promise<number> & { cancel(): void }>
declare const getOne: <T extends object>(path: string) => Promise<T>
declare const whatever: (of: any) => Promise<User>
declare const later: () => { then(done: () => void): void }
declare const jobOf: { (key: string): ReturnType<typeof job>; (count: number): Promise<string> }
declare const users: (outcome: Outcome<User>) => void
declare const userOrNone: (outcome: Outcome<User | null>) => void
declare const count: (outcome: Outcome<number>) => void
declare const counts: (outcome: Outcome<number>) => number
declare const named: (outcome: Outcome<{ name?: string }>) => void
declare const cancel: (outcome: Outcome<{ cancel(): void }>) => void
type Shape = { data: { n: number; at: string } }
const of = state<Shape>()
const called = state<Shape & { calls: { go: 'single' } }>()
const keyed = state<Shape & { calls: { go: 'each' } }>()
const asked = state<Shape, never, { GET: { args: string; answer: number } }>()
const timed = state<Shape & { arms: { t: 'single' } }>()
const timedAtArm = state<Shape & { arms: { t: { single: 'at arm' } } }>()
type Kind = { n: number; kind?: 'a' | 'b'; on?: true; two?: [number, number]; row?: { id: string; go?(): number } }
type Asks = {
  KIND: { args: Kind; answer: number }
  NAME: { args: { kind?: string; row?: Kind['row'] }; answer: number }
  PAGE: { args: { limit?: number }; answer: number }
  ROWS: { args: { rows: { id: string }[] }; answer: number }
}
type Views = { items: { [K in keyof Asks]: { args: Asks[K]['args']; rows: number } } }
const netted = defineNet<{ here: {}; peers: { far: { events: never; asks: Asks } }; views: Views }>({
  peers: { far: true },
}).state<Shape>()
const data = { n: 0, at: '' }
`

/** The line the first mistake is on, below what they are written with. */
const FIRST = DECLARED.split('\n').length

const LOAD = (options) => `of({ data, loads: (load) => ({ it: load(${options}) }) })`
const CALL = (options) => `called({ data, calls: ({ single }) => ({ go: single(${options}) }) })`
const EACH = (options) => `keyed({ data, calls: ({ each }) => ({ go: each(${options}) }) })`
const RUN = (options) => `of({ data, run: (run) => run(${options}) })`
const WRITE = (options) => `of({ data, write: (write) => write(${options}) })`
const HOLD = (options) => `of({ data, holds: (hold) => ({ it: hold(${options}) }) })`
const ANSWER = (options) => `asked({ data, answers: (answer) => ({ GET: answer(${options}) }) })`
const TIMER = (options) => `timed({ data, arms: ({ single }) => ({ t: single(${options}) }) })`
const AT_ARM = (options) => `timedAtArm({ data, arms: ({ single }) => ({ t: single(${options}) }) })`
/** An ask of a peer and a follow of a view, each of which takes a `Kind`, by what its `args` is. */
const PEER = (args, ask = 'KIND') =>
  `netted({ data, loads: (load) => ({ it: load({ peer: 'far' }, '${ask}', { from: ['n'], args: ${args}, done() {} }) }) })`
const VIEW = (args, view = 'KIND') =>
  `netted({ data, follows: (follow) => ({ it: follow({ from: ['n'], feature: 'items', view: '${view}', args: ${args}, ` +
  'updated() {} }) }) })'
/** Any of these in a helper that is generic in what it has. */
const HELPER = (program) => `void (<T,>(own: T) => ${program})`

const USER_NO_NUMBER = `Type 'User' is not assignable to type 'number'.`
const NUMBER_NO_TEXT = `Type 'number' is not assignable to type 'string'.`
/** By compiler: each writes the two an `Edit` may be, and looks at the two of an outcome, in an order of its own. */
const eachSays = (latest, others) => ({ typescript: latest, 'typescript-6': others, 'typescript-5.7': others })
const EDIT = (shape) => `Edit<${shape}, "">`
const PART = (shape) => `Partial<Givable<DataAt<${shape}, "">>>`
const NO_FIELD = eachSays(
  `Object literal may only specify known properties, and 'nn' does not exist in type '${EDIT('Shape')} | ${PART('Shape')}'.`,
  `Object literal may only specify known properties, and 'nn' does not exist in type '${PART('Shape')} | ${EDIT('Shape')}'.`,
)
const noChange = (shape) =>
  eachSays(
    `Type '{ nn: number; }' is not assignable to type '${EDIT(shape)} | ${PART(shape)}'.`,
    `Type '{ nn: number; }' is not assignable to type '${PART(shape)} | ${EDIT(shape)}'.`,
  )
const NO_OUTCOME = eachSays(
  `Property 'id' is missing in type '{ readonly ok: true; readonly value: unknown; }' but required in type 'User'.`,
  `Property 'id' is missing in type '{ readonly ok: false; readonly failure: WorkFailure; }' but required in type 'User'.`,
)
const HANDED = 'a done is handed what a promise settles with, and never a promise'
const NOTHING_IN_COMMON =
  "Type '{ limti: number; }' has no properties in common with type '{ limit?: number; } & { readonly then?: NotCalled; }'."
const ONE_LACKS =
  `Type '{ m: number; }' is not assignable to type ` +
  `'false | ({ n: number; } & { readonly then?: NotCalled; }) | null | undefined'.`
const CALLED = `Type '(done: () => void) => void' is not assignable to type 'NotCalled'.`
const NOT_HANDED = (work) => `Type '${work}' is not assignable to type 'Refused<"work takes what it is handed">'.`
const NOT_GIVEN = (args) =>
  `Type '${args}' is not assignable to type 'Refused<"an ask or a view takes what it is given">'.`
const TEXT_NO_NUMBER = `Type 'string' is not assignable to type 'number'.`
const NO_KIND = `Type '"c"' is not assignable to type '"a" | "b"'.`
/** Where the first of two functions is wrong and takes nothing, the compiler says it of the other. 5.7 takes them. */
const SAID_OF_OTHER = NOT_GIVEN('(this: undefined, { n }: { readonly n: number; }) => { n: number; }')
const SAID_OF_NONE = NOT_GIVEN('(this: undefined, _data: { readonly n: number; }) => {}')
const BY_LATER = { typescript: SAID_OF_OTHER, 'typescript-6': SAID_OF_OTHER }
const SETTLED_UNLIKE = (work) =>
  `Type '${work}' is not assignable to type 'Refused<"a done takes what its work settles with">'.`
const NO_PROMISE = (work) => `Type '${work}' is not assignable to type 'Refused<"${HANDED}">'.`

/**
 * Each mistake as somebody would write it, and what the last line of what is said of it has to be. One that is a
 * mistake to one compiler alone has what that says, by its name.
 */
const mistakes = [
  ['a load whose done takes something else', LOAD('{ work: userNow, done: count }'), USER_NO_NUMBER],
  [
    'a load with args, whose done takes something else',
    LOAD(`{ from: ['at'], args: ({ at }) => at, work: user, done: count }`),
    USER_NO_NUMBER,
  ],
  [
    'a load whose done sets a field its state has not',
    LOAD('{ work: userNow, done: () => ({ data: { nn: 1 } }) }'),
    NO_FIELD,
  ],
  [
    'a call whose done does, beside work with args',
    CALL('{ args: () => "a", work: user, done: () => ({ data: { nn: 1 } }) }'),
    noChange('Shape & { calls: { go: "single"; }; }'),
  ],
  ['a load whose done takes no outcome', LOAD('{ work: userNow, done: (user: User) => void user }'), NO_OUTCOME],
  [
    'a call whose done takes none, beside work with args',
    CALL('{ args: () => "a", work: user, done: (user: User) => void user }'),
    NO_OUTCOME,
  ],
  [
    'a load whose work takes something else',
    LOAD(`{ from: ['n'], args: ({ n }) => n, work: user, done: users }`),
    NUMBER_NO_TEXT,
  ],
  [
    'a load that misspells the only field its work asks for',
    LOAD('{ args: () => ({ limti: 1 }), work: page, done: count }'),
    NOT_HANDED('(of: { limit?: number; }) => Promise<number>'),
  ],
  [
    'a load whose args is either of two functions, of which the second lacks what its work asks for',
    LOAD('{ args: either ? () => ({ n: 1 }) : () => ({ m: 1 }), work: pageAt, done: count }'),
    ONE_LACKS,
  ],
  [
    'a load whose work is handed nothing',
    LOAD('{ work: user, done: users }'),
    `Type 'undefined' is not assignable to type 'string'.`,
  ],
  [
    'a load that finds what it gives by nothing it is handed',
    LOAD('{ work: get, done: users }'),
    `Type 'undefined' is not assignable to type 'string'.`,
  ],
  [
    'a load of a copy with a number for a name',
    LOAD('{ args: () => ({ name: 1 }), work: copyOf, done: named }'),
    NUMBER_NO_TEXT,
  ],
  [
    'a load of a promise that can be cancelled, of a number that cannot',
    LOAD('{ work: download, done: cancel }'),
    `Type 'number' is not assignable to type '{ cancel(): void; }'.`,
  ],
  [
    'a load of either what can be cancelled or such a promise',
    LOAD('{ work: mayDownload, done: cancel }'),
    NO_PROMISE('() => { cancel(): void; } | (Promise<number> & { cancel(): void; })'),
  ],
  [
    'a load that settles with a promise',
    LOAD('{ work: job, done: cancel }'),
    NO_PROMISE('() => Promise<Promise<number> & { cancel(): void; }>'),
  ],
  [
    'a load of work with several signatures, the one that takes its input settling with a promise',
    LOAD(`{ from: ['at'], args: ({ at }) => at, work: jobOf, done: cancel }`),
    SETTLED_UNLIKE(
      '{ (key: string): Promise<Promise<number> & { cancel(): void; }>; (count: number): Promise<string>; }',
    ),
  ],
  [
    'a load that calls something generic in place, where only some of what its done takes can be what that gives',
    LOAD(`{ from: ['at'], args: ({ at }) => at, work: (path) => getOne(path), done: userOrNone }`),
    { 'typescript-5.7': `Property 'id' is missing in type '{}' but required in type 'User'.` },
  ],
  [
    'a run that does so',
    RUN(`{ args: ({ at }) => at, work: (path) => getOne(path), done: userOrNone }`),
    { 'typescript-5.7': `Property 'id' is missing in type '{}' but required in type 'User'.` },
  ],
  ['a call whose done takes something else', CALL('{ work: userNow, done: count }'), USER_NO_NUMBER],
  [
    'a call with args, whose done takes something else',
    CALL('{ args: ({ at }) => at, work: user, done: count }'),
    USER_NO_NUMBER,
  ],
  ['a call whose work takes something else', CALL('{ args: ({ n }) => n, work: user, done: users }'), NUMBER_NO_TEXT],
  [
    'a call that misspells the only field its work asks for',
    CALL('{ args: ({ n }) => ({ limti: n }), work: page, done: count }'),
    NOT_HANDED('(of: { limit?: number; }) => Promise<number>'),
  ],
  [
    'a load that is either of two, of which the second makes a kind that its work does not take',
    LOAD(
      "either ? { from: ['n'], args: () => ({ n: 1 }), work: ofKind, done: count } : " +
        "{ from: ['n'], args: (data) => ({ n: data.n, kind: 'c' }), work: ofKind, done: count }",
    ),
    `Type '"c"' is not assignable to type '"a" | "b"'.`,
  ],
  [
    'a call whose args is either of two functions, of which the second lacks what its work asks for',
    CALL('{ args: either ? () => ({ n: 1 }) : () => ({ m: 1 }), work: pageAt, done: count }'),
    `Property 'n' is missing in type '{ m: number; }' but required in type '{ n: number; }'.`,
  ],
  ['a run that misspells it', RUN('{ args: ({ n }) => ({ limti: n }), work: page, done: count }'), NOTHING_IN_COMMON],
  [
    'a write that misspells it',
    WRITE('{ args: ({ n }) => ({ limti: n }), work: page, done: count }'),
    NOTHING_IN_COMMON,
  ],
  [
    'a call of a copy with a number for a name',
    CALL('{ args: ({ n }) => ({ name: n }), work: copyOf, done: named }'),
    NUMBER_NO_TEXT,
  ],
  [
    'a call for each key, whose done takes something else',
    EACH('{ args: (key, { at }) => at + key, work: user, done: count }'),
    USER_NO_NUMBER,
  ],
  [
    'a load of what can be awaited, for work that takes anything',
    LOAD('{ args: later, work: whatever, done: users }'),
    CALLED,
  ],
  [
    'a call of what can be awaited, written after its done',
    CALL('{ done: (outcome) => void outcome.ok, work: (of: any) => user(of), args: () => later() }'),
    CALLED,
  ],
  [
    'a run in a helper, of what need not be a text',
    HELPER(RUN('{ args: () => own, work: user, done: users }')),
    `Type 'T' is not assignable to type 'string'.`,
  ],
  [
    'a run in a helper, of what may be a promise',
    HELPER(RUN('{ args: () => own, work: whatever, done: users }')),
    `Type 'T' is not assignable to type 'SettledWhole<T>'.`,
  ],
  ['a hold that selects something else', HOLD('{ args: ({ n }) => n, acquire: user, release() {} }'), NUMBER_NO_TEXT],
  [
    'a hold that selects what has nothing in common',
    HOLD('{ args: ({ n }) => ({ limti: n }), acquire: page, release() {} }'),
    "Type '{ limti: number; }' has no properties in common with type '{ limit?: number; }'.",
  ],
  [
    'a hold in a helper, of what need not be a text',
    HELPER(HOLD('{ args: ({ n }) => own, acquire: (of: T) => [of], release() {} }')),
    `Type 'T' is not assignable to type 'HoldInput<T>'.`,
  ],
  ['a run whose done takes something else', RUN('{ work: userNow, done: count }'), USER_NO_NUMBER],
  [
    'a run whose args is either of two functions, of which the first makes something else',
    RUN('{ args: either ? ({ at }) => ({ limit: at }) : () => ({}), work: page, done: count }'),
    TEXT_NO_NUMBER,
  ],
  [
    'a run of which the second does',
    RUN('{ args: either ? () => ({}) : ({ at }) => ({ limit: at }), work: page, done: count }'),
    TEXT_NO_NUMBER,
  ],
  [
    'a call of which the second does',
    CALL('{ args: either ? () => ({}) : ({ at }) => ({ limit: at }), work: page, done: count }'),
    TEXT_NO_NUMBER,
  ],
  [
    'a hold that is updated, of which the first does',
    HOLD(
      "{ from: ['at'], args: either ? ({ at }) => ({ limit: at }) : () => ({}), acquire: page, update() {}, release() {} }",
    ),
    TEXT_NO_NUMBER,
  ],
  ['a write whose done takes something else', WRITE('{ work: userNow, done: count }'), USER_NO_NUMBER],
  ['an answer whose done takes something else', ANSWER('{ work: user, done: counts }'), USER_NO_NUMBER],
  [
    'a timer whose step sets a field its state has not',
    TIMER('{ after: 100, expired: ({ data }) => ({ data: { nn: data.n } }) }'),
    noChange('Shape & { arms: { t: "single"; }; }'),
  ],
  [
    'a timer that each setting times, whose step does so',
    AT_ARM(`{ whenArmed: 'ignore', expired: ({ data }) => ({ data: { nn: data.n } }) }`),
    noChange('Shape & { arms: { t: { single: "at arm"; }; }; }'),
  ],
  [
    'a timer with a key that is none of its options',
    TIMER('{ after: 100, whenArmd: 1, expired: () => {} }'),
    `Type 'number' is not assignable to type 'never'.`,
  ],
  [
    'a timer that waits for a text',
    TIMER(`{ after: '1', expired: ({ data }) => ({ data }) }`),
    `Type 'string' is not assignable to type 'number'.`,
  ],
]

for (const [what, asked] of [
  ['an ask of a peer', PEER],
  ['a follow', VIEW],
]) {
  const first = (made) => asked(`either ? () => ({ n: 1, ${made} }) : ({ n }) => ({ n })`)
  mistakes.push(
    [`${what} that makes any text for a kind`, first('kind: data.at'), BY_LATER],
    [`${what} that makes a kind that only another of its net takes`, first("kind: 'c'"), BY_LATER],
    [`${what} that makes a false for a true`, first('on: false'), BY_LATER],
    [`${what} that makes a list of one for a pair`, first('two: [1]'), BY_LATER],
    [
      `${what} of which the first function makes another kind`,
      asked("either ? ({ n }) => ({ n, kind: 'c' }) : () => ({ n: 1 })"),
      NO_KIND,
    ],
    [`${what} of which the second does`, asked("either ? () => ({ n: 1 }) : ({ n }) => ({ n, kind: 'c' })"), NO_KIND],
  )
}

mistakes.push([
  'a follow of a view that needs nothing, of which the second function makes what it does not take',
  VIEW('either ? (_data) => ({}) : () => ({ limti: 1 })', 'PAGE'),
  { typescript: SAID_OF_NONE, 'typescript-6': SAID_OF_NONE },
])

// Beside a third the compiler drops one that makes another kind, where one that takes the data makes less
const THREE = "either ? () => ({ n: 1, kind: 'c' }) : data.n > 1 ? ({ n }) => ({ n }) : () => null"
for (const [name, of] of Object.entries({ 'an ask of a peer': PEER, 'a follow': VIEW })) {
  mistakes.push([`${name} of which one of three functions makes another kind`, of(THREE), BY_LATER])
}

// Of a table within that is wrong its field is named, also beside a method that uses `this`, and never that the whole is
// no `false`
for (const [name, of] of Object.entries({ 'an ask of a peer': PEER, 'a follow': VIEW })) {
  const row = 'row: { id: 1, go() { return this.id.length } }'
  mistakes.push(
    [`${name} with a wrong field in a table within`, of('({ n }) => ({ n, row: { id: 1 } })'), NUMBER_NO_TEXT],
    [`${name} that needs nothing, with a method beside that`, of(`() => ({ ${row} })`, 'NAME'), NUMBER_NO_TEXT],
    [`${name} that may make another table too`, of(`({ n }) => (n > 1 ? { n, ${row} } : { n })`), NUMBER_NO_TEXT],
    [`${name} that may make nothing`, of(`({ n }) => n > 1 && { n, ${row} }`), NUMBER_NO_TEXT],
    [`${name} that may make a null`, of(`({ n }) => (n > 1 ? { n, ${row} } : null)`), NUMBER_NO_TEXT],
    [
      `${name} of either of two functions, with a method beside that`,
      of(`either ? () => ({ n: 1, ${row} }) : () => null`),
      NUMBER_NO_TEXT,
    ],
  )
}

// A method that uses what its table has not is told so of the table as it is written
mistakes.push([
  'an ask with a method that uses a field which its table has not',
  PEER("({ n }) => ({ n, row: { id: 'a', go(): number { return this.size } } })"),
  `Property 'size' does not exist on type '{ id: string; go(): number; }'.`,
])
mistakes.push([
  'an ask with a method that uses a field which only one of its rows has',
  PEER("() => ({ rows: [{ id: 'a', size: 1 }, { id: 'b' }], go(): number { return this.rows[0]!.size } })", 'ROWS'),
  `Property 'size' does not exist on type '{ id: string; }'.`,
])

// A misspelt name is told with those there are
mistakes.push([
  'a follow of a view whose name is misspelt',
  VIEW('() => ({ n: 1 })', 'KINDS'),
  `Type '"KINDS"' is not assignable to type '"KIND" | "NAME" | "PAGE" | "ROWS"'. Did you mean '"KIND"'?`,
])

// The compiler keeps the first, for which the second passes, once it reads a `done` that has a parameter. TypeScript 5.7
// keeps it at once, and says nothing
mistakes.push([
  'an ask whose done has a parameter, of which the second function makes another kind',
  "netted({ data, loads: (load) => ({ it: load({ peer: 'far' }, 'KIND', { from: ['n'], " +
    "args: either ? ({ n }) => ({ n }) : () => ({ n: 1, kind: 'c' }), done: (it) => void it }) }) })",
  BY_LATER,
])

/** The last line of each thing that one compiler says of each mistake, and what it says of anything else. */
const saidBy = async (compiler, config) => {
  const bin = path.join(ROOT, 'node_modules', compiler, 'bin/tsc')
  const out = await new Promise((settle) =>
    execFile(process.execPath, [bin, '-p', config, '--pretty', 'false'], { cwd: ROOT }, (_failed, text) =>
      settle(text),
    ),
  )
  const said = {}
  for (const each of out
    .trim()
    .split(/\n(?=\S)/)
    .filter(Boolean)) {
    const lines = each.split('\n')
    const [, at] = /mistakes\.ts\((\d+),/.exec(lines[0]) ?? []
    const of = mistakes[at - FIRST]?.[0] ?? lines[0]
    said[of] = [
      ...new Set([
        ...(said[of] ?? []),
        lines
          .at(-1)
          .replace(/^\S+ error TS\d+: /, '')
          .trim(),
      ]),
    ]
  }
  return said
}

/**
 * What a program compiled with `exactOptionalPropertyTypes` off may write, and with it on may not. A method of a table
 * beside others finds its own with it off too, where an `undefined` is one thing more that a field may be.
 */
const LOOSE = `import { defineNet, state, type Outcome } from '../../door/index.ts'
type User = { id: string }
declare const getNone: <T>() => Promise<T>
declare const user: (id: string) => Promise<User>
declare const users: (outcome: Outcome<User>) => void
const of = state<{ data: { at: string } }>()
export const loaded = of({
  data: { at: '' },
  loads: (load) => ({ it: load({ args: undefined, work: getNone, done: users }) }),
  run: (run) => run({ args: undefined, work: getNone<User>, done: users }),
})
export const handedNone = of({
  data: { at: '' },
  // @ts-expect-error and hand the work nothing, which is no text
  loads: (load) => ({ it: load({ args: undefined, work: user, done: users }) }),
})
type Args = { row?: { id: string }; rows?: { id: string }[] }
type Net = { here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }; views: {} }
declare const either: boolean, count: () => number, tagged: { tags: string[] }
export const rows = defineNet<Net>().state<{ data: { at: string } }>()({
  data: { at: '' },
  loads: (load) => ({
    row: load('svc', 'GET', {
      args: () => ({
        row: either
          ? { id: 'a', ...tagged, up(): number { return this.tags.length } }
          : { id: 'b', tall: count(), done: either },
      }),
      done: () => {},
    }),
    within: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? { id: 'a', at: { of: count() } }
            : { id: 'b', tall: count(), at: { to: count(), up(): number { return this.to } } },
        ],
      }),
      done: () => {},
    }),
  }),
})
`

/** Many tables beside each other, each with a method that has to find its own: rows of a list, and one of each kind. */
const ROWS = Array.from({ length: 300 }, (_, i) => {
  const fields = [0, 1, 2].map((field) => `f${i}_${field}: count()`).join(', ')
  return `{ id: 'r${i}', ${fields}, up${i}(): number { return this.f${i}_0 } }`
})
const KINDS = Array.from({ length: 200 }, (_, i) => `{ kind: 'k${i}'; f${i}: number }`)
const OF_KINDS = KINDS.map((_, i) => `{ kind: 'k${i}', f${i}: count(), up(): number { return this.f${i} } }`)
const LONG = `import { defineNet } from '../../door/index.ts'
declare const count: () => number
type Args = { rows: { id: string }[]; kinds: (${KINDS.join(' | ')})[] }
type Net = { here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }; views: {} }
export const long = defineNet<Net>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    rows: load('svc', 'GET', { args: () => ({ rows: [${ROWS.join(', ')}], kinds: [] }), done: () => {} }),
    kinds: load('svc', 'GET', { args: () => ({ rows: [], kinds: [${OF_KINDS.join(', ')}] }), done: () => {} }),
  }),
})
`

/**
 * A follow whose view takes a value that holds itself in a list, as any JSON does. It stands alone: a compiler that has
 * once found such a type too deep remembers it, and says so of the first program only.
 */
const HOLDS_ITSELF = `import { defineNet } from '../../door/index.ts'
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type Message = { role: string; input: Json }
declare const message: () => Message
type Net = { here: {}; views: { items: { get: { args: { message: Message }; rows: number } } } }
export const held = defineNet<Net>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  follows: (follow) => ({
    it: follow({ feature: 'items', view: 'get', args: () => ({ message: message() }), updated: () => {} }),
  }),
})
`

/** What one compiler has to say of each mistake, and of no other. */
const lastOf = (compiler) =>
  Object.fromEntries(
    mistakes.flatMap(([name, , last]) => {
      const line = typeof last === 'string' ? last : last[compiler]
      return line === undefined ? [] : [[name, [line]]]
    }),
  )

const COMPILERS = ['typescript-5.7', 'typescript-6', 'typescript']

/** Writes a program and how it is compiled, which is as everything here is but for what is given. */
const written = (folder, program, given = {}) => {
  const base = JSON.parse(readFileSync(path.join(ROOT, 'tsconfig.base.json'), 'utf8')).compilerOptions
  const { erasableSyntaxOnly: _unknownTo57, ...options } = base
  const config = path.join(folder, 'tsconfig.json')
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: { ...options, composite: false, declaration: false, noEmit: true, rootDir: ROOT, ...given },
      files: ['mistakes.ts'],
    }),
  )
  writeFileSync(path.join(folder, 'mistakes.ts'), program)
  return config
}

const scratchFor = (name) => {
  mkdirSync(path.join(ROOT, 'dist'), { recursive: true })
  return mkdtempDisposableSync(path.join(ROOT, 'dist', name))
}

test('what a compiler says of a mistake ends with what does not fit', async (t) => {
  using scratch = scratchFor('refusals-')
  const config = written(scratch.path, DECLARED + mistakes.map(([, code]) => `${code}\n`).join(''))
  await Promise.all(
    COMPILERS.map((compiler) =>
      t.test(compiler, async () => {
        equal(await saidBy(compiler, config), lastOf(compiler))
      }),
    ),
  )
})

test('args that are undefined are none, where what may be missing may be undefined', async (t) => {
  using scratch = scratchFor('loose-')
  const config = written(scratch.path, LOOSE, { exactOptionalPropertyTypes: false })
  await Promise.all(
    COMPILERS.map((compiler) =>
      t.test(compiler, async () => {
        equal(await saidBy(compiler, config), {})
      }),
    ),
  )
})

test('a list of many rows or kinds is not too deep for a compiler', async (t) => {
  using scratch = scratchFor('long-')
  const config = written(scratch.path, LONG)
  await Promise.all(
    COMPILERS.map((compiler) =>
      t.test(compiler, async () => {
        equal(await saidBy(compiler, config), {})
      }),
    ),
  )
})

// TypeScript 7 finds a type of this kind too deep wherever `Read` goes through it, in a load and in a follow alike
test('a value that holds itself is not too deep in what a follow makes', async (t) => {
  using scratch = scratchFor('held-')
  const config = written(scratch.path, HOLDS_ITSELF)
  await Promise.all(
    COMPILERS.filter((compiler) => compiler !== 'typescript').map((compiler) =>
      t.test(compiler, async () => {
        equal(await saidBy(compiler, config), {})
      }),
    ),
  )
})
