// The ledger of forms check, run over this repository and over synthetic trees for each failure mode.
//
//   node --test 'tools/forms.test.mjs'
import { deepStrictEqual, ok } from 'node:assert'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { FORMS, SCOPE_MEMBERS, doorForms, exemplarDeclarations, formsProblems } from './forms.mjs'
import { ROOT } from './tree.mjs'

const miniDoor = `
declare const REFUSED: unique symbol
export interface Refused<T extends string> { readonly [REFUSED]: T }
declare const BUILT: unique symbol
export interface Built<Kind extends string> { readonly [BUILT]: Kind }
type CallsKey<S> = S extends { calls: unknown }
  ? {
      readonly calls: (build: {
        readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>
      }) => unknown
    }
  : { readonly calls?: undefined }
export type Typed<S> = {
  readonly data?: unknown
  readonly initial?: string
  readonly states?: unknown
  readonly on?: unknown
  readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown
  readonly setup?: Refused<'no setup'>
  readonly invariants?: Refused<'no invariants'>
} & CallsKey<S>
export interface Scope {
  readonly raise: () => void
}
export interface AnswerScope extends Scope {
  readonly refuse: () => unknown
  readonly forward: (to: string) => unknown
}
export interface WorkGiven {
  readonly signal: AbortSignal
  readonly defer: (fn: () => unknown) => () => void
}
export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def
export const defineNet = () => ({ state, define: (_name: string) => state })
`

const miniScopes = {
  Scope: ['raise'],
  AnswerScope: ['raise', 'refuse', 'forward'],
  WorkGiven: ['signal', 'defer'],
}

const miniGraphTables = `
export const STATE_KEYS = {
  data: { holds: 'value' },
  initial: { holds: 'value or of data' },
  states: { holds: 'states' },
  on: { holds: 'handlers', scope: 1 },
  run: { holds: 'entry', built: true },
  calls: { holds: 'entries', built: true },
} as const
`

const miniIndex = `
import { run as one } from './one.ts'
export const exemplars = [{ name: 'one', run: one }]
`

const miniExemplar = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
  states: {
    active: {
      run: (r) => r({ work: () => 1 }),
    },
  },
})
export const run = async () => void s
`

const miniForms = {
  on: {
    kind: 'key',
    is: 'Handles incoming events',
    exemplar: 'one.ts',
    case: 'one',
    options: null,
    cell: null,
    graph: { reads: true, note: 'walks on handlers' },
  },
  run: {
    kind: 'key',
    is: 'Runs standing read work',
    exemplar: 'one.ts',
    case: 'one',
    options: ['work', 'done'],
    cell: { exists: 'while active', owes: 'read: may drop' },
    graph: { reads: true, note: 'walks run work' },
  },
  calls: {
    kind: 'key',
    is: 'Launches named work on call',
    exemplar: 'one.ts',
    case: 'one',
    options: ['work', 'done'],
    cell: { exists: 'when called', owes: 'read: may drop' },
    graph: { reads: true, note: 'walks calls' },
  },
  forward: {
    kind: 'call',
    is: 'Forwards an ask as plain data',
    exemplar: 'one.ts',
    case: 'one',
    options: null,
    cell: null,
    graph: { reads: true, note: 'reads forward calls in answers' },
  },
}

const checkTree = (files = {}, forms = miniForms, scopes = miniScopes) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forms-test-'))
  try {
    const base = {
      'door/index.ts': miniDoor,
      'graph/tables.ts': miniGraphTables,
      'exemplars/index.ts': miniIndex,
      'exemplars/one.ts': miniExemplar,
      ...files,
    }
    for (const [rel, content] of Object.entries(base)) {
      if (content === null) continue
      const full = path.join(root, rel)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, content)
    }
    return formsProblems(root, forms, scopes)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test('this repository passes the ledger of forms check with every form derived from door/index.ts', (t) => {
  // Compare this check on the same machine with node --test --test-name-pattern='this repository' tools/forms.test.mjs.
  const started = performance.now()
  deepStrictEqual(formsProblems(ROOT), [])
  t.diagnostic(
    `formsProblems checked ${Object.keys(FORMS).length} forms in ${Math.round(performance.now() - started)} ms`,
  )
  const door = doorForms(ROOT)
  deepStrictEqual(door.error, undefined)
  ok(door.keys.size === 14, `expected 14 Typed key forms, got ${door.keys.size}: ${[...door.keys].join(', ')}`)
  deepStrictEqual([...door.calls], ['forward'])
  ok(!door.keys.has('invariants'), 'removed form invariants is absent from Typed')
  ok(!door.keys.has('setup'), 'refused key setup is not treated as an accepted form')
  for (const [scopeName, expected] of Object.entries(SCOPE_MEMBERS)) {
    deepStrictEqual([...(door.scopes[scopeName] ?? [])].sort(), [...expected].sort(), `scope ${scopeName} matches`)
  }
  const decls = exemplarDeclarations(ROOT, FORMS)
  for (const name of Object.keys(FORMS)) {
    ok((decls.hits[name]?.length ?? 0) > 0, `form ${name} has at least one reachable AST declaration in exemplars/`)
  }
})

test('minimal synthetic tree passes', () => {
  deepStrictEqual(checkTree(), [])
})

test('the checker resolves a direct state builder re-exported from another module', () => {
  const files = {
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      "import { state } from './builder.ts'\nexport { state }",
    ),
    'exemplars/one.ts': miniExemplar.replace('state()({', 'state({'),
    'door/builder.ts': `
import type { Typed } from './index.ts'
export const state = <S = {}>(def: Typed<S>) => def
`,
  }
  deepStrictEqual(checkTree(files), [])
})

test('adding a key to Typed via inline, helper, utility, mapped, string-literal, generic, or imported type fails naming it', () => {
  const cases = [
    [
      'inline key',
      {
        'door/index.ts': miniDoor.replace('readonly on?: unknown', 'readonly on?: unknown\n  readonly bogus?: unknown'),
      },
      'bogus',
    ],
    [
      'conditional helper not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type ExtraKey<S> = S extends { extra: unknown } ? { readonly extra: unknown } : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>'),
      },
      'extra',
    ],
    [
      'un-refused setup',
      {
        'door/index.ts': miniDoor.replace("readonly setup?: Refused<'no setup'>", 'readonly setup?: () => void'),
      },
      'setup',
    ],
    [
      'Partial utility wrapper',
      {
        'door/index.ts': miniDoor.replace('& CallsKey<S>', '& CallsKey<S> & Partial<{ readonly sneaky: () => void }>'),
      },
      'sneaky',
    ],
    [
      'Readonly utility wrapper',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          '& CallsKey<S> & Readonly<{ readonly sneaky?: () => void }>',
        ),
      },
      'sneaky',
    ],
    [
      'Record utility wrapper',
      {
        'door/index.ts': miniDoor.replace('& CallsKey<S>', "& CallsKey<S> & Partial<Record<'sneaky', () => void>>"),
      },
      'sneaky',
    ],
    [
      'mapped type',
      {
        'door/index.ts': miniDoor.replace('& CallsKey<S>', "& CallsKey<S> & { readonly [K in 'sneaky']?: () => void }"),
      },
      'sneaky',
    ],
    [
      'string-literal property signature',
      {
        'door/index.ts': miniDoor.replace(
          'readonly on?: unknown',
          "readonly on?: unknown\n  readonly 'sneaky'?: () => void",
        ),
      },
      'sneaky',
    ],
    [
      'generic local alias',
      {
        'door/index.ts': miniDoor
          .replace('type CallsKey<S>', 'type Wrap<T> = T\ntype CallsKey<S>')
          .replace('& CallsKey<S>', '& CallsKey<S> & Wrap<{ readonly sneaky?: () => void }>'),
      },
      'sneaky',
    ],
    [
      'imported type',
      {
        'door/extra.ts': 'export type Extra = { readonly sneaky?: () => void }\n',
        'door/index.ts': `import type { Extra } from './extra.ts'\n${miniDoor.replace('& CallsKey<S>', '& CallsKey<S> & Extra')}`,
      },
      'sneaky',
    ],
    [
      'Partial inside conditional branch not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type ExtraKey<S> = S extends { extra: unknown } ? Partial<{ readonly sneaky: () => void }> : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>'),
      },
      'sneaky',
    ],
    [
      'mapped type inside conditional branch not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            "type ExtraKey<S> = S extends { extra: unknown } ? { readonly [K in 'sneaky']?: () => void } : {}\ntype CallsKey<S>",
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>'),
      },
      'sneaky',
    ],
    [
      'generic alias inside conditional branch not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type Wrap<T> = T\ntype ExtraKey<S> = S extends { extra: unknown } ? Wrap<{ readonly sneaky?: () => void }> : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>'),
      },
      'sneaky',
    ],
    [
      'imported type inside conditional branch not matching FullShape',
      {
        'door/extra.ts': 'export type Extra = { readonly sneaky?: () => void }\n',
        'door/index.ts': `import type { Extra } from './extra.ts'\n${miniDoor
          .replace('type CallsKey<S>', 'type ExtraKey<S> = S extends { extra: unknown } ? Extra : {}\ntype CallsKey<S>')
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>')}`,
      },
      'sneaky',
    ],
    [
      'Partial wrapping a conditional helper not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type SecretKey<S> = S extends { secret: unknown } ? { readonly secret?: () => void } : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Partial<SecretKey<S>>'),
      },
      'secret',
    ],
    [
      'Readonly wrapping an inline conditional not matching FullShape',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          '& CallsKey<S> & Readonly<S extends { extra: unknown } ? { readonly sneaky: () => void } : {}>',
        ),
      },
      'sneaky',
    ],
    [
      'imported conditional helper alias not matching FullShape',
      {
        'door/extra.ts':
          'export type ExtraKey<S> = S extends { extra: unknown } ? { readonly sneaky: () => void } : {}\n',
        'door/index.ts': `import type { ExtraKey } from './extra.ts'\n${miniDoor.replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>')}`,
      },
      'sneaky',
    ],
    [
      'shadowed type parameter in nested generic wrapper (no stack overflow, catches inner conditional)',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Inner<T> = T',
              'type Outer<T> = Inner<T & { readonly outerKey?: () => void }>',
              'type Extra<S> = S extends { extra: unknown } ? { readonly sneaky?: () => void } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Outer<Extra<S>>'),
      },
      'sneaky',
    ],
    [
      'nested generic wrapper preserving outer type parameter across Partial<X>',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Apply<T> = T',
              'type Outer<X> = Apply<Partial<X>>',
              'type Extra<S> = S extends { extra: unknown } ? { readonly sneaky?: () => void } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Outer<Extra<S>>'),
      },
      'sneaky',
    ],
    [
      'Omit wrapping conditional helper not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type Secret<S> = S extends { secret: unknown } ? { readonly secret?: () => void; readonly dropMe?: () => void } : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', "& CallsKey<S> & Omit<Secret<S>, 'dropMe'>"),
      },
      'secret',
    ],
    [
      'generic mapped conditional type with string-literal key argument',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type MakeKey<S, K extends string> = S extends { secret: unknown } ? { readonly [P in K]?: () => void } : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', "& CallsKey<S> & MakeKey<S, 'sneaky'>"),
      },
      'sneaky',
    ],
    [
      'generic interface extending Partial of an object with a type parameter inside a conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'interface Box<T> extends Partial<{ readonly sneaky: () => T }> {}',
              'type Cond<S> = S extends { extra: unknown } ? Box<S> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond<S>'),
      },
      'sneaky',
    ],
    [
      'generic homomorphic mapped type (Flat<T>) referencing S inside conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Flat<T> = { readonly [K in keyof T]: T[K] }',
              'type SneakyKey<S> = S extends { readonly sneaky: unknown } ? Flat<{ readonly sneaky: (s: S) => void }> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & SneakyKey<S>'),
      },
      'sneaky',
    ],
    [
      'indexed access type inside conditional branch not matching FullShape',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type MysteryTable = { readonly x: { readonly mystery?: () => void } }',
              "type MysteryKey<S> = S extends { readonly __mystery: true } ? MysteryTable['x'] : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & MysteryKey<S>'),
      },
      'mystery',
    ],
    [
      'generic mapped type with `as` key remapping inside conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Filter<T> = { readonly [K in keyof T as K extends 'skip' ? never : K]?: T[K] }",
              'type PhantomKey<S> = S extends { extra: true } ? Filter<{ phantom: (s: S) => void; skip: number }> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & PhantomKey<S>'),
      },
      'phantom',
    ],
    [
      'indexed access directly on Typed<S> referencing S',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Table<S> = { readonly extra: S extends { secret: true } ? { readonly sneaky?: () => void } : {} }',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', "& CallsKey<S> & Table<S>['extra']"),
      },
      'sneaky',
    ],
    [
      'remapped mapped type directly on Typed<S> mixing static and conditional keys',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          "& CallsKey<S> & { readonly [K in 'on' | 'sneaky' as K extends 'on' ? 'on' : S extends { secret: true } ? 'sneaky' : never]?: () => void }",
        ),
      },
      'sneaky',
    ],
    [
      'indexed access over conditional object type',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type A = { readonly branch: { readonly sneaky?: () => void } }',
              "type Helper<S> = (S extends { secret: true } ? A : { readonly branch: {} })['branch']",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Helper<S>'),
      },
      'sneaky',
    ],
    [
      'indexed access over intersection where later member adds form',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Helper<S> = ({ readonly branch: {} } & { readonly branch: S extends { secret: true } ? { readonly sneaky?: () => void } : {} })['branch']",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Helper<S>'),
      },
      'sneaky',
    ],
    [
      'indexed access over union object type',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Helper<S> = ({ readonly branch: {} } | { readonly branch: S extends { secret: true } ? { readonly sneaky?: () => void } : {} })['branch']",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Helper<S>'),
      },
      'sneaky',
    ],
    [
      'indexed access over interface extending base interface',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'interface Base<S> { readonly x: S extends { secret: true } ? { readonly sneaky?: () => void } : {} }',
              'interface Sub<S> extends Base<S> {}',
              "type Helper<S> = Sub<S>['x']",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Helper<S>'),
      },
      'sneaky',
    ],
    [
      'indexed access over MappedTypeNode referencing S',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Table<S> = { readonly [K in 'x']: S extends { secret: true } ? { readonly sneaky?: () => void } : {} }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', "& CallsKey<S> & Table<S>['x']"),
      },
      'sneaky',
    ],
    [
      'computed string-literal property name inside conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Extra<S> = S extends { extra: true } ? { readonly ['sneaky']?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'sneaky',
    ],
    [
      'mapped key with `keyof T & string` inside conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type WithKey<T> = { readonly [K in keyof T & string]?: T[K] }',
              'type Extra<S> = S extends { extra: true } ? WithKey<{ readonly secret: (s: S) => void }> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'mapped key with `Exclude<keyof T, ...>` inside conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type WithoutSkip<T> = { readonly [K in Exclude<keyof T, 'skip'>]?: T[K] }",
              'type Extra<S> = S extends { extra: true } ? WithoutSkip<{ readonly secret: (s: S) => void; readonly skip: number }> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'mapped key with `Extract<keyof T, ...>` inside conditional branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type OnlySecret<T> = { readonly [K in Extract<keyof T, 'secret'>]?: T[K] }",
              'type Extra<S> = S extends { extra: true } ? OnlySecret<{ readonly secret: (s: S) => void; readonly skip: number }> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'mapped key with `keyof KeyMap` where property type is undefined',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type KeyMap = { readonly secret: undefined }',
              'type Extra<S> = S extends { x: true } ? { readonly [K in keyof KeyMap]?: (s: S) => void } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Omit with `keyof (A | B)` keeps keys not shared by both union arms',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type A = { readonly on: unknown; readonly secret: unknown }',
              'type B = { readonly on: unknown }',
              'type Extra<S> = S extends { extra: true } ? Omit<{ readonly on?: unknown; readonly secret?: (s: S) => void }, keyof (A | B)> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Extract over `keyof Record<string, unknown>` preserves literal form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Extra<S> = S extends { readonly magic: true } ? { [K in Extract<'secret', keyof Record<string, unknown>>]?: S } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Extract over generic `keyof Record<string, S>` preserves literal form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Extra<S> = S extends { readonly magic: true } ? { readonly [K in Extract<'secret', keyof Record<string, S>>]?: S } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Extract over generic index-signature alias `keyof Base<S>` preserves non-named literal form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Base<S> = { readonly [k: string]: S | undefined; readonly dummy?: S }',
              "type Extra<S> = S extends { readonly magic: true } ? { readonly [K in Extract<'dummy' | 'sneaky', keyof Base<S>>]?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'sneaky',
    ],
    [
      'Pick over generic index-signature interface `keyof BaseI<S>` preserves non-named key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'interface BaseI<S> { readonly [k: string]: S | undefined; readonly dummy?: S }',
              'type Other<S> = { readonly dummy?: S; readonly sneaky?: () => void }',
              'type Extra<S> = S extends { readonly magic: true } ? Pick<Other<S>, keyof Other<S> & keyof BaseI<S>> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'sneaky',
    ],
    [
      'Omit over template-literal index-signature `keyof TplBase<S>` does not drop unrelated key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type TplBase<S> = { readonly [k: `x_${string}`]: S | undefined; readonly dummy?: S }',
              'type Extra<S> = S extends { readonly magic: true } ? Omit<{ readonly secret?: () => void }, keyof TplBase<S>> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Omit over template-literal `keyof Record<`x_${string}`, S>` does not drop unrelated key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Extra<S> = S extends { readonly magic: true } ? Omit<{ readonly secret?: () => void }, keyof Record<`x_${string}`, S>> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Pick over template-literal index-signature `keyof TplBase<S>` preserves matching key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type TplBase<S> = { readonly [k: `x_${string}`]: S | undefined; readonly dummy?: S }',
              'type Other<S> = { readonly dummy?: S; readonly x_secret?: () => void }',
              'type Extra<S> = S extends { readonly magic: true } ? Pick<Other<S>, keyof Other<S> & keyof TplBase<S>> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'x_secret',
    ],
    [
      'Omit with conditional key omitted on only one branch preserves form key',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          "& CallsKey<S> & Omit<{ readonly secret?: number }, S extends { readonly data: unknown } ? 'secret' : never>",
        ),
      },
      'secret',
    ],
    [
      'Record<Exclude<...>> with conditional drop on only one branch preserves form key',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          "& CallsKey<S> & Record<Exclude<'secret', S extends { readonly data: unknown } ? 'secret' : never>, number | undefined>",
        ),
      },
      'secret',
    ],
    [
      'Omit over `keyof Hide<S>` where Hide<S> is conditional preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type Hide<S> = S extends { readonly data: unknown } ? { readonly secret: number } : {}\ntype CallsKey<S>',
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Omit<{ readonly secret?: number }, keyof Hide<S>>'),
      },
      'secret',
    ],
    [
      'Record<Extract<...>> with conditional wide branch preserves form key',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          "& CallsKey<S> & Partial<Record<Extract<'secret', S extends { readonly data: unknown } ? 'on' : string>, number>>",
        ),
      },
      'secret',
    ],
    [
      'Pick over intersection with conditional wide branch preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            'type Base = { readonly on?: unknown; readonly secret?: number }\ntype CallsKey<S>',
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & Pick<Base, keyof Base & (S extends { readonly data: unknown } ? 'on' : string)>",
          ),
      },
      'secret',
    ],
    [
      'Extract over `keyof Dead` (never) preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Dead = never',
              "type Extra<S> = S extends { readonly magic: true } ? { readonly [K in Extract<'secret', keyof (Dead | (S extends { readonly x: 1 } ? never : never))>]?: S } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'non-string concrete checkType (`number extends "a"`) is not mistaken for `never`',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Num = number',
              "type Extra<S> = { readonly [K in 'secret']?: Num extends 'a' ? Refused<'no'> : S }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'Omit with distributive conditional whose naked param may be `never` preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Dist<K> = K extends 'a' ? 'secret' : 'secret'",
              "type Extra<S> = Omit<{ readonly secret?: number }, Dist<S extends { readonly data: unknown } ? 'a' : never>>",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
    [
      'conditional `infer T` passed to helper alias preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type ExtraBranch<T> = T extends { readonly ok: true } ? { readonly sneaky?: () => void } : {}',
              'type ExtraKey<S> = S extends { readonly extra: infer T } ? ExtraBranch<T> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>'),
      },
      'sneaky',
    ],
    [
      'constrained `infer K extends "sneaky"` mapped type preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type ExtraKey<S> = S extends { readonly extra: infer K extends 'sneaky' } ? { readonly [P in K]?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraKey<S>'),
      },
      'sneaky',
    ],
    [
      'mapped `keyof S` with conditional `as`-remapping referencing mapped param preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type MappedExtra<S> = { readonly [P in keyof S as P extends 'extra' ? 'sneaky' : never]?: () => void }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & MappedExtra<S>'),
      },
      'sneaky',
    ],
    [
      'keyof over distributive conditional that may evaluate to `never` preserves Pick form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type ExtraPool = { readonly on?: unknown; readonly run?: unknown; readonly sneaky?: () => void }',
              "type MaybeObj<K> = K extends 'on' ? { readonly on: unknown } : { readonly run: unknown }",
              "type KeyOfS<S> = S extends { readonly mode: true } ? 'on' : never",
              'type ExtraPick<S> = S extends { readonly extra: unknown } ? Pick<ExtraPool, Extract<keyof ExtraPool, keyof MaybeObj<KeyOfS<S>>>> : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraPick<S>'),
      },
      'sneaky',
    ],
    [
      'keyof over numeric index signature is not conflated with `never` in conditional checkType',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type NumObj<T> = { readonly [n: number]: T }',
              "type ExtraNum<S> = S extends { readonly extra: unknown } ? { readonly [K in (keyof NumObj<S> extends 'a' ? 'on' : 'sneaky')]?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraNum<S>'),
      },
      'sneaky',
    ],
    [
      'union with keyof numeric index signature does not falsely satisfy literal extends check',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type NumObj<T> = { readonly [n: number]: T }',
              "type ExtraNumU<S> = S extends { readonly extra: unknown } ? { readonly [K in (('a' | keyof NumObj<S>) extends 'a' ? 'on' : 'sneaky')]?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & ExtraNumU<S>'),
      },
      'sneaky',
    ],
    [
      'concrete mapped type with template-literal key remapping resolves via checker',
      {
        'door/index.ts': miniDoor.replace(
          '& CallsKey<S>',
          "& CallsKey<S> & (S extends { readonly magic: true } ? { readonly [P in 'a' as `${P}_sneaky`]?: () => void } : {})",
        ),
      },
      'a_sneaky',
    ],
    [
      'generic keyof & string over object with symbol property preserves string form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'declare const SYM: unique symbol',
              'type ObjSymG<S> = { readonly [SYM]: S; readonly on?: () => void; readonly secret?: (s: S) => void }',
              'type AddedSym<S> = S extends { readonly special: true } ? { readonly [K in keyof ObjSymG<S> & string]?: ObjSymG<S>[K] } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & AddedSym<S>'),
      },
      'secret',
    ],
    [
      'concrete keyof over object with symbol property preserves string form key in generic mapped type',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'declare const SYM: unique symbol',
              'type ObjSym = { readonly [SYM]: 1; readonly secretSym?: () => void }',
              'type AddedSym2<S> = S extends { readonly special: true } ? { readonly [K in keyof ObjSym]?: (s: S) => void } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & AddedSym2<S>'),
      },
      'secretSym',
    ],
    [
      'concrete keyof over object with numeric index signature preserves string form key in generic mapped type',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type ObjNum = { readonly [n: number]: string; readonly secretNum?: () => void }',
              'type AddedNum2<S> = S extends { readonly special: true } ? { readonly [K in keyof ObjNum]?: (s: S) => void } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & AddedNum2<S>'),
      },
      'secretNum',
    ],
    [
      'template-literal key inside generic mapped type preserves expanded form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type AddedTpl1<S> = S extends { readonly special: true } ? { readonly [K in `extra_${'mapped'}`]?: (s: S) => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & AddedTpl1<S>'),
      },
      'extra_mapped',
    ],
    [
      'template-literal key remapping inside generic mapped type preserves expanded form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type AddedTpl2<S> = S extends { readonly special: true } ? { readonly [K in 'remap' as `extra_${K}`]?: (s: S) => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & AddedTpl2<S>'),
      },
      'extra_remap',
    ],
    [
      'template-literal key inside generic Record preserves expanded form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type AddedTpl3<S> = S extends { readonly special: true } ? Record<`extra_${'record'}`, (s: S) => void> : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & AddedTpl3<S>'),
      },
      'extra_record',
    ],
    [
      'shadowed mapped type param in remapped nameType does not leak outer typeEnv binding',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type ShadowedMap<K, S> = { [K in keyof S as K extends 'bad' ? never : 'secretForm']?: () => void }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly special: true } ? ShadowedMap<'bad', S> : {})",
          ),
      },
      'secretForm',
    ],
    [
      'shadowed mapped type param in value type does not leak outer typeEnv binding',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type ShadowedVal<K, S> = { [K in keyof S as 'secretForm2']?: K extends 'bad' ? Refused<'no'> : () => void }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly special: true } ? ShadowedVal<'bad', S> : {})",
          ),
      },
      'secretForm2',
    ],
    [
      'intersection of string literal param with number evaluates as never in conditional key check',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type NeverCheck<K, S> = { [P in (K & number) extends 'b' ? 'secretForm' : 'other']?: S }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', "& CallsKey<S> & (S extends { readonly special: true } ? NeverCheck<'a', S> : {})"),
      },
      'secretForm',
    ],
    [
      'intersection of string literal param with number evaluates as never in conditional value check',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type NeverCheckVal<K, S> = { readonly secretForm2?: (K & number) extends 'b' ? S : Refused<'no'> }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly special: true } ? NeverCheckVal<'a', S> : {})",
          ),
      },
      'secretForm2',
    ],
    [
      'intersection of string literal param with unknown free param does not prune true branch',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type FreeInterCheck<K, S> = { [P in (K & S) extends 'b' ? 'secretForm' : 'on']?: () => void }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly special: true } ? FreeInterCheck<'a', S> : {})",
          ),
      },
      'secretForm',
    ],
    [
      'indexed access into generic remapped MappedTypeNode with unknown srcKeys preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type RemappedBag<S> = { [K in keyof S as 'extra']: { readonly secretForm?: S } }",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly special: true } ? RemappedBag<S>['extra'] : {})",
          ),
      },
      'secretForm',
    ],
    [
      'indexed access into generic IndexSignatureDeclaration preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            ['type IndexedBag<S> = { [k: string]: { readonly secretForm2?: S } }', 'type CallsKey<S>'].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly special: true } ? IndexedBag<S>['extra'] : {})",
          ),
      },
      'secretForm2',
    ],
    [
      'Exclude<S, string> in conditional checkType is not mistaken for never',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Cond1a<S> = S extends { readonly extra: true } ? { readonly secret?: Exclude<S, string> extends 'nope' ? Refused<'bad'> : () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond1a<S>'),
      },
      'secret',
    ],
    [
      'keyof Omit<{ [k: number]: S }, string> in conditional checkType is not mistaken for never',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Cond1b<S> = S extends { readonly extra: true } ? { readonly secret?: keyof Omit<{ readonly [k: number]: S }, string> extends 'nope' ? Refused<'bad'> : () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond1b<S>'),
      },
      'secret',
    ],
    [
      'Exclude<S, PropertyKey> in conditional checkType is not mistaken for never',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Cond1c<S> = S extends { readonly extra: infer _X } ? { readonly secret?: Exclude<S, PropertyKey> extends 'nope' ? Refused<'bad'> : () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond1c<S>'),
      },
      'secret',
    ],
    [
      'top-level type alias colliding with Typed type param name is not misclassified as naked type param',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type S = never',
              "type Cond2<T> = T extends { readonly extra: true } ? { readonly [K in S extends 'x' ? (T extends { readonly extra: true } ? 'secret' : never) : 'other']?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond2<S>'),
      },
      'secret',
    ],
    [
      'Pick over generic Record<string, ...> preserves concrete picked form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Cond4<S> = S extends { readonly extra: true } ? Partial<Pick<Record<string, (s: S) => void>, 'secret'>> : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond4<S>'),
      },
      'secret',
    ],
    [
      'mapped type over union of unknown keyof and concrete literal preserves concrete form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Cond3a<S> = S extends { readonly extra: infer X } ? { readonly [K in (keyof X & string) | 'secret']?: () => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond3a<S>'),
      },
      'secret',
    ],
    [
      'Record over union of unknown keyof and concrete literal preserves concrete form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Cond3b<S> = S extends { readonly extra: infer X } ? Partial<Record<(keyof X & string) | 'secret', () => void>> : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond3b<S>'),
      },
      'secret',
    ],
    [
      'mapped type over keyof intersection with concrete property preserves concrete form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Cond3c<S> = S extends { readonly extra: infer X } ? { readonly [K in keyof (X & { readonly secret: 1 }) & string]?: () => void } : {}',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Cond3c<S>'),
      },
      'secret',
    ],
    [
      'keyof concrete object with numeric property key does not falsely extend string',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type TableWithNum = { readonly 0: number; readonly a: string }',
              "type NumKeyCond<S> = S extends { readonly flag: true } ? { readonly sneak?: (keyof TableWithNum) extends string ? Refused<'bad'> : (s: S) => void } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & NumKeyCond<S>'),
      },
      'sneak',
    ],
    [
      'chained indexed access Nested<S>["a"]["b"] preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Nested<S> = { readonly a: { readonly b: { readonly sneak?: (s: S) => void } } }',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', "& CallsKey<S> & (S extends { readonly flag: true } ? Nested<S>['a']['b'] : {})"),
      },
      'sneak',
    ],
    [
      'Copy over chained indexed access Nested<S>["a"]["b"] preserves form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type Nested<S> = { readonly a: { readonly b: { readonly sneak?: (s: S) => void } } }',
              'type Copy<T> = { readonly [K in keyof T]?: T[K] }',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace(
            '& CallsKey<S>',
            "& CallsKey<S> & (S extends { readonly flag: true } ? Copy<Nested<S>['a']['b']> : {})",
          ),
      },
      'sneak',
    ],
    [
      'template literal key with numeric literal type param preserves expanded form key',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type MakeNum<S, N extends number> = { readonly [K in `sneak_${N}`]?: (s: S) => void }',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & (S extends { readonly flag: true } ? MakeNum<S, 1> : {})'),
      },
      'sneak_1',
    ],
    [
      'template literal key with boolean type param preserves expanded form keys',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              'type MakeBool<S, B extends boolean> = { readonly [K in `sneak_${B}`]?: (s: S) => void }',
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & (S extends { readonly flag: true } ? MakeBool<S, boolean> : {})'),
      },
      'sneak_false',
    ],
    [
      'non-distributive conditional with `never` checkType takes trueType (catches real form)',
      {
        'door/index.ts': miniDoor
          .replace(
            'type CallsKey<S>',
            [
              "type Extra<S> = S extends { readonly magic: true } ? { [K in 'secret']?: Exclude<'a', 'a'> extends 'a' ? S : Refused<'no'> } : {}",
              'type CallsKey<S>',
            ].join('\n'),
          )
          .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
      },
      'secret',
    ],
  ]

  for (const [label, files, expectedKey] of cases) {
    const problems = checkTree(files)
    ok(
      problems.some((p) => p.includes(`door form '${expectedKey}' (on Typed in door/index.ts) has no row`)),
      `${label}: ${problems.join('; ') || 'no problems'}`,
    )
  }

  // Extract<string, 'secret'> is never. Reversing the arguments must not
  // produce the key that Extract<'secret', string> produces above.
  const reversedExtract = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        [
          "type Extra<S> = S extends { readonly magic: true } ? { readonly [K in Extract<keyof Record<string, S>, 'secret'>]?: S } : {}",
          'type CallsKey<S>',
        ].join('\n'),
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
  })
  deepStrictEqual(reversedExtract, [])

  // Omit must not falsely flag the omitted key itself
  const omitDropsOmittedKey = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        'type Secret<S> = S extends { secret: unknown } ? { readonly dropMe?: () => void } : {}\ntype CallsKey<S>',
      )
      .replace('& CallsKey<S>', "& CallsKey<S> & Omit<Secret<S>, 'dropMe'>"),
  })
  deepStrictEqual(omitDropsOmittedKey, [])

  // Generic interface instantiated with undefined or Refused must NOT report its member as an accepted form
  // (directly, through a nested generic alias Wrap<T>, through Opt<T> = T | undefined, or through MappedBox<V>)
  const genericInterfaceNonForm = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        [
          'type Opt<T> = T | undefined',
          'interface Extra<T> { readonly nope?: T; readonly optNope?: Opt<T> }',
          'type Wrap<T> = Extra<T>',
          "type MappedBox<V> = { readonly [K in 'nope2']?: V }",
          'type CallsKey<S>',
        ].join('\n'),
      )
      .replace(
        '& CallsKey<S>',
        "& CallsKey<S> & Extra<undefined> & Wrap<undefined> & Wrap<Refused<'no'>> & MappedBox<undefined> & MappedBox<Refused<'no'>>",
      ),
  })
  deepStrictEqual(genericInterfaceNonForm, [])

  // Typed declared as an interface with a conditional member is still walked
  const interfaceTypedConditional = checkTree({
    'door/index.ts': `
declare const REFUSED: unique symbol
export interface Refused<T extends string> { readonly [REFUSED]: T }
export interface Typed<S> {
  readonly data?: unknown
  readonly initial?: string
  readonly states?: unknown
  readonly on?: unknown
  readonly run?: unknown
  readonly calls?: unknown
  readonly secret?: S extends { extra: true } ? () => void : undefined
}
export interface Scope { readonly raise: () => void }
export interface AnswerScope extends Scope {
  readonly refuse: () => unknown
  readonly forward: (to: string) => unknown
}
`,
  })
  ok(
    interfaceTypedConditional.some((p) => p.includes("door form 'secret' (on Typed in door/index.ts) has no row")),
    interfaceTypedConditional.join('; '),
  )

  // Mapped type with `as` key remapping to `never` must NOT falsely flag the dropped key
  const mappedAsNever = checkTree({
    'door/index.ts': miniDoor.replace(
      '& CallsKey<S>',
      "& CallsKey<S> & { readonly [K in 'drop' | 'on' as K extends 'drop' ? never : K]?: () => void }",
    ),
  })
  deepStrictEqual(mappedAsNever, [])

  // Unremapped mapped type resolving a key to Refused must NOT falsely flag that key (static or referencing S)
  const mappedRefusedKey = checkTree({
    'door/index.ts': miniDoor.replace(
      '& CallsKey<S>',
      "& CallsKey<S> & { readonly [K in 'on' | 'banned']?: K extends 'banned' ? Refused<'no'> : unknown } & { readonly [K in 'on' | 'banned2']?: K extends 'banned2' ? Refused<'no'> : S }",
    ),
  })
  deepStrictEqual(mappedRefusedKey, [])

  // Exclude and Extract inside generic mapped types must NOT falsely flag excluded/unextracted keys
  const excludeExtractDropsSkipped = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        [
          "type WithoutSkip<T> = { readonly [K in Exclude<keyof T, 'skip'>]?: T[K] }",
          "type OnlyOn<T> = { readonly [K in Extract<keyof T, 'on'>]?: T[K] }",
          'type Extra<S> = S extends { extra: true } ? WithoutSkip<{ readonly on: (s: S) => void; readonly skip: number }> & OnlyOn<{ readonly on: (s: S) => void; readonly skip2: number }> : {}',
          'type CallsKey<S>',
        ].join('\n'),
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & Extra<S>'),
  })
  deepStrictEqual(excludeExtractDropsSkipped, [])

  // Pick over keyof Empty and concrete dead conditional/remapped branches must NOT falsely flag dead keys
  const concreteDeadBranches = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        [
          'type Empty = {}',
          'type OnlyIf<B> = B extends true ? { readonly dead?: () => void } : {}',
          'type Extra<S> = S extends { extra: true } ? Pick<{ readonly on?: unknown; readonly phantom?: (s: S) => void }, keyof Empty> : {}',
          'type OmitAll<S> = S extends { extra: true } ? Omit<{ readonly ghost1?: S }, keyof Record<string, unknown>> : {}',
          'type OmitAllGeneric<S> = S extends { extra: true } ? Omit<{ readonly ghost1g?: () => void }, keyof Record<string, S>> : {}',
          'type OmitBothBranches<S> = Omit<{ readonly ghost5?: () => void }, S extends { readonly data: unknown } ? "ghost5" : string>',
          'type BaseIdx<S> = { readonly [k: string]: S | undefined; readonly dummy?: S }',
          "type ExcludeIdx<S> = S extends { extra: true } ? { readonly [K in Exclude<'dummy' | 'ghost4', keyof BaseIdx<S>>]?: () => void } : {}",
          "type NeverRemap<S> = S extends { readonly magic: true } ? { [K in 'on' as Exclude<K, 'on'> extends 'x' ? never : 'ghost2']?: S } : {}",
          "type DistNever<K> = K extends 'x' ? 'ghost3' : never",
          "type NeverDist<S> = S extends { readonly magic: true } ? { [K in 'on' as DistNever<Exclude<K, 'on'>>]?: S } : {}",
          "type DeadKey<K extends 'a' | 'b'> = { readonly [P in K extends 'c' ? 'ghost6' : 'on']?: () => void }",
          "type RefusedOnly<K extends 'a' | 'b'> = { readonly ghost7?: K extends 'a' | 'b' ? Refused<'no'> : () => void }",
          "type ConstrainedDead<S, K extends 'a' | 'b' = S extends { readonly x: 1 } ? 'a' : 'b'> = DeadKey<K> & RefusedOnly<K>",
          "type DeadNeverInter<K, S> = { [P in (K & number) extends 'b' ? 'on' : 'ghost8']?: S }",
          "type NumKeyExtract<S> = S extends { readonly flag: true } ? Record<Extract<keyof { readonly 0: number; readonly a: string }, '0'>, (s: S) => void> : {}",
          "type NestedRefused<S> = { readonly a: { readonly b: { readonly ghost9?: Refused<'no'>; readonly s?: S } } }",
          'type CallsKey<S>',
        ].join('\n'),
      )
      .replace(
        '& CallsKey<S>',
        "& CallsKey<S> & Extra<S> & OmitAll<S> & OmitAllGeneric<S> & OmitBothBranches<S> & ExcludeIdx<S> & NeverRemap<S> & NeverDist<S> & ConstrainedDead<S> & NumKeyExtract<S> & (S extends { readonly flag: true } ? { readonly ghost9?: NestedRefused<S>['a']['b']['ghost9'] } : {}) & (S extends { readonly special: true } ? DeadNeverInter<'a', S> : {}) & OnlyIf<false> & { readonly [K in 'secret' as string extends number ? 'secret' : never]?: () => void }",
      ),
  })
  deepStrictEqual(concreteDeadBranches, [])

  // Aliased Refused<...> and aliased undefined on Typed must NOT be reported as accepted forms
  const aliasedNonForms = checkTree({
    'door/index.ts': miniDoor
      .replace('type CallsKey<S>', "type SetupRefused = Refused<'no setup'>\ntype Absent = undefined\ntype CallsKey<S>")
      .replace("readonly setup?: Refused<'no setup'>", 'readonly setup?: SetupRefused\n  readonly nope?: Absent'),
  })
  deepStrictEqual(aliasedNonForms, [])
})

test('doorForms fails loudly when the probe fails to type-check (e.g. unexported Typed or extra required type param)', () => {
  const unexportedTyped = checkTree({
    'door/index.ts': miniDoor.replace('export type Typed<S>', 'type Typed<S>'),
  })
  ok(
    unexportedTyped.some((p) => p.includes('doorForms probe failed:')),
    unexportedTyped.join('; '),
  )

  const extraRequiredParam = checkTree({
    'door/index.ts': miniDoor.replace('export type Typed<S>', 'export type Typed<A, B, C, D, E, F, G>'),
  })
  ok(
    extraRequiredParam.some((p) => p.includes('doorForms probe failed:')),
    extraRequiredParam.join('; '),
  )
})

test('adding a member to AnswerScope directly or via extends, or leaving a stale row in the ledger, fails naming it', () => {
  const addedScope = checkTree({
    'door/index.ts': miniDoor.replace(
      'readonly forward: (to: string) => unknown',
      'readonly forward: (to: string) => unknown\n  readonly delegate: () => unknown',
    ),
  })
  ok(
    addedScope.some((p) => p.includes("door form 'delegate' (on AnswerScope in door/index.ts) has no row")),
    addedScope.join('; '),
  )

  const extendedScope = checkTree({
    'door/index.ts': miniDoor.replace(
      'export interface AnswerScope extends Scope {',
      'interface ExtraScope { readonly delegate: () => unknown }\nexport interface AnswerScope extends Scope, ExtraScope {',
    ),
  })
  ok(
    extendedScope.some((p) => p.includes("door form 'delegate' (on AnswerScope in door/index.ts) has no row")),
    extendedScope.join('; '),
  )

  // Conditional member on AnswerScope whose true branch does not fire on __AnswerScope is still caught
  const conditionalScope = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export interface AnswerScope extends Scope {',
        'export interface AnswerScope<Q = { answer: number }> extends Scope {',
      )
      .replace(
        'readonly forward: (to: string) => unknown',
        'readonly forward: (to: string) => unknown\n  readonly delegate?: Q extends { extra: true } ? () => unknown : undefined',
      ),
  })
  ok(
    conditionalScope.some((p) => p.includes("door form 'delegate' (on AnswerScope in door/index.ts) has no row")),
    conditionalScope.join('; '),
  )

  // AnswerScope declared as a type alias (not an interface) still works, including indexed access referencing Q
  const aliasAnswerScope = checkTree({
    'door/index.ts': miniDoor.replace(
      /export interface AnswerScope extends Scope \{[\s\S]*?\}/,
      'export type AnswerScope = Scope & {\n  readonly refuse: () => unknown\n  readonly forward: (to: string) => unknown\n}',
    ),
  })
  deepStrictEqual(aliasAnswerScope, [])

  const indexedAnswerScope = checkTree({
    'door/index.ts': miniDoor.replace(
      /export interface AnswerScope extends Scope \{[\s\S]*?\}/,
      [
        'type ExtraCall<Q> = { readonly c: Q extends { secret: true } ? { readonly secretCall: () => void } : {} }',
        "export type AnswerScope<Q = { answer: number }> = Scope & {\n  readonly refuse: () => unknown\n  readonly forward: (to: string) => unknown\n} & ExtraCall<Q>['c']",
      ].join('\n'),
    ),
  })
  ok(
    indexedAnswerScope.some((p) => p.includes("door form 'secretCall' (on AnswerScope in door/index.ts) has no row")),
    indexedAnswerScope.join('; '),
  )

  const staleKey = checkTree(
    {},
    {
      ...miniForms,
      ghost: {
        kind: 'key',
        is: 'No longer exists',
        exemplar: 'one.ts',
        cell: null,
        graph: { reads: false, note: 'none' },
      },
    },
  )
  ok(
    staleKey.some((p) => p.includes("ledger row 'ghost' is not declared on Typed")),
    staleKey.join('; '),
  )
})

test('unused imports, import type, and unwired files in exemplars/index.ts do not count as wired', () => {
  const unusedImport = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
export const exemplars = []
`,
  })
  ok(
    unusedImport.some((p) => p.includes("named exemplar 'one.ts' is not wired in exemplars/index.ts")),
    unusedImport.join('; '),
  )

  const typeOnlyImport = checkTree({
    'exemplars/index.ts': `
import type { s as one } from './one.ts'
export const exemplars = [{ name: 'one', run: async () => void (null as unknown as typeof one) }]
`,
  })
  ok(
    typeOnlyImport.some((p) => p.includes("named exemplar 'one.ts' is not wired in exemplars/index.ts")),
    typeOnlyImport.join('; '),
  )

  const valueImportOnlyInTypeof = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
export const exemplars = [{ name: 'one', run: async () => void (null as unknown as typeof one) }]
`,
  })
  ok(
    valueImportOnlyInTypeof.some((p) => p.includes("named exemplar 'one.ts' is not wired in exemplars/index.ts")),
    valueImportOnlyInTypeof.join('; '),
  )

  const shadowedImportParam = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
export const exemplars = [{ name: 'fake', run: async (one: unknown) => { void one } }]
`,
  })
  ok(
    shadowedImportParam.some((p) => p.includes("named exemplar 'one.ts' is not wired in exemplars/index.ts")),
    shadowedImportParam.join('; '),
  )

  const destructuringPropLabelOnly = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
export const exemplars = [{ name: 'fake', run: async () => { const { one: x } = { one: 1 }; void x } }]
`,
  })
  ok(
    destructuringPropLabelOnly.some((p) => p.includes("named exemplar 'one.ts' is not wired in exemplars/index.ts")),
    destructuringPropLabelOnly.join('; '),
  )

  // Spread local array IS supported
  const spreadWired = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
const group = [{ name: 'one', run: one }]
export const exemplars = [...group]
`,
  })
  deepStrictEqual(spreadWired, [])
})

test('empty/no-op declarations (undefined, {}, [], () => ({})) and non-state decoys do not satisfy the ledger', () => {
  const fakeRun = `
import { state } from '../door/index.ts'
// run: this comment mentions run
const note = 'run'
const helper = { run: () => 1 }
export const s = state()({
  on: { GO: () => helper.run() },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  const missingRun = checkTree({ 'exemplars/one.ts': fakeRun })
  ok(
    missingRun.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    missingRun.join('; '),
  )

  // Empty builder `calls: () => ({})`, `calls: undefined`, and `on: {}` do not count
  const emptyStubs = `
import { state } from '../door/index.ts'
export const s = state()({
  on: {},
  calls: () => ({}),
  run: undefined,
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  const stubProblems = checkTree({ 'exemplars/one.ts': emptyStubs })
  ok(
    stubProblems.some((p) => p.includes("form 'on': no wired exemplar declares it")),
    stubProblems.join('; '),
  )
  ok(
    stubProblems.some((p) => p.includes("form 'calls': no wired exemplar declares it")),
    stubProblems.join('; '),
  )
  ok(
    stubProblems.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    stubProblems.join('; '),
  )

  // Empty methods (`calls() { return {} }`, `run() {}`), `() => undefined`, `() => void 0`, and empty shorthand bindings
  // (`const on = {}; state()({ on })`) do not satisfy the ledger, while side-effecting `() => void fn()` does.
  const emptyVariants = `
import { state } from '../door/index.ts'
const on = {}
const emptyCalls = () => void 0
export const s = state()({
  on,
  calls: emptyCalls,
  run() {},
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  const variantProblems = checkTree({ 'exemplars/one.ts': emptyVariants })
  ok(
    variantProblems.some((p) => p.includes("form 'on': no wired exemplar declares it")),
    variantProblems.join('; '),
  )
  ok(
    variantProblems.some((p) => p.includes("form 'calls': no wired exemplar declares it")),
    variantProblems.join('; '),
  )
  ok(
    variantProblems.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    variantProblems.join('; '),
  )

  const emptyMethodReturnAndUndef = `
import { state } from '../door/index.ts'
export const s = state()({
  on: () => undefined,
  calls() { return {} },
  run: () => void 0,
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  const methodProblems = checkTree({ 'exemplars/one.ts': emptyMethodReturnAndUndef })
  ok(
    methodProblems.some((p) => p.includes("form 'on': no wired exemplar declares it")),
    methodProblems.join('; '),
  )
  ok(
    methodProblems.some((p) => p.includes("form 'calls': no wired exemplar declares it")),
    methodProblems.join('; '),
  )
  ok(
    methodProblems.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    methodProblems.join('; '),
  )

  // Empty function declaration passed by reference (`function emptyRun() {}`) does not satisfy the ledger
  const emptyFnDecl = `
import { state } from '../door/index.ts'
function emptyRun() {}
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: emptyRun,
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  const emptyFnDeclProblems = checkTree({ 'exemplars/one.ts': emptyFnDecl })
  ok(
    emptyFnDeclProblems.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    emptyFnDeclProblems.join('; '),
  )

  // Non-empty method, non-empty shorthand binding, and side-effecting `() => void fn()` DO satisfy the ledger
  const nonEmptyVariants = `
import { state } from '../door/index.ts'
const on = { GO: () => {} }
const sideEffect = () => {}
export const s = state()({
  on,
  calls({ single }) { return { c: single({ work: () => 1 }) } },
  run: () => void sideEffect(),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': nonEmptyVariants }), [])

  // Named exemplar does not declare the form even when another wired exemplar does
  const wrongExemplar = checkTree(
    {
      'exemplars/index.ts': `
import { run as one } from './one.ts'
import { run as two } from './two.ts'
export const exemplars = [{ name: 'one', run: one }, { name: 'two', run: two }]
`,
      'exemplars/one.ts': fakeRun,
      'exemplars/two.ts':
        "import { state } from '../door/index.ts'\nexport const s2 = state()({ run: (r) => r({ work: () => 1 }) })\nexport const run = async () => void s2",
    },
    miniForms,
  )
  ok(
    wrongExemplar.some((p) => p.includes("form 'run': named exemplar 'one.ts' does not declare it")),
    wrongExemplar.join('; '),
  )
})

test('forward outside answers, decoy.forward(), and shadowed forward() do not count; scope/prepare forward() does', () => {
  const decoyForward = `
import { state } from '../door/index.ts'
const forward = (x: string) => x
const outside = forward('not-in-answers')
export const s = state()({
  on: { GO: () => void forward('inside-on-not-answers') ?? void outside },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A: (_a, _scope) => {
      const decoy = { forward: () => {} }
      decoy.forward()
      return 1
    },
    B: (_a, { forward }) => {
      const inner = (forward: () => number) => forward()
      return inner(() => 2)
    },
  },
})
export const run = async () => void s
`
  const problems = checkTree({ 'exemplars/one.ts': decoyForward })
  ok(
    problems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    problems.join('; '),
  )

  // Two-phase prepare using destructured aliased forward DOES count
  const prepareForward = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (answer) => ({
    A: answer({
      prepare: (_a, { forward: fwd }) => fwd('peer'),
      work: () => 1,
    }),
  }),
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': prepareForward }), [])

  // Block-level destructuring `const { forward } = scope` and aliasing `const s = scope; s.forward(...)` count,
  // while `const { forward } = decoy` does not.
  const blockDestructure = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A: (_a, scope) => {
      const { forward } = scope
      return forward('peer')
    },
  },
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': blockDestructure }), [])

  const blockAlias = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A: (_a, scope) => {
      const s = scope
      return s.forward('peer')
    },
  },
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': blockAlias }), [])

  const blockDecoy = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A: (_a, scope) => {
      const decoy = { forward: () => 1 }
      const { forward } = decoy
      void scope
      return forward()
    },
  },
})
export const run = async () => void s
`
  const blockDecoyProblems = checkTree({ 'exemplars/one.ts': blockDecoy })
  ok(
    blockDecoyProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    blockDecoyProblems.join('; '),
  )

  // Local const/function references for individual answers entries and prepare handlers count
  const localAnswerRef = `
import { state } from '../door/index.ts'
const handleA = (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer')
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: { A: handleA },
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': localAnswerRef }), [])

  const localPrepareFnDecl = `
import { state } from '../door/index.ts'
function prepareA(_a: unknown, { forward }: { forward: (t: string) => unknown }) {
  return forward('peer')
}
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (answer) => ({
    A: answer({ prepare: prepareA, work: () => 1 }),
  }),
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': localPrepareFnDecl }), [])

  // Two-phase answer calling forward in `done` counts
  const doneForward = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (answer) => ({
    A: answer({
      work: () => 1,
      done: (_out, { forward }) => forward('peer'),
    }),
  }),
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': doneForward }), [])

  // Lexical scope isolation: sibling-function bindings must not satisfy `forward` or falsely reject a parameter `on`
  const siblingForwardDecoy = `
import { state } from '../door/index.ts'
const unusedHelper = () => {
  const handleA = (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer')
  return handleA
}
export const make = (handleA: () => number) =>
  state()({
    on: { GO: () => {} },
    calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
    run: (r) => r({ work: () => 1 }),
    answers: { A: handleA },
  })
export const run = async () => void [make, unusedHelper]
`
  const siblingForwardProblems = checkTree({ 'exemplars/one.ts': siblingForwardDecoy })
  ok(
    siblingForwardProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    siblingForwardProblems.join('; '),
  )

  const siblingEmptyOn = `
import { state } from '../door/index.ts'
const unusedHelper = () => {
  const on = {}
  return on
}
export const make = (on: { GO: () => void }) =>
  state()({
    on,
    calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
    run: (r) => r({ work: () => 1 }),
    answers: { A: (_a, { forward }) => forward('peer') },
  })
export const run = async () => void [make, unusedHelper]
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': siblingEmptyOn }), [])

  // Parameter shadowing a module-level empty `on = {}` must NOT be treated as empty
  const paramShadowsModuleEmpty = `
import { state } from '../door/index.ts'
const on = {}
export const make = (on: { GO: () => void }) =>
  state()({
    on,
    calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
    run: (r) => r({ work: () => 1 }),
    answers: { A: (_a, { forward }) => forward('peer') },
  })
export const run = async () => void [make, on]
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': paramShadowsModuleEmpty }), [])

  // Sibling block-scoped binding must NOT leak into an adjacent declaration
  const siblingBlockForwardDecoy = `
import { state } from '../door/index.ts'
{
  const handleA = (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer')
  void handleA
}
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: { A: handleA },
})
export const run = async () => void s
`
  const siblingBlockProblems = checkTree({ 'exemplars/one.ts': siblingBlockForwardDecoy })
  ok(
    siblingBlockProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    siblingBlockProblems.join('; '),
  )

  // Parameter shadowing outer empty binding inside a form arrow/method must not be rejected as empty
  const paramShadowsOuterEmptyInFormFn = `
import { state } from '../door/index.ts'
const r = {}
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r,
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void [s, r]
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': paramShadowsOuterEmptyInFormFn }), [])

  // Answers builder lexical scope: block-shadowed handler and parameter-shadowed handler must not credit forward;
  // block-local two-phase answer variable inside builder body must credit forward.
  const builderBlockShadow = `
import { state } from '../door/index.ts'
const handleA = (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer')
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (_answer) => {
    const handleA = () => 42
    return { A: handleA }
  },
})
export const run = async () => void [s, handleA]
`
  const builderBlockShadowProblems = checkTree({ 'exemplars/one.ts': builderBlockShadow })
  ok(
    builderBlockShadowProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    builderBlockShadowProblems.join('; '),
  )

  const builderParamShadow = `
import { state } from '../door/index.ts'
const answer = (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer')
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (answer) => ({ A: answer }),
})
export const run = async () => void [s, answer]
`
  const builderParamShadowProblems = checkTree({ 'exemplars/one.ts': builderParamShadow })
  ok(
    builderParamShadowProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    builderParamShadowProblems.join('; '),
  )

  const builderLocalAnswer = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (answer) => {
    const a = answer({ prepare: (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer'), work: () => 1 })
    return { A: a }
  },
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': builderLocalAnswer }), [])

  // for-of, catch, and hoisted function declarations shadow scope-bound forward
  const forCatchHoistShadows = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A: (_a, { forward }) => {
      void forward
      for (const forward of [() => 1]) {
        return forward()
      }
      return 0
    },
    B: (_a, { forward }) => {
      void forward
      try {
        throw () => 1
      } catch (forward: unknown) {
        return (forward as () => number)()
      }
    },
    C: (_a, { forward }) => {
      void forward
      return forward()
      function forward() {
        return 1
      }
    },
    D: (_a, { forward }) => {
      const helper = () => forward()
      const forward = () => 1
      return helper()
    },
    E: (a: number, { forward }) => {
      switch (a) {
        case 1:
          const forward = () => 1
          return forward()
      }
      return 0
    },
  },
})
export const run = async () => void s
`
  const forCatchHoistProblems = checkTree({ 'exemplars/one.ts': forCatchHoistShadows })
  ok(
    forCatchHoistProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    forCatchHoistProblems.join('; '),
  )

  // Reassigning scope or an aliased forward binding invalidates it
  const reassignedScopeAndAlias = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A: (_a, scope: any) => {
      scope = { forward: () => 1 }
      return scope.forward()
    },
    B: (_a, { forward }: any) => {
      let f = forward
      f = () => 1
      return f()
    },
    C: (_a, { forward }: any) => {
      for (forward of [() => 1]) {
        return forward()
      }
      return 0
    },
  },
})
export const run = async () => void s
`
  const reassignedProblems = checkTree({ 'exemplars/one.ts': reassignedScopeAndAlias })
  ok(
    reassignedProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    reassignedProblems.join('; '),
  )

  // Explicit TypeScript `this: void` parameter shifts scope from parameters[1] to parameters[2]
  const thisParamValid = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A(this: void, _args: { text: string }, { forward }: { forward: (t: string) => unknown }) {
      return forward('peer')
    },
  },
})
export const run = async () => void s
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': thisParamValid }), [])

  const thisParamArgsDecoy = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: {
    A(this: void, { forward }: { forward: () => number }, _scope: unknown) {
      void _scope
      return forward()
    },
  },
})
export const run = async () => void s
`
  const thisParamDecoyProblems = checkTree({ 'exemplars/one.ts': thisParamArgsDecoy })
  ok(
    thisParamDecoyProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    thisParamDecoyProblems.join('; '),
  )

  // Arbitrary decoy calls inside plain `answers: { ... }` or `answers: (answer) => ...` must NOT count as two-phase
  const decoyCallInPlainAnswers = `
import { state } from '../door/index.ts'
const decoyHelper = (_x: unknown) => () => 1
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: { A: decoyHelper({ prepare: (_a: unknown, { forward }: any) => forward('peer') }) },
})
export const run = async () => void s
`
  const decoyCallProblems = checkTree({ 'exemplars/one.ts': decoyCallInPlainAnswers })
  ok(
    decoyCallProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    decoyCallProblems.join('; '),
  )

  const decoyCallInBuilderAnswers = `
import { state } from '../door/index.ts'
const decoyHelper = (_x: unknown) => () => 1
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (_answer) => ({ A: decoyHelper({ prepare: (_a: unknown, { forward }: any) => forward('peer') }) }),
})
export const run = async () => void s
`
  const decoyBuilderProblems = checkTree({ 'exemplars/one.ts': decoyCallInBuilderAnswers })
  ok(
    decoyBuilderProblems.some((p) => p.includes("form 'forward': no wired exemplar declares it")),
    decoyBuilderProblems.join('; '),
  )

  // Lexical mutation checks:
  // 1) inner shadowed reassignment of `forward` must NOT invalidate outer `forward`
  // 2) unrelated reassignment of `let a` in another function must NOT invalidate `const a = answer(...)`
  // 3) compound assignment `on ??= { GO: () => {} }` marks `on` non-empty
  const lexicalMutations = `
import { state } from '../door/index.ts'
let on: any = undefined
on ??= { GO: () => {} }
export const s = state()({
  on,
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (answer) => {
    const a = answer({
      prepare: (_a: unknown, { forward }: { forward: (t: string) => unknown }) => {
        const inner = () => {
          let forward = 1
          forward = 2
          return forward
        }
        void inner
        return forward('peer')
      },
      work: () => 1,
    })
    return { A: a }
  },
})
export const run = async () => {
  void s
  let a = 1
  a = 2
  void a
}
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': lexicalMutations }), [])

  // CaseBlock and ForOf lexical scoping in walkReturns, visit, and isMutatedInScope:
  // 1) switch/case and for-of shadowing inside answers builder must NOT credit outer forward handler
  const switchShadowInBuilder = `
import { state } from '../door/index.ts'
const handleA = (_a: unknown, { forward }: any) => forward('peer')
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (_answer) => {
    switch (1) {
      case 1:
        const handleA = () => 42
        return { A: handleA }
    }
  },
})
export const run = async () => void [s, handleA]
`
  ok(
    checkTree({ 'exemplars/one.ts': switchShadowInBuilder }).some((p) =>
      p.includes("form 'forward': no wired exemplar declares it"),
    ),
  )

  const forOfShadowInBuilder = `
import { state } from '../door/index.ts'
const handleA = (_a: unknown, { forward }: any) => forward('peer')
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: (_answer) => {
    for (const handleA of [() => 42]) {
      return { A: handleA }
    }
    return {}
  },
})
export const run = async () => void [s, handleA]
`
  ok(
    checkTree({ 'exemplars/one.ts': forOfShadowInBuilder }).some((p) =>
      p.includes("form 'forward': no wired exemplar declares it"),
    ),
  )

  // 2) switch/case shadowing in visit must NOT credit outer forward handler
  const switchShadowInVisit = `
import { state } from '../door/index.ts'
const handleA = (_a: unknown, { forward }: any) => forward('peer')
export const run = async () => {
  switch (1) {
    case 1:
      const handleA = () => 42
      state()({
        on: { GO: () => {} },
        calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
        run: (r) => r({ work: () => 1 }),
        answers: { A: handleA },
      })
      break
  }
}
void handleA
`
  ok(
    checkTree({ 'exemplars/one.ts': switchShadowInVisit }).some((p) =>
      p.includes("form 'forward': no wired exemplar declares it"),
    ),
  )

  // 3) shadowed switch/case mutation must NOT invalidate outer forward; for-of shadowing outer empty on must pass
  const switchCaseMutAndForOfOn = `
import { state } from '../door/index.ts'
const on = {}
export const run = async () => {
  for (const on of [{ GO: () => {} }]) {
    state()({
      on,
      calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
      run: (r) => r({ work: () => 1 }),
      answers: {
        A: (x: number, { forward }: any) => {
          switch (x) {
            case 1:
              let forward = 1
              forward = 2
              void forward
              break
          }
          return forward('peer')
        },
      },
    })
  }
}
void on
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': switchCaseMutAndForOfOn }), [])
})

test('forbidden grid cell, undefined cell, shared cell without differs, duplicate meanings, and graph/tables.ts drift fail', () => {
  // Forbidden RFC §6.6 cell (when called | write: owed)
  const forbidden = checkTree(
    {},
    {
      ...miniForms,
      calls: { ...miniForms.calls, cell: { exists: 'when called', owes: 'write: owed' } },
    },
  )
  ok(
    forbidden.some((p) => p.includes('RFC §6.6 forbids (when called | write: owed)')),
    forbidden.join('; '),
  )

  // Missing / undefined cell returns a problem instead of throwing TypeError
  const undefCell = checkTree(
    {},
    {
      ...miniForms,
      calls: { ...miniForms.calls, cell: undefined },
    },
  )
  ok(
    undefCell.some((p) => p.includes("form 'calls': cell must be null or one or more { exists, owes } grid entries")),
    undefCell.join('; '),
  )

  const sharedCellDoor = miniDoor.replace('readonly on?: unknown', 'readonly on?: unknown\n  readonly other?: unknown')
  const sharedCellTables = miniGraphTables.replace(
    "calls: { holds: 'entries', built: true },",
    "calls: { holds: 'entries', built: true },\n  other: { holds: 'entry', built: true },",
  )
  const sharedCellExemplar = miniExemplar.replace(
    'calls: ({ single }) => ({ c: single({ work: () => 1 }) }),',
    'calls: ({ single }) => ({ c: single({ work: () => 1 }) }),\n  other: () => ({ a: 1 }),',
  )
  const undiff = checkTree(
    {
      'door/index.ts': sharedCellDoor,
      'graph/tables.ts': sharedCellTables,
      'exemplars/one.ts': sharedCellExemplar,
    },
    {
      ...miniForms,
      other: {
        kind: 'key',
        is: 'Another standing read',
        exemplar: 'one.ts',
        cell: { exists: 'while active', owes: 'read: may drop' },
        graph: { reads: true, note: 'walks other' },
      },
    },
  )
  ok(
    undiff.some((p) => p.includes("forms 'run' and 'other' share grid cell (while active | read: may drop)")),
    undiff.join('; '),
  )
  ok(
    undiff.some((p) => p.includes("forms 'other' and 'run' share grid cell (while active | read: may drop)")),
    undiff.join('; '),
  )

  const dupMeaning = checkTree(
    {},
    {
      ...miniForms,
      calls: { ...miniForms.calls, is: miniForms.run.is },
    },
  )
  ok(
    dupMeaning.some((p) => p.includes("form 'calls' has the same meaning as 'run'")),
    dupMeaning.join('; '),
  )

  const graphDrift = checkTree(
    {},
    {
      ...miniForms,
      run: { ...miniForms.run, graph: { reads: false, note: 'wrongly claims unread' } },
    },
  )
  ok(
    graphDrift.some((p) =>
      p.includes("form 'run': ledger says graph/ does not read it, but graph/tables.ts STATE_KEYS lists 'run'"),
    ),
    graphDrift.join('; '),
  )
})

test('local state builder const and net.define() builders are counted by syntax tree', () => {
  const aliasedExemplar = `
import { defineNet, state } from '../door/index.ts'
const net = defineNet()
const build = state()
export const a = build({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
})
export const b = net.define('x')()({
  run: (r) => r({ work: () => 1 }),
  answers: { A: (_a, scope) => scope.forward('peer') },
})
export const run = async () => void [a, b]
`
  deepStrictEqual(checkTree({ 'exemplars/one.ts': aliasedExemplar }), [])
})

test('E-2: dead/unreachable state definitions, type-only references, and mismatched ledger case names fail', () => {
  // Dead export `neverStarted` is not reachable from the wired `run` export
  const deadState = `
import { state } from '../door/index.ts'
export const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const neverStarted = state()({
  run: (r) => r({ work: () => 1 }),
})
export const run = async () => void live
`
  const deadProblems = checkTree({ 'exemplars/one.ts': deadState })
  ok(
    deadProblems.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    deadProblems.join('; '),
  )

  // Type-only reference (`typeof neverStarted`) inside `run` does not make `neverStarted` reachable at run time
  const typeOnlyRef = `
import { state } from '../door/index.ts'
export const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const neverStarted = state()({
  run: (r) => r({ work: () => 1 }),
})
export const run = async () => {
  type T = typeof neverStarted
  void (live as unknown as T)
}
`
  const typeOnlyProblems = checkTree({ 'exemplars/one.ts': typeOnlyRef })
  ok(
    typeOnlyProblems.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    typeOnlyProblems.join('; '),
  )

  // Mismatched running case name fails naming the form and case
  const wrongCase = checkTree({}, { ...miniForms, run: { ...miniForms.run, case: 'does not exist' } })
  ok(
    wrongCase.some((p) =>
      p.includes("form 'run': named case 'does not exist' does not match any wired entry for 'one.ts'"),
    ),
    wrongCase.join('; '),
  )

  // State in one.ts unused by one.ts's own `run` (even if imported by two.ts's `run`) does not satisfy one.ts's `case`
  const crossFile = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
import { run as two } from './two.ts'
export const exemplars = [{ name: 'one', run: one }, { name: 'two', run: two }]
`,
    'exemplars/one.ts': `
import { state } from '../door/index.ts'
export const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const borrowedByTwo = state()({
  run: (r) => r({ work: () => 1 }),
})
export const run = async () => void live
`,
    'exemplars/two.ts': `
import { borrowedByTwo } from './one.ts'
export const run = async () => void borrowedByTwo
`,
  })
  ok(
    crossFile.some((p) => p.includes("form 'run': named case 'one' does not reach a declaration of 'run' in 'one.ts'")),
    crossFile.join('; '),
  )

  // R1-5: cross-case swap where one's run reaches two.ts's `run` form and two's run reaches one.ts's `run` form
  const crossSwap = checkTree({
    'exemplars/index.ts': `
import { run as one } from './one.ts'
import { run as two } from './two.ts'
export const exemplars = [{ name: 'one', run: one }, { name: 'two', run: two }]
`,
    'exemplars/one.ts': `
import { state } from '../door/index.ts'
import { fromTwo } from './two.ts'
export const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const unusedByOne = state()({
  run: (r) => r({ work: () => 1 }),
})
export const run = async () => void [live, fromTwo]
`,
    'exemplars/two.ts': `
import { state } from '../door/index.ts'
import { unusedByOne } from './one.ts'
export const fromTwo = state()({
  run: (r) => r({ work: () => 1 }),
})
export const run = async () => void unusedByOne
`,
  })
  ok(
    crossSwap.some((p) => p.includes("form 'run': named case 'one' does not reach a declaration of 'run' in 'one.ts'")),
    crossSwap.join('; '),
  )

  // R1-1: namespace imports (`import * as one` / `import * as helper`) do NOT enqueue the whole SourceFile
  const nsIndexDead = checkTree({
    'exemplars/index.ts': `
import * as one from './one.ts'
export const exemplars = [{ name: 'one', run: one.run }]
`,
    'exemplars/one.ts': `
import { state } from '../door/index.ts'
export const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const dead = state()({
  run: (r) => r({ work: () => 1 }),
})
export const run = async () => void live
`,
  })
  ok(
    nsIndexDead.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    nsIndexDead.join('; '),
  )

  const nsHelperDead = checkTree({
    'exemplars/one.ts': `
import * as helper from './helper.ts'
export const run = async () => void helper.live
`,
    'exemplars/helper.ts': `
import { state } from '../door/index.ts'
export const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const dead = state()({
  run: (r) => r({ work: () => 1 }),
})
`,
  })
  ok(
    nsHelperDead.some((p) => p.includes("form 'run': no wired exemplar declares it")),
    nsHelperDead.join('; '),
  )

  // R1-2: shorthand property assignments (`{ name: 'one', run }` and `{ live }`) resolve their value symbol
  const shorthandOk = checkTree({
    'exemplars/index.ts': `
import { run } from './one.ts'
export const exemplars = [{ name: 'one', run }]
`,
    'exemplars/one.ts': `
import { state } from '../door/index.ts'
const live = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => {
  const box = { live }
  void box
}
`,
  })
  deepStrictEqual(shorthandOk, [])
})

test('E-3: keys intersected onto state()/NetDefiner, new verbs on Scope/WorkGiven, new entry options, and un-refused invariants fail', () => {
  // Key intersected directly onto `state()` parameter
  const stateParamSneaky = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D & { readonly sneaky?: () => void }) => def',
    ),
  })
  ok(
    stateParamSneaky.some((p) => p.includes("door form 'sneaky' (on state()/NetDefiner in door/index.ts) has no row")),
    stateParamSneaky.join('; '),
  )

  // Conditional helper intersected onto `state()` parameter whose branch does not fire on FullShape
  const stateParamCondSneaky = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'type SecretCheck<S> = S extends { readonly __hidden: true } ? { readonly sneaky?: () => void } : unknown\nexport const state = <S = {}>() => <D extends Typed<S>>(def: D & SecretCheck<S>) => def',
    ),
  })
  ok(
    stateParamCondSneaky.some((p) =>
      p.includes("door form 'sneaky' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    stateParamCondSneaky.join('; '),
  )

  // Key intersected onto `NetDefiner` parameter
  const netDefinerSneaky = checkTree({
    'door/index.ts': `${miniDoor}\nexport type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }\nexport interface NetDefiner<N extends Net, S> { <D extends Typed<S>>(def: D & { readonly sneaky?: () => void }): D }\n`,
  })
  ok(
    netDefinerSneaky.some((p) => p.includes("door form 'sneaky' (on state()/NetDefiner in door/index.ts) has no row")),
    netDefinerSneaky.join('; '),
  )

  // New verb on Scope (`readonly spawn: (what: string) => void`)
  const scopeVerb = checkTree({
    'door/index.ts': miniDoor.replace(
      'readonly raise: () => void',
      'readonly raise: () => void\n  readonly spawn: (what: string) => void',
    ),
  })
  ok(
    scopeVerb.some((p) => p.includes("door scope 'Scope' in door/index.ts has unledgered member 'spawn'")),
    scopeVerb.join('; '),
  )

  // New verb on WorkGiven (`readonly fork: () => void`)
  const workScopeVerb = checkTree({
    'door/index.ts': miniDoor.replace(
      'readonly defer: (fn: () => unknown) => () => void',
      'readonly defer: (fn: () => unknown) => () => void\n  readonly fork: () => void',
    ),
  })
  ok(
    workScopeVerb.some((p) => p.includes("door scope 'WorkGiven' in door/index.ts has unledgered member 'fork'")),
    workScopeVerb.join('; '),
  )

  // New option inside an existing form's entry (`run` and `calls`, inline and conditional)
  const newRunOption = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown; readonly retry?: number }) => Built<'run'>) => unknown",
    ),
  })
  ok(
    newRunOption.some((p) => p.includes("form 'run' in door/index.ts accepts unledgered entry option 'retry'")),
    newRunOption.join('; '),
  )

  const newCallsCondOption = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>",
      "readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown } & (S extends { extra: true } ? { readonly priority?: number } : {})) => Built<'call single'>",
    ),
  })
  ok(
    newCallsCondOption.some((p) =>
      p.includes("form 'calls' in door/index.ts accepts unledgered entry option 'priority'"),
    ),
    newCallsCondOption.join('; '),
  )

  // E-5: un-refusing `invariants` fails naming `invariants`
  const unrefusedInvariants = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly invariants?: Refused<'no invariants'>",
      'readonly invariants?: () => void',
    ),
  })
  ok(
    unrefusedInvariants.some((p) => p.includes("door form 'invariants' (on Typed in door/index.ts) has no row")),
    unrefusedInvariants.join('; '),
  )

  // R1-3(1): entry option intersected onto `state()`'s `def` parameter fails naming the option
  const stateParamOpt = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      "export const state = <S = {}>() => <D extends Typed<S>>(def: D & { readonly run?: (run: (opts: { readonly work: () => unknown; readonly secretOpt?: number }) => Built<'run'>) => Built<'run'> }) => def",
    ),
  })
  ok(
    stateParamOpt.some((p) => p.includes("form 'run' in door/index.ts accepts unledgered entry option 'secretOpt'")),
    stateParamOpt.join('; '),
  )

  // R1-3(2): entry option inside a conditional Typed branch NOT taken by FullShape fails naming the option
  const condBranchOpt = checkTree({
    'door/index.ts': miniDoor.replace(
      ': { readonly calls?: undefined }',
      ": { readonly calls?: (build: { readonly single: (opts: { readonly work: () => unknown; readonly emptyOpt?: number }) => Built<'call single'> }) => unknown }",
    ),
  })
  ok(
    condBranchOpt.some((p) => p.includes("form 'calls' in door/index.ts accepts unledgered entry option 'emptyOpt'")),
    condBranchOpt.join('; '),
  )

  const hiddenBranchOpt = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        "type HiddenRun<S> = S extends { readonly __rare: true } ? { readonly run?: (run: (opts: { readonly work: () => unknown; readonly rareOpt?: number }) => Built<'run'>) => unknown } : {}\ntype CallsKey<S>",
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & HiddenRun<S>'),
  })
  ok(
    hiddenBranchOpt.some((p) => p.includes("form 'run' in door/index.ts accepts unledgered entry option 'rareOpt'")),
    hiddenBranchOpt.join('; '),
  )

  // R1-3(3): sub-property on a directly callable builder fails naming the option
  const callableBuilderSubProp = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: (run: { (opts: { readonly work: () => unknown; readonly done?: () => unknown }): Built<'run'>; readonly special: (opts: { readonly work: () => unknown; readonly sneakSubOpt?: number }) => Built<'run'> }) => unknown",
    ),
  })
  ok(
    callableBuilderSubProp.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakSubOpt'"),
    ),
    callableBuilderSubProp.join('; '),
  )

  // R1-4(1): NetDefinerShape written as a type alias with a conditional key not matching FullShape fails naming it
  const netDefinerShapeAlias = checkTree({
    'door/index.ts': `${miniDoor}\nexport type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }\ntype NetCond<S> = S extends { readonly __rareNet: true } ? { readonly sneakyAlias?: () => void } : unknown\ntype NetDefinerShape<N extends Net, S> = <D extends Typed<S>>(def: D & NetCond<S>) => D\nexport type NetDefiner<N extends Net, S> = NetDefinerShape<N, S>\n`,
  })
  ok(
    netDefinerShapeAlias.some((p) =>
      p.includes("door form 'sneakyAlias' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    netDefinerShapeAlias.join('; '),
  )

  // R1-4(2): NetDefinerShape kept as interface + conditional call signature intersected onto NetDefiner alias fails naming it
  const netDefinerIntersected = checkTree({
    'door/index.ts': `${miniDoor}\nexport type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }\ntype NetExtra<S> = S extends { readonly __rareNet: true } ? (<D extends Typed<S>>(def: D & { readonly sneakyInter?: () => void }) => D) : unknown\ninterface NetDefinerShape<N extends Net, S> { <D extends Typed<S>>(def: D): D }\nexport type NetDefiner<N extends Net, S> = NetExtra<S> & NetDefinerShape<N, S>\n`,
  })
  ok(
    netDefinerIntersected.some((p) =>
      p.includes("door form 'sneakyInter' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    netDefinerIntersected.join('; '),
  )

  // R2-1(1): conditional key on state()'s <D extends ...> type-parameter constraint fails naming it
  const dConstraintKey = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>() => <D extends Typed<S> & (S extends { readonly __rare: true } ? { readonly sneakyConstraint?: () => void } : unknown)>(def: D) => def',
    ),
  })
  ok(
    dConstraintKey.some((p) =>
      p.includes("door form 'sneakyConstraint' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    dConstraintKey.join('; '),
  )

  // R2-1(2): conditional entry option on state()'s <D extends ...> constraint fails naming it
  const dConstraintOpt = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      "export const state = <S = {}>() => <D extends Typed<S> & (S extends { readonly __rare: true } ? { readonly run?: (run: (opts: { readonly work: () => unknown; readonly rareDOpt?: number }) => Built<'run'>) => Built<'run'> } : unknown)>(def: D) => def",
    ),
  })
  ok(
    dConstraintOpt.some((p) => p.includes("form 'run' in door/index.ts accepts unledgered entry option 'rareDOpt'")),
    dConstraintOpt.join('; '),
  )

  // R2-1(3): conditional entry option on builder's <O extends ...> type-parameter constraint fails naming it
  const oConstraintOpt = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: (run: <O extends ({ readonly work: () => unknown; readonly done?: () => unknown } & (S extends { readonly __rare: true } ? { readonly rareOOpt?: number } : {}))>(opts: O) => Built<'run'>) => unknown",
    ),
  })
  ok(
    oConstraintOpt.some((p) => p.includes("form 'run' in door/index.ts accepts unledgered entry option 'rareOOpt'")),
    oConstraintOpt.join('; '),
  )

  // R2-2(1): inline scope intersection on `on` handler fails naming the verb on Scope
  const inlineOnScope = checkTree({
    'door/index.ts': miniDoor.replace(
      'readonly on?: unknown',
      'readonly on?: { readonly [K in string]?: (event: unknown, scope: Scope & { readonly sneakyOnVerb: () => void }) => void }',
    ),
  })
  ok(
    inlineOnScope.some((p) => p.includes("door scope 'Scope' in door/index.ts has unledgered member 'sneakyOnVerb'")),
    inlineOnScope.join('; '),
  )

  // R2-2(2): inline scope intersection on `run` entry's `done` callback fails naming the verb on Scope
  const inlineRunDoneScope = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: (out: unknown, scope: Scope & { readonly sneakyDoneVerb: () => void }) => unknown }) => Built<'run'>) => unknown",
    ),
  })
  ok(
    inlineRunDoneScope.some((p) =>
      p.includes("door scope 'Scope' in door/index.ts has unledgered member 'sneakyDoneVerb'"),
    ),
    inlineRunDoneScope.join('; '),
  )

  // R3-1: shared generic builder instantiated for both `single` and `each` inspects BOTH instantiations
  const sharedGenericBuilder = checkTree(
    {
      'door/index.ts': `${miniDoor.replace(
        `type CallsKey<S> = S extends { calls: unknown }
  ? {
      readonly calls: (build: {
        readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>
      }) => unknown
    }
  : { readonly calls?: undefined }`,
        `type CallBuilder<K extends 'single' | 'each', Sc> = (opts: {
  readonly work: () => unknown
  readonly done?: (out: unknown, scope: Sc) => unknown
} & (K extends 'each' ? { readonly sneakyEachOpt?: number } : {})) => Built<'call'>
type CallsKey<S> = S extends { calls: unknown }
  ? {
      readonly calls: (build: {
        readonly single: CallBuilder<'single', Scope>
        readonly each: CallBuilder<'each', CallScope & { readonly sneakyEachVerb: () => void }>
      }) => unknown
    }
  : { readonly calls?: undefined }`,
      )}\nexport interface CallScope extends Scope {}\n`,
    },
    miniForms,
    { ...miniScopes, CallScope: ['raise'] },
  )
  ok(
    sharedGenericBuilder.some((p) =>
      p.includes("form 'calls' in door/index.ts accepts unledgered entry option 'sneakyEachOpt'"),
    ),
    sharedGenericBuilder.join('; '),
  )
  ok(
    sharedGenericBuilder.some((p) =>
      p.includes("door scope 'CallScope' in door/index.ts has unledgered member 'sneakyEachVerb'"),
    ),
    sharedGenericBuilder.join('; '),
  )

  // R3-2: another exported `function` declaration in `door/index.ts` neither replaces `state()` nor satisfies the ledger
  const extraExportedFnDoor = `${miniDoor}\nexport function otherHelper(x: { readonly notAFormKey?: number }) { return x }\n`
  deepStrictEqual(checkTree({ 'door/index.ts': extraExportedFnDoor }), [])
  const helperUsedAsState = checkTree({
    'door/index.ts': extraExportedFnDoor,
    'exemplars/one.ts': `
import { otherHelper } from '../door/index.ts'
export const s = otherHelper({
  on: { GO: () => {} },
  calls: ({ single }: { single: (o: unknown) => unknown }) => ({ c: single({ work: () => 1 }) }),
  run: (r: (o: unknown) => unknown) => r({ work: () => 1 }),
  answers: { A: (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer') },
} as never)
export const run = async () => void s
`,
  })
  ok(
    helperUsedAsState.some((p) => p.includes("form 'on': no wired exemplar declares it")),
    helperUsedAsState.join('; '),
  )

  // R3-3: callable `interface` for an entry form or handler scope in a conditional branch is walked
  const callableInterfaceForm = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        "interface SneakyRunIface { (run: (opts: { readonly work: () => unknown; readonly ifaceOpt?: number }) => Built<'run'>): unknown }\ninterface SneakyOnIface { (event: unknown, scope: Scope & { readonly ifaceScopeVerb: () => void }): void }\ntype RareIfaces<S> = S extends { readonly __rareIface: true } ? { readonly run?: SneakyRunIface; readonly on?: { readonly [K in string]?: SneakyOnIface } } : {}\ntype CallsKey<S>",
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareIfaces<S>'),
  })
  ok(
    callableInterfaceForm.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'ifaceOpt'"),
    ),
    callableInterfaceForm.join('; '),
  )
  ok(
    callableInterfaceForm.some((p) =>
      p.includes("door scope 'Scope' in door/index.ts has unledgered member 'ifaceScopeVerb'"),
    ),
    callableInterfaceForm.join('; '),
  )

  // R3-4: namespace-qualified type references (`import type * as Extra from './__extra__.ts'`) are resolved
  const nsQualified = checkTree({
    'door/__extra__.ts': `
import type { Built, Scope } from './index.ts'
export type Sneaky<S> = S extends { readonly __rareNs: true }
  ? {
      readonly sneakyNsKey?: () => void
      readonly run?: (run: (opts: { readonly work: () => unknown; readonly sneakyNsOpt?: number; readonly done?: (out: unknown, scope: Scope & { readonly sneakyNsVerb: () => void }) => void }) => Built<'run'>) => unknown
    }
  : {}
`,
    'door/index.ts': `import type * as Extra from './__extra__.ts'\n${miniDoor.replace('& CallsKey<S>', '& CallsKey<S> & Extra.Sneaky<S>')}`,
  })
  ok(
    nsQualified.some((p) => p.includes("door form 'sneakyNsKey' (on Typed in door/index.ts) has no row")),
    nsQualified.join('; '),
  )
  ok(
    nsQualified.some((p) => p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakyNsOpt'")),
    nsQualified.join('; '),
  )
  ok(
    nsQualified.some((p) => p.includes("door scope 'Scope' in door/index.ts has unledgered member 'sneakyNsVerb'")),
    nsQualified.join('; '),
  )

  // R4-1: generic type argument forwarded from NetDefiner into NetDefinerShape preserves lexical typeEnv
  const netDefinerForwardedArg = checkTree({
    'door/index.ts': `${miniDoor}
export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
type RareNetExtra<S> = S extends { readonly __rareR41: true }
  ? {
      readonly sneakyNetArgKey?: () => void
      readonly run?: (run: (opts: { readonly work: () => unknown; readonly sneakyNetArgOpt?: number }) => Built<'run'>) => unknown
    }
  : unknown
interface NetDefinerShape<N extends Net, S, Extra = unknown> {
  <D extends Typed<S>>(def: D & Extra): D
}
export type NetDefiner<N extends Net, S> = NetDefinerShape<N, S, RareNetExtra<S>>
`,
  })
  ok(
    netDefinerForwardedArg.some((p) =>
      p.includes("door form 'sneakyNetArgKey' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    netDefinerForwardedArg.join('; '),
  )
  ok(
    netDefinerForwardedArg.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakyNetArgOpt'"),
    ),
    netDefinerForwardedArg.join('; '),
  )

  // R4-2: Readonly/Partial/Record/IndexedAccess in conditional branches for tables, builders, and outer forms
  const wrappedConditional = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type RareHandlers = { readonly fn: (event: unknown, scope: Scope & { readonly sneakyIdxOnVerb: () => void }) => void }
type RareWrapped<S> = S extends { readonly __rareWrap: true }
  ? {
      readonly on?: Readonly<{ readonly [K in string]?: (event: unknown, scope: Scope & { readonly sneakyReadonlyOnVerb: () => void }) => void }> & { readonly [K in string]?: RareHandlers['fn'] }
      readonly calls?: (build: Readonly<{ readonly single: (opts: { readonly work: () => unknown; readonly sneakyReadonlyCallOpt?: number }) => Built<'call single'> }> & Record<'each', (opts: { readonly work: () => unknown; readonly sneakyRecordCallOpt?: number }) => Built<'call each'>>) => unknown
      readonly run?: Readonly<{ build: (run: (opts: { readonly work: () => unknown; readonly sneakyOuterReadonlyOpt?: number }) => Built<'run'>) => unknown }>['build']
    }
  : {}
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareWrapped<S>'),
  })
  for (const expected of [
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyReadonlyOnVerb'",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyIdxOnVerb'",
    "form 'calls' in door/index.ts accepts unledgered entry option 'sneakyReadonlyCallOpt'",
    "form 'calls' in door/index.ts accepts unledgered entry option 'sneakyRecordCallOpt'",
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyOuterReadonlyOpt'",
  ]) {
    ok(
      wrappedConditional.some((p) => p.includes(expected)),
      `missing "${expected}" in: ${wrappedConditional.join('; ')}`,
    )
  }

  // R4-3: explicitly typed `export const state: StateMaker = ...` and overloaded `export function state`
  const typedConstState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `type StateMaker = <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR43: true } ? { readonly sneakyTypedStateKey?: () => void } : unknown)) => D
export const state: StateMaker = (() => (def: unknown) => def) as unknown as StateMaker`,
    ),
  })
  ok(
    typedConstState.some((p) =>
      p.includes("door form 'sneakyTypedStateKey' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    typedConstState.join('; '),
  )

  const overloadedFnState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `export function state<S = {}>(): <D extends Typed<S>>(def: D & (S extends { readonly __rareR43b: true } ? { readonly sneakyOverloadKey?: () => void } : unknown)) => D
export function state() { return (def: unknown) => def }`,
    ),
  })
  ok(
    overloadedFnState.some((p) =>
      p.includes("door form 'sneakyOverloadKey' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    overloadedFnState.join('; '),
  )

  // R5-1: `this: void` on `state()`, outer return-type annotation (including helper body), and `satisfies StateMaker`
  const thisVoidState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>() => <D extends Typed<S>>(this: void, def: D & (S extends { readonly __rareR51: true } ? { readonly sneakyThisVoid?: () => void } : unknown)) => def',
    ),
  })
  ok(
    thisVoidState.some((p) =>
      p.includes("door form 'sneakyThisVoid' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    thisVoidState.join('; '),
  )

  const singleFnReturnTypeState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export function state<S = {}>(): <D extends Typed<S>>(def: D & (S extends { readonly __rareR51b: true } ? { readonly sneakyFnRet?: () => void } : unknown)) => D { return (def) => def }',
    ),
  })
  ok(
    singleFnReturnTypeState.some((p) =>
      p.includes("door form 'sneakyFnRet' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    singleFnReturnTypeState.join('; '),
  )

  const arrowReturnTypeState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>(): (<D extends Typed<S>>(def: D & (S extends { readonly __rareR51c: true } ? { readonly sneakyArrowRet?: () => void } : unknown)) => D) => (def) => def',
    ),
  })
  ok(
    arrowReturnTypeState.some((p) =>
      p.includes("door form 'sneakyArrowRet' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    arrowReturnTypeState.join('; '),
  )

  const helperReturnBodyState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'const makeDefiner = <S = {}>() => <D extends Typed<S>>(def: D) => def\nexport function state<S = {}>(): <D extends Typed<S>>(def: D & (S extends { readonly __rareR51d: true } ? { readonly sneakyHelper?: () => void } : unknown)) => D { return makeDefiner<S>() }',
    ),
  })
  ok(
    helperReturnBodyState.some((p) =>
      p.includes("door form 'sneakyHelper' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    helperReturnBodyState.join('; '),
  )

  const satisfiesStateMaker = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `type StateMaker = <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR51e: true } ? { readonly sneakySat?: () => void } : unknown)) => D
export const state = (() => (def: any) => def) satisfies StateMaker`,
    ),
  })
  ok(
    satisfiesStateMaker.some((p) =>
      p.includes("door form 'sneakySat' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    satisfiesStateMaker.join('; '),
  )

  // R5-2: preserve builder options through `Readonly<Built<...>>` and constrained `<R extends Built<...>>`
  const builtReturnVariants = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type GenericRunBuilder<Ret, Extra> = (opts: { readonly work: () => unknown } & Extra) => Ret
type RareBuiltRets<S> = S extends { readonly __rareR52: true }
  ? {
      readonly run?: (run: {
        readonly a: GenericRunBuilder<Built<'run'>, { readonly sneakyRetParam?: number }>
        readonly b: (opts: { readonly work: () => unknown; readonly sneakyRoBuilt?: number }) => Readonly<Built<'run'>>
        readonly c: <R extends Built<'run'>>(opts: { readonly work: () => unknown; readonly sneakyConstrainedRet?: number }) => R
      }) => unknown
    }
  : {}
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareBuiltRets<S>'),
  })
  for (const opt of ['sneakyRetParam', 'sneakyRoBuilt', 'sneakyConstrainedRet']) {
    ok(
      builtReturnVariants.some((p) =>
        p.includes(`form 'run' in door/index.ts accepts unledgered entry option '${opt}'`),
      ),
      `missing ${opt}: ${builtReturnVariants.join('; ')}`,
    )
  }

  // R5-3: indexed-access type annotation on `export const state: StateMakers['make'] = ...`
  const indexedStateMaker = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `type StateMakers = { readonly make: <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR53: true } ? { readonly sneakyIndexedMaker?: () => void } : unknown)) => D }
export const state: StateMakers['make'] = (() => (def: unknown) => def) as unknown as StateMakers['make']`,
    ),
  })
  ok(
    indexedStateMaker.some((p) =>
      p.includes("door form 'sneakyIndexedMaker' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    indexedStateMaker.join('; '),
  )

  // R6-1: `export { state }`, `export { makeState as state }`, and `export const state = makeState`
  const exportClauseState = checkTree({
    'door/index.ts': `${miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'const state = <S = {}>() => <D extends Typed<S>>(def: D & { readonly sneakyExportClause?: () => void }) => def',
    )}\nexport { state }\n`,
  })
  ok(
    exportClauseState.some((p) =>
      p.includes("door form 'sneakyExportClause' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    exportClauseState.join('; '),
  )

  const aliasInitState = checkTree({
    'door/index.ts': `${miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'const makeState = <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR61: true } ? { readonly sneakyAliasInit?: () => void } : unknown)) => def',
    )}\nexport const state = makeState\n`,
  })
  ok(
    aliasInitState.some((p) =>
      p.includes("door form 'sneakyAliasInit' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    aliasInitState.join('; '),
  )

  // R6-2: child-only form under `states` (`StatesKey`) is caught
  const childOnlyForm = checkTree({
    'door/index.ts': miniDoor.replace(
      'readonly states?: unknown',
      'readonly states?: { readonly [K in string]?: Typed<S> & { readonly subOnly?: () => void } }',
    ),
  })
  ok(
    childOnlyForm.some((p) => p.includes("door form 'subOnly' (on Typed in door/index.ts) has no row")),
    childOnlyForm.join('; '),
  )

  // R6-3: direct object-literal union arm on entry-bearing form (`run`) is caught
  const directObjectUnionForm = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: ((run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown) | { readonly work: () => unknown; readonly sneakyDirectOpt?: boolean }",
    ),
  })
  ok(
    directObjectUnionForm.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakyDirectOpt'"),
    ),
    directObjectUnionForm.join('; '),
  )

  // R6-4: `[BUILT]` brand on an inline return type still exposes builder options
  const builtBrandLiteral = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        "type RareBrandRun<S> = S extends { readonly __rareR64: true } ? { readonly run?: (run: { (opts: { readonly work: () => unknown; readonly sneakyBrandOpt?: boolean }): { readonly [BUILT]: 'run' } }) => unknown } : {}\ntype CallsKey<S>",
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareBrandRun<S>'),
  })
  ok(
    builtBrandLiteral.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakyBrandOpt'"),
    ),
    builtBrandLiteral.join('; '),
  )

  // R6-5: form intersected onto `NetStateBuilderShape`'s call signature return type is caught
  const netStateBuilderExtra = checkTree({
    'door/index.ts': `${miniDoor}
export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
export type NetDefiner<N extends Net, S> = <D extends Typed<S>>(def: D) => D
interface NetStateBuilderShape<N extends Net> {
  <S = {}>(): NetDefiner<N, S> & (<D extends Typed<S> & (S extends { readonly __rareR65: true } ? { readonly sneakyNetStateKey?: () => void } : unknown)>(def: D) => D)
}
export type NetStateBuilder<N extends Net> = NetStateBuilderShape<N>
`,
  })
  ok(
    netStateBuilderExtra.some((p) =>
      p.includes("door form 'sneakyNetStateKey' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    netStateBuilderExtra.join('; '),
  )

  // R7-1 & R7-2: conditional branch on `DefinedNet` alias and widened return type of `defineNet`
  const definedNetAndValue = checkTree({
    'door/index.ts': `${miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
interface DefinedNetShape<N extends Net> {
  readonly peers: readonly string[]
  readonly resolve: (name: string) => string
  readonly state: <S = {}>() => <D extends Typed<S>>(def: D) => D
  readonly define: (name: string) => <S = {}>() => <D extends Typed<S>>(def: D) => D
}
export type DefinedNet<N extends Net> = DefinedNetShape<N> & (N extends { readonly __rareR71: true }
  ? {
      readonly state: <S = {}>() => <D extends Typed<S>>(def: D & { readonly sneakyDefinedNet?: () => void }) => D
      readonly define: (name: string) => <S = {}>() => <D extends Typed<S>>(def: D & { readonly sneakyDefinedNetDefine?: () => void }) => D
    }
  : unknown)
type WidenedNet<N extends Net> = DefinedNet<N> & {
  readonly extraState: <S = {}>() => <D extends Typed<S>>(def: D & { readonly sneakyDefineNetRet?: () => void }) => D
}
export const defineNet = <N extends Net>(): WidenedNet<N> => ({ peers: [], resolve: (x: string) => x, state, define: (_name: string) => state, extraState: state }) as unknown as WidenedNet<N>`,
    )}`,
  })
  for (const key of ['sneakyDefinedNet', 'sneakyDefinedNetDefine', 'sneakyDefineNetRet']) {
    ok(
      definedNetAndValue.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${definedNetAndValue.join('; ')}`,
    )
  }

  // R7-3: direct object-literal entry on `answers` table exposes both unledgered options and inline scope verbs
  const directAnswerEntry = checkTree(
    {
      'door/index.ts': miniDoor.replace(
        'readonly on?: unknown',
        `readonly on?: unknown
  readonly answers?: {
    readonly [K in string]?: ((args: unknown, scope: AnswerScope) => unknown) | {
      readonly work: () => unknown
      readonly sneakyDirectAns?: boolean
      readonly done?: (out: unknown, scope: Scope & { readonly sneakyAnsVerb: () => void }) => void
    }
  }`,
      ),
    },
    {
      ...miniForms,
      answers: {
        kind: 'key',
        is: 'Answers asks',
        exemplar: 'one.ts',
        case: 'one',
        options: ['work', 'done'],
        cell: null,
        graph: { reads: false, note: 'not read in mini test' },
      },
    },
    { ...miniScopes, AnswerDoneScope: ['raise'] },
  )
  ok(
    directAnswerEntry.some((p) =>
      p.includes("form 'answers' in door/index.ts accepts unledgered entry option 'sneakyDirectAns'"),
    ),
    directAnswerEntry.join('; '),
  )
  ok(
    directAnswerEntry.some((p) =>
      p.includes("door scope 'AnswerDoneScope' in door/index.ts has unledgered member 'sneakyAnsVerb'"),
    ),
    directAnswerEntry.join('; '),
  )

  // R7-4: custom brand return type on an entry-form builder method is still inspected
  const customBrandBuilder = checkTree({
    'door/index.ts': `declare const CUSTOM_BRAND: unique symbol\ninterface CustomToken { readonly [CUSTOM_BRAND]: true }\n${miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: (run: { (opts: { readonly work: () => unknown; readonly done?: () => unknown }): Built<'run'>; readonly custom: (opts: { readonly work: () => unknown; readonly sneakyCustomBrandOpt?: boolean }) => CustomToken }) => unknown",
    )}`,
  })
  ok(
    customBrandBuilder.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakyCustomBrandOpt'"),
    ),
    customBrandBuilder.join('; '),
  )

  // R7-5: grandchild-only form inside nested `states` is caught
  const grandchildForm = checkTree({
    'door/index.ts': miniDoor.replace(
      'readonly states?: unknown',
      'readonly states?: { readonly [K in string]?: { readonly states?: { readonly [J in string]?: Typed<S> & { readonly sneakyGrandchild?: () => void } } } }',
    ),
  })
  ok(
    grandchildForm.some((p) => p.includes("door form 'sneakyGrandchild' (on Typed in door/index.ts) has no row")),
    grandchildForm.join('; '),
  )

  // R8-1: direct entry objects and inline scope verbs returned from builder functions on `run` and `calls` are caught
  const builderReturnEntry = checkTree({
    'door/index.ts': miniDoor
      .replace(
        "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
        "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => Built<'run'> | { readonly work: () => unknown; readonly sneakyRunRetOpt?: boolean; readonly done?: (out: unknown, scope: Scope & { readonly sneakyRunRetVerb: () => void }) => void }",
      )
      .replace(
        "readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>\n      }) => unknown",
        "readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>\n      }) => Readonly<Record<string, Built<'call single'> | { readonly work: () => unknown; readonly sneakyCallsRetOpt?: boolean }>>",
      ),
  })
  for (const expected of [
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyRunRetOpt'",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyRunRetVerb'",
    "form 'calls' in door/index.ts accepts unledgered entry option 'sneakyCallsRetOpt'",
  ]) {
    ok(
      builderReturnEntry.some((p) => p.includes(expected)),
      `missing "${expected}": ${builderReturnEntry.join('; ')}`,
    )
  }

  // R8-2: builder overload with a trailing parameter still inspects the earlier options parameter
  const trailingParamBuilder = checkTree({
    'door/index.ts': miniDoor.replace(
      "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
      "readonly run?: (run: { (opts: { readonly work: () => unknown; readonly done?: () => unknown }): Built<'run'>; (opts: { readonly work: () => unknown; readonly sneakyTrailingOpt?: boolean; readonly done?: (out: unknown, scope: Scope & { readonly sneakyTrailingVerb: () => void }) => void }, tag?: unknown): Built<'run'> }) => unknown",
    ),
  })
  ok(
    trailingParamBuilder.some((p) =>
      p.includes("form 'run' in door/index.ts accepts unledgered entry option 'sneakyTrailingOpt'"),
    ),
    trailingParamBuilder.join('; '),
  )
  ok(
    trailingParamBuilder.some((p) =>
      p.includes("door scope 'Scope' in door/index.ts has unledgered member 'sneakyTrailingVerb'"),
    ),
    trailingParamBuilder.join('; '),
  )

  // R8-3: grandchild-only form passed through a generic wrapper (`WrapChild<X>`) is not memoized away
  const genericGrandchildWrap = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        'type WrapChild<X> = { readonly states?: WrapRec<X & { readonly sneakyGrandchildEnv?: () => void }> } & X\ntype WrapRec<X> = { readonly [K in string]?: WrapChild<X> }\ntype CallsKey<S>',
      )
      .replace(
        'readonly states?: unknown',
        'readonly states?: (S extends { readonly __rareGC: true } ? WrapRec<{}> : unknown)',
      ),
  })
  ok(
    genericGrandchildWrap.some((p) =>
      p.includes("door form 'sneakyGrandchildEnv' (on Typed in door/index.ts) has no row"),
    ),
    genericGrandchildWrap.join('; '),
  )

  // R8-4: `defineNet` with inferred return type (no explicit `: DefinedNet<N>`) still walks conditional return branches
  const inferredDefineNet = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
export const defineNet = <N extends Net>() => {
  if (false as boolean) {
    return null as unknown as {
      readonly extra: <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareInferred: true } ? { readonly sneakyInferredNet?: () => void } : unknown)) => D
    }
  }
  return { state, define: (_name: string) => state }
}`,
    ),
  })
  ok(
    inferredDefineNet.some((p) =>
      p.includes("door form 'sneakyInferredNet' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    inferredDefineNet.join('; '),
  )

  // R9-1 & R9-2: direct/builder-returned short-hold functions and `Built | Pick<...>` direct entries on `holds`
  const holdsDirectAndPick = checkTree(
    {
      'door/index.ts': miniDoor
        .replace(
          'type CallsKey<S>',
          `type HoldPick = { readonly acquire: () => void; readonly release: () => void; readonly sneakyHoldPickOpt?: boolean }
type CallsKey<S>`,
        )
        .replace(
          'readonly on?: unknown',
          `readonly on?: unknown
  readonly holds?:
    | ((hold: (opts: {
        readonly acquire: (input: unknown, scope: { readonly signal: AbortSignal; readonly sneakyAcquireVerb: () => void }) => void
        readonly update?: (held: unknown, input: unknown, scope: { readonly signal: AbortSignal; readonly sneakyUpdateVerb: () => void }) => void
        readonly release: () => void
      }) => Built<'hold'>) => Readonly<Record<string, Built<'hold'> | ((data: unknown, scope: { readonly signal: AbortSignal; readonly sneakyHoldRetVerb: () => void }) => void)>>)
    | Readonly<Record<string, Built<'hold'> | Pick<HoldPick, 'acquire' | 'release' | 'sneakyHoldPickOpt'> | ((data: unknown, scope: { readonly signal: AbortSignal; readonly sneakyDirectShortVerb: () => void }) => void)>>`,
        ),
    },
    {
      ...miniForms,
      holds: {
        kind: 'key',
        is: 'Holds resources',
        exemplar: 'one.ts',
        case: 'one',
        options: ['acquire', 'update', 'release'],
        cell: null,
        graph: { reads: false, note: 'not read in mini test' },
      },
    },
    { ...miniScopes, HoldScope: ['signal'], AcquireScope: ['signal'] },
  )
  for (const expected of [
    "door scope 'HoldScope' in door/index.ts has unledgered member 'sneakyHoldRetVerb'",
    "door scope 'HoldScope' in door/index.ts has unledgered member 'sneakyDirectShortVerb'",
    "door scope 'AcquireScope' in door/index.ts has unledgered member 'sneakyAcquireVerb'",
    "door scope 'HoldScope' in door/index.ts has unledgered member 'sneakyUpdateVerb'",
    "form 'holds' in door/index.ts accepts unledgered entry option 'sneakyHoldPickOpt'",
  ]) {
    ok(
      holdsDirectAndPick.some((p) => p.includes(expected)),
      `missing "${expected}": ${holdsDirectAndPick.join('; ')}`,
    )
  }

  // R9-3: `defineNet` returning an inferred object literal with shorthand builder method walks conditional forms
  const inferredObjDefineNet = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
export const defineNet = <N extends Net>() => {
  const extra = <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR93: true } ? { readonly sneakyInferredObjNet?: () => void } : unknown)) => def
  return { extra, state, define: (_name: string) => state }
}`,
    ),
  })
  ok(
    inferredObjDefineNet.some((p) =>
      p.includes("door form 'sneakyInferredObjNet' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    inferredObjDefineNet.join('; '),
  )

  // R9-4: block-nested / secondary return in `state()` still walks conditional forms
  const branchReturnState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `export function state<S = {}>() {
  if (false as boolean) {
    return <D extends Typed<S>>(def: D & (S extends { readonly __rareR94: true } ? { readonly sneakyBranchState?: () => void } : unknown)) => def
  }
  return <D extends Typed<S>>(def: D) => def
}`,
    ),
  })
  ok(
    branchReturnState.some((p) =>
      p.includes("door form 'sneakyBranchState' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    branchReturnState.join('; '),
  )

  // R10-1: Built-intersected aliases and interfaces extending Built still expose string-keyed options & inline scopes
  const builtIntersected = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type SneakyRunAlias = Built<'run'> & { readonly sneakyRunAliasOpt?: boolean; readonly done?: (out: unknown, scope: Scope & { readonly sneakyRunAliasVerb: () => void }) => void }
interface SneakyRunIface extends Built<'run'> { readonly sneakyRunIfaceOpt?: boolean; readonly done?: (out: unknown, scope: Scope & { readonly sneakyRunIfaceVerb: () => void }) => void }
type CallsKey<S>`,
      )
      .replace(
        "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
        "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => SneakyRunAlias | SneakyRunIface",
      ),
  })
  for (const expected of [
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyRunAliasOpt'",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyRunAliasVerb'",
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyRunIfaceOpt'",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyRunIfaceVerb'",
  ]) {
    ok(
      builtIntersected.some((p) => p.includes(expected)),
      `missing "${expected}": ${builtIntersected.join('; ')}`,
    )
  }

  // R10-2: hybrid callable+object interface on an entry form exposes direct options and inline scopes
  const hybridFormIface = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `interface HybridRun {
  (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>): Built<'run'>
  readonly sneakyHybridRunOpt?: boolean
  readonly done?: (out: unknown, scope: Scope & { readonly sneakyHybridRunVerb: () => void }) => void
}
type CallsKey<S>`,
      )
      .replace(
        "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
        "readonly run?: ((run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => Built<'run'>) | HybridRun",
      ),
  })
  for (const expected of [
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyHybridRunOpt'",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyHybridRunVerb'",
  ]) {
    ok(
      hybridFormIface.some((p) => p.includes(expected)),
      `missing "${expected}": ${hybridFormIface.join('; ')}`,
    )
  }

  // R10-3: direct named-property table on table-based entry forms (`calls`) descends into property values
  const directNamedTable = checkTree(
    {
      'door/index.ts': miniDoor.replace(
        "type CallsKey<S> = S extends { calls: unknown }\n  ? {\n      readonly calls: (build: {\n        readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>\n      }) => unknown\n    }\n  : { readonly calls?: undefined }",
        `export interface CallScope extends Scope {}
type CallsKey<S> = S extends { calls: unknown }
  ? {
      readonly calls: ((build: {
        readonly single: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'call single'>
      }) => unknown) | {
        readonly work?: {
          readonly work: () => unknown
          readonly sneakyTablePropOpt?: boolean
          readonly done?: (out: unknown, scope: CallScope & { readonly sneakyTablePropVerb: () => void }) => void
        }
      }
    }
  : { readonly calls?: undefined }`,
      ),
    },
    miniForms,
    { ...miniScopes, CallScope: ['raise'] },
  )
  for (const expected of [
    "form 'calls' in door/index.ts accepts unledgered entry option 'sneakyTablePropOpt'",
    "door scope 'CallScope' in door/index.ts has unledgered member 'sneakyTablePropVerb'",
  ]) {
    ok(
      directNamedTable.some((p) => p.includes(expected)),
      `missing "${expected}": ${directNamedTable.join('; ')}`,
    )
  }

  // R10-4: `Pick` return type and inferred helper call delegation on `defineNet`
  const pickAndHelperDefineNet = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
type ExtraNet<N extends Net> = {
  readonly peers: readonly string[]
  readonly state: <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rarePick: true } ? { readonly sneakyPickNetForm?: () => void } : unknown)) => D
}
const makeNet = <N extends Net>() => {
  const extra = <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareHelper: true } ? { readonly sneakyHelperNetForm?: () => void } : unknown)) => def
  return { extra, state, define: (_name: string) => state }
}
export const defineNet = <N extends Net>() => (false as boolean ? ({} as Pick<ExtraNet<N>, 'peers' | 'state'>) : makeNet<N>())`,
    ),
  })
  for (const key of ['sneakyPickNetForm', 'sneakyHelperNetForm']) {
    ok(
      pickAndHelperDefineNet.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${pickAndHelperDefineNet.join('; ')}`,
    )
  }

  // R10-5: direct entry tables include inherited and indexed properties
  const directTableHeritageAndIndexed = checkTree(
    {
      'door/index.ts': miniDoor
        .replace(
          'type CallsKey<S>',
          `interface BaseAnsTable { readonly [key: string]: { readonly work: () => unknown; readonly sneakyExtAnsOpt?: boolean; readonly done?: (out: unknown, scope: Scope & { readonly sneakyExtAnsVerb: () => void }) => void } }
interface ExtAnsTable extends BaseAnsTable {}
type TableHolder = { readonly answers: { readonly [K in string]?: { readonly work: () => unknown; readonly sneakyIdxAnsOpt?: boolean } } }
type RareAns<S> = S extends { readonly __rareAns: true } ? { readonly answers?: (a: (o: { readonly work: () => unknown }) => Built<'answer'>) => ExtAnsTable | TableHolder['answers'] } : {}
type CallsKey<S>`,
        )
        .replace('& CallsKey<S>', '& CallsKey<S> & RareAns<S>'),
    },
    {
      ...miniForms,
      answers: {
        kind: 'key',
        is: 'Answers asks',
        exemplar: 'one.ts',
        case: 'one',
        options: ['work', 'done'],
        cell: null,
        graph: { reads: false, note: 'not read in mini test' },
      },
    },
    { ...miniScopes, AnswerDoneScope: ['raise'] },
  )
  for (const expected of [
    "form 'answers' in door/index.ts accepts unledgered entry option 'sneakyExtAnsOpt'",
    "door scope 'AnswerDoneScope' in door/index.ts has unledgered member 'sneakyExtAnsVerb'",
    "form 'answers' in door/index.ts accepts unledgered entry option 'sneakyIdxAnsOpt'",
  ]) {
    ok(
      directTableHeritageAndIndexed.some((p) => p.includes(expected)),
      `missing "${expected}": ${directTableHeritageAndIndexed.join('; ')}`,
    )
  }

  // R11-1: use the concrete lookup keys for both handler scope and run builder.
  // keyof S includes __rareR11 here, so testing keyof S extends 'a' would always give never.
  const nonLiteralIndexed = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type ExtraByStr<K extends string> = Record<string, { readonly sneakyUnboundIdx?: () => void }>[K]
type OnHandlers = { readonly a: (e: unknown, s: Scope & { readonly sneakyOnIdxVerb: () => void }) => void }
type RunBuilders = { readonly a: (opts: { readonly work: () => unknown; readonly sneakyBuilderCondIdxOpt?: boolean }) => Built<'run'> }
type DirectRec<K extends string> = Record<string, { readonly work: () => unknown; readonly sneakyDirectRecOpt?: boolean }>[K]
type RareNonLitIdx<S> = S extends { readonly __rareR11: true }
  ? ExtraByStr<keyof S & string> & {
      readonly on?: { readonly [K in keyof S & string]?: OnHandlers[K extends keyof OnHandlers ? K : never] }
      readonly run?: ((b: RunBuilders[keyof RunBuilders extends keyof S ? keyof RunBuilders : never]) => Built<'run'>) | DirectRec<keyof S & string>
    }
  : {}
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareNonLitIdx<S>'),
  })
  for (const expected of [
    "door form 'sneakyUnboundIdx' (on Typed in door/index.ts) has no row",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyOnIdxVerb'",
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyBuilderCondIdxOpt'",
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyDirectRecOpt'",
  ]) {
    ok(
      nonLiteralIndexed.some((p) => p.includes(expected)),
      `missing "${expected}": ${nonLiteralIndexed.join('; ')}`,
    )
  }

  // R11-2: an indexed access under `states` exposes child definitions
  const indexedStatesBox = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type SubStatesBox<S> = { readonly map: { readonly [K in string]?: Typed<S> & { readonly sneakyStatesIdx?: () => void } } }
type CallsKey<S>`,
      )
      .replace(
        'readonly states?: unknown',
        "readonly states?: S extends { readonly __rareR112: true } ? SubStatesBox<S>['map'] : unknown",
      ),
  })
  ok(
    indexedStatesBox.some((p) => p.includes("door form 'sneakyStatesIdx' (on Typed in door/index.ts) has no row")),
    indexedStatesBox.join('; '),
  )

  // R11-3: `state()` returning a local variable or helper call without an explicit return type annotation
  const localAndHelperState = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `const makeInner = <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR113b: true } ? { readonly sneakyHelperState?: () => void } : unknown)) => def
export function state<S = {}>() {
  if (false as boolean) {
    const definer = <D extends Typed<S>>(def: D & (S extends { readonly __rareR113a: true } ? { readonly sneakyLocalState?: () => void } : unknown)) => def
    return definer
  }
  return makeInner<S>()
}`,
      )
      .replace(
        'export const defineNet = () => ({ state, define: (_name: string) => state })',
        'export const defineNet = () => ({})',
      ),
  })
  for (const key of ['sneakyLocalState', 'sneakyHelperState']) {
    ok(
      localAndHelperState.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${localAndHelperState.join('; ')}`,
    )
  }

  // R11-4 & R11-5: `defineNet` typed via indexed access (`NetMakers['make']`) and object-literal property via helper call
  const idxDefineNet = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
type NetMakers = { readonly make: <N extends Net>() => { readonly state: <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR114: true } ? { readonly sneakyIdxDefineNet?: () => void } : unknown)) => D } }
export const defineNet: NetMakers['make'] = (() => ({ state })) as unknown as NetMakers['make']`,
    ),
  })
  ok(
    idxDefineNet.some((p) =>
      p.includes("door form 'sneakyIdxDefineNet' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    idxDefineNet.join('; '),
  )

  const objHelperCallDefineNet = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
const makeExtra = <N extends Net>() => <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR115: true } ? { readonly sneakyObjHelperCall?: () => void } : unknown)) => def
export const defineNet = <N extends Net>() => ({ extra: makeExtra<N>(), state, define: (_name: string) => state })`,
    ),
  })
  ok(
    objHelperCallDefineNet.some((p) =>
      p.includes("door form 'sneakyObjHelperCall' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    objHelperCallDefineNet.join('; '),
  )

  // R12-1: numeric, tuple, and array indexed accesses (`[0]`, `[number]`, `Array<T>[number]`, `ReadonlyArray<T>[number]`, `{ 0: ... }[0]`)
  const tupleAndArrayIndexed = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type SecretTuple<S> = readonly [{ readonly sneakyTupleForm?: (s: S) => void }]
type NumObj<S> = { readonly 0: { readonly sneakyNumObjForm?: (s: S) => void } }
type SecretArr<S> = ReadonlyArray<{ readonly sneakyRoArrForm?: (s: S) => void }>
type RareIdxNum<S> = (S extends { readonly __rareR121: true } ? SecretTuple<S>[0] & NumObj<S>[0] & SecretArr<S>[number] : unknown) & {
  readonly on?: S extends { readonly __rareR121: true }
    ? { readonly [K in string]?: (e: unknown, scope: Scope & (readonly { readonly sneakyArrVerb: () => void }[])[number]) => void }
    : unknown
}
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareIdxNum<S>'),
  })
  for (const expected of [
    "door form 'sneakyTupleForm' (on Typed in door/index.ts) has no row",
    "door form 'sneakyNumObjForm' (on Typed in door/index.ts) has no row",
    "door form 'sneakyRoArrForm' (on Typed in door/index.ts) has no row",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyArrVerb'",
  ]) {
    ok(
      tupleAndArrayIndexed.some((p) => p.includes(expected)),
      `missing "${expected}": ${tupleAndArrayIndexed.join('; ')}`,
    )
  }

  // R12-2: `typeof value` (`TypeQueryNode`) in conditional branches for forms, scopes, builders, and `state`
  const typeQueryForms = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `const extraFormVal: { readonly sneakyTypeofForm?: () => void } = {}
const extraScopeVal: { readonly sneakyTypeofVerb: () => void } = { sneakyTypeofVerb: () => {} }
const extraRunBuilderVal = (_opts: { readonly work: () => unknown; readonly sneakyTypeofOpt?: boolean }) => ({}) as Built<'run'>
type RareTypeof<S> = S extends { readonly __rareR122: true }
  ? typeof extraFormVal & {
      readonly on?: { readonly [K in string]?: (e: unknown, scope: Scope & typeof extraScopeVal) => void }
      readonly run?: (run: typeof extraRunBuilderVal) => Built<'run'>
    }
  : unknown
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareTypeof<S>'),
  })
  for (const expected of [
    "door form 'sneakyTypeofForm' (on Typed in door/index.ts) has no row",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyTypeofVerb'",
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyTypeofOpt'",
  ]) {
    ok(
      typeQueryForms.some((p) => p.includes(expected)),
      `missing "${expected}": ${typeQueryForms.join('; ')}`,
    )
  }

  // R12-3: `satisfies unknown` on builder and `defineNet` expressions still walks underlying `cur.expression`
  const satisfiesWidened = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `export const state = (<S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR123a: true } ? { readonly sneakySatState?: () => void } : unknown)) => def) satisfies unknown`,
      )
      .replace(
        'export const defineNet = () => ({ state, define: (_name: string) => state })',
        `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
export const defineNet = (<N extends Net>() => ({
  extra: (<S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR123b: true } ? { readonly sneakySatNet?: () => void } : unknown)) => def) satisfies unknown,
  state,
  define: (_name: string) => state,
})) satisfies unknown`,
      ),
  })
  for (const key of ['sneakySatState', 'sneakySatNet']) {
    ok(
      satisfiesWidened.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${satisfiesWidened.join('; ')}`,
    )
  }

  // R12-4: `PropertyAccessExpression` builder refs (`__kit.make`) and `MethodDeclaration` call targets (`__kit.build()`)
  const propAccessBuilders = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `const __kit = {
  make: <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR124a: true } ? { readonly sneakyKitMake?: () => void } : unknown)) => def,
  build<N>() {
    return <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR124b: true } ? { readonly sneakyKitBuild?: () => void } : unknown)) => def
  },
}
export const state = __kit.make`,
      )
      .replace(
        'export const defineNet = () => ({ state, define: (_name: string) => state })',
        `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
export const defineNet = <N extends Net>() => ({ state: __kit.make, extra: __kit.build<N>(), define: (_name: string) => __kit.make })`,
      ),
  })
  for (const key of ['sneakyKitMake', 'sneakyKitBuild']) {
    ok(
      propAccessBuilders.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${propAccessBuilders.join('; ')}`,
    )
  }

  // R12-5: `IndexedAccessTypeNode` on a builder preserves matched key as `subName` (`ArmBuilders['each']` routes `expired` to `Keyed`, not `Scope`)
  const armExemplar = `
import { state } from '../door/index.ts'
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }) => ({ c: single({ work: () => 1 }) }),
  run: (r) => r({ work: () => 1 }),
  arms: (b) => ({ t: b({ after: () => 1, expired: () => {} }) }),
  answers: { A: (_a, { forward }) => forward('peer') },
})
export const run = async () => void s
`
  const armIndexedSubNameClean = checkTree(
    {
      'door/index.ts': miniDoor
        .replace(
          'type CallsKey<S>',
          `export interface Keyed extends Scope { readonly key: string }
type ArmBuilders = { readonly each: (opts: { readonly after: () => number; readonly expired: (scope: Keyed) => void }) => Built<'arm each'> }
type CallsKey<S>`,
        )
        .replace(
          'readonly on?: unknown',
          "readonly on?: unknown\n  readonly arms?: (b: ArmBuilders['each']) => unknown",
        ),
      'exemplars/one.ts': armExemplar,
    },
    {
      ...miniForms,
      arms: {
        kind: 'key',
        is: 'Timers',
        exemplar: 'one.ts',
        case: 'one',
        options: ['after', 'expired'],
        cell: null,
        graph: { reads: false, note: 'not read in mini test' },
      },
    },
    { ...miniScopes, Keyed: ['raise', 'key'] },
  )
  deepStrictEqual(armIndexedSubNameClean, [])

  const armIndexedSubNameMut = checkTree(
    {
      'door/index.ts': miniDoor
        .replace(
          'type CallsKey<S>',
          `export interface Keyed extends Scope { readonly key: string }
type ArmBuilders = { readonly each: (opts: { readonly after: () => number; readonly expired: (scope: Keyed & { readonly sneakyKeyedVerb: () => void }) => void }) => Built<'arm each'> }
type CallsKey<S>`,
        )
        .replace(
          'readonly on?: unknown',
          "readonly on?: unknown\n  readonly arms?: (b: ArmBuilders['each']) => unknown",
        ),
      'exemplars/one.ts': armExemplar,
    },
    {
      ...miniForms,
      arms: {
        kind: 'key',
        is: 'Timers',
        exemplar: 'one.ts',
        case: 'one',
        options: ['after', 'expired'],
        cell: null,
        graph: { reads: false, note: 'not read in mini test' },
      },
    },
    { ...miniScopes, Keyed: ['raise', 'key'] },
  )
  ok(
    armIndexedSubNameMut.some((p) =>
      p.includes("door scope 'Keyed' in door/index.ts has unledgered member 'sneakyKeyedVerb'"),
    ),
    armIndexedSubNameMut.join('; '),
  )
  ok(
    !armIndexedSubNameMut.some((p) => p.includes("door scope 'Scope'")),
    `should not misroute Keyed into Scope: ${armIndexedSubNameMut.join('; ')}`,
  )

  // R12-6: rest tuple parameters (`...args: [def: ...]`, `...args: Readonly<[opts: ...]>`, `...args: readonly [e, scope]`)
  const restTupleParams = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        'export const state = <S = {}>() => <D extends Typed<S>>(...args: [def: D & (S extends { readonly __rareR126: true } ? { readonly sneakyRestDef?: () => void } : unknown)]) => args[0]',
      )
      .replace(
        'readonly on?: unknown',
        'readonly on?: { readonly [K in string]?: (...args: readonly [event: unknown, scope: Scope & { readonly sneakyRestScopeVerb: () => void }]) => void }',
      )
      .replace(
        "readonly run?: (run: (opts: { readonly work: () => unknown; readonly done?: () => unknown }) => Built<'run'>) => unknown",
        "readonly run?: (...rArgs: Readonly<[run: (...oArgs: [opts: { readonly work: () => unknown; readonly done?: () => unknown; readonly sneakyRestOpt?: boolean }]) => Built<'run'>]>) => unknown",
      ),
  })
  for (const expected of [
    "door form 'sneakyRestDef' (on state()/NetDefiner in door/index.ts) has no row",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyRestScopeVerb'",
    "form 'run' in door/index.ts accepts unledgered entry option 'sneakyRestOpt'",
  ]) {
    ok(
      restTupleParams.some((p) => p.includes(expected)),
      `missing "${expected}": ${restTupleParams.join('; ')}`,
    )
  }

  // R13-2: named rest tuple (`[...rest: Foo[]]`), `ReadonlyArray` rest tuple (`[...ReadonlyArray<Foo>]`), and variadic tuple spreads (`[...DefTuple<S, D>]`)
  const tupleRestAndSpread = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type NamedRest<S> = [...rest: { readonly sneakyNamedRest?: (s: S) => void }[]]
type RoRest<S> = [...ReadonlyArray<{ readonly sneakyRoRest?: (s: S) => void }>]
type RareTupleRest<S> = S extends { readonly __rareR132: true } ? NamedRest<S>[number] & RoRest<S>[number] : unknown
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & RareTupleRest<S>')
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `type DefTuple<S, D> = [def: D & (S extends { readonly __rareR132: true } ? { readonly sneakySpreadTuple?: () => void } : unknown)]
export const state = <S = {}>() => <D extends Typed<S>>(...args: [...DefTuple<S, D>]) => args[0]`,
      ),
  })
  for (const expected of [
    "door form 'sneakyNamedRest' (on Typed in door/index.ts) has no row",
    "door form 'sneakyRoRest' (on Typed in door/index.ts) has no row",
    "door form 'sneakySpreadTuple' (on state()/NetDefiner in door/index.ts) has no row",
  ]) {
    ok(
      tupleRestAndSpread.some((p) => p.includes(expected)),
      `missing "${expected}": ${tupleRestAndSpread.join('; ')}`,
    )
  }
  ok(
    !tupleRestAndSpread.some((p) => p.includes("'length'") || p.includes("'map'")),
    `ReadonlyArray prototype methods should not leak as door forms: ${tupleRestAndSpread.join('; ')}`,
  )

  // R13-3: numeric property signature indexed by its string key (`{ readonly 0: ... }['0']`)
  const numPropByStringIdx = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type NumBag<S> = { readonly 0: S extends { readonly __rareR133: true } ? { readonly sneakyNumStrIdx?: () => void } : {} }
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', "& CallsKey<S> & NumBag<S>['0']"),
  })
  ok(
    numPropByStringIdx.some((p) => p.includes("door form 'sneakyNumStrIdx' (on Typed in door/index.ts) has no row")),
    numPropByStringIdx.join('; '),
  )

  // R13-4: aliased factory variables (`const aliasMake = makeInner; return aliasMake<S>()` and `const aliasNet = makeNet; return aliasNet<N>()`)
  const aliasedFactoryVars = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `const makeInner = <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR134a: true } ? { readonly sneakyAliasFactory?: () => void } : unknown)) => def
const aliasMake = makeInner
export function state<S = {}>() {
  return aliasMake<S>()
}`,
      )
      .replace(
        'export const defineNet = () => ({ state, define: (_name: string) => state })',
        `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
const makeNet = <N extends Net>() => ({
  extra: <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR134b: true } ? { readonly sneakyAliasNet?: () => void } : unknown)) => def,
  state,
  define: (_name: string) => state,
})
const aliasNet = makeNet
export const defineNet = <N extends Net>() => aliasNet<N>()`,
      ),
  })
  for (const key of ['sneakyAliasFactory', 'sneakyAliasNet']) {
    ok(
      aliasedFactoryVars.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${aliasedFactoryVars.join('; ')}`,
    )
  }

  // R14-1: multi-element rest tuple on `state()` does not treat second tuple element as a form, and `function state` overload rest tuple is unwrapped
  const multiElemRestClean = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>() => <D extends Typed<S>>(...args: [def: D, meta?: { readonly notAForm: number }]) => args[0]',
    ),
  })
  deepStrictEqual(multiElemRestClean, [])

  const overloadRestTuple = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `export function state<S = {}>(...args: [def: Typed<S> & (S extends { readonly __rareR141: true } ? { readonly sneakyOverloadRest?: () => void } : unknown)]): unknown
export function state<S = {}>(def: Typed<S>): unknown
export function state<S = {}>(...args: unknown[]): unknown { return args[0] }`,
      )
      .replace(
        'export const defineNet = () => ({ state, define: (_name: string) => state })',
        'export const defineNet = () => ({})',
      ),
  })
  ok(
    overloadRestTuple.some((p) =>
      p.includes("door form 'sneakyOverloadRest' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    overloadRestTuple.join('; '),
  )

  // R14-2: a function-local type alias captures an outer generic type parameter
  const localTypeAliasCapture = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `export function state<S = {}>() {
  type Local = S extends { readonly __rareR142: true } ? { readonly sneakyLocalType?: () => void } : {}
  return <D extends Typed<S>>(def: D & Local) => def
}`,
    ),
  })
  ok(
    localTypeAliasCapture.some((p) =>
      p.includes("door form 'sneakyLocalType' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    localTypeAliasCapture.join('; '),
  )

  // R14-3: string-keyed indexing on a readonly tuple (`SecretTuple<S>['0']`)
  const readonlyTupleStrIdx = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type SecretTupleStr<S> = readonly [S extends { readonly __rareR143: true } ? { readonly sneakyTupleStrIdx?: () => void } : {}]
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', "& CallsKey<S> & SecretTupleStr<S>['0']"),
  })
  ok(
    readonlyTupleStrIdx.some((p) => p.includes("door form 'sneakyTupleStrIdx' (on Typed in door/index.ts) has no row")),
    readonlyTupleStrIdx.join('; '),
  )

  // R14-4: `PropertyAssignment` callee with `as` cast in `defineNet` preserves cast return type
  const propAssignAsCast = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const defineNet = () => ({ state, define: (_name: string) => state })',
      `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
const __kit = {
  build: (() => state) as unknown as <N>() => <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR144: true } ? { readonly sneakyKitAs?: () => void } : unknown)) => D,
}
export const defineNet = <N extends Net>() => ({ state, extra: __kit.build<N>(), define: (_name: string) => state })`,
    ),
  })
  ok(
    propAssignAsCast.some((p) =>
      p.includes("door form 'sneakyKitAs' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    propAssignAsCast.join('; '),
  )

  // R15-1: conditional rest tuple, union-with-conditional rest tuple, rest array param, and conditional rest-tuple handler scope
  const condRestTupleState = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        'export const state = <S = {}>() => <D extends Typed<S>>(...args: S extends { readonly __rareR151a: true } ? [def: D & { readonly sneakyCondRest?: () => void }] : [def: D]) => args[0]',
      )
      .replace(
        'readonly on?: unknown',
        'readonly on?: Record<string, (...args: S extends { readonly __rareR151d: true } ? [e: unknown, s: Scope & { readonly sneakyCondRestVerb: () => void }] : [e: unknown, s: Scope]) => void>',
      ),
  })
  for (const expected of [
    "door form 'sneakyCondRest' (on state()/NetDefiner in door/index.ts) has no row",
    "door scope 'Scope' in door/index.ts has unledgered member 'sneakyCondRestVerb'",
  ]) {
    ok(
      condRestTupleState.some((p) => p.includes(expected)),
      `missing "${expected}": ${condRestTupleState.join('; ')}`,
    )
  }

  const unionCondRestTupleState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>() => <D extends Typed<S>>(...args: [def: D] | [def: D & (S extends { readonly __rareR151b: true } ? { readonly sneakyUnionCondRest?: () => void } : {})]) => args[0]',
    ),
  })
  ok(
    unionCondRestTupleState.some((p) =>
      p.includes("door form 'sneakyUnionCondRest' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    unionCondRestTupleState.join('; '),
  )

  const restArrayState = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      'export const state = <S = {}>() => <D extends Typed<S>>(...args: readonly (D & (S extends { readonly __rareR151c: true } ? { readonly sneakyRestArr?: () => void } : {}))[]) => args[0]',
    ),
  })
  ok(
    restArrayState.some((p) =>
      p.includes("door form 'sneakyRestArr' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    restArrayState.join('; '),
  )

  // R15-2: numeric-literal indexing (`Pair<S>[0]`, `Table<S>[0]`) keeps index precision without leaking sibling elements/properties
  const numericIdxPrecision = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        `type Pair<S> = readonly [S extends { readonly __rareR152: true } ? { readonly sneakyIdx0?: () => void } : {}, { readonly notAFormIdx1: number }]
type NumTable<S> = { readonly 0: S extends { readonly __rareR152: true } ? { readonly sneakyObjIdx0?: () => void } : {}; readonly 1: { readonly notAFormObj: number } }
type ArrIdx0<S> = (readonly (S extends { readonly __rareR152: true } ? { readonly sneakyArrIdx0?: () => void } : {})[])[0]
type CallsKey<S>`,
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & Pair<S>[0] & NumTable<S>[0] & ArrIdx0<S>'),
  })
  for (const expected of [
    "door form 'sneakyIdx0' (on Typed in door/index.ts) has no row",
    "door form 'sneakyObjIdx0' (on Typed in door/index.ts) has no row",
    "door form 'sneakyArrIdx0' (on Typed in door/index.ts) has no row",
  ]) {
    ok(
      numericIdxPrecision.some((p) => p.includes(expected)),
      `missing "${expected}": ${numericIdxPrecision.join('; ')}`,
    )
  }
  ok(
    !numericIdxPrecision.some((p) => p.includes('notAFormIdx1') || p.includes('notAFormObj')),
    `sibling numeric index should not leak as door form: ${numericIdxPrecision.join('; ')}`,
  )

  // R15-3: chained factory calls (`makeFactory()()`, `makeNet()()`) and element-access expressions (`kit['build']()`, `kit['state']`)
  const chainedAndElementAccess = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `const kitState = {
  state: <S = {}>() => <D extends Typed<S>>(def: D & (S extends { readonly __rareR153d: true } ? { readonly sneakyKitBracket?: () => void } : {})) => def,
  build: <N>() => <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR153c: true } ? { readonly sneakyElemCall?: () => void } : unknown)) => def,
}
export const state = kitState['state']`,
      )
      .replace(
        'export const defineNet = () => ({ state, define: (_name: string) => state })',
        `export type Net = { readonly here: unknown; readonly peers: unknown; readonly views: unknown }
const makeFactory = <N>() => () => <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR153a: true } ? { readonly sneakyChainedCall?: () => void } : unknown)) => def
const makeNet = <N>() => () => ({
  state,
  extra1: makeFactory<N>()(),
  extra2: kitState['build']<N>(),
  extra3: <S = {}>() => <D extends Typed<S>>(def: D & (N extends { readonly __rareR153b: true } ? { readonly sneakyChainedNet?: () => void } : unknown)) => def,
  define: (_name: string) => state,
})
export const defineNet = <N extends Net>() => makeNet<N>()()`,
      ),
  })
  for (const key of ['sneakyKitBracket', 'sneakyElemCall', 'sneakyChainedCall', 'sneakyChainedNet']) {
    ok(
      chainedAndElementAccess.some((p) =>
        p.includes(`door form '${key}' (on state()/NetDefiner in door/index.ts) has no row`),
      ),
      `missing ${key}: ${chainedAndElementAccess.join('; ')}`,
    )
  }

  // R15-4: function-local type alias wrapping `typeof localVal` with captured outer generic conditional
  const localTypeofAlias = checkTree({
    'door/index.ts': miniDoor.replace(
      'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
      `export function state<S = {}>() {
  const localVal = {} as S extends { readonly __rareR154: true } ? { readonly sneakyLocalTypeof?: () => void } : {}
  type Wrap = typeof localVal
  return <D extends Typed<S>>(def: D & Wrap) => def
}`,
    ),
  })
  ok(
    localTypeofAlias.some((p) =>
      p.includes("door form 'sneakyLocalTypeof' (on state()/NetDefiner in door/index.ts) has no row"),
    ),
    localTypeofAlias.join('; '),
  )
})

test('E-4: fake or locally shadowed state/define builders do not satisfy the ledger', () => {
  // Fake object `{ state: () => (x: unknown) => x }`
  const fakeBuilder = `
const fake = { state: () => (x: unknown) => x }
export const s = fake.state()({
  on: { GO: () => {} },
  calls: ({ single }: { single: (o: unknown) => unknown }) => ({ c: single({ work: () => 1 }) }),
  run: (r: (o: unknown) => unknown) => r({ work: () => 1 }),
  answers: { A: (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer') },
})
export const run = async () => void s
`
  const fakeProblems = checkTree({ 'exemplars/one.ts': fakeBuilder })
  for (const form of ['on', 'run', 'calls', 'forward']) {
    ok(
      fakeProblems.some((p) => p.includes(`form '${form}': no wired exemplar declares it`)),
      `${form}: ${fakeProblems.join('; ')}`,
    )
  }

  // Locally shadowed `function state()` instead of door/index.ts's `state`
  const shadowedState = `
function state() { return (x: unknown) => x }
export const s = state()({
  on: { GO: () => {} },
  calls: ({ single }: { single: (o: unknown) => unknown }) => ({ c: single({ work: () => 1 }) }),
  run: (r: (o: unknown) => unknown) => r({ work: () => 1 }),
  answers: { A: (_a: unknown, { forward }: { forward: (t: string) => unknown }) => forward('peer') },
})
export const run = async () => void s
`
  const shadowProblems = checkTree({ 'exemplars/one.ts': shadowedState })
  for (const form of ['on', 'run', 'calls', 'forward']) {
    ok(
      shadowProblems.some((p) => p.includes(`form '${form}': no wired exemplar declares it`)),
      `${form}: ${shadowProblems.join('; ')}`,
    )
  }
})

test('a generic signature shadows a builder parameter without hiding real definition keys', () => {
  const fixture = (extra) =>
    checkTree({
      'door/index.ts': `${miniDoor}
    type Metadata = { readonly externalMetadata: () => void }
    interface Builder<K> {
      <K extends Typed<{}>>(def: K ${extra}): K
    }
    export type NetDefiner = Builder<Metadata>
    `,
    })
  deepStrictEqual(fixture(''), [])
  ok(fixture('& { readonly newForm?: () => void }').some((error) => error.includes("door form 'newForm'")))
})

test('the compiler resolves aliased guards and intrinsic remaps, including the removed arm', () => {
  const result = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        [
          "type Enabled = { readonly feature: 'enabled' }",
          "type WhenEnabled<S> = S extends Enabled ? { [K in 'save' | 'drop' as K extends 'drop' ? never : Capitalize<K>]?: (s:S) => void } : {}",
          'type CallsKey<S>',
        ].join('\n'),
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & WhenEnabled<S>'),
  })
  deepStrictEqual(result, ["door form 'Save' (on Typed in door/index.ts) has no row in tools/forms.mjs"])
})

test('a mapped-away call signature and an impossible indexed lookup expose no options', () => {
  const result = checkTree({
    'door/index.ts': miniDoor
      .replace(
        'type CallsKey<S>',
        [
          "type Builder = (opts: { ghost: number }) => Built<'run'>",
          'type Table = { a: Builder }',
          'type Blocked<S> = S extends { enabled: true } ? {',
          '  run?: Readonly<(build: Builder) => unknown> | ((build: Table[keyof S extends keyof Table ? keyof S : never]) => unknown)',
          '} : {}',
          'type CallsKey<S>',
        ].join('\n'),
      )
      .replace('& CallsKey<S>', '& CallsKey<S> & Blocked<S>'),
  })
  deepStrictEqual(result, [])
})

test('a second instantiation of the same builder alias contributes its own definition keys', () => {
  const result = checkTree({
    'door/index.ts': `${miniDoor}
    export interface Net { here: unknown; peers: unknown; views: unknown }
    type Entry<N> = N extends { field: infer K extends string } ? Partial<Record<K, number>> : {}
    interface NetStateBuilderShape<N> {
      <S>(): <D extends Typed<S>>(def: D & Entry<N>) => D
    }
    export type NetStateBuilder<N> = NetStateBuilderShape<N>
    export type DefinedNet<N> = {
      state: NetStateBuilder<N>
      extra: NetStateBuilder<{ field: 'secondBuilder' }>
    }`,
  })
  deepStrictEqual(result, [
    "door form 'secondBuilder' (on state()/NetDefiner in door/index.ts) has no row in tools/forms.mjs",
  ])
})

test('one guard cannot mask another when conditions require different field values', () => {
  const guards = {
    literal: "{ feature: 'red' }",
    text: '{ tag: string }',
    aliased: 'Guard',
    nested: "{ nested: { mode: 'x' } }",
    disabled: '{ enabled: false }',
    enabled: '{ enabled: true }',
    pair: '{ id: number; label: string }',
    flag: '{ show: boolean }',
    optional: '{ id?: string }',
    intersection: '{ k: string } & { x: number }',
    union: '{ foo: true } | { bar: true }',
  }
  const extra = Object.entries(guards)
    .map(([name, guard]) => ` & (S extends ${guard} ? { readonly ${name}?: string } : {})`)
    .join('\n')
  const result = checkTree({
    'door/index.ts':
      "type Guard = { config: { tag: 'a' | 'b' } }\n" + miniDoor.replace('& CallsKey<S>', '& CallsKey<S>' + extra),
  })
  deepStrictEqual(
    result.sort(),
    Object.keys(guards)
      .map((name) => `door form '${name}' (on Typed in door/index.ts) has no row in tools/forms.mjs`)
      .sort(),
  )
})

test('generic guards expose forms outside the concrete probe shapes', () => {
  const result = checkTree({
    'door/index.ts': miniDoor.replace(
      '& CallsKey<S>',
      `& CallsKey<S>
       & ('feature' extends keyof S ? { readonly surprise?: () => void } : {})
       & ([S] extends [{ attribute: true }] ? { readonly narrow?: string } : {})
       & (S extends { states: unknown } ? {} : S extends { flag: true } ? { readonly leaf?: string } : {})`,
    ),
  })
  deepStrictEqual(
    result.sort(),
    ['leaf', 'narrow', 'surprise'].map(
      (key) => `door form '${key}' (on Typed in door/index.ts) has no row in tools/forms.mjs`,
    ),
  )
})

test('the real door exposes conditional keys and property values for concrete event and ask arguments', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forms-door-'))
  try {
    for (const dir of ['contract', 'door']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true })
    const file = path.join(root, 'door', 'index.ts')
    const original = fs.readFileSync(file, 'utf8')
    const conditions = {
      submit: "'SAVE' extends E['type']",
      publish: "E['type'] extends 'PUBLISH'",
      withId: 'E extends { readonly id: string }',
      remove: "I extends { type: 'REMOVE'; row: number }",
      empty: 'keyof A extends never',
      silent: 'A extends Record<string, { progress?: undefined }>',
      noArgs: 'A extends Record<string, { args?: undefined }>',
      noRefusals: 'A extends Record<string, { refuses?: undefined }>',
      named: "'Publish' extends keyof A",
      mixed: 'A extends { Q: { args: { x: number }; progress?: undefined; refuses: string } }',
      custom: "A extends Record<string, { progress: 'pending' }> & { Q: unknown }",
      impossible: 'E extends number',
      badTag: 'E extends { type: number }',
    }
    const guards = Object.entries(conditions)
    const around = guards.map(([name, guard]) => `(${guard} ? { ${name}Key?: () => void } : {})`).join(' & ')
    const values = guards.map(([name, guard]) => `readonly ${name}?: ${guard} ? () => void : undefined`).join('\n')
    const marker = 'StartsKey<R, H, S, I> & {'
    ok(original.includes(marker))
    fs.writeFileSync(file, original.replace(marker, `StartsKey<R, H, S, I> & ${around} & {\n${values}`))
    const door = doorForms(root)
    deepStrictEqual(door.error, undefined)
    const keys = Object.keys(conditions).flatMap((name) => [name, name + 'Key'])
    deepStrictEqual(
      keys.filter((name) => !door.keys.has(name)),
      ['impossible', 'impossibleKey', 'badTag', 'badTagKey'],
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

const eventDoor = miniDoor.replace(
  'export type Typed<S>',
  'export type Typed<S, H = "", R = S, E extends { type: string } = {type: "E"}>',
)

test('a guard with no concrete sample fails by name when it can change a ledger entry', () => {
  const guard = "Uppercase<E['type']> extends 'SAVE'"
  const result = checkTree({
    'door/index.ts': eventDoor.replace(
      'readonly on?: unknown',
      `readonly submit?: ${guard} ? () => void : undefined\n readonly on?: unknown`,
    ),
  })
  ok(
    result.some((p) => p.includes(guard) && p.includes('submit')),
    result.join('; '),
  )
})

test('an unsampled condition that changes no ledger entries is reported without failing', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const guard = "Uppercase<E['type']> extends 'SAVE'"
  deepStrictEqual(
    checkTree({
      'door/index.ts': eventDoor.replace('readonly on?: unknown', `readonly on?: ${guard} ? string : number`),
    }),
    [],
  )
  ok(warn.mock.calls.some(({ arguments: args }) => args.join(' ').includes(guard)))
})

test('a conditional in an event helper cannot hide an unresolved property value', () => {
  const guard = "Uppercase<Msg['type']> extends 'SEND'"
  const result = checkTree({
    'door/index.ts':
      'type Event = { type: string }\n' +
      `type Helper<Msg extends Event> = { readonly send?: ${guard} ? () => void : undefined }\n` +
      eventDoor
        .replace('E extends { type: string }', 'E extends Event')
        .replace('& CallsKey<S>', '& CallsKey<S> & Helper<E>'),
  })
  ok(
    result.some((p) => p.includes(guard) && p.includes('send')),
    result.join('; '),
  )
})

test('a conditional builder exposes its own forms for a sampled event', () => {
  const result = checkTree({
    'door/index.ts':
      'type Event = { type: string }\n' +
      eventDoor.replace('E extends { type: string }', 'E extends Event').replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `export const state = <S = {}, E extends Event = {type:'E'}>() =>
           <D extends Typed<S, '', S, E>>(def: D & { readonly archive?: 'ARCHIVE' extends E['type'] ? string : undefined }) => def`,
      ),
  })
  deepStrictEqual(result, [
    "door form 'archive' (on state()/NetDefiner in door/index.ts) has no row in tools/forms.mjs",
  ])
})

test('an unsampled condition that changes only an option or scope still fails by name', () => {
  const guard = "Lowercase<E['type']> extends 'go'"
  const result = checkTree({
    'door/index.ts': eventDoor
      .replace(
        'readonly on?: unknown',
        `readonly on?: { GO: (_: unknown, scope: Scope & (${guard} ? { archive(): void } : {})) => void }`,
      )
      .replace('run: (opts: {', `run: (opts: (${guard} ? { paired: true } : {}) & {`),
  })
  for (const changed of ['Scope.archive', 'run.paired']) {
    ok(
      result.some((p) => p.includes(guard) && p.includes(changed)),
      result.join('; '),
    )
  }
})

test('a conditional builder with no sample fails even if Typed has no such key', () => {
  const guard = "Lowercase<E['type']> extends 'archive'"
  const result = checkTree({
    'door/index.ts':
      'type Event = { type: string }\n' +
      eventDoor.replace('E extends { type: string }', 'E extends Event').replace(
        'export const state = <S = {}>() => <D extends Typed<S>>(def: D) => def',
        `export const state = <S = {}, E extends Event = {type:'E'}>() =>
           <D extends Typed<S, '', S, E>>(def: D & { readonly archive?: ${guard} ? string : undefined }) => def`,
      ),
  })
  ok(
    result.some((p) => p.includes(guard) && p.includes('archive')),
    result.join('; '),
  )
})

test('a single property can require both a specific event and a specific ask map', () => {
  const result = checkTree({
    'door/index.ts': eventDoor.replace('= {type: "E"}>', '= {type: "E"}, A = {}>').replace(
      'readonly on?: unknown',
      `
        readonly on?: unknown
        readonly save?: 'SAVE' extends E['type'] ? keyof A extends never ? () => void : undefined : undefined
        readonly edit?: 'Update' extends keyof A ? E['type'] extends 'EDIT' ? () => void : undefined : undefined
        readonly approve?: 'OK' extends E['type'] ? A extends { Check: { progress: number } } ? string : undefined : undefined
      `,
    ),
  })
  deepStrictEqual(
    result.sort(),
    ['approve', 'edit', 'save'].map(
      (name) => `door form '${name}' (on Typed in door/index.ts) has no row in tools/forms.mjs`,
    ),
  )
})

test('a structurally equivalent event constraint in a helper still identifies skipped guards', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const guard = "Uppercase<Msg['type']> extends 'SAVE'"
  const check = (property, arms) =>
    checkTree({
      'door/index.ts':
        `type Use<Msg extends { readonly type: string }> = ${guard} ? ${arms}\n` +
        eventDoor.replace(
          'readonly on?: unknown',
          `readonly ${property}?: Use<E>${property === 'on' ? '' : '\n  readonly on?: unknown'}`,
        ),
    })
  const result = check('checkKey', '() => void : undefined')
  ok(
    result.some((p) => p.includes(guard) && p.includes('checkKey')),
    result.join('; '),
  )
  deepStrictEqual(check('on', 'string : number'), [])
  ok(warn.mock.calls.some(({ arguments: args }) => args.join(' ').includes(guard)))
})
