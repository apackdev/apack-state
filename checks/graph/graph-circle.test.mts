// The circle of `@apackdev/state/graph`: a follow's `updated` and a load's `done` and `progress` that set a field the
// declaration is asked from while its state stays active, where its `args` asks for something whatever it is given,
// which the kernel reports as a circle. One read as written is a defect, named by its declaration, the field and the
// fix, whether the types saw it or a cast, `any` or a draft edit hid it from them; one that may be is uncertain, and
// says what could not be read, as a declaration for each key whose change may drop the key it was delivered for
// gives. Nothing else is one: a change to another field, a field another declaration is asked from, a move that
// leaves the state, a declaration asked once or with no `args`, an `args` that may ask for nothing, and the field
// `each` names.
//
//   node --test checks/graph/graph-circle.test.mts
import { deepStrictEqual } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { join } from 'node:path'
import { accepted, byValue, raised, unseen } from '../../type-tests/circle.ts'
import { analyseGraphs } from './analyser.mts'
import { graphsIn, root, runCli, tsconfig, written } from './graph-helpers.mts'

const PREAMBLE = `
type Rows = readonly string[]
type GetAsk = { args: { page: number }; answer: Rows; progress: number }
type Net = {
  here: { svc: { events: never; asks: { GET: GetAsk } } }
  peers: { far: { events: never; asks: { GET: GetAsk } } }
  views: { f: { v: { args: { page: number }; rows: Rows } } }
}
type S = {
  data: { page: number; note: string; rows: Rows; keys: Rows; hash: string | null }
  initial: 'a'
  states: { a: { initial: 'x'; states: { x: {}; y: {} } }; b: {} }
}
type Raised = { type: 'NEXT'; page: number }
const data = { page: 1, note: '', rows: [] as Rows, keys: ['k'] as Rows, hash: 'h' as string | null }
const read = (): Rows => ['r']
const plain = state<S, Raised, {}, Raised>()
const net = defineNet<Net>({ peers: { far: true } }).state<S, Raised, {}, Raised>()
`
const STATES = `initial: 'a', states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} }`
/** A state that declares `declarations` itself, at its root. */
const atRoot = (declarations: string, define = 'plain'): string => `${define}({ data, ${STATES}, ${declarations} })`
/** A state whose state `a` declares `declarations`. */
const inA = (declarations: string): string =>
  `plain({ data, initial: 'a', states: { a: { initial: 'x', states: { x: {}, y: {} }, ${declarations} }, b: {} } })`

/** What the graph says of circles in the state a source defines last. */
const circlesIn = (state: string, before = ''): string[] => {
  const graph = graphsIn(`${PREAMBLE}${before}\nexport const s = ${state}\n`).at(-1)
  return graph!.findings
    .filter((finding) => finding.message.includes('which the kernel reports as a circle'))
    .map((finding) => `${finding.kind}: ${finding.message}`)
}

/** What the graph says of a circle it reads as written. */
const defect = (declaration: string, heard: string, field: string): string =>
  `defect: ${declaration} is asked from the field '${field}', so its ${heard} may not set '${field}' while its state stays active, which the kernel reports as a circle and does not ask it again for: set '${field}' in the done of a call instead, which a later step takes`
/** What it says of one that may be: of `field` where it can name it, and why it could not read it. */
const unsure = (declaration: string, heard: string, field: string | undefined, why: string): string =>
  `uncertain: could not statically read whether the ${heard} of ${declaration} sets ${field === undefined ? 'a field it is asked from' : `'${field}', which it may be asked from`} while its state stays active, which the kernel reports as a circle: ${why}; set the field in the done of a call instead, which a later step takes`

// Each declaration whose delivery is read, and each way a field is asked from, set and stayed in
const DEFECTS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "a follow's updated",
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => ({ page }), updated: () => ({ data: { page: 2 } }) }) })`,
    ),
    defect('follow list', 'updated', 'page'),
  ],
  [
    "a load's done",
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: { page: 2 } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    "a load's progress",
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, progress: (update: number) => ({ data: { page: update } }), done: () => {} }) })`,
    ),
    defect('load list', 'progress', 'page'),
  ],
  [
    'the done of a load that asks',
    atRoot(
      `loads: (load) => ({ list: load('svc', 'GET', { from: ['page'], args: ({ page }) => ({ page }), done: () => ({ data: { page: 2 } }) }) })`,
      'net',
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'the progress of a load that asks a peer',
    atRoot(
      `loads: (load) => ({ list: load({ peer: 'far' }, 'GET', { from: ['page'], args: ({ page }) => ({ page }), progress: (update) => ({ data: { page: update } }), done: () => {} }) })`,
      'net',
    ),
    defect('load list', 'progress', 'page'),
  ],
  [
    'a follow of a view the net names',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => ({ page }), updated: (rows) => ({ data: { page: rows.length } }) }) })`,
      'net',
    ),
    defect('follow list', 'updated', 'page'),
  ],
  [
    'a field `from` names beside `each`',
    atRoot(
      `loads: (load) => ({ list: load({ each: 'keys', from: ['page'], args: (key, { page }) => ({ key, page }), work: read, done: () => ({ data: { page: 2 } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'the second of two fields',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page', 'note'], args: ({ page, note }) => ({ page, note }), updated: () => ({ data: { note: 'seen' } }) }) })`,
    ),
    defect('follow list', 'updated', 'note'),
  ],
  [
    'a `from` held in a constant',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: pageOnly, args: ({ page }) => ({ page }), updated: () => ({ data: { page: 2 } }) }) })`,
    ),
    defect('follow list', 'updated', 'page'),
  ],
  [
    'a move inside the state that declares it',
    inA(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ at: 'a.y', data: { page: 2 } }) }) })`,
    ),
    defect('load list in a', 'done', 'page'),
  ],
  [
    'any move of the root, which is never left',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ at: 'b', data: { page: 2 } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a draft written',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: (draft) => void (draft.page += 1) }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a draft counted up',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: (draft) => { draft.page++ } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a list of a draft changed in place',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['rows'], args: ({ rows }) => rows.length, work: read, done: () => ({ data: (draft) => void draft.rows.push('more') }) }) })`,
    ),
    defect('load list', 'done', 'rows'),
  ],
  [
    'a draft cast to `any`',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: (draft) => void ((draft as any).page = 2) }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a change typed `any`',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: (): any => ({ data: { page: 2 } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a change cast to a type without the field',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => ({ page }), updated: () => ({ data: { page: 2 } }) as unknown as { data: { note: string } } }) })`,
    ),
    defect('follow list', 'updated', 'page'),
  ],
  [
    'fields given outright as type arguments',
    atRoot(
      `loads: (load) => ({ list: load<number, Rows, never, 'page'>({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: { page: 2 } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a handler written as a method, on one path of two',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done(outcome) { if (outcome.ok) return { data: { page: 2 } }; return { data: { note: 'x' } } } }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'a field given by a spread, as its type says',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: { ...paged(), note: 'x' } }) }) })`,
    ),
    defect('load list', 'done', 'page'),
  ],
  [
    'an `args` whose left of `||` may be nothing, which it never gives',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['hash'], args: ({ hash }) => hash || {}, updated: () => ({ data: { hash: 'x' } }) }) })`,
    ),
    defect('follow list', 'updated', 'hash'),
  ],
  [
    'a handler held in a name, by the type it returns',
    atRoot(`loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done }) })`),
    defect('load list', 'done', 'page'),
  ],
]

const UNCERTAIN: ReadonlyArray<readonly [string, string, string]> = [
  [
    'a change whose spread is read by its type, staying',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: (outcome) => ({ ...(outcome.ok ? { data: { page: 2 } } : {}) }) }) })`,
    ),
    unsure('load list', 'done', 'page', '{ ...(outcome.ok ? { data: { page: 2 } } : {}) } may set it'),
  ],
  [
    'a draft handed to what writes it',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: (draft) => void Object.assign(draft, { page: 2 }) }) }) })`,
    ),
    unsure('load list', 'done', 'page', 'the draft is handed on by Object.assign(draft, { page: 2 })'),
  ],
  [
    'a field of a draft handed on',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['rows'], args: ({ rows }) => rows.length, work: read, done: () => ({ data: (draft) => void grow(draft.rows) }) }) })`,
    ),
    unsure('load list', 'done', 'rows', 'draft.rows is handed on by grow(draft.rows), which may write it'),
  ],
  [
    'a field of a draft worked out where it runs',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: (draft) => void ((draft as Record<string, unknown>)[name] = 2) }) }) })`,
    ),
    unsure(
      'load list',
      'done',
      'page',
      '(draft as Record<string, unknown>)[name] writes a field worked out where it runs',
    ),
  ],
  [
    'a method of a list of a draft that may change it',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['rows'], args: ({ rows }) => rows.length, work: read, done: () => ({ data: (draft) => void (draft.rows as any).grow() }) }) })`,
    ),
    unsure('load list', 'done', 'rows', "(draft.rows as any).grow() calls what may write 'rows' in place"),
  ],
  [
    'a `from` that may be `undefined`',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: maybeFrom, args: (fields) => ({ ...fields }), updated: () => ({ data: { page: 2 } }) }) })`,
    ),
    unsure(
      'follow list',
      'updated',
      'page',
      'maybeFrom is of type readonly "page"[] | undefined, which may name other fields than it does',
    ),
  ],
  [
    'a `from` that may be one list or another',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: yes ? ['page'] : ['note'], args: (fields) => ({ ...fields }), updated: () => ({ data: { page: 2 } }) }) })`,
    ),
    unsure('follow list', 'updated', 'page', "yes ? ['page'] : ['note'] may name one list of fields or another"),
  ],
  [
    'a `from` that may name any field',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: anyFields, args: (fields) => ({ ...fields }), updated: () => ({ data: { note: 'x' } }) }) })`,
    ),
    unsure('follow list', 'updated', 'note', 'anyFields is typed any'),
  ],
  [
    'an `args` whose type does not say whether it asks for anything',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: anyArgs, updated: () => ({ data: { page: 2 } }) }) })`,
    ),
    unsure('follow list', 'updated', 'page', 'anyArgs gives what is typed any, so it may ask for nothing'),
  ],
  [
    'a field in a list of fields of a type that may name others',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: [oneOf], args: (fields) => ({ ...fields }), updated: () => ({ data: { page: 2 } }) }) })`,
    ),
    unsure('follow list', 'updated', 'page', "oneOf may name any of 'note', 'page'"),
  ],
  [
    'a change whose type may hold the field or not',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: patch() }) }) })`,
    ),
    unsure('load list', 'done', 'page', "patch() is of type Partial<{ page: number; }>, which may hold 'page' or not"),
  ],
  [
    'a move that may stay or leave',
    inA(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ at: somewhere, data: { page: 2 } }) }) })`,
    ),
    unsure('load list in a', 'done', 'page', '{ page: 2 } may stay in it or leave'),
  ],
  [
    'a declaration for each key, whose change sets the field `each` names beside one it is asked from',
    atRoot(
      `loads: (load) => ({ list: load({ each: 'keys', from: ['page'], args: (key, { page }) => ({ key, page }), work: read, done: (_o, { key, data: { keys, page } }) => ({ data: { keys: keys.filter((k) => k !== key), page: page + 1 } }) }) })`,
    ),
    unsure(
      'load list',
      'done',
      'page',
      "it is declared for each key of 'keys', which { keys: keys.filter((k) => k !== key), page: page + 1 } may set, and so drop the key it was delivered for",
    ),
  ],
  [
    'a declaration for each key whose field could not be read, whose change sets one it is asked from',
    atRoot(
      `loads: (load) => ({ list: load({ each: keysOrRows, from: ['page'], args: (key, { page }) => ({ key, page }), work: read, done: () => ({ data: { page: 2 } }) }) })`,
    ),
    unsure(
      'load list',
      'done',
      'page',
      'it is declared for each key of a field that could not be read, which { page: 2 } may set, and so drop the key it was delivered for',
    ),
  ],
]

/** Names the cases above read: what is declared before the state, as a program that uses them would declare it. */
const NAMES = `
const pageOnly = ['page'] as const
declare const maybeFrom: readonly 'page'[] | undefined
declare const yes: boolean
declare const anyFields: any
declare const keysOrRows: 'keys' | 'rows'
declare const oneOf: 'page' | 'note'
declare const anyArgs: (fields: { page: number }) => any
declare const name: string
declare const somewhere: 'a.y' | 'b'
declare const grow: (keys: Rows) => void
declare const patch: () => Partial<{ page: number }>
declare const paged: () => { page: number }
declare const notePatch: () => Partial<{ note: string }>
declare const pageOrNothing: (fields: { page: number }) => { page: number } | null
const done = () => ({ data: { page: 2 } })
`

// Each the kernel takes, which the graph reads as no circle: no other field, declaration or state
const NONE: ReadonlyArray<readonly [string, string]> = [
  [
    'another field',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => ({ page }), updated: (rows: Rows) => ({ data: { rows } }) }) })`,
    ),
  ],
  [
    'an internal event raised, which is the fix',
    atRoot(
      `internal: { NEXT: (event) => ({ data: { page: event.page } }) }, loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: (_o, { raise }) => raise({ type: 'NEXT', page: 2 }) }) })`,
    ),
  ],
  [
    'a field another declaration is asked from',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => ({ page }), updated: () => {} }) }), loads: (load) => ({ count: load({ work: read, done: () => ({ data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'a move that leaves',
    inA(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ at: 'b', data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'a move that enters it again',
    inA(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ at: 'a', data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'a declaration with no `args`, which asks for the same whatever its fields hold',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], updated: (rows: Rows) => ({ data: { page: rows.length } }) }) })`,
    ),
  ],
  [
    'an `args` that may ask for nothing, as a change that clears the field gives',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['hash'], args: ({ hash }) => (hash ? { hash } : null), work: read, done: () => ({ data: { hash: null } }) }) })`,
    ),
  ],
  [
    'an `args` that may give `false`',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => page > 0 && { page }, updated: () => ({ data: { page: 0 } }) }) })`,
    ),
  ],
  [
    'the field `each` names, which says which keys are asked for',
    atRoot(
      `loads: (load) => ({ list: load({ each: 'keys', args: (key) => ({ key }), work: read, done: (_o, { key }) => ({ data: { keys: [key] } }) }) })`,
    ),
  ],
  [
    'an `each` that may name one field or another',
    atRoot(`loads: (load) => ({ list: load({ each: keysOrRows, work: read, done: () => ({ data: { keys: [] } }) }) })`),
  ],
  [
    'a draft that changes in place the list `each` names',
    atRoot(
      `loads: (load) => ({ list: load({ each: 'keys', work: read, done: () => ({ data: (draft) => void draft.keys.push('more') }) }) })`,
    ),
  ],
  [
    'a declaration asked once',
    atRoot(`loads: (load) => ({ list: load({ work: read, done: () => ({ data: { page: 2 } }) }) })`),
  ],
  [
    'a `from` that names nothing',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: [], updated: () => ({ data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'an args that gives nothing on one way through, though its return type swallows it',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => (page > 0 ? {} : false), updated: () => ({ data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'an args written with a body, one of whose returns gives nothing',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => { if (page > 0) return {}; return }, updated: () => ({ data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'a move that leaves, beside a spread read by its type',
    inA(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: (outcome) => ({ at: 'b', ...(outcome.ok ? { data: { page: 2 } } : {}) }) }) })`,
    ),
  ],
  [
    'an `args` whose left of `&&` gives `false`, though its return type swallows it',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => page > 0 && {}, updated: () => ({ data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'an `args` held in a name, typed to give nothing',
    atRoot(
      `follows: (follow) => ({ list: follow({ feature: 'f', view: 'v', from: ['page'], args: pageOrNothing, updated: () => ({ data: { page: 2 } }) }) })`,
    ),
  ],
  [
    'a spread whose type gives another field',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: { ...notePatch(), rows: [] } }) }) })`,
    ),
  ],
  [
    'a draft whose asked fields are read and not written',
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], each: 'keys', args: (key, { page }) => ({ key, page }), work: read, done: () => ({ data: (draft) => { for (const key of draft.keys) draft.note += key; draft.note = \`\${draft.page} of \${[...draft.keys].length} \${draft.keys.map((k) => k).join()}\` } }) }) })`,
    ),
  ],
  [
    'a start, whose args read the data whole with no `from`, since it delivers nothing',
    `${atRoot(`starts: (start) => ({ kid: start({ args: (data) => ({ id: String(data.page) }), state: kid }) })`)}`,
  ],
  [
    'a call whose done sets a field its args read, since a call is called and not asked from fields',
    `state<S & { calls: { bump: 'single' } }, Raised, {}, Raised>()({ data, ${STATES}, calls: ({ single }) => ({ bump: single({ args: (data) => data.page, work: (page: number) => page, done: () => ({ data: { page: 9 } }) }) }), on: { NEXT: (_e, { call }) => call('bump') } })`,
  ],
]
const KID = `const kid = state<{ given: { id: string } }>()({ data: { id: given } })\n`

// holds: graph.circle-said
for (const [name, state, said] of DEFECTS)
  test(`a circle read as written is a defect: ${name}`, () => deepStrictEqual(circlesIn(state, NAMES), [said]))
for (const [name, state, said] of UNCERTAIN)
  test(`a circle that may be is uncertain: ${name}`, () => deepStrictEqual(circlesIn(state, NAMES), [said]))
for (const [name, state] of NONE)
  test(`no circle: ${name}`, () => deepStrictEqual(circlesIn(state, `${NAMES}${KID}`), []))

// holds: graph.sure-throw-makes-nothing
test('a draft edit is read by where its runs go: a write no run reaches, after a throw or a return, sets nothing, and nor does an edit that always throws; one whose throw may not happen sets what it writes', () => {
  const edit = (body: string): string =>
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ data: (draft) => ${body} }) }) })`,
    )
  for (const body of [
    "{ throw new Error('no'); draft.page += 1 }",
    '{ return; draft.page += 1 }',
    '{ [1].forEach(() => { return; draft.page += 1 }) }',
    "{ draft.page += 1; throw new Error('no') }",
    "{ draft.page += 1; if (draft.note) throw new Error('one'); else throw new Error('other') }",
  ])
    deepStrictEqual(circlesIn(edit(body)), [], body)
  for (const body of [
    "{ draft.page += 1; if (draft.note) throw new Error('no') }",
    "{ try { draft.page += 1; throw new Error('no') } catch {} }",
    '{ [1].forEach(() => { draft.page += 1 }) }',
  ])
    deepStrictEqual(circlesIn(edit(body)), [defect('load list', 'done', 'page')], body)
  // One given beside a move into a state that fails as it is entered fails with it, and sets nothing.
  const moving = (entered: string): string =>
    atRoot(
      `loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: read, done: () => ({ at: 'b', data: (draft) => { draft.page += 1 } }) }) })`,
    ).replace('b: {}', `b: { entered: ${entered} }`)
  deepStrictEqual(circlesIn(moving("() => { throw new Error('no') }")), [])
  deepStrictEqual(circlesIn(moving('() => {}')), [defect('load list', 'done', 'page')])
})

test('a defect fails --check, and one that may be does not', () => {
  const checked = (data: string): number =>
    written(
      `export const s = state<{ data: { page: number } }>()({ data: { page: 1 }, loads: (load) => ({ list: load({ from: ['page'], args: ({ page }) => page, work: (page: number) => page, done: () => ({ data: ${data} }) }) }) })\n`,
      {},
      (file) => runCli('--tsconfig', tsconfig, '--check', file),
    ).status
  deepStrictEqual(
    [checked('{ note: 1 }'), checked('{ page: 2 }'), checked('(draft) => void Object.assign(draft, { page: 2 })')],
    [0, 1, 0],
  )
})

// What `type-tests/circle.ts` compiles is read too: each program the types cannot see the graph says, and none the
// kernel takes it reads as a circle, though one whose change it cannot read it may say is uncertain, as a helper that
// may set the field gives. Of one the kernel refuses by a value it says nothing. Its cases are found in the file by
// the lists they are in.
test('what the types cannot see the graph says, and nothing the kernel takes', () => {
  const file = join(root, 'type-tests', 'circle.ts')
  const graphs = analyseGraphs([file], { tsconfig: join(root, 'type-tests', 'tsconfig.json') }).get(file) ?? []
  const lines = readFileSync(file, 'utf8').split('\n')
  const lineOf = (list: string): number => lines.findIndex((line) => line.startsWith(`export const ${list}`)) + 1
  const within = (from: number, to: number) =>
    graphs.filter((graph) => graph.location!.line > from && graph.location!.line < to)
  const circles = (graph: (typeof graphs)[number]) =>
    graph.findings.filter((finding) => finding.message.includes('which the kernel reports as a circle'))
  const takes = within(lineOf('accepted'), lineOf('unseen'))
  const hidden = within(lineOf('unseen'), lineOf('raised'))
  const heard = within(lineOf('raised'), lineOf('byValue'))
  const valued = within(lineOf('byValue'), lineOf('same'))
  deepStrictEqual(
    [takes.length, hidden.length, heard.length, valued.length],
    [accepted.length, unseen.length, raised.length, byValue.length],
    'every case is read',
  )
  deepStrictEqual(
    [...takes, ...valued]
      .flatMap(circles)
      .filter((finding) => finding.kind === 'defect')
      .map((finding) => finding.message),
    [],
    'no program the kernel takes is read as a circle, nor one it refuses by a value the graph does not read',
  )
  deepStrictEqual(
    valued.flatMap(circles).map((finding) => finding.message),
    [],
    'and of an args that may ask for nothing it says nothing',
  )
  deepStrictEqual(
    heard.flatMap(circles).map((finding) => finding.message),
    [],
    'nor of an event a delivery raises, whose handler it does not follow',
  )
  deepStrictEqual(
    hidden.filter((graph) => circles(graph).length === 0).map((graph) => graph.location!.line),
    [],
    'each program the types cannot see is said to be one',
  )
})

// And apack's declarations, as `type-tests/circle-apack.ts` writes them: the kernel takes each, so the graph reads none
// of them as a circle. Of the open folder's it says it may be one, as it is: `folderShown` is typed to give any field,
// the one it is asked from among them, and gives another.
test('no apack declaration is read as a circle', () => {
  const file = join(root, 'type-tests', 'circle-apack.ts')
  const graphs = analyseGraphs([file], { tsconfig: join(root, 'type-tests', 'tsconfig.json') }).get(file) ?? []
  deepStrictEqual(graphs.length, 15, 'every state is read')
  deepStrictEqual(
    graphs.flatMap((graph) =>
      graph.findings
        .filter((finding) => finding.message.includes('which the kernel reports as a circle'))
        .map((finding) => `${finding.kind} ${finding.message.split(',')[0]}`),
    ),
    ["uncertain could not statically read whether the updated of follow currentFolder sets 'currentFolderId'"],
  )
})
