// A type that holds itself in a tuple takes the same wherever the door asks for it. Each layout a tuple can have is
// asked of by what fits it and by what nearly does, and every value is compiled three times: declared as the type, given
// by a change to a field of it further in, and sent in an event. The three have to agree, so nothing here says which
// values are right.
//
// What was read is handed on too, and has to be taken: as its own type, given back whole and beside a field that
// changed, at every depth, and raised, told, reported, sent and asked with.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const COMPILERS = ['typescript-5.7', 'typescript-6', 'typescript']

/** Each is beside a number in an `X`, and is asked of again with every list in it read-only. */
const LAYOUTS = [
  { of: '[]: X[]', values: ['[]', '[1]', "['a']", '[1, [2]]', "[1, ['a']]"] },
  // A rest at the end, by what is written before it
  { of: '[]: [X, ...X[]]', values: ['[]', '[1]', '[1, 2]', "[1, 'a']"] },
  {
    of: "[]: ['all', X, ...X[]]",
    values: [
      "['all', 1]",
      "['all', 1, 2]",
      "['all', 1, 'all']",
      "['all']",
      "['all', 1, 2, 'z']",
      "['all', 1, ['all', 2]]",
      "['all', 1, ['all']]",
      "['all', ['all', 1, 'x'], 1]",
    ],
  },
  { of: "[]: ['a', X, X, ...X[]]", values: ["['a', 1]", "['a', 1, 2]", "['a', 1, 2, 3]", "['a', 1, 2, 'a']"] },
  {
    of: "[]: ['a', 'b', 'c', 'd', ...X[]]",
    values: ["['a', 'b', 'c', 'd']", "['a', 'b', 'c', 'd', 1]", "['a', 'b', 'c', 'd', 'a']", "['a', 'b', 'c']"],
  },
  // A rest with something after it
  { of: '[]: [...X[], X]', values: ['[]', '[1]', '[1, 2]', "['a']", '[[], 1]', '[[1], 1]'] },
  {
    of: "[]: ['if', ...X[], { otherwise: X }]",
    values: [
      "['if', { otherwise: 1 }]",
      "['if', 1, { otherwise: 2 }]",
      "['if']",
      "['if', 1, 2]",
      "['if', { otherwise: 1 }, 1]",
      "['if', ['if'], { otherwise: 1 }]",
      "['if', 1, { otherwise: ['if'] }]",
      "['if', 1, { otherwise: ['if', { otherwise: 1 }] }]",
    ],
  },
  {
    of: "[]: ['a', 'b', ...X[], 'z']",
    values: ["['a', 'b', 'z']", "['a', 'b', 1, 'z']", "['a', 'b', 1]", "['a', 'b']", "['a', 'z']"],
  },
  {
    of: "[]: [...X[], 'y', 'z']",
    values: ["['y', 'z']", "[1, 'y', 'z']", "['z']", "[1, 'z', 'y']", "['y', 'y', 'z']"],
  },
  {
    of: "[]: ['a', ...X[], 'y', 'z']",
    values: ["['a', 'y', 'z']", "['a', 1, 'y', 'z']", "['a', 'z', 'y']", "['a', 'z']", "['a', 1]"],
  },
  {
    of: "[]: [...X[], 'x', 'y', 'z']",
    values: ["['x', 'y', 'z']", "[1, 'x', 'y', 'z']", "['y', 'z']", "[1, 'x', 'z', 'y']"],
  },
  {
    of: "[]: ['a', ...X[], 'x', 'y', 'z']",
    values: ["['a', 'x', 'y', 'z']", "['a', 1, 'x', 'y', 'z']", "['a', 1]", "['a', 'x', 'y']"],
  },
  {
    of: "[]: [...X[], 'w', 'x', 'y', 'z']",
    values: ["['w', 'x', 'y', 'z']", "[1, 'w', 'x', 'y', 'z']", "['x', 'y', 'z']", "['x', 'x', 'y', 'z']"],
  },
  // An item that may be missing
  { of: '[]: [X, X?]', values: ['[1]', '[1, 2]', '[]', "[1, 'a']", '[1, 2, 3]'] },
  { of: '[]: [X?, ...X[]]', values: ['[]', '[1]', '[1, 2]', "['a']", "[1, 'a']"] },
  { of: '[]: [X, X?, ...X[]]', values: ['[]', '[1]', '[1, 2]', '[1, 2, 3]', "[1, 'a']"] },
  // No rest
  { of: '[]: [X, X]', values: ['[1, 2]', '[1]', '[1, 2, 3]', "[1, 'a']"] },
  { of: '[]: [X, X, X, X, X, X]', values: ['[1, 1, 1, 1, 1, 1]', '[1, 1, 1, 1, 1]', "[1, 1, 1, 1, 1, 'a']"] },
  // More than one of them, and one further in
  {
    of: "[]: ['a', X] | []: ['b', ...X[]]",
    values: ["['a', 1]", "['b']", "['b', 1, 2]", "['a']", "['b', 'b']", "['a', 1, 2]"],
  },
  {
    of: "[]: ['b', ...X[]] | []: ['b', ...X[], 'z']",
    values: ["['b']", "['b', 1]", "['b', 1, 'z']", "['b', 'y']", "['b', 'z', 1]"],
  },
  { of: "{ in: []: [...X[], 'z'] }", values: ["{ in: ['z'] }", "{ in: [1, 'z'] }", '{ in: [1] }', '{ in: [] }'] },
  { of: "[]: ([]: [...X[], 'z'])[]", values: ["[['z']]", '[]', '[[1]]', "[[], ['z']]"] },
]

// A list is written after a `[]: ` above, which is where a `readonly` goes
const PROGRAMS = LAYOUTS.flatMap(({ of, values }) =>
  ['', 'readonly '].map((kind) => ({ of: `number | ${of.replaceAll('[]: ', kind)}`, values })),
)

const DECLARED = (of) => `import { state, type Read } from '../../door/index.ts'
import type { Handle, System } from '../../runtime/index.ts'
type X = ${of}
type In = { x: X; n: number }
type Data = In & { at: In & { in: In } }
type Set = { type: 'SET'; at: { x: X } }
type Of = { data: Data; reports: Set; asks: { PUT: { args: { x: X }; gives: X } } }
const of = state<Of, Set>()
const base = { data: { x: 1, n: 1, at: { x: 1, n: 1, in: { x: 1, n: 1 } } }, answers: { PUT: () => 1 } } as const
type Scope = { system: System; of: Handle<Of, Set> }
`

/** What was read handed on, each on a line of its own, where its own type or what was read of it is taken. */
const TAKEN = [
  `export const own = (of: Read<{ at: { x: X } }>): X => of.at.x`,
  ...[
    '{ x: data.x }',
    '{ ...data, n: 2 }',
    '{ at: data.at }',
    '{ at: { ...data.at, n: 2 } }',
    '{ at: { ...data.at, in: { ...data.at.in, n: 2 } } }',
    '{ x: data.at.x, at: { ...data.at, x: data.at.in.x } }',
  ].map((made, i) => `export const back${i} = of({ ...base, on: { SET: (_, { data }) => ({ data: ${made} }) } })`),
  ...['raise(event)', 'report(event)', "raise({ type: 'SET', at: { x: data.at.in.x } })"].map(
    (does, i) =>
      `export const does${i} = of({ ...base, on: { SET: (event, { data, raise, report }) => (${does}, void [data, raise, report]) } })`,
  ),
  `export const sent = ({ system, of }: Scope, x: X) => system.send(of, { type: 'SET', at: { x } })`,
  `export const asked = ({ system, of }: Scope, x: X) => system.ask(of, 'PUT', { x })`,
  `export const again = ({ system, of }: Scope, read: Read<Data>) => system.send(of, { type: 'SET', at: { x: read.at.in.x } })`,
]
const FIRST_TAKEN = DECLARED('').split('\n').length
const FIRST = FIRST_TAKEN + TAKEN.length

/** Each way a value is asked for, which has a line for it in the program. The first is how it is declared. */
const WAYS = [
  (value, i) => `export const declared${i}: X = ${value}`,
  (value, i) =>
    `export const given${i} = of({ ...base, on: { SET: () => ({ data: { at: { x: 1, n: 1, in: { x: ${value}, n: 1 } } } }) } })`,
  (value, i) =>
    `export const sent${i} = ({ system, of }: Scope) => system.send(of, { type: 'SET', at: { x: ${value} } })`,
]
const programOf = ({ of, values }) =>
  DECLARED(of) + [...TAKEN, ...values.flatMap((value, i) => WAYS.map((way) => way(value, i)))].join('\n')

/** The lines of each program that one compiler refuses, and what it says of anything else. */
const refusedBy = async (compiler, config) => {
  const bin = path.join(ROOT, 'node_modules', compiler, 'bin/tsc')
  const out = await new Promise((settle) =>
    execFile(process.execPath, [bin, '-p', config, '--pretty', 'false'], { cwd: ROOT }, (_failed, text) =>
      settle(text),
    ),
  )
  const refused = PROGRAMS.map(() => new Set())
  for (const line of out.split('\n').filter((each) => /^\S/.test(each))) {
    const [, program, at] = /program(\d+)\.ts\((\d+),\d+\): error TS(?:2322|2345):/.exec(line) ?? []
    ok(program !== undefined, line)
    refused[program].add(Number(at))
  }
  return refused
}

test('a type that holds itself in a tuple takes the same in a change and an event as where it is declared', async (t) => {
  mkdirSync(path.join(ROOT, 'dist'), { recursive: true })
  using scratch = mkdtempDisposableSync(path.join(ROOT, 'dist', 'given-'))
  const base = JSON.parse(readFileSync(path.join(ROOT, 'tsconfig.base.json'), 'utf8')).compilerOptions
  const { erasableSyntaxOnly: _unknownTo57, ...options } = base
  const config = path.join(scratch.path, 'tsconfig.json')
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: { ...options, composite: false, declaration: false, noEmit: true, rootDir: ROOT },
      files: PROGRAMS.map((_, i) => `program${i}.ts`),
    }),
  )
  for (const [i, program] of PROGRAMS.entries())
    writeFileSync(path.join(scratch.path, `program${i}.ts`), programOf(program))
  await Promise.all(
    COMPILERS.map((compiler) =>
      t.test(compiler, async () => {
        const refused = await refusedBy(compiler, config)
        for (const [i, { of, values }] of PROGRAMS.entries()) {
          const [declared, given, sent] = WAYS.map((_, way) =>
            values.filter((_, at) => !refused[i].has(FIRST + at * WAYS.length + way)),
          )
          // Each layout has both, or a compiler that refused everything or nothing would agree with itself
          ok(declared.length > 0 && declared.length < values.length, of)
          equal([given, sent], [declared, declared], of)
          equal(
            TAKEN.filter((_, at) => refused[i].has(FIRST_TAKEN + at)),
            [],
            of,
          )
        }
      }),
    ),
  )
})
