// What a compiler says of a mistake in the work or a timer of a state ends with what does not fit: that a user is no
// number, and not that a form nobody wrote was not met. Whether each is refused is what `type-tests/work.ts` and
// `type-tests/calls.ts` hold.
//
// It is compiled as everything here is, and what may be missing is then not what may be `undefined`. A program may be
// compiled without that, and what it may write then is held here as well.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

const DECLARED = `import { state, type Outcome } from '../../door/index.ts'
type User = { id: string }
declare const user: (id: string) => Promise<User>
declare const userNow: () => Promise<User>
declare const page: (of: { limit?: number }) => Promise<number>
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
const CALLED = `Type '(done: () => void) => void' is not assignable to type 'NotCalled'.`
const NOT_HANDED = (work) => `Type '${work}' is not assignable to type 'Refused<"work takes what it is handed">'.`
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

/** What a program compiled with `exactOptionalPropertyTypes` off may write, and with it on may not. */
const LOOSE = `import { state, type Outcome } from '../../door/index.ts'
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
