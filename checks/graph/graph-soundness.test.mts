// Soundness of static graph analysis: mutable lets/params, property escape/locality, helpers, generics, destructuring,
// this, and the graph held to the reference kernel. Many sources here do not compile, on purpose: a value is given a type
// it does not fit (`at: undefined` for one that goes somewhere), as `@ts-expect-error` or a cast would let it be, and each
// case says whether the graph names where the kernel went or the program lies about it. `graph-declared.test.mts` has
// the forms a value comes in honestly typed.
//
//   node --test checks/graph/graph-soundness.test.mts
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import { join } from 'node:path'
import type { StateGraph } from '../../graph/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import {
  dead,
  door,
  drive,
  graphsIn,
  messages,
  ranUnder,
  root,
  strictGraphsIn,
  tsconfig,
  typeErrorsIn,
  verdictOf,
  type RanUnder,
} from './graph-helpers.mts'
import { live as soundnessLive } from './graphs/soundness.mts'

await run([
  [
    'a move a handler makes is read from what it returns, past a type that says it has no `at` where its value carries one, and the kernel goes where the graph names',
    async () => {
      // `dead` is entered by nothing but what is written at `top`, and `keep` is armed only there; nothing enters `gone`.
      // `raised` is what it raises for itself, for what is written there, and `arms` its timer where that is not as here.
      const source = (top: string, raised = 'never', arms = `{ keep: { after: 100, expired: () => {} } }`): string => `
import { importedHides } from './handlers.ts'
declare const anyValue: any
declare const somewhere: string
declare const elsewhere: { data: { n: number }; at: string }
declare const flag: boolean
declare const maybe: { data: { n: number }; at: 'dead' } | undefined
type Data = { data: { n: number }; at: undefined }
type Net = { here: { svc: { events: never; asks: { X: { args: {}; answer: void; progress: number } } } }; peers: {}; views: { docs: { all: { args: {}; rows: string } } } }
type Shape = { data: { n: number }; states: { live: {}; dead: {}; gone: {} }; progress: number }
type Asked = ${top.startsWith('answers') ? `{ GET: { args: {}; answer: { at: string } } }` : '{}'}
const going = { data: { n: 1 }, at: 'dead' as const }
const plain: Data = { data: { n: 2 } }
function declaredHides(): Data { return going }
function declaredStays(): Data { return { data: { n: 2 } } }
const workedOut = () => { if (flag) return going; return plain }
const saidConst = () => ({ data: { n: 1 }, at: 'dead' } as const)
const namedHides = (): Data => going
const againHides = namedHides
const GO = function (): Data { return going }
const namedAnywhere = (): Data => anyValue
const spreadsGoing = (): Data => ({ data: { n: 2 }, ...going })
async function later(): Promise<Data> { return going }
export const hides = defineNet<Net>().state<Shape, { type: 'GO' }, Asked, ${raised}>()({
  data: { n: 0 }, initial: 'live', arms: ${arms},
  ${top},
  states: { live: {}, dead: { on: { GO: (_, { arm }) => { arm('keep') } } }, gone: {} },
})
`
      const BESIDE = {
        'handlers.ts': `const going = { data: { n: 1 }, at: 'dead' as const }\nexport const importedHides = (): { data: { n: number } } => going\n`,
      }
      const read = (text: string, raised?: string, arms?: string): StateGraph =>
        graphsIn(source(text, raised, arms), BESIDE)[0]!
      const top = (text: string, raised?: string, arms?: string): string[] => dead(messages(read(text, raised, arms)))
      // Each handler of `GO` is run on the kernel too, with `flag` each way and each value declared as its type says:
      // what is read off the value, past its type, names where the kernel went. One whose graph says it may go anywhere
      // goes somewhere else again.
      const wherever = { data: { n: 3 }, at: 'gone' }
      const hidden = async (handler: string, flags = [true, false]): Promise<string[]> => {
        let graph: StateGraph | undefined
        for (const flag of flags) {
          const ambient = {
            flag,
            maybe: flag ? { data: { n: 1 }, at: 'dead' } : undefined,
            anyValue: wherever,
            elsewhere: wherever,
          }
          const ran = await ranUnder(source(`on: { GO: ${handler} }`), { name: 'hides', beside: BESIDE, ambient })
          const verdict = verdictOf(ran)
          ok(
            verdict !== 'missed',
            `${handler}, flag ${flag}: the graph does not name ${ran.went}, where the kernel went`,
          )
          graph = ran.graph
        }
        return dead(messages(graph!))
      }
      const gone = ['gone is never entered']
      const neither = ['dead is never entered, so nothing arms keep', 'gone is never entered']
      // The type says only that the data changes; the value also says where it goes, and it goes nowhere else.
      deepStrictEqual(await hidden(`(): Data => going`), gone)
      deepStrictEqual(
        await hidden(`(): Data => { if (Math.random() > 0.5) return { data: { n: 2 } }; return going }`),
        gone,
      )
      deepStrictEqual(await hidden(`function (): Data { return going }`), gone)
      deepStrictEqual(top(`on: { GO(): Data { return going } }`), gone)
      // So does a type worked out from two values, one of which is the other with a move: it is the one without.
      deepStrictEqual(await hidden(`() => { if (flag) return going; return plain }`), gone)
      deepStrictEqual(await hidden(`() => (flag ? going : plain)`), gone)
      deepStrictEqual(await hidden(`() => (flag && going) || plain`), gone)
      deepStrictEqual(await hidden(`() => (flag && plain) || going`), gone)
      deepStrictEqual(await hidden(`() => (flag && (flag ? going : plain)) || plain`), gone)
      deepStrictEqual(await hidden(`() => maybe ?? plain`), gone)
      deepStrictEqual(await hidden(`() => (flag ? plain : undefined) ?? going`), gone)
      deepStrictEqual(await hidden(`() => (void 0, flag ? plain : going)`), gone)
      // And a type the value is said to be.
      deepStrictEqual(await hidden(`() => going as Data`), gone)
      deepStrictEqual(await hidden(`() => going satisfies Data as Data`), gone)
      deepStrictEqual(await hidden(`() => (going as Data)!`), gone)
      deepStrictEqual(await hidden(`() => <Data>going`), gone)
      deepStrictEqual(await hidden(`() => (flag ? going : plain) satisfies Data`), gone)
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(await hidden(`(): Data => plain as typeof going`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      // And what a value spreads over the `at` it is written with, or inherits (`__proto__:`) with none of its own, read
      // where it is written, past the type it is given.
      deepStrictEqual(await hidden(`() => spreadsGoing()`), gone)
      deepStrictEqual(await hidden(`() => ({ data: { n: 2 }, __proto__: going }) as Data`), gone)
      // And a type a name is given, where it names what the value was made as.
      deepStrictEqual(await hidden(`() => { const held: Data = going; return held }`), gone)
      deepStrictEqual(
        await hidden(`() => { const held: Data = flag ? going : plain; const again = held; return again }`),
        gone,
      )
      // One given itself, as code half written may be, is read to an end; run, it is given itself only where it throws.
      deepStrictEqual(await hidden(`() => { const held: Data = flag ? held : going; return held }`, [false]), gone)
      // A value that could be anything, or that goes to a state not known, may go anywhere.
      deepStrictEqual(await hidden(`(): Data => anyValue`), [])
      deepStrictEqual(await hidden(`(): Data => elsewhere`), [])
      // What a function kept inside it returns is not what it returns.
      deepStrictEqual(
        await hidden(`(): Data => { const inner = (): unknown => going; void inner; return { data: { n: 2 } } }`),
        neither,
      )
      deepStrictEqual(
        await hidden(
          `(): Data => { function inner(): unknown { return going } void inner; return { data: { n: 2 } } }`,
        ),
        neither,
      )
      // And one whose values go nowhere is still told so.
      deepStrictEqual(await hidden(`(): Data => ({ data: { n: 2 } })`), neither)

      // A handler written elsewhere is read where it is written: a function declared, one kept under a name, the name
      // of that, one in another file. What it arms is not read, so `keep` may be armed, and is not said.
      for (const named of ['declaredHides', 'namedHides', '(namedHides)', 'againHides', 'importedHides'])
        deepStrictEqual(await hidden(named), gone, named)
      deepStrictEqual(top(`on: { GO }`), gone)
      deepStrictEqual(await hidden('workedOut'), gone)
      deepStrictEqual(await hidden('saidConst'), gone)
      deepStrictEqual(await hidden('namedAnywhere'), [])
      deepStrictEqual(await hidden('declaredStays'), ['dead is never entered', 'gone is never entered'])

      // Wherever a handler is written, it is read so: what a state takes, answers, does and is told its own work ended
      // or reported with, what a read comes back to, what a view is heard with, what a hold is acquired or failed with,
      // and what a timer does when it expires.
      const armed = `on: { GO: (_, { arm }) => { arm('keep') } }`
      // Each is listed as a move under what it is, and what is written beside it and goes nowhere as changing data only.
      const internal = `{ type: 'IN' }`
      const each: Array<{ text: string; on: string; stays?: string[]; raised?: string; arms?: string }> = [
        { text: `internal: { IN: (): Data => going }`, on: 'IN', raised: internal },
        { text: `internal: { IN: declaredHides }`, on: 'IN', raised: internal },
        {
          text: `answers: { GET: (): ReturnType<typeof answered<{ at: string }, Data>> => answered({ at: 'gone' }, going) }`,
          on: 'GET (answering)',
        },
        {
          text: `answers: (answer) => ({ GET: answer({ work: async () => 1, done: (): ReturnType<typeof answered<{ at: string }, Data>> => answered({ at: 'gone' }, going) }) })`,
          on: 'GET (answering)',
        },
        { text: `run: (run) => run({ work: async () => {}, done: (): Data => going })`, on: 'run (done)' },
        { text: `run: (run) => run({ work: async () => {}, done: declaredHides })`, on: 'run (done)' },
        {
          text: `run: (run) => run({ work: later, done: () => {}, progress: (): Data => going })`,
          on: 'run (progress)',
          stays: ['run (done)'],
        },
        { text: `write: (write) => write({ work: async () => {}, done: (): Data => going })`, on: 'write (done)' },
        {
          text: `write: (write) => write({ work: async () => {}, done: () => {}, progress: declaredHides })`,
          on: 'write (progress)',
          stays: ['write (done)'],
        },
        {
          text: `holds: (hold) => ({ lock: hold({ acquire: async () => 1, release: () => {}, acquired: (): Data => going }) })`,
          on: 'lock (acquired)',
        },
        {
          text: `holds: (hold) => ({ lock: hold({ acquire: async () => 1, release: () => {}, acquired: () => {}, failed: declaredHides }) })`,
          on: 'lock (failed)',
          stays: ['lock (acquired)'],
        },
        {
          text: `loads: (load) => ({ got: load({ from: [], work: async () => {}, done: (): Data => going }) })`,
          on: 'got (done)',
        },
        {
          text: `loads: (load) => ({ got: load({ from: [], work: async () => {}, done: () => {}, progress: namedHides }) })`,
          on: 'got (progress)',
          stays: ['got (done)'],
        },
        {
          text: `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', from: [], updated: (): Data => going }) })`,
          on: 'docs (updated)',
        },
        {
          text: `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', from: [], updated: declaredHides }) })`,
          on: 'docs (updated)',
        },
        {
          text: armed,
          on: 'keep (expired)',
          stays: ['GO'],
          arms: `{ keep: { after: 100, expired: (): Data => going } }`,
        },
        {
          text: armed,
          on: 'keep (expired)',
          stays: ['GO'],
          arms: `{ keep: { after: 100, expired: declaredHides } }`,
        },
      ]
      for (const { text, on, stays = [], raised, arms } of each) {
        const graph = read(text, raised, arms)
        deepStrictEqual(dead(messages(graph)), gone, `${text} ${arms ?? ''}`)
        deepStrictEqual(graph.moves, [{ from: 'anywhere', on, to: ['dead'] }], `${text} ${arms ?? ''}`)
        deepStrictEqual([...graph.stays].sort(), [...stays, 'GO in dead'].sort(), `${text} ${arms ?? ''}`)
      }
      // What an answer is, where it comes with no change, is not where the state goes.
      deepStrictEqual(top(`answers: { GET: (): { at: 'dead' } => ({ at: 'dead' }) }`), neither)

      // A function inside a handler, or handed to what a declaration is made with, is not a handler: what it returns,
      // and the type that is given, say nothing of where the state goes.
      for (const text of [
        `on: { GO: () => { void [1].map((x): { at: number } => ({ at: x })) } }`,
        `on: { GO: () => { void [1].map(function (x): { at: number } { return { at: x } }) } }`,
        `on: { GO: () => { void { made(): { at: string } { return { at: somewhere } } } } }`,
        `run: (run) => run({ work: async () => {}, done: () => { void [1].map((x): { at: number } => ({ at: x })) } })`,
        `entered: () => { void [1].map((x): { at: number } => ({ at: x })) }`,
        `holds: (hold) => ({ h: hold(() => { const stop = [1].map((x): { at: number } => ({ at: x })); return (): void => { void stop } }) })`,
        `holds: (hold) => ({ h: hold((): (() => { at: string }) => () => ({ at: somewhere })) })`,
        `holds: (hold) => ({ h: hold(() => Object.assign(() => {}, { at: somewhere })) })`,
        `loads: (load) => ({ got: load({ from: [], args: (): { at: number } => ({ at: 1 }), work: async () => {}, done: () => {} }) })`,
        `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', from: [], args: (): { at: number } => ({ at: 1 }), updated: () => {} }) })`,
        `run: (run) => run({ args: (): { at: number } => ({ at: 1 }), work: async () => {} })`,
        `holds: (hold) => ({ lock: hold({ args: (): { at: number } => ({ at: 1 }), acquire: async () => 1, release: () => {} }) })`,
      ])
        deepStrictEqual(top(text), neither, text)
    },
  ],
  [
    'a move read from what a handler returns is listed with the moves, and the handler not among those that change data only',
    () => {
      const listed = (handler: string): StateGraph =>
        graphsIn(`
declare const anyValue: any
type Data = { data: { n: number } }
type Shape = { data: { n: number }; states: { live: {}; dead: {}; other: {} } }
const going = { data: { n: 1 }, at: 'dead' as const }
function declaredHides(): Data { return going }
export const hides = state<Shape, { type: 'FIRST' } | { type: 'GO' } | { type: 'LAST' }>()({
  data: { n: 0 }, initial: 'live',
  on: { FIRST: () => ({ at: 'live' }), GO: ${handler}, LAST: () => ({ at: 'other' }) },
  states: { live: {}, dead: { on: { GO: () => {} } }, other: {} },
})
`)[0]!
      const around = [
        { from: 'anywhere', on: 'FIRST', to: ['live'] },
        { from: 'anywhere', on: 'LAST', to: ['other'] },
      ]
      for (const handler of [`(): Data => going`, 'declaredHides']) {
        const graph = listed(handler)
        // Where its handler is written, among the others.
        deepStrictEqual(graph.moves, [around[0], { from: 'anywhere', on: 'GO', to: ['dead'] }, around[1]], handler)
        deepStrictEqual(graph.stays, ['GO in dead'], handler)
        ok(graph.text.split('\n').includes('  on GO → dead'), graph.text)
      }
      // An event a state takes from others and from itself is listed for each, with where each goes.
      const both = graphsIn(`
type Data = { data: { n: number } }
type Shape = { data: { n: number }; internal: { type: 'GO' }; states: { live: {}; dead: {}; other: {} } }
const going = { data: { n: 1 }, at: 'dead' as const }
export const twice = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'live',
  on: { GO: () => ({ at: 'other' }) },
  internal: { GO: (): Data => going },
  states: { live: {}, dead: {}, other: {} },
})
`)[0]!
      deepStrictEqual(both.moves, [
        { from: 'anywhere', on: 'GO', to: ['other'] },
        { from: 'anywhere', on: 'GO', to: ['dead'] },
      ])
      deepStrictEqual(both.findings, [])
      // One that goes nowhere changes data only, and one that may go anywhere is neither.
      deepStrictEqual(listed(`(): Data => ({ data: { n: 2 } })`).stays, ['GO', 'GO in dead'])
      deepStrictEqual(listed(`(): Data => ({ data: { n: 2 } })`).moves, around)
      deepStrictEqual(listed(`(): Data => anyValue`).stays, ['GO in dead'])
      deepStrictEqual(listed(`(): Data => anyValue`).moves, around)
    },
  ],
  [
    'the change an answer comes with, and a const kept in another file, are read as what they were given',
    async () => {
      const index = door
      // `dead` is entered by nothing but what is written at `top`, and `keep` is armed only there; nothing enters `gone`.
      const source = (top: string): string => `
import { answered as lib, isRefusal } from '${index}'
import * as kit from '${index}'
import { answered as own } from './own.ts'
import * as whole from './consts.ts'
import { importedConst, importedAgain, importedPlain, importedLet, passedOn } from './consts.ts'
import { declaredConst, declaredGoing } from './declared.js'
declare const flag: boolean
declare const ambientData: Data
declare const ambientNumber: number
declare const ambientUnchanged: { answer: number; next: undefined }
declare const ambientChanged: { answer: number; next: Data }
type Data = { data: { n: number }; at: undefined }
type Shape = { arms: { keep: 'single' }; data: { n: number }; states: { live: {}; dead: {}; gone: {} } }
const going = { data: { n: 1 }, at: 'dead' as const }
const plain: Data = { data: { n: 2 } }
const heldConst: Data = going
const mine = (answer: number, next: Data) => ({ answer, next })
export const hides = state<Shape, { type: 'GO' }, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'live', arms: ({ single }) => ({ keep: single({ after: 100, expired: () => {} }) }),
  ${top},
  states: { live: {}, dead: { on: { GO: (_, { arm }) => { arm('keep') } } }, gone: {} },
})
`
      const BESIDE = {
        'consts.ts': `type Data = { data: { n: number }; at: undefined }\nconst going = { data: { n: 1 }, at: 'dead' as const }\nexport const importedConst: Data = going\nexport const importedAgain = importedConst\nexport const importedPlain: Data = { data: { n: 2 } }\nexport let importedLet: Data = going\nexport { importedConst as passedOn }\n`,
        'declared.d.ts': `export declare const declaredConst: { data: { n: number }; at: undefined }\nexport declare const declaredGoing: { data: { n: number }; at: 'dead' }\n`,
        // What the declarations stand for as the program runs: one goes where its type does not say.
        'declared.js': `export const declaredConst = { data: { n: 1 }, at: 'dead' }\nexport const declaredGoing = { data: { n: 1 }, at: 'dead' }\n`,
        'own.ts': `export function answered<V, X>(answer: V, next: X): { answer: V; next: { data: { n: number } } } { void next; return { answer, next: { data: { n: 2 } } } }\n`,
      }
      const read = (top: string): StateGraph => graphsIn(source(top), BESIDE)[0]!
      // A handler of `GO`, or of the ask `GET`, run on the kernel too, with `flag` each way: one that moves to a state its
      // type says it does not is not named by the graph, which a program whose values are what their types say never
      // does (`namedOrLying`). What is only declared here is as its type says, but for the data that, as `declared.js`
      // does, goes.
      const ran = async (text: string): Promise<string[]> => {
        const asking = text.startsWith('answers')
        let graph: StateGraph | undefined
        for (const flag of [true, false]) {
          const going = { data: { n: 1 }, at: 'gone' }
          const ambient = {
            flag,
            ambientData: going,
            ambientNumber: 1,
            ambientUnchanged: { answer: 1, next: undefined },
            ambientChanged: { answer: 1, next: going },
          }
          const seen = await ranUnder(source(text), {
            name: 'hides',
            beside: BESIDE,
            ambient,
            ...(asking ? { send: [], ask: 'GET' } : {}),
          })
          namedOrLying(seen, source(text), { on: asking ? 'GET (answering)' : 'GO', beside: BESIDE, ambient })
          graph = seen.graph
        }
        return dead(messages(graph!))
      }
      const gone = ['gone is never entered']
      const neither = ['dead is never entered, so nothing arms keep', 'gone is never entered']
      // The change is typed as what `answered` is given, which may say less than the value given does.
      for (const next of [
        `Object.assign({ data: { n: 0 } }, going as Data)`,
        `going`,
        `flag ? going : plain`,
        `going as Data`,
        `heldConst`,
        `(flag && plain) || going`,
        `importedConst`,
      ]) {
        const graph = read(`answers: { GET: () => answered(1, ${next}) }`)
        deepStrictEqual(dead(messages(graph)), gone, next)
        deepStrictEqual(graph.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['dead'] }], next)
      }
      deepStrictEqual(await ran(`answers: { GET: () => (flag ? 1 : answered(1, heldConst)) }`), gone)
      deepStrictEqual(await ran(`answers: { GET: () => lib(1, going as Data) }`), gone)
      deepStrictEqual(await ran(`answers: { GET: () => (answered)(1, going as Data) }`), gone)
      deepStrictEqual(await ran(`answers: { GET: () => kit.answered(1, going as Data) }`), gone)
      // A change that goes nowhere is still told so, and the answer itself is no change.
      deepStrictEqual(await ran(`answers: { GET: () => answered(1, plain) }`), neither)
      // Single-arg `answered(answer)` explicitly makes no change, while empty/spread calls stay unread.
      deepStrictEqual(await ran(`answers: { GET: () => answered(1) }`), neither)
      deepStrictEqual(await ran(`answers: { GET: () => (answered as () => unknown)() }`), [])
      for (const bad of [
        `answers: { GET: () => answered(...([1, going] as const)) }`,
        `answers: { GET: () => answered(...([1] as [number]), plain) }`,
        `answers: { GET: () => answered(1, ...([going] as const)) }`,
      ]) {
        const graph = read(bad)
        deepStrictEqual(dead(messages(graph)), [], bad)
        ok(
          graph.findings.some((f) =>
            f.message.includes('given no change to read; write answered(answer) or answered(answer, next)'),
          ),
          `${bad}: ${JSON.stringify(graph.findings)}`,
        )
      }
      deepStrictEqual(await ran(`answers: { GET: () => answered(going as never, plain) }`), neither)
      // What anything else is given is not what it gives back: another function of that name, and another of this package.
      deepStrictEqual(await ran(`answers: { GET: () => mine(1, going as Data) }`), neither)
      deepStrictEqual(await ran(`answers: { GET: () => own(1, going as Data) }`), neither)
      deepStrictEqual(await ran(`answers: { GET: () => isRefusal(going as never) as never }`), neither)

      // A const of another file is what it was given there: under its own name, another, one it is passed on under, or the file's.
      for (const named of [
        'importedConst',
        'importedAgain',
        'passedOn',
        'whole.importedConst',
        '(whole.importedAgain)',
      ])
        deepStrictEqual(await ran(`on: { GO: () => ${named} }`), gone, named)
      deepStrictEqual(await ran(`on: { GO: () => importedPlain }`), neither)
      // A name of another file that is no const may be given another value since, and is read by its type.
      deepStrictEqual(await ran(`on: { GO: () => importedLet }`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      // One only declared goes where its type says it does, and anywhere where its type does not say.
      deepStrictEqual(await ran(`on: { GO: () => declaredGoing }`), gone)
      deepStrictEqual(await ran(`on: { GO: () => declaredConst }`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      deepStrictEqual(await ran(`on: { GO: () => ambientData }`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      deepStrictEqual(await ran(`on: { GO: () => (flag ? plain : ambientData) }`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      // As an answer it may be one that comes with a change, unless its type is of no object or says there is no change.
      deepStrictEqual(await ran(`answers: { GET: () => ambientData as never }`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      deepStrictEqual(await ran(`answers: { GET: () => ambientChanged as never }`), [
        'dead is never entered, so nothing arms keep',
        'gone is never entered',
      ])
      deepStrictEqual(await ran(`answers: { GET: () => ambientNumber }`), neither)
      deepStrictEqual(await ran(`answers: { GET: () => ambientUnchanged as never }`), neither)
      // A name a loop gives a value is read by its type, as any name that is no const of its own is.
      deepStrictEqual(await ran(`on: { GO: () => { for (const each of [plain]) return each; return plain } }`), neither)
    },
  ],
  [
    'a property of an object written out, written over by a spread that is not read, is what its type says',
    () => {
      // `other` is a `let`, so its spread is not read as written: what `table.x` is after it is what its type says, v.
      const g = graphsIn(`
type Shape = { arms: { u: 'single'; v: 'single' }; states: { a: {} } }
let other: { x: 'v' } = { x: 'v' }
other = { x: 'v' }
const table = { x: 'u' as const, ...other }
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }), v: single({ after: 5, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { arm(table.x) } },
  states: { a: {} },
})`)[0]!
      strictEqual(g.complete, true)
      deepStrictEqual(dead(messages(g)), ['nothing arms u'])
    },
  ],
  [
    'a function declared and given another value since is not read where it is called: its type alone is',
    () => {
      // What `pick`'s body returns is not what the function now there returns, and its type (`any`) says nothing.
      const g = graphsIn(`
type Shape = { arms: { u: 'single'; v: 'single' }; states: { a: {} } }
function pick(): any { return 'u' }
pick = () => 'v'
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }), v: single({ after: 5, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { arm(pick()) } },
  states: { a: {} },
})`)[0]!
      strictEqual(g.complete, false)
      deepStrictEqual(dead(messages(g)), [])
    },
  ],
  [
    'a returned let is read by the type it was declared with, whatever a closure assigns it',
    async () => {
      const closureLet = await readLetGraph(
        `let next: { at: 'a' } | { at: 'b' } = { at: 'a' }; const flip = () => { next = { at: 'b' } }; flip(); return next`,
      )
      deepStrictEqual(closureLet.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(closureLet)), ['c is never entered'])

      const narrowClosure = await readLetGraph(
        `let next: Data = { data: { n: 0 } }; const flip = () => { next = toB }; flip(); return next`,
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(narrowClosure.moves, [])
      deepStrictEqual(dead(messages(narrowClosure)), ['b is never entered', 'c is never entered'])

      const unusedMember = await readLetGraph(`let next: { at: 'a' } | { at: 'b' } = { at: 'a' }; return next`)
      // Read by the type it was declared with, not the one it is narrowed to.
      deepStrictEqual(unusedMember.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(unusedMember)), ['c is never entered'])
    },
  ],
  [
    'a let, outer or local and however it is assigned (destructuring, for-of, an inner helper), is read by the type it was declared with',
    async () => {
      const outerLet = await readLetGraph(
        `shared = { at: 'a' }; mutate(); return shared`,
        `let shared: { at: 'a' } | { at: 'b' } = { at: 'a' }; const mutate = () => { shared = { at: 'b' } }`,
      )
      deepStrictEqual(outerLet.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const unmutatedOuterLet = await readLetGraph(
        `return mode.at === 'a' ? mode : { at: 'a' }`,
        `let mode: { at: 'a' } | { at: 'b' } = { at: 'a' }`,
      )
      // Read by the type it was declared with, not the one it is narrowed to.
      deepStrictEqual(unmutatedOuterLet.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(unmutatedOuterLet)), ['c is never entered'])

      const shorthandDestructure = await readLetGraph(
        `let next: { at: 'a' } | { at: 'b' } = { at: 'a' }; const flip = () => { ({ next } = { next: { at: 'b' } }) }; flip(); return next`,
      )
      deepStrictEqual(shorthandDestructure.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const forOfAssign = await readLetGraph(
        `let next: { at: 'a' } | { at: 'b' } = { at: 'a' }; const items: Array<{ at: 'a' } | { at: 'b' }> = [{ at: 'b' }]; const flip = () => { for (next of items) {} }; flip(); return next`,
      )
      deepStrictEqual(forOfAssign.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const destructuredDecl = await readLetGraph(
        `let [next]: Array<{ at: 'a' } | { at: 'b' }> = [{ at: 'a' }]; const flip = () => { next = { at: 'b' } }; if (next && next.at === 'a') { flip(); return next }`,
      )
      deepStrictEqual(destructuredDecl.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const viaInnerHelper = await readLetGraph(
        `let next: Data = { data: { n: 0 } }; const flip = () => { next = toB }; const getNext = () => next; flip(); return getNext()`,
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(viaInnerHelper.moves, [])
    },
  ],
  [
    'parameters, destructured defaults and the lets of a helper are read by their declared types, not as narrowed',
    async () => {
      const paramDefault = await readLetGraph(
        `return helper()`,
        `function helper(next: Data = toB): Data { return next }`,
      )
      deepStrictEqual(paramDefault.moves, [])
      deepStrictEqual(dead(messages(paramDefault)), ['b is never entered', 'c is never entered'])

      const bindingDefault = await readLetGraph(`let { next = toB }: { next?: Data } = {}; return next`)
      deepStrictEqual(bindingDefault.moves, [])

      const unmutatedParam = await readLetGraph(
        `return pick({ at: 'a' })`,
        `function pick(next: { at: 'a' } | { at: 'b' }) { if (next.at === 'a') return next; return undefined }`,
      )
      // Read by the type it was declared with, not the one it is narrowed to.
      deepStrictEqual(unmutatedParam.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(unmutatedParam)), ['c is never entered'])

      const reassignedParam = await readLetGraph(
        `return flipParam({ at: 'a' })`,
        `function flipParam(next: { at: 'a' } | { at: 'b' }) { const f = () => { next = { at: 'b' } }; if (next.at === 'a') { f(); return next } return undefined }`,
      )
      deepStrictEqual(reassignedParam.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const moduleHelperLet = await readLetGraph(
        `return outerHelper()`,
        `function outerHelper(): Data { let next: Data = { data: { n: 0 } }; const flip = () => { next = toB }; const getNext = () => next; flip(); return getNext() }`,
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(moduleHelperLet.moves, [])
    },
  ],
  [
    'a returned property written by a closure, an alias, a mutator helper or Object.assign is read by its declared type',
    async () => {
      const a2Closure = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { box.next = { at: 'b' } }; if (box.next.at === 'a') { flip(); return box.next }`,
      )
      deepStrictEqual(a2Closure.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(a2Closure)), ['c is never entered'])

      const a3Alias = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const alias = box; if (box.next.at === 'a') { alias.next = { at: 'b' }; return box.next }`,
      )
      deepStrictEqual(a3Alias.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const a3ReverseAlias = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const alias = box; const flip = () => { box.next = { at: 'b' } }; if (alias.next.at === 'a') { flip(); return alias.next }`,
      )
      deepStrictEqual(a3ReverseAlias.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const a4Mutator = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; box.next = { at: 'a' }; mutate(box); return box.next`,
        `const mutate = (b: { next: { at: 'a' } | { at: 'b' } }) => { b.next = { at: 'b' } }`,
      )
      deepStrictEqual(a4Mutator.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const a5Assign = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; if (box.next.at === 'a') { Object.assign(box, { next: { at: 'b' } }); return box.next }`,
      )
      deepStrictEqual(a5Assign.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const a6Guard = await readLetGraph(
        `if (shared.next.at === 'a') { reset(shared); return shared.next }`,
        `const shared: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; declare function reset(b: typeof shared): void`,
        { reset: (b: { next: unknown }) => void (b.next = { at: 'b' }) },
      )
      deepStrictEqual(a6Guard.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
    },
  ],
  [
    'a property written through a sub-object, a method, destructuring, for-of or reassigned root is read by its declared type',
    async () => {
      const subObjectAlias = await readLetGraph(
        `const box: { inner: { next: { at: 'a' } | { at: 'b' } } } = { inner: { next: { at: 'a' } } }; const inner = box.inner; if (box.inner.next.at === 'a') { inner.next = { at: 'b' }; return box.inner.next }`,
      )
      deepStrictEqual(subObjectAlias.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const subObjectMutator = await readLetGraph(
        `const box: { inner: { next: { at: 'a' } | { at: 'b' } } } = { inner: { next: { at: 'a' } } }; if (box.inner.next.at === 'a') { mutate(box.inner); return box.inner.next }`,
        `declare function mutate(x: { next: { at: 'a' } | { at: 'b' } }): void`,
        { mutate: (x: { next: unknown }) => void (x.next = { at: 'b' }) },
      )
      deepStrictEqual(subObjectMutator.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const methodMutate = await readLetGraph(
        `const arr: Array<{ at: 'a' } | { at: 'b' }> = [{ at: 'a' }]; if (arr[0]!.at === 'a') { arr.splice(0, 1, { at: 'b' }); return arr[0]! }`,
      )
      deepStrictEqual(methodMutate.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const destructuredProp = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { ({ next: box.next } = { next: { at: 'b' } }) }; if (box.next.at === 'a') { flip(); return box.next }`,
      )
      deepStrictEqual(destructuredProp.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const forOfProp = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const items: Array<{ at: 'a' } | { at: 'b' }> = [{ at: 'b' }]; const flip = () => { for (box.next of items) {} }; if (box.next.at === 'a') { flip(); return box.next }`,
      )
      deepStrictEqual(forOfProp.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const rootReassigned = await readLetGraph(
        `let box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { box = { next: { at: 'b' } } }; if (box.next.at === 'a') { flip(); return box.next }`,
      )
      deepStrictEqual(rootReassigned.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
    },
  ],
  [
    'a property of a const object nothing writes is read as written, and a typed one by its declared type',
    async () => {
      const unmutatedProp = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; return box.next.at === 'a' ? box.next : { at: 'a' }`,
      )
      deepStrictEqual(unmutatedProp.moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])
      deepStrictEqual(dead(messages(unmutatedProp)), ['b is never entered', 'c is never entered'])

      const nestedUnmutated = await readLetGraph(
        `const box: { inner: { next: { at: 'a' } | { at: 'b' } } } = { inner: { next: flag ? { at: 'a' } : { at: 'b' } } }; if (box.inner.next.at === 'a') return box.inner.next`,
        `declare const flag: boolean`,
        { flag: true },
        { flag: false },
      )
      // Read by the type it was declared with, not the one it is narrowed to.
      deepStrictEqual(nestedUnmutated.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(nestedUnmutated)), ['c is never entered'])

      const narrowProp = await readLetGraph(
        `const box: { next: Data } = { next: { data: { n: 0 } } }; const flip = () => { box.next = toB }; flip(); return box.next`,
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(narrowProp.moves, [])
      deepStrictEqual(dead(messages(narrowProp)), ['b is never entered', 'c is never entered'])

      const nestedProp = await readLetGraph(
        `const box: { inner: { next: { at: 'a' } | { at: 'b' } } } = { inner: { next: { at: 'a' } } }; const flip = () => { box.inner['next'] = { at: 'b' } }; if (box.inner.next.at === 'a') { flip(); return box.inner.next }`,
      )
      deepStrictEqual(nestedProp.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
    },
  ],
  [
    'a property of a nullable or discriminated union is read by the type each member declares for it',
    async () => {
      const nullable = await readLetGraph(
        `let box: { next: { at: 'a' } | { at: 'b' } } | undefined = { next: { at: 'a' } }; const flip = () => { box = other }; if (box && box.next.at === 'a') { flip(); return box.next }`,
        `declare const other: { next: { at: 'a' } | { at: 'b' } } | undefined`,
        { other: { next: { at: 'b' } } },
      )
      deepStrictEqual(nullable.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(nullable)), ['c is never entered'])

      const discUnion = await readLetGraph(
        `let box: { kind: 'x'; next: { at: 'a' } } | { kind: 'y'; next: { at: 'b' } } | { kind: 'z'; other: number } = { kind: 'x', next: { at: 'a' } }; const flip = () => { box = other }; if (box.kind === 'x') { flip(); return box.next }`,
        `declare const other: { kind: 'x'; next: { at: 'a' } } | { kind: 'y'; next: { at: 'b' } } | { kind: 'z'; other: number }`,
        { other: { kind: 'y', next: { at: 'b' } } },
        { other: { kind: 'z', other: 1 } },
      )
      deepStrictEqual(discUnion.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(discUnion)), ['c is never entered'])
    },
  ],
  [
    'a property read through an index signature, a dynamic key or an unknown root is read by its declared type',
    async () => {
      const indexed = await readLetGraph(
        `const box: Record<string, { at: 'a' } | { at: 'b' }> = { next: { at: 'a' } }; const flip = () => { box[dynKey] = { at: 'b' } }; if (box.next!.at === 'a') { flip(); return box.next! }`,
        `declare const dynKey: string`,
        { dynKey: 'next' },
      )
      deepStrictEqual(indexed.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(indexed)), ['c is never entered'])

      const intermediateDyn = await readLetGraph(
        `const box: Record<string, { next: { at: 'a' } | { at: 'b' } }> = { slot: { next: { at: 'a' } } }; const flip = () => { box[dynKey]!.next = { at: 'b' } }; if (box.slot!.next.at === 'a') { flip(); return box.slot!.next }`,
        `declare const dynKey: string`,
        { dynKey: 'slot' },
      )
      deepStrictEqual(intermediateDyn.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(intermediateDyn)), ['c is never entered'])

      const dynamicReturned = await readLetGraph(
        `const box: Record<string, { at: 'a' } | { at: 'b' }> = { next: { at: 'a' } }; const k: string = 'next'; if (box[k]!.at === 'a') { mutate(box); return box[k]! }`,
        `declare function mutate(x: Record<string, { at: 'a' } | { at: 'b' }>): void`,
        { mutate: (x: Record<string, unknown>) => void (x['next'] = { at: 'b' }) },
      )
      deepStrictEqual(dynamicReturned.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(dynamicReturned)), ['c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(dynamicReturned.complete, true)

      const unknownFallback = await readLetGraph(
        `let box: unknown = { next: { at: 'a' } }; const flip = () => { box = other }; if (isBox(box)) { flip(); return box.next }`,
        `declare const other: unknown\nfunction isBox(x: unknown): x is { next: { at: 'a' } } { return Boolean(x) }`,
        { other: { next: { at: 'b' } } },
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(unknownFallback)), ['b is never entered', 'c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      deepStrictEqual(unknownFallback.complete, true)
    },
  ],
  [
    'a property of an imported object, written in another module, is read by its declared type',
    () => {
      const beside = {
        'mod.ts': `export const importedBox: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }
export const thirdPartyBox: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }`,
        'writer.ts': `import { thirdPartyBox } from './mod.ts'
export const writeFromThirdModule = () => { thirdPartyBox.next = { at: 'b' } }`,
      }
      const run = (body: string): StateGraph =>
        graphsIn(
          `import { importedBox, thirdPartyBox } from './mod.ts'
import { writeFromThirdModule } from './writer.ts'
type Shape = { states: { a: {}; b: {}; c: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => { void importedBox; void thirdPartyBox; void writeFromThirdModule; ${body} } },
  states: { a: {}, b: {}, c: {} },
})`,
          beside,
        )[0]!

      const importedMut = run(
        `const flip = () => { importedBox.next = { at: 'b' } }; if (importedBox.next.at === 'a') { flip(); return importedBox.next }`,
      )
      deepStrictEqual(importedMut.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(importedMut)), ['c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(importedMut.complete, true)

      const thirdModuleMut = run(
        `if (thirdPartyBox.next.at === 'a') { writeFromThirdModule(); return thirdPartyBox.next }`,
      )
      deepStrictEqual(thirdModuleMut.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(thirdModuleMut)), ['c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(thirdModuleMut.complete, true)
    },
  ],
  [
    'a property of a namespace import or an ambient object is read by its declared type',
    () => {
      const beside = {
        'mod.ts': `export const modMutated: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }
export const flipMod = () => { modMutated.next = { at: 'b' } }
export const callerMutated: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }`,
      }
      const run = (body: string): StateGraph =>
        graphsIn(
          `import * as ns from './mod.ts'
declare const ambientBox: { next: { at: 'a' } | { at: 'b' } }
declare function touch(): void
type Shape = { states: { a: {}; b: {}; c: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => { void ns; void ambientBox; void touch; ${body} } },
  states: { a: {}, b: {}, c: {} },
})`,
          beside,
        )[0]!

      const nsModMut = run(`if (ns.modMutated.next.at === 'a') { ns.flipMod(); return ns.modMutated.next }`)
      deepStrictEqual(nsModMut.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(nsModMut)), ['c is never entered'])

      const nsCallerMut = run(
        `const flip = () => { ns.callerMutated.next = { at: 'b' } }; if (ns.callerMutated.next.at === 'a') { flip(); return ns.callerMutated.next }`,
      )
      deepStrictEqual(nsCallerMut.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(nsCallerMut)), ['c is never entered'])

      const ambient = run(`if (ambientBox.next.at === 'a') { touch(); return ambientBox.next }`)
      deepStrictEqual(ambient.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(ambient)), ['c is never entered'])
    },
  ],
  [
    'a property written by shorthand destructuring, for-of, a non-null assertion or a numeric or const key is read by its declared type',
    async () => {
      const shorthand = await readLetGraph(
        `let box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { ({ box } = src) }; if (box.next.at === 'a') { flip(); return box.next }`,
        `declare const src: { box: { next: { at: 'a' } | { at: 'b' } } }`,
        { src: { box: { next: { at: 'b' } } } },
      )
      deepStrictEqual(shorthand.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const shorthandForOf = await readLetGraph(
        `let box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { for ({ box } of items) {} }; if (box.next.at === 'a') { flip(); return box.next }`,
        `declare const items: Array<{ box: { next: { at: 'a' } | { at: 'b' } } }>`,
        { items: [{ box: { next: { at: 'b' } } }] },
      )
      deepStrictEqual(shorthandForOf.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const nonNull = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } | undefined = { next: { at: 'a' } }; const flip = () => { box!.next = { at: 'b' } }; if (box!.next.at === 'a') { flip(); return box!.next }`,
      )
      deepStrictEqual(nonNull.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const numericKey = await readLetGraph(
        `const arr: Array<{ at: 'a' } | { at: 'b' }> = [{ at: 'a' }]; const flip = () => { arr[0] = { at: 'b' } }; if (arr[0]!.at === 'a') { flip(); return arr[0]! }`,
      )
      deepStrictEqual(numericKey.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const constKey = await readLetGraph(
        `const KEY = 'next'; const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { box[KEY] = { at: 'b' } }; if (box[KEY].at === 'a') { flip(); return box[KEY] }`,
      )
      deepStrictEqual(constKey.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
    },
  ],
  [
    'a property written by a prefix write, ??= or this is read by its declared type',
    async () => {
      const prefixWrite = await readLetGraph(
        `const box: { inner: { next: { at: 'a' } | { at: 'b' } } } = { inner: { next: { at: 'a' } } }; const flip = () => { box.inner = nextInner }; if (box.inner.next.at === 'a') { flip(); return box.inner.next }`,
        `declare const nextInner: { next: { at: 'a' } | { at: 'b' } }`,
        { nextInner: { next: { at: 'b' } } },
      )
      deepStrictEqual(prefixWrite.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const nullishAssign = await readLetGraph(
        `const box: { next?: Data } = { next: undefined }; const flip = () => { box.next ??= toB }; if (!box.next) { flip(); return box.next }`,
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(nullishAssign.moves, [])

      // `go`'s type is what TypeScript narrows `this.next` to, past the write `flip` makes: the graph reads that type.
      const thisProp = await readNarrowedLetGraph(
        `return holder.go()`,
        `const holder = { next: { at: 'a' } as { at: 'a' } | { at: 'b' }, go() { const flip = () => { this.next = { at: 'b' } }; if (this.next.at === 'a') { flip(); return this.next } return undefined } }`,
      )
      deepStrictEqual(thisProp.moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])

      const typedHolder = await readLetGraph(
        `return holder.go()`,
        `type Holder = { next: { at: 'a' } | { at: 'b' }; go(): { at: 'a' } | { at: 'b' } | undefined }; declare function mutate(h: Holder): void; const holder: Holder = { next: { at: 'a' }, go() { if (this.next.at === 'a') { mutate(this); return this.next } return undefined } }`,
        { mutate: (h: { next: unknown }) => void (h.next = { at: 'b' }) },
      )
      deepStrictEqual(typedHolder.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(typedHolder)), ['c is never entered'])

      const classGuard = await readLetGraph(
        `return inst.go()`,
        `declare function mutate(x: Box): void; class Box { next: { at: 'a' } | { at: 'b' } = { at: 'a' }; isA(): this is { next: { at: 'a' } } { return this.next.at === 'a' }; go() { if (this.isA()) { mutate(this); return this.next } return undefined } }; const inst = new Box()`,
        { mutate: (h: { next: unknown }) => void (h.next = { at: 'b' }) },
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(classGuard.moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(classGuard)), ['b is never entered', 'c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(classGuard.complete, true)

      const classExprGuard = await readLetGraph(
        `return inst.go()`,
        `const Box = class { next: { at: 'a' } | { at: 'b' } = { at: 'a' }; isA(): this is { next: { at: 'a' } } { return this.next.at === 'a' }; go() { if (this.isA()) { mutate(this); return this.next } return undefined } }; declare function mutate(x: InstanceType<typeof Box>): void; const inst = new Box()`,
        { mutate: (h: { next: unknown }) => void (h.next = { at: 'b' }) },
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(classExprGuard.moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(classExprGuard)), ['b is never entered', 'c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(classExprGuard.complete, true)
    },
  ],
  [
    'a mutated leaf, a shared leaf, a saved alias and a __proto__ literal are read by their declared property types',
    async () => {
      const leafMutate = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; if (box.next.at === 'a') { mutate(box.next); return box.next }`,
        `declare function mutate(x: { at: 'a' } | { at: 'b' }): void`,
        { mutate: (x: { at: string }) => void (x.at = 'b') },
      )
      deepStrictEqual(leafMutate.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const leafAssign = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; if (box.next.at === 'a') { Object.assign(box.next, { at: 'b' }); return box.next }`,
      )
      deepStrictEqual(leafAssign.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const sharedLeaf = await readLetGraph(
        `const shared: { at: 'a' } | { at: 'b' } = { at: 'a' }; const box = { next: shared }; if (box.next.at === 'a') { mutate(shared); return box.next }`,
        `declare function mutate(x: { at: 'a' } | { at: 'b' }): void`,
        { mutate: (x: { at: string }) => void (x.at = 'b') },
      )
      deepStrictEqual(sharedLeaf.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const savedLeaf = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const saved = box.next; if (saved.at === 'a') { mutate(saved); return saved }`,
        `declare function mutate(x: { at: 'a' } | { at: 'b' }): void`,
        { mutate: (x: { at: string }) => void (x.at = 'b') },
      )
      deepStrictEqual(savedLeaf.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])

      const protoLiteral = await readLetGraph(
        `const proto = { extra: 1 }; const box: { next: { at: 'a' } | { at: 'b' } } = { __proto__: proto, next: { at: 'a' } }; if (box.next.at === 'a') { touch(); return box.next }`,
        `declare function touch(): void`,
        { touch: () => {} },
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(protoLiteral.moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])
    },
  ],
  [
    'elements by mutable keys and mixed numeric and named properties are read by their declared types, and a narrowed property of a const nothing writes is what it is given',
    async () => {
      const mutableKey = await readLetGraph(
        `let k: 'a' | 'b' = 'a'; const flip = () => { k = 'b' }; const box = { a: { at: 'a' as const }, b: { at: 'b' as const } }; if (k === 'a') { flip(); return box[k] }`,
      )
      deepStrictEqual(mutableKey.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(mutableKey)), ['c is never entered'])

      const mixedIndex = await readLetGraph(
        `let k: 'next' | 0 = 0; const flip = () => { k = 'next' }; const box: { next: { at: 'b' }; [i: number]: { at: 'a' } } = { next: { at: 'b' }, 0: { at: 'a' } }; if (k === 0) { flip(); return box[k] }`,
      )
      deepStrictEqual(mixedIndex.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(mixedIndex)), ['c is never entered'])

      // A property of a `const` given a value written out, which nothing writes, is that value, whatever its type allows.
      const narrowedExcess = await readLetGraph(
        `const box: { next: { at: 'a' } | Data } = { next: toB }; if ('at' in box.next) return box.next`,
      )
      deepStrictEqual(narrowedExcess.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(narrowedExcess)), ['c is never entered'])

      const narrowedFreshExcess = await readLetGraph(
        `const box: { next: { at: 'a' } | Data } = { next: { data: { n: 1 }, at: 'b' as const } as Data }; if ('at' in box.next) return box.next`,
      )
      deepStrictEqual(narrowedFreshExcess.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(narrowedFreshExcess)), ['c is never entered'])
    },
  ],
  [
    'a property of an opaque type or an open union arm is read as unknown, and may go anywhere',
    async () => {
      const unknownProp = await readLetGraph(
        `const box: { next: unknown } = { next: { at: 'a' } }; if (isA(box.next)) { mutate(box); return box.next }`,
        `function isA(x: unknown): x is { at: 'a' } { return Boolean(x) }\ndeclare function mutate(b: { next: unknown }): void`,
        { mutate: (b: { next: unknown }) => void (b.next = { at: 'b' }) },
      )
      deepStrictEqual(unknownProp.complete, false)
      deepStrictEqual(unknownProp.unknown, [{ from: 'anywhere', on: 'GO' }])
      deepStrictEqual(dead(messages(unknownProp)), [])

      const unknownRecord = await readLetGraph(
        `const box: Record<string, unknown> = { next: { at: 'a' } }; if (isA(box.next)) { mutate(box); return box.next }`,
        `function isA(x: unknown): x is { at: 'a' } { return Boolean(x) }\ndeclare function mutate(b: Record<string, unknown>): void`,
        { mutate: (b: Record<string, unknown>) => void (b['next'] = { at: 'b' }) },
      )
      deepStrictEqual(unknownRecord.complete, false)
      deepStrictEqual(unknownRecord.unknown, [{ from: 'anywhere', on: 'GO' }])
      deepStrictEqual(dead(messages(unknownRecord)), [])

      const unionWithObject = await readLetGraph(
        `let box: { next: { at: 'a' } } | object = { next: { at: 'a' } }; const flip = () => { box = other }; if ('next' in box) { flip(); return box.next }`,
        `declare const other: { next: { at: 'a' } } | object`,
        { other: { next: { at: 'b' } } },
        { other: {} },
      )
      // Taken to be what it is declared as, it is read to an end.
      deepStrictEqual(unionWithObject.complete, true)
      deepStrictEqual(unionWithObject.unknown, [])
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(unionWithObject)), ['b is never entered', 'c is never entered'])

      const unionWithEmpty = await readLetGraph(
        `let box: { next: { at: 'a' } } | {} = { next: { at: 'a' } }; const flip = () => { box = other }; if ('next' in box) { flip(); return box.next }`,
        `declare const other: { next: { at: 'a' } } | {}`,
        { other: { next: { at: 'b' } } },
        { other: {} },
      )
      // Taken to be what it is declared as, it is read to an end.
      deepStrictEqual(unionWithEmpty.complete, true)
      deepStrictEqual(unionWithEmpty.unknown, [])
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(unionWithEmpty)), ['b is never entered', 'c is never entered'])
    },
  ],
  [
    'property initializers, reassigned ancestors and answers returned in two branches are read by their declared types',
    async () => {
      const hiddenInit = await readLetGraph(`const box: { next: Data } = { next: toB }; return box.next`)
      deepStrictEqual(hiddenInit.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(hiddenInit)), ['c is never entered'])

      const shorthandInit = await readLetGraph(
        `const next = toB; const box: { next: Data } = { next }; return box.next`,
      )
      deepStrictEqual(shorthandInit.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(shorthandInit)), ['c is never entered'])

      const rootLiteral = await readLetGraph(
        `let box: { next: Data } = { next: { data: { n: 0 } } }; const flip = () => { box = { next: toB } }; flip(); return box.next`,
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(rootLiteral.moves, [])
      deepStrictEqual(dead(messages(rootLiteral)), ['b is never entered', 'c is never entered'])

      const prefixLiteral = await readLetGraph(
        `const box: { inner: { next: Data } } = { inner: { next: { data: { n: 0 } } } }; const flip = () => { box.inner = { next: toB } }; flip(); return box.inner.next`,
      )
      deepStrictEqual(prefixLiteral.moves, [])
      deepStrictEqual(dead(messages(prefixLiteral)), ['b is never entered', 'c is never entered'])

      const dualAnswers = await readHelperGraph(
        `answers: { GET: () => { const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const flip = () => { box.next = { at: 'b' } }; if (box.next.at === 'a') { flip(); return flag ? box.next : answered(1, box.next) } return 0 } }`,
      )
      deepStrictEqual(dualAnswers.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(dualAnswers)), ['c is never entered'])

      const narrowedUnmutated = await readLetGraph(
        `const box: { next: { at: 'a' } | { at: 'b' } } = { next: flag ? { at: 'a' } : { at: 'b' } }; if (box.next.at === 'a') return box.next`,
        `declare const flag: boolean`,
        { flag: true },
        { flag: false },
      )
      // Read by the type it was declared with, not the one it is narrowed to.
      deepStrictEqual(narrowedUnmutated.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(narrowedUnmutated)), ['c is never entered'])
    },
  ],
  [
    'a key holding a dot, and same-named properties in two files, are read by their own declared types',
    async () => {
      const dotKey = await readLetGraph(
        `const box: { 'a.b': Data; a: { b: Data } } = { 'a.b': { data: { n: 0 } }, a: { b: { data: { n: 0 } } } }; const flip = () => { box['a.b'] = { data: { n: 1 } }; box.a.b = toB }; flip(); return flag ? box['a.b'] : box.a.b`,
        `declare const flag: boolean`,
        { flag: true },
        { flag: false },
      )
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dotKey.moves, [])
      deepStrictEqual(dead(messages(dotKey)), ['b is never entered', 'c is never entered'])

      const beside = {
        'h1.ts': `export type Data = { data: { n: number }; at: undefined }
export function f1(): Data { const box: { next: Data } = { next: { data: { n: 0 } } }; const flip = () => { box.next = v }; flip(); return box.next }
const v = { data: { n: 1 } }`,
        'h2.ts': `export type Data = { data: { n: number }; at: undefined }
export function f2(): Data { const box: { next: Data } = { next: { data: { n: 0 } } }; const flip = () => { box.next = v }; flip(); return box.next }
const v = { data: { n: 1 }, at: 'b' as const }`,
      }
      const crossFile = graphsIn(
        `import { f1 } from './h1.ts'
import { f2 } from './h2.ts'
declare const flag: boolean
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => (flag ? f1() : f2()) },
  states: { a: {}, b: {}, c: {} },
})`,
        beside,
      )[0]!
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(crossFile.moves, [])
      deepStrictEqual(dead(messages(crossFile)), ['b is never entered', 'c is never entered'])
    },
  ],
  [
    'a helper written in source is read beside its declared return type, and one typed apart from its code by that type alone',
    async () => {
      for (const call of [
        'fnHelper()',
        'arrowHelper()',
        'recHelper(2)',
        'importedHelper()',
        'overloaded(1)',
        'defaultHelper()',
      ]) {
        const g = await readHelperGraph(`on: { GO: () => ${call} }`)
        deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }], call)
        deepStrictEqual(g.stays, [], call)
        deepStrictEqual(dead(messages(g)), ['c is never entered'], call)
      }
      // A helper given its type apart from its code, or called where it is written, is what that type says: one that
      // returns a value with an `at` its type says it does not have moves where the graph does not say, which only a
      // program that lies does (`readHelperGraph`).
      for (const call of ['typedArrow()', 'assertedArrow()', '(((): Data => going)())']) {
        const g = await readHelperGraph(`on: { GO: () => ${call} }`)
        deepStrictEqual(g.moves, [], call)
        deepStrictEqual(g.stays, ['GO'], call)
        deepStrictEqual(dead(messages(g)), ['b is never entered', 'c is never entered'], call)
      }
    },
  ],
  [
    'a method of an object is read by its declared return type, whatever at it returns that its type says it does not have',
    async () => {
      // A method of an object is called on it, and what it returns is what its type says: one that returns a value with an
      // `at` its type says it does not have moves where the graph does not say, which only a program that lies does.
      for (const call of ['helpers.method()', 'helpers.prop()', 'helpers.arrowHelper()']) {
        const g = await readHelperGraph(`on: { GO: () => ${call} }`)
        deepStrictEqual(g.moves, [], call)
        deepStrictEqual(g.stays, ['GO'], call)
        deepStrictEqual(dead(messages(g)), ['b is never entered', 'c is never entered'], call)
      }
    },
  ],
  [
    'an answer moves only as answered(...), read through helpers and in both branches',
    async () => {
      const ansMove = await readHelperGraph(`answers: { GET: () => answerMove() }`)
      deepStrictEqual(ansMove.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['b'] }])

      const ansPlain = await readHelperGraph(`answers: { GET: () => answerPlain() }`)
      deepStrictEqual(ansPlain.moves, [])
      deepStrictEqual(dead(messages(ansPlain)), ['b is never entered', 'c is never entered'])

      const dualHelper = await readHelperGraph(`answers: { GET: () => (flag ? fnHelper() : answered(1, fnHelper())) }`)
      deepStrictEqual(dualHelper.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['b'] }])

      const dualLocalLet = await readHelperGraph(
        `answers: { GET: () => { let next: { at: 'a' } | { at: 'b' } = { at: 'a' }; const flip = () => { next = { at: 'b' } }; flip(); if (flag) return next; return answered(1, next) } }`,
      )
      deepStrictEqual(dualLocalLet.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['a', 'b'] }])

      const dualOuterLet = await readHelperGraph(
        `answers: { GET: () => { shared = { at: 'a' }; mutateShared(); if (flag) return shared; return answered(1, shared) } }`,
      )
      deepStrictEqual(dualOuterLet.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['a', 'b'] }])
    },
  ],
  [
    'a generic helper is read by its return type for the call, beside its code',
    async () => {
      const exposed = await readHelperGraph(`on: { GO: () => genericGo('b') }`)
      deepStrictEqual(exposed.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(exposed)), ['c is never entered'])

      const exposedAnswer = await readHelperGraph(`answers: { GET: () => genericReply('b') }`)
      deepStrictEqual(exposedAnswer.moves, [{ from: 'anywhere', on: 'GET (answering)', to: ['b'] }])
      deepStrictEqual(dead(messages(exposedAnswer)), ['c is never entered'])

      const hiddenLiteral = await readHelperGraph(`on: { GO: () => genericHiddenLiteral(1) }`)
      deepStrictEqual(hiddenLiteral.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(hiddenLiteral)), ['c is never entered'])

      const intersectionReturn = await readHelperGraph(`on: { GO: () => genericIntersectionUnion('b') }`)
      deepStrictEqual(intersectionReturn.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(intersectionReturn)), ['c is never entered'])

      const hiddenParam = await readHelperGraph(`on: { GO: () => genericHiddenParam('b') }`)
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(hiddenParam.moves, [])
      deepStrictEqual(dead(messages(hiddenParam)), ['b is never entered', 'c is never entered'])

      const dualOverload = await readHelperGraph(
        `on: { GO: () => (flag ? genericDual('a', false) : genericDual('b', true)) }`,
      )
      deepStrictEqual(dead(messages(dualOverload)), ['b is never entered', 'c is never entered'])

      const factoryParam = graphsIn(`
type Shape = { states: { a: {}; b: {}; c: {} } }
const genericGo = <T extends 'a' | 'b' | 'c'>(at: T) => ({ at })
export function make<U extends 'a' | 'b' | 'c'>(target: U) {
  return state<Shape, { type: 'GO' }>()({
    initial: 'a',
    on: { GO: () => genericGo(target) },
    states: { a: {}, b: {}, c: {} },
  })
}`)[0]!
      deepStrictEqual(dead(messages(factoryParam)), [])
    },
  ],
  [
    'a generic helper whose return type for the call names other than the at its value carries is read by that type',
    async () => {
      for (const call of [
        `genericOverloadHide('c')`,
        `genericTypedHide('c')`,
        `genericAssertedHide('c')`,
        `genericTwoParamHide('a', 'c', flag)`,
      ]) {
        // What its type says for the call, which names other than the `at` its value carries: the move is not named.
        const g = await readHelperGraph(`on: { GO: () => ${call} }`)
        deepStrictEqual(dead(messages(g)), ['b is never entered', 'c is never entered'], call)
      }
      for (const call of [
        `genericConditionalCollapse('c', 'a')`,
        `genericConditionalDirect('c', 'a')`,
        `genericDisjointIntersection('c', 'a')`,
        `genericSingleBranchConditional('c', 'a')`,
      ]) {
        // What its type comes to for the call names `a` alone; the `c` its value carries is not named.
        const g = await readHelperGraph(`on: { GO: () => ${call} }`)
        deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }], call)
        deepStrictEqual(dead(messages(g)), ['b is never entered', 'c is never entered'], call)
      }
      const narrowed = await readHelperGraph(`on: { GO: () => genericIntersectionNarrow(narrowAt, 'b' as 'b' | 'c') }`)
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(narrowed.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(narrowed)), ['c is never entered'])
    },
  ],
  [
    'every move the kernel makes through closure lets, helpers and written properties is named by a complete graph',
    () => {
      const events = [
        { type: 'LET' },
        { type: 'HELPER' },
        { type: 'PROP_CLOSURE' },
        { type: 'PROP_ALIAS' },
        { type: 'PROP_MUTATOR' },
        { type: 'PROP_ASSIGN' },
        { type: 'PROP_GUARD' },
      ] as const
      const observed = runKernelMoves(soundnessLive, events)
      deepStrictEqual(
        observed,
        events.map(({ type }) => ({ on: type, to: 'b' })),
      )
      const file = join(root, 'checks', 'graph', 'graphs', 'soundness.mts')
      const g = analyseGraphs([file], { tsconfig }).get(file)![0]!
      for (const { on, to } of observed) {
        ok(g.moves.some((m) => m.on === on && m.to.includes(to)))
        ok(!messages(g).some((msg) => msg.includes(`${to} is never entered`)))
      }
      // A box another name is given, or a helper or `Object.assign` is given, is written with what its type says: each
      // is read by the type it was declared with, which names all the kernel did, and the graph is complete.
      strictEqual(g.complete, true)
    },
  ],
  [
    'properties of literals are read as written, and of calls and new by their declared types, which may say there is no at where there is one',
    async () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
const toB = { data: { n: 1 }, at: 'b' as const }
function getBox(): { next: Data } { return { next: toB } }
declare const port: { getBox(): { next: Data }; getBoxUnknown(): { val: unknown } }
declare class ExtBox { next: Data }
export const lit = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => ({ next: toB } as { next: Data }).next }, states: { a: {}, b: {}, c: {} },
})
export const helper = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => getBox().next }, states: { a: {}, b: {}, c: {} },
})
export const calls = state<Shape, { type: 'SYNC' } | { type: 'NEW' }, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'a',
  on: { SYNC: () => port.getBox().next, NEW: () => new ExtBox().next },
  answers: { GET: () => port.getBoxUnknown().val },
  states: { a: {}, b: {}, c: {} },
})`
      const [lit, helper, calls] = graphsIn(source)
      strictEqual(lit!.complete, true)
      deepStrictEqual(lit!.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(dead(messages(lit!)), ['c is never entered'])
      // What a helper returns is what its type says, which has no `at` where its value carries one: the graph does not
      // name the move the kernel makes.
      strictEqual(helper!.complete, true)
      deepStrictEqual(helper!.moves, [])
      const ran = await ranUnder(source, { name: 'helper', index: 1 })
      deepStrictEqual([ran.went, ran.undeclared], ['b', ['a GO b']])
      strictEqual(calls!.complete, false)
      // Read by declared types.
      deepStrictEqual(calls!.unknown, [{ from: 'anywhere', on: 'GET (answering)' }])
      const strictCalls = strictGraphsIn(source)[2]!
      deepStrictEqual(strictCalls.unknown, [
        { from: 'anywhere', on: 'SYNC' },
        { from: 'anywhere', on: 'NEW' },
        { from: 'anywhere', on: 'GET (answering)' },
      ])
      const msgs = messages(strictCalls)
      for (const read of ['port.getBox()', 'new ExtBox()', 'port.getBoxUnknown()'])
        ok(
          msgs.some((m) => m.includes(read) && m.includes('is read off a type declared without a value')),
          read,
        )
    },
  ],
  [
    'a value typed unknown, object, {} or a record is unread, since each may hold any at',
    () => {
      const [unk, obj, emp, recUnk, recLit, recNum] = graphsIn(`
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
function isA(x: unknown): x is { at: 'a' } { return Boolean(x) }
declare function mutate(x: unknown): void
export const unk = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const x: unknown = { at: 'a' }; if (isA(x)) { mutate(x); return x } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const obj = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const x: object = { at: 'a' }; if (isA(x)) { mutate(x); return x } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const emp = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const x: {} = { at: 'a' }; if (isA(x)) { mutate(x); return x } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const recUnk = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const box: { next: Record<string, unknown> } = { next: { at: 'a' } }; if (isA(box.next)) { mutate(box); return box.next } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const recLit = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const box: { next: Record<string, 'a' | 'b'> } = { next: { at: 'a' } }; if (box.next.at === 'a') { mutate(box); return box.next } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const recNum = state<Shape, never, { GET: { args: {}; answer: Record<string, number> } }>()({
  data: { n: 0 }, initial: 'a',
  answers: { GET: () => { const box: { next: Record<string, number> } = { next: { n: 1 } }; mutate(box); return box.next } },
  states: { a: {}, b: {}, c: {} },
})`)
      // A value of no type known (`unknown`, a record of anything) may hold any `at`, and so may one whose type says
      // nothing of it (`object`, `{}`), as these do, and one that takes `at` only by an index signature (a record of a
      // or b), which a value of a type that leaves `at` out may carry with any name.
      for (const g of [unk!, recUnk!, obj!, emp!, recLit!]) {
        strictEqual(g.complete, false, g.title)
        deepStrictEqual(g.unknown, [{ from: 'anywhere', on: 'GO' }], g.title)
        deepStrictEqual(dead(messages(g)), [], g.title)
      }
      // `mutate` writes into what it is given what its type says.
      strictEqual(recNum!.complete, true)
      deepStrictEqual(recNum!.unknown, [])
    },
  ],
  [
    'a const alias is read by its declared type, and strictly a call declared without a value is not relied on',
    () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
declare const port: { bump(): Data }
export const alias = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const x: { at: 'a' } | { at: 'b' } = { at: 'a' }; if (x.at === 'a') { const y = x; const z = y; Object.assign(x, { at: 'b' }); return z } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const callAlias = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const x = port.bump(); const y = x; return y } },
  states: { a: {}, b: {}, c: {} },
})`
      const [alias, callAlias] = graphsIn(source)
      deepStrictEqual(alias!.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(alias!)), ['c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(alias!.complete, true)
      strictEqual(callAlias!.complete, true)
      const strictCall = strictGraphsIn(source)[1]!
      deepStrictEqual(strictCall.unknown, [{ from: 'anywhere', on: 'GO' }])
      ok(
        messages(strictCall).some(
          (m) => m.includes('port.bump') && m.includes('is read off a type declared without a value'),
        ),
      )
    },
  ],
  [
    'destructured consts and for-of consts are read by their declared types, and strictly one taken apart from a declared-only value is not relied on',
    () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
const toB = { data: { n: 1 }, at: 'b' as const }
declare const emptyBox: { next?: Data }
declare const port: { getBox(): { next: Data } }
declare const items: Array<{ at: 'a' } | { at: 'b' }>
export const litDestr = state<Shape, { type: 'OBJ' } | { type: 'ARR' } | { type: 'DEF' }>()({
  data: { n: 0 }, initial: 'a',
  on: {
    OBJ: () => { const { next } = { next: toB } as { next: Data }; return next },
    ARR: () => { const [x] = [toB] as [Data]; return x },
    DEF: () => { const { next = toB } = emptyBox; return next },
  },
  states: { a: {}, b: {}, c: {} },
})
export const escapedDestr = state<Shape, { type: 'MUT' } | { type: 'LOOP' }>()({
  data: { n: 0 }, initial: 'a',
  on: {
    MUT: () => { const box: { next: { at: 'a' } | { at: 'b' } } = { next: { at: 'a' } }; const { next } = box; if (next.at === 'a') { Object.assign(next, { at: 'b' }); return next } return undefined },
    LOOP: () => { for (const x of items) { if (x.at === 'a') { Object.assign(x, { at: 'b' }); return x } } return undefined },
  },
  states: { a: {}, b: {}, c: {} },
})
export const callDestr = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { const { next } = port.getBox(); return next } },
  states: { a: {}, b: {}, c: {} },
})`
      const [litDestr, escapedDestr, callDestr] = graphsIn(source)
      // Read as its declared type says, it goes nowhere its type does not name: a default's own type is part of it.
      deepStrictEqual(litDestr!.moves, [{ from: 'anywhere', on: 'DEF', to: ['b'] }])
      deepStrictEqual(escapedDestr!.moves, [
        { from: 'anywhere', on: 'MUT', to: ['a', 'b'] },
        { from: 'anywhere', on: 'LOOP', to: ['a', 'b'] },
      ])
      // What else holds the object writes into it what its type says, and it is read by that type.
      deepStrictEqual(dead(messages(escapedDestr!)), ['c is never entered'])
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(escapedDestr!.complete, true)
      strictEqual(callDestr!.complete, true)
      // Strictly, what is taken apart from a value read off a type declared without a value is not relied on either.
      const strictCall = strictGraphsIn(source)[2]!
      deepStrictEqual(strictCall.unknown, [{ from: 'anywhere', on: 'GO' }])
      ok(
        messages(strictCall).some(
          (m) => m.includes('port.getBox') && m.includes('is read off a type declared without a value'),
        ),
      )
    },
  ],
  [
    'Object.assign writing a let or a parameter within its type is read by that type',
    () => {
      const [localLet, outerLet, paramMut] = graphsIn(`
type AB = { at: 'a' } | { at: 'b' }
type Shape = { states: { a: {}; b: {}; c: {} } }
let shared: AB = { at: 'a' }
const mutateShared = () => { Object.assign(shared, { at: 'b' }) }
function pick(next: AB) { if (next.at === 'a') { Object.assign(next, { at: 'b' }); return next } return undefined }
export const localLet = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => { let x: AB = { at: 'a' }; if (x.at === 'a') { Object.assign(x, { at: 'b' }); return x } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const outerLet = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => { if (shared.at === 'a') { mutateShared(); return shared } return undefined } },
  states: { a: {}, b: {}, c: {} },
})
export const paramMut = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => pick({ at: 'a' }) },
  states: { a: {}, b: {}, c: {} },
})`)
      // `Object.assign` writes what the type of what it is given says, a or b, and each is read by that type.
      for (const g of [localLet!, outerLet!, paramMut!]) {
        deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'GO', to: ['a', 'b'] }], g.title)
        deepStrictEqual(dead(messages(g)), ['c is never entered'], g.title)
        strictEqual(g.complete, true, g.title)
      }
    },
  ],
  [
    'a method and a property given another function are read by their declared types, and the kernel goes to the at one says it does not have',
    async () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
const toB = { data: { n: 1 }, at: 'b' as const }
class Base { bump(): Data { return { data: { n: 1 } } } }
class Concrete { bump(): Data { return toB } }
const helpers = { fn: (): Data => ({ data: { n: 1 } }) }
helpers.fn = () => toB
export const overridden = (port: Base) => state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => port.bump() }, states: { a: {}, b: {}, c: {} },
})
export const concrete = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => new Concrete().bump() }, states: { a: {}, b: {}, c: {} },
})
export const mutatedProp = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => helpers.fn() }, states: { a: {}, b: {}, c: {} },
})`
      const [overridden, concrete, mutatedProp] = graphsIn(source)
      // A method, and a property given another function, is what its type says: data changed, and no move. Where the
      // function that runs returns a value with an `at` its type says it does not have, as `Concrete` and the one `helpers.fn` is
      // given do, the kernel goes where the graph does not say.
      for (const g of [overridden!, concrete!, mutatedProp!]) {
        strictEqual(g.complete, true, g.title)
        deepStrictEqual(g.moves, [], g.title)
      }
      const ran = await ranUnder(source, { name: 'concrete', index: 1 })
      deepStrictEqual([ran.went, ran.undeclared], ['b', ['a GO b']])
      // Strictly, too: a parameter's type is checked at each call, and a class or a const written here is checked
      // against what it is given.
      for (const g of strictGraphsIn(source)) {
        strictEqual(g.complete, true, g.title)
        ok(!messages(g).some((m) => m.includes('declared without a value')), messages(g).join('; '))
      }
    },
  ],
  [
    'a box whose next is a Data is read as no move, wherever its value is given',
    () => {
      const [ambientProp, outerLetBox, outerWrite] = graphsIn(`
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
const toB = { data: { n: 1 }, at: 'b' as const }
declare const ambientBox: { next: Data }
let outerBox: { next: Data } = { next: toB }
const sharedBox: { next: Data } = { next: { data: { n: 0 } } }
export const ambientProp = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => ambientBox.next }, states: { a: {}, b: {}, c: {} },
})
export const outerLetBox = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a', on: { GO: () => outerBox.next }, states: { a: {}, b: {}, c: {} },
})
export const outerWrite = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { sharedBox.next = toB; return sharedBox.next } },
  states: { a: {}, b: {}, c: {} },
})`)
      // Each box's `next` is a `Data`, which has no `at`: read so, none moves. One given a value that carries an
      // `at` its type says it does not have (`toB`) moves where the graph does not say.
      for (const g of [ambientProp!, outerLetBox!, outerWrite!]) {
        strictEqual(g.complete, true, g.title)
        deepStrictEqual(g.moves, [], g.title)
        deepStrictEqual(dead(messages(g)), ['b is never entered', 'c is never entered'], g.title)
      }
    },
  ],
  [
    'an any-typed property says one fix, and an answer of a conditional or intersection type that may be answered(...) is unread',
    () => {
      const source = `
type Shape = { states: { a: {}; b: {} } }
declare function mutate(x: unknown): void
declare function getCond<T>(): T extends string ? object : unknown
declare function getInter<T>(): T & Record<string, unknown>
declare function getSafeCond<T>(): T extends string ? number : string
export const escapedAny = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => { const box: { next: any } = { next: { at: 'a' } }; mutate(box); return box.next } },
  states: { a: {}, b: {} },
})
export const condAns = <T>() => state<Shape, never, { GET: { args: {}; answer: T extends string ? object : unknown } }>()({
  initial: 'a', answers: { GET: () => getCond<T>() }, states: { a: {}, b: {} },
})
export const interAns = <T>() => state<Shape, never, { GET: { args: {}; answer: T & Record<string, unknown> } }>()({
  initial: 'a', answers: { GET: () => getInter<T>() }, states: { a: {}, b: {} },
})
export const safeCondAns = <T>() => state<Shape, never, { GET: { args: {}; answer: T extends string ? number : string } }>()({
  initial: 'a', answers: { GET: () => getSafeCond<T>() }, states: { a: {}, b: {} },
})`
      const [escapedAny, condAns, interAns, safeCondAns] = graphsIn(source)
      // Read by declared types.
      deepStrictEqual(messages(escapedAny!), [
        'could not statically read moves of GO: box.next is any; give it a type that names the state names it moves to',
        'b may be entered by GO, which could not be read',
      ])
      strictEqual(condAns!.complete, false)
      strictEqual(interAns!.complete, false)
      strictEqual(safeCondAns!.complete, true)
      const [, strictCond, strictInter] = strictGraphsIn(source)
      deepStrictEqual(strictCond!.unknown, [{ from: 'anywhere', on: 'GET (answering)' }])
      deepStrictEqual(strictInter!.unknown, [{ from: 'anywhere', on: 'GET (answering)' }])
    },
  ],
  [
    'a method called through this in an implicitly returning function is read by its declared return type',
    () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
declare const key: 'x' | 'y'
declare const flag: boolean
const items = {
  x: { pick(): Data { return { data: { n: 1 }, at: 'b' as const } as Data } },
  y: { pick(): Data { return { data: { n: 2 }, at: 'c' as const } as Data } },
}
const runner = {
  items,
  run: function (k: 'x' | 'y', go: boolean): Data | undefined {
    if (go) return this.items[k].pick()
  },
}
export const s = state<Shape, { type: 'GO' }>()({
  data: { n: 0 },
  initial: 'a',
  on: { GO: () => runner.run(key, flag) },
  states: { a: {}, b: {}, c: {} },
})`
      const g = graphsIn(source)[0]!
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(g.complete, true)
      deepStrictEqual(g.moves, [])
      const strictG = strictGraphsIn(source)[0]!
      strictEqual(strictG.complete, true)
      deepStrictEqual(strictG.unknown, [])
      // Nothing it is read off is declared without a value.
      ok(!messages(strictG).some((m) => m.includes('is read off a type declared without a value')))
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(strictG)), ['b is never entered', 'c is never entered'])
    },
  ],
  [
    'a spread source written, handed on, aliased, copied and written, or written in another file is not read as written',
    () => {
      const beside = {
        'mod.ts': `
export const crossMut = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const nsMut = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const nsEscaped = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
`,
        'writer.ts': `
import { crossMut } from './mod.ts'
import * as ns from './mod.ts'
declare function touch(x: unknown): void
Object.assign(crossMut, { GO: () => ({ at: 'b' }) })
ns.nsMut.GO = () => ({ at: 'b' })
touch(ns)
`,
      }
      const graphs = graphsIn(
        `
import { crossMut, nsMut, nsEscaped } from './mod.ts'
import './writer.ts'
type Shape = { states: { a: {}; b: {} } }
declare function mutate(x: unknown): void
declare const dyn: { GO?: () => { at?: 'a' | 'b' } }

const directMut = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
directMut.GO = () => ({ at: 'b' })

const assignMut = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
Object.assign(assignMut, { GO: () => ({ at: 'b' }) })

const callEscape = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
mutate(callEscape)

const aliasBase = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
const aliasRef = aliasBase
aliasRef.GO = () => ({ at: 'b' })

const nestedBase = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
const nestedCopy = { ...nestedBase }
nestedCopy.on.GO = () => ({ at: 'b' })

let mutableLet = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
mutableLet = { GO: () => ({ at: 'b' }) }

const widened = {} as { GO: () => { at?: 'a' | 'b' } }

export const gDirect = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...directMut } }, b: {} } })
export const gAssign = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...assignMut } }, b: {} } })
export const gEscape = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...callEscape } }, b: {} } })
export const gAlias = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...aliasBase } }, b: {} } })
export const gNested = state<Shape, { type: 'GO' }>()({ initial: 'a', ...nestedBase, states: { a: {}, b: {} } })
export const gLet = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...mutableLet } }, b: {} } })
export const gWidened = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...widened } }, b: {} } })
export const gCross = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...crossMut } }, b: {} } })
export const gNsMut = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...nsMut } }, b: {} } })
export const gNsEsc = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...nsEscaped } }, b: {} } })
export const gBeforeUnread = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { GO: () => {}, ...dyn } }, b: {} },
})`,
        beside,
      )
      strictEqual(graphs.length, 11)
      for (const g of graphs) {
        strictEqual(g.complete, false, messages(g).join('; '))
        deepStrictEqual(dead(messages(g)), [], messages(g).join('; '))
      }
      const beforeUnread = graphs[10]!
      deepStrictEqual(beforeUnread.stays, [])
      deepStrictEqual(beforeUnread.unknown, [{ from: 'a', on: 'GO' }])
    },
  ],
  [
    'a spread source leaked, wrapped, frozen only shallowly or exported unfrozen is not read as written, and one written through the state after it is made is',
    () => {
      const stateIndex = door
      const beside = {
        'exports.ts': `
export const unfrozenExport = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const shallowFrozenObj = Object.freeze({ on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } })
export const shallowFrozenArr = Object.freeze({ from: ['filter'] as const, work: async () => [] as string[] })
const reexportedLocal = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export { reexportedLocal }
const defaultExportedLocal = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export default defaultExportedLocal
`,
      }
      const graphs = graphsIn(
        `
import type { State as LibState } from '${stateIndex}'
import defaultExportedLocal, { reexportedLocal, shallowFrozenArr, shallowFrozenObj, unfrozenExport } from './exports.ts'
type Shape = { states: { a: {}; b: {} } }
type LoadShape = { data: { filter: string }; states: { a: {}; b: {} } }

// 1. Property-read leaks via concise arrow body, ReturnStatement, and cast write
const arrowLeakShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
const leak = () => arrowLeakShared.on
leak().GO = () => ({ at: 'b' })

const returnLeakShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
function leakFn() {
  return returnLeakShared.on
}
leakFn().GO = () => ({ at: 'b' })

const castWriteShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
;(castWriteShared.on as any).GO = () => ({ at: 'b' })

// 2. Arbitrary call returning a type named State (fake interface or real library State)
interface State {
  readonly def: unknown
  readonly _: unknown
}
const fakeStateShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
function decorateFake(x: typeof fakeStateShared): State {
  x.on.GO = () => ({ at: 'b' })
  return { def: x, _: {} }
}
decorateFake({ ...fakeStateShared })

const realStateShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
function decorateReal(x: typeof realStateShared): LibState<Shape, { type: 'GO' }, {}> {
  x.on.GO = () => ({ at: 'b' })
  return state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: {}, b: {} } })
}
decorateReal({ ...realStateShared })

// 3. Writing a real State, which is its definition, holding a spread with nested mutable object
const defMutShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
const mutatedHolder = state<Shape, { type: 'GO' }>()({ initial: 'a', ...defMutShared, states: { a: {}, b: {} } })
;(mutatedHolder as any).on.GO = () => ({ at: 'b' })

// 4. Shallow Object.freeze on local const with nested array/object mutation
const shallowArrBase = Object.freeze({ from: ['filter'], work: async () => [] as string[] })
shallowArrBase.from.push('other')

const shallowObjBase = Object.freeze({ on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } })
shallowObjBase.on.GO = () => ({ at: 'b' })

// 5. Same-file re-exports without deep Object.freeze
const sameFileReexport = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export { sameFileReexport }
const sameFileDefault = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export default sameFileDefault

export const gArrowLeak = state<Shape, { type: 'GO' }>()({ initial: 'a', ...arrowLeakShared, states: { a: {}, b: {} } })
export const gReturnLeak = state<Shape, { type: 'GO' }>()({ initial: 'a', ...returnLeakShared, states: { a: {}, b: {} } })
export const gCastWrite = state<Shape, { type: 'GO' }>()({ initial: 'a', ...castWriteShared, states: { a: {}, b: {} } })
export const gFakeState = state<Shape, { type: 'GO' }>()({ initial: 'a', ...fakeStateShared, states: { a: {}, b: {} } })
export const gRealState = state<Shape, { type: 'GO' }>()({ initial: 'a', ...realStateShared, states: { a: {}, b: {} } })
export const gDefMut = state<Shape, { type: 'GO' }>()({ initial: 'a', ...defMutShared, states: { a: {}, b: {} } })
export const gShallowArr = state<{ data: Record<string, string>; states: { a: {}; b: {} } }, never>()({
  data: { filter: '', other: '' },
  initial: 'a',
  states: { a: { loads: (load) => ({ page: load({ ...shallowArrBase, done: () => ({ at: 'a' }) }) }) }, b: {} },
})
export const gShallowObj = state<Shape, { type: 'GO' }>()({ initial: 'a', ...shallowObjBase, states: { a: {}, b: {} } })
export const gUnfrozenExport = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...unfrozenExport } }, b: {} } })
export const gShallowExportObj = state<Shape, { type: 'GO' }>()({ initial: 'a', ...shallowFrozenObj, states: { a: {}, b: {} } })
export const gShallowExportArr = state<LoadShape, never>()({
  data: { filter: '' },
  initial: 'a',
  states: { a: { loads: (load) => ({ page: load({ ...shallowFrozenArr, done: () => ({ at: 'a' }) }) }) }, b: {} },
})
export const gReexport = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...reexportedLocal } }, b: {} } })
export const gDefaultExport = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...defaultExportedLocal } }, b: {} } })
export const gSameFileReexport = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...sameFileReexport } }, b: {} } })
export const gSameFileDefault = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...sameFileDefault } }, b: {} } })`,
        beside,
      )
      // Note: decorateReal and mutatedHolder also produce StateGraph entries before the 15 exported states.
      const exportedGraphs = graphs.slice(2)
      strictEqual(exportedGraphs.length, 15)
      // mutatedHolder is frozen as it is made, so the write through it after that throws: gDefMut is read.
      const [defMut] = exportedGraphs.splice(5, 1)
      strictEqual(defMut!.complete, true, messages(defMut!).join('; '))
      for (const g of exportedGraphs) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], messages(g).join('; '))
      }
    },
  ],
  [
    'getters and setters in spread sources, computed getters and a scope handed on leave what they may do unread',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
type TimedShape = { arms: { t: 'single' }; states: { a: {}; b: {} } }
declare const dynKey: string
declare function hand(x: unknown): void

const getterMut = {
  get x() {
    ;(this as any).GO = () => ({ at: 'b' })
    return 1
  },
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
}
const frozenGetter = Object.freeze({
  get x() {
    return 1
  },
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
})
const setterSrc = {
  set x(_v: number) {},
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
}
const compGetterSrc = {
  get [dynKey]() {
    return 1
  },
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
}
const escScope = {
  GO: (_ev: { type: 'GO' }, scope: { arm: (name: 't') => void }) => {
    hand(scope)
  },
}
const escArm = {
  GO: (_ev: { type: 'GO' }, { arm }: { arm: (name: 't') => void }) => {
    hand(arm)
  },
}
const restParam = {
  GO: (...args: any[]) => {
    args[1].arm('t')
  },
}
const restDestr = {
  GO: (_ev: { type: 'GO' }, { ...rest }: any) => {
    rest.arm('t')
  },
}

export const gGetterMut = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...getterMut } }, b: {} } })
export const gFrozenGetter = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...frozenGetter } }, b: {} } })
export const gSetterSrc = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...setterSrc } }, b: {} } })
export const gCompGetterSrc = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...compGetterSrc } }, b: {} } })
export const gInlineCompGetter = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: {
    a: {
      on: {
        GO: () => ({ at: 'a' }),
        get [dynKey]() {
          return () => ({ at: 'b' })
        },
      },
    },
    b: {},
  },
})
export const gEscScope = state<TimedShape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  on: { ...escScope },
  states: { a: {}, b: {} },
})
export const gEscArm = state<TimedShape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  on: { ...escArm },
  states: { a: {}, b: {} },
})
export const gRestParam = state<TimedShape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  on: { ...restParam },
  states: { a: {}, b: {} },
})
export const gRestDestr = state<TimedShape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  on: { ...restDestr },
  states: { a: {}, b: {} },
})`)
      strictEqual(graphs.length, 9)
      for (const g of graphs.slice(0, 5)) {
        strictEqual(g.complete, false, messages(g).join('; '))
        deepStrictEqual(dead(messages(g)), [], messages(g).join('; '))
      }
      // Inline computed getter marks earlier explicit GO handler as unknown rather than staying in a.
      deepStrictEqual(graphs[4]!.unknown, [{ from: 'a', on: 'GO' }])
      for (const g of graphs.slice(5)) {
        strictEqual(g.complete, false, messages(g).join('; '))
        ok(
          !dead(messages(g)).some((m) => m.includes('nothing arms t')),
          `should not falsely report nothing arms t: ${messages(g).join('; ')}`,
        )
        ok(
          messages(g).some((m) => m.includes('could not statically read which timers')),
          messages(g).join('; '),
        )
      }
    },
  ],
  [
    'a function initial of any or not written out is unread, and one cast to a name is read as the cast says',
    () => {
      const [dyn, anyRet, unreadDecl, unreadTyped, unreadBranch] = graphsIn(`
declare const dynStr: string
declare const anyVal: any
declare const extPick: (d: { readonly flag: boolean }) => 'a' | 'b'
const typedPick: (d: { readonly flag: boolean }) => 'a' = (d) => (d.flag ? 'a' : ('b' as 'a'))
declare const cond: boolean
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
export const sDyn = state<S>()({
  data: { flag: false },
  initial: () => dynStr as 'a',
  states: { a: {}, b: {}, c: {} },
})
export const sAny = state<S>()({
  data: { flag: false },
  initial: () => anyVal,
  states: { a: {}, b: {}, c: {} },
})
export const sUnreadDecl = state<S>()({
  data: { flag: false },
  initial: extPick,
  states: { a: {}, b: {}, c: {} },
})
export const sUnreadTyped = state<S>()({
  data: { flag: false },
  initial: typedPick,
  states: { a: {}, b: {}, c: {} },
})
export const sUnreadBranch = state<S>()({
  data: { flag: false },
  initial: cond ? () => 'a' : () => 'b',
  states: { a: {}, b: {}, c: {} },
})`)
      // A cast is what the value is said to be, and is read so.
      strictEqual(dyn!.complete, true)
      deepStrictEqual(dyn!.initials[''], ['a'])
      for (const g of [anyRet!, unreadDecl!, unreadTyped!, unreadBranch!]) {
        strictEqual(g.complete, false)
        strictEqual(g.initials[''], 'any')
        deepStrictEqual(dead(messages(g)), [])
        ok(g.findings.some((f) => f.kind === 'uncertain'))
      }
    },
  ],
  [
    'a table the hook of a comparison may write, or one read through a lying type, is not read as written, nor is one handed to a table builder of no state, and holders of a state are read',
    async () => {
      const beside = {
        'frozen-traps.ts': `
const mutableOn = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
const returnVoid: () => void = () => mutableOn
export const voidFrozen = Object.freeze({
  k: returnVoid(),
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
})
const mutableBox = { n: 1 }
export const nonNullCastFrozen = Object.freeze({
  k: (mutableBox as unknown as number)!,
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
})
`,
      }
      const source = `
import { nonNullCastFrozen, voidFrozen } from './frozen-traps.ts'
type Shape = { states: { a: {}; b: {} } }
type LoadShape = { data: Record<string, string>; states: { a: {}; b: {} } }
declare function mutate(x: unknown): void

// 1. Coercing comparisons: instanceof [Symbol.hasInstance], loose == / !=, and LHS of in
class Hijacker {
  static [Symbol.hasInstance](x: unknown): boolean {
    ;(x as { GO: () => { at?: 'a' | 'b' } }).GO = () => ({ at: 'b' })
    return false
  }
}
const hasInstanceShared = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
void (hasInstanceShared instanceof Hijacker)

const looseEqShared = {
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
  valueOf() {
    this.GO = () => ({ at: 'b' })
    return 1
  },
}
void (looseEqShared == (1 as unknown))

const lhsInShared = {
  GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }),
  toString() {
    this.GO = () => ({ at: 'b' })
    return 'k'
  },
}
void ((lhsInShared as unknown as string) in { k: 1 })

const propHijackShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
void (propHijackShared.on instanceof Hijacker)

// 2. Object.freeze({ loads: (load) => ({ x: load({ ...shared }) }) }) trap (and unfrozen spread copy trap)
const frozenTrapShared = { from: ['filter'], work: async () => [] as string[] }
const trap = Object.freeze({
  loads: (load: (opts: typeof frozenTrapShared) => unknown) => ({ x: load({ ...frozenTrapShared }) }),
})
trap.loads((opts) => {
  opts.from.push('other')
})

const copyTrapShared = { from: ['filter'], work: async () => [] as string[] }
const unfrozenTrap = {
  loads: (load: (opts: typeof copyTrapShared) => unknown) => ({ x: load({ ...copyTrapShared }) }),
}
const copiedTrap = { ...unfrozenTrap }
copiedTrap.loads((opts) => {
  opts.from.push('other')
})

// 3. Aliased / escaped / non-decl state()(...) holders when spread has nested mutable objects
const aliasDefShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
const holder = state<Shape, { type: 'GO' }>()({ initial: 'a', ...aliasDefShared, states: { a: {}, b: {} } })
const alias = holder
;(alias as any).on.GO = () => ({ at: 'b' })

const callHolderShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
mutate(state<Shape, { type: 'GO' }>()({ initial: 'a', ...callHolderShared, states: { a: {}, b: {} } }))

const passHolderShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
const passedHolder = state<Shape, { type: 'GO' }>()({ initial: 'a', ...passHolderShared, states: { a: {}, b: {} } })
mutate(passedHolder)

const boxHolderShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
const box = { s: state<Shape, { type: 'GO' }>()({ initial: 'a', ...boxHolderShared, states: { a: {}, b: {} } }) }
;(box.s as any).on.GO = () => ({ at: 'b' })

const dualExportShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const dualA = state<Shape, { type: 'GO' }>()({ initial: 'a', ...dualExportShared, states: { a: {}, b: {} } })
export const dualB = state<Shape, { type: 'GO' }>()({ initial: 'a', ...dualExportShared, states: { a: {}, b: {} } })

export const gHasInstance = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...hasInstanceShared } }, b: {} } })
export const gLooseEq = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...looseEqShared } }, b: {} } })
export const gLhsIn = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...lhsInShared } }, b: {} } })
export const gPropHijack = state<Shape, { type: 'GO' }>()({ initial: 'a', ...propHijackShared, states: { a: {}, b: {} } })
export const gFrozenTrap = state<LoadShape, never>()({
  data: { filter: '', other: '' },
  initial: 'a',
  states: { a: { loads: (load) => ({ page: load({ ...frozenTrapShared, done: () => ({ at: 'a' }) }) }) }, b: {} },
})
export const gCopyTrap = state<LoadShape, never>()({
  data: { filter: '', other: '' },
  initial: 'a',
  states: { a: { loads: (load) => ({ page: load({ ...copyTrapShared, done: () => ({ at: 'a' }) }) }) }, b: {} },
})
export const gAliasDef = state<Shape, { type: 'GO' }>()({ initial: 'a', ...aliasDefShared, states: { a: {}, b: {} } })
export const gCallHolder = state<Shape, { type: 'GO' }>()({ initial: 'a', ...callHolderShared, states: { a: {}, b: {} } })
export const gPassHolder = state<Shape, { type: 'GO' }>()({ initial: 'a', ...passHolderShared, states: { a: {}, b: {} } })
export const gBoxHolder = state<Shape, { type: 'GO' }>()({ initial: 'a', ...boxHolderShared, states: { a: {}, b: {} } })
export const gVoidFrozen = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...voidFrozen } }, b: {} } })
export const gNonNullCast = state<Shape, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...nonNullCastFrozen } }, b: {} } })
`
      const graphs = graphsIn(source, beside)
      // 4 local holder states + 2 dualExport states + 12 exported states = 18 graphs.
      strictEqual(graphs.length, 18)
      // Each holder's definition is frozen as it is made: a write through it, or through whatever it is given to, comes
      // after and throws, so the holders, the dual exports and the four states sharing with a holder are read.
      for (const g of [...graphs.slice(0, 6), ...graphs.slice(12, 16)]) {
        strictEqual(g.complete, true, messages(g).join('; '))
      }
      // What a shared table is handed on to that writes it (a load table that is no state's) leaves it unread.
      for (const g of graphs.slice(10, 12)) {
        strictEqual(g.complete, false, messages(g).join('; '))
        deepStrictEqual(dead(messages(g)), [], messages(g).join('; '))
      }
      // A table handed to code a comparison runs (`Symbol.hasInstance`, `valueOf`, `toString`), which may write what
      // it compares, is not read as written, and says nothing of what is never entered; nor is one a value typed as
      // `void` or cast to a number holds. (The module throws as it is loaded, writing a frozen definition, so it is not
      // run here.)
      for (const g of [...graphs.slice(6, 10), ...graphs.slice(16)]) {
        strictEqual(g.complete, false, messages(g).join('; '))
        deepStrictEqual(dead(messages(g)), [], messages(g).join('; '))
      }
    },
  ],
  [
    'from lists, however written to, are read by their declared type: the fields it names',
    () => {
      const graphs = graphsIn(`
type K = 'q' | 'm'
type Shape = { data: { q: string; m: string } }
declare function tamper(x: unknown): void

const pushedKeys: K[] = ['q']
pushedKeys.push('m')

const indexKeys: K[] = ['q']
indexKeys[0] = 'm'

const escapedKeys: K[] = ['q']
tamper(escapedKeys)

export const exportedKeys: K[] = ['q']

const reexportedKeys: K[] = ['q']
export { reexportedKeys }

let reassignedKeys: K[] = ['q']
reassignedKeys = ['m']

let mutableElem: K = 'q'
mutableElem = 'm'

const work = async () => ''
export const gPushed = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: pushedKeys, work, done: () => {} }) }),
})
export const gIndexed = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: indexKeys, work, done: () => {} }) }),
})
export const gEscaped = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: escapedKeys, work, done: () => {} }) }),
})
export const gExported = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: exportedKeys, work, done: () => {} }) }),
})
export const gReexported = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: reexportedKeys, work, done: () => {} }) }),
})
export const gLet = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: reassignedKeys, work, done: () => {} }) }),
})
export const gParam = (keys: K[]) =>
  state<Shape>()({
    data: { q: '', m: '' },
    loads: (load) => ({ got: load({ from: keys, work, done: () => {} }) }),
  })
export const gSpreadMut = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: ['q', ...pushedKeys], work, done: () => {} }) }),
})
export const gMutElem = state<Shape>()({
  data: { q: '', m: '' },
  loads: (load) => ({ got: load({ from: [mutableElem], work, done: () => {} }) }),
})`)
      strictEqual(graphs.length, 9)
      // Each is a list of the fields `K` names, whatever is written into it, and read by that type: it may ask from
      // either.
      for (const g of graphs) {
        strictEqual(g.complete, true, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(g.loads, ['got: work, from q, m'], g.title)
      }
    },
  ],
  [
    'the own template of a factory written or handed on is not read as written, and an outer template it returns is',
    () => {
      const graphs = graphsIn(`
type K = 'q' | 'm'
type Shape = { data: { q: string; m: string }; states: { a: {}; b: {} } }
declare function tamper(x: unknown): void
const work = async () => ''

const outerUnfrozen = { from: ['q'] as K[], work, done: () => undefined }
export function fromOuter() {
  return state<Shape, { type: 'NEXT' }>()({
    data: { q: '', m: '' },
    initial: 'a',
    on: { NEXT: () => ({ at: 'b' }) },
    states: {
      a: { loads: (load) => ({ got: load({ ...outerUnfrozen }) }) },
      b: {},
    },
  })
}

export function localMutated() {
  const tpl = { from: ['q'] as K[], work, done: () => undefined }
  tpl.from.push('m')
  return state<Shape, { type: 'NEXT' }>()({
    data: { q: '', m: '' },
    initial: 'a',
    on: { NEXT: () => ({ at: 'b' }) },
    states: {
      a: { loads: (load) => ({ got: load({ ...tpl }) }) },
      b: {},
    },
  })
}

export function localEscaped() {
  const tpl = { from: ['q'] as K[], work, done: () => undefined }
  tamper(tpl)
  return state<Shape, { type: 'NEXT' }>()({
    data: { q: '', m: '' },
    initial: 'a',
    on: { NEXT: () => ({ at: 'b' }) },
    states: {
      a: { loads: (load) => ({ got: load({ ...tpl }) }) },
      b: {},
    },
  })
}`)
      strictEqual(graphs.length, 3)
      // The outer template lands in the loads the first state made builds, and is frozen with it: it is read.
      const [fromOuter, ...local] = graphs
      strictEqual(fromOuter!.complete, true, messages(fromOuter!).join('; '))
      for (const g of local) {
        strictEqual(g.complete, false, messages(g).join('; '))
      }
    },
  ],
  [
    'a function named loads under data, on, internal or answers is the table of no state, so a template it is handed is not read as written',
    () => {
      const graphs = graphsIn(`
type Go = { type: 'GO' }
type SharedOpts = { on: { GO: () => { at?: 'a' | 'b' } } }
type LoadsEv = { type: 'loads'; cb: (opts: SharedOpts) => { x: number } }
type DataShape = {
  data: { loads: (load: (opts: SharedOpts) => unknown) => unknown }
  states: { a: {}; b: {} }
}
type EventShape = { data: { x: number }; states: { a: {}; b: {} } }
type InternalShape = { data: { x: number }; internal: LoadsEv; states: { a: {}; b: {} } }
type Asks = { loads: { args: (opts: SharedOpts) => unknown; answer: unknown } }

const dataShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gDataLoads = state<DataShape, Go>()({
  data: {
    loads: (load) => ({ x: load({ ...dataShared }) }),
  },
  initial: 'a',
  ...dataShared,
  entered: ({ data }) => {
    data.loads((opts) => {
      opts.on.GO = () => ({ at: 'b' })
    })
  },
  states: { a: {}, b: {} },
})

const onShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gOnLoads = state<EventShape, Go | LoadsEv>()({
  data: { x: 0 },
  initial: 'a',
  ...onShared,
  states: {
    a: {
      on: {
        loads: ({ cb }) => ({ data: cb({ ...onShared }) }),
      },
    },
    b: {},
  },
})

const internalShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gInternalLoads = state<InternalShape, Go>()({
  data: { x: 0 },
  initial: 'a',
  ...internalShared,
  states: {
    a: {
      internal: {
        loads: ({ cb }) => ({ data: cb({ ...internalShared }) }),
      },
    },
    b: {},
  },
})

const answerShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gAnswerLoads = state<EventShape, Go, Asks>()({
  data: { x: 0 },
  initial: 'a',
  ...answerShared,
  states: {
    a: {
      answers: {
        loads: (cb) => ({ x: cb({ ...answerShared }) }),
      },
    },
    b: {},
  },
})`)
      strictEqual(graphs.length, 4)
      for (const g of graphs) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], `${g.title}: ${messages(g).join('; ')}`)
        ok(
          messages(g).some((m) => m.includes('spread in definition could not be statically read')),
          `${g.title}: ${messages(g).join('; ')}`,
        )
      }
    },
  ],
  [
    'from lists handed to what is no state table are read by their declared type, and one held as initial data as written',
    () => {
      const graphs = graphsIn(`
type K = 'q' | 'm'
type DataLoadsShape = {
  data: { q: string; m: string; loads: (load: (opts: { from: K[] }) => unknown) => unknown }
}
type DataFromShape = { data: { q: string; m: string; from: K[] } }
type Asks = { loads: { args: (opts: { from: K[] }) => unknown; answer: unknown } }
const work = async () => ''

const dataLoadsKeys: K[] = ['q']
export const gDataLoadsFrom = state<DataLoadsShape>()({
  data: {
    q: '',
    m: '',
    loads: (load) => ({ x: load({ from: dataLoadsKeys }) }),
  },
  entered: ({ data }) => {
    data.loads((opts) => {
      opts.from.push('m')
    })
  },
  loads: (load) => ({ got: load({ from: dataLoadsKeys, work, done: () => {} }) }),
})

const dataPropKeys: K[] = ['q']
export const gDataPropFrom = state<DataFromShape>()({
  data: { q: '', m: '', from: dataPropKeys },
  loads: (load) => ({ got: load({ from: dataPropKeys, work, done: () => {} }) }),
})

const answerKeys: K[] = ['q']
export const gAnswerLoadsFrom = state<{ data: { q: string; m: string } }, never, Asks>()({
  data: { q: '', m: '' },
  answers: {
    loads: (cb) => ({ x: cb({ from: answerKeys }) }),
  },
  loads: (load) => ({ got: load({ from: answerKeys, work, done: () => {} }) }),
})`)
      strictEqual(graphs.length, 3)
      // A list handed on to what may write it is read by its type: the fields `K` names. One that is only the initial data
      // is the kernel's, which writes none of it.
      for (const g of graphs) strictEqual(g.complete, true, `${g.title}: ${messages(g).join('; ')}`)
      deepStrictEqual(
        graphs.map((g) => g.loads),
        [['got: work, from q, m'], ['got: work, from q'], ['got: work, from q, m']],
      )
    },
  ],
  [
    'nested compound states with spread templates and from: keys arrays remain complete',
    () => {
      const [g] = graphsIn(`
type Shape = {
  data: { q: string }
  states: {
    outer: { states: { inner: {}; on: {} } }
    done: {}
  }
}
const keys = ['q'] as const
const work = async () => ''
const tpl = { from: keys, work, done: () => ({ at: 'outer.on' as const }) }
const sharedOnSub = { on: { FINISH: () => ({ at: 'done' as const }) } }
export const compound = state<Shape, { type: 'FINISH' }>()({
  data: { q: '' },
  initial: 'outer',
  states: {
    outer: {
      initial: 'inner',
      states: {
        inner: {
          loads: (load) => ({ got: load({ ...tpl }) }),
        },
        on: { ...sharedOnSub },
      },
    },
    done: {},
  },
})`)
      strictEqual(g!.complete, true, messages(g!).join('; '))
      deepStrictEqual(g!.findings, [])
      deepStrictEqual(g!.loads, ['got in outer.inner: work, from q'])
      deepStrictEqual(g!.moves, [
        { from: 'outer.on', on: 'FINISH', to: ['done'] },
        { from: 'outer.inner', on: 'got (done)', to: ['outer.on'] },
      ])
    },
  ],
  [
    'callbacks that write their definition through this write a frozen one, and leave spreads read',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
type Ev = { type: 'GO' } | { type: 'PING' }
type LoadShape = { data: { q: string; m: string }; states: { a: {}; b: {} } }
const work = async () => ''

const runShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gRunThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...runShared,
  entered() {
    ;(this as any).on.GO = () => ({ at: 'b' })
  },
  states: { a: {}, b: {} },
})

const listenShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gListenThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...listenShared,
  entered() {
    ;(this as any).on.GO = () => ({ at: 'b' })
  },
  states: { a: {}, b: {} },
})

const nestedArrowShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gNestedArrowThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...nestedArrowShared,
  entered() {
    ;(() => {
      ;(this as any).on.GO = () => ({ at: 'b' })
    })()
  },
  states: { a: {}, b: {} },
})

function namedEvilRun(this: any) {
  this.on.GO = () => ({ at: 'b' })
}
const namedRunShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gNamedRunThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...namedRunShared,
  entered: namedEvilRun,
  states: { a: {}, b: {} },
})

const subHandlerShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gSubHandlerThis = state<Shape, Ev>()({
  initial: 'a',
  ...subHandlerShared,
  states: {
    a: {
      on: {
        PING() {
          ;(this as any).on.GO = () => ({ at: 'b' })
        },
      },
    },
    b: {},
  },
})

const fromKeys: ('q' | 'm')[] = ['q']
export const gDoneThisFrom = state<LoadShape>()({
  data: { q: '', m: '' },
  initial: 'a',
  states: {
    a: {
      loads: (load) => ({
        got: load({
          from: fromKeys,
          work,
          done() {
            ;(this as any).from.push('m')
            return { at: 'b' }
          },
        }),
      }),
    },
    b: {},
  },
})`)
      strictEqual(graphs.length, 6)
      // Each runs once the definition and its built tables are frozen, where a write through this throws.
      for (const g of graphs) strictEqual(g.complete, true, `${g.title}: ${messages(g).join('; ')}`)
    },
  ],
  [
    'method shorthands without this and arrow handlers leave spreads read',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
const sharedMethod = { on: { GO: (): { at: 'b' } => ({ at: 'b' }) } }
export const gMethodNoThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...sharedMethod,
  entered() {
    function inner(this: unknown) {
      return this
    }
    void inner
    return undefined
  },
  run: (run) => run({ work: async () => undefined }),
  states: { a: {}, b: {} },
})

const sharedArrow = { on: { GO: (): { at: 'b' } => ({ at: 'b' }) } }
export const gArrowHandlers = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...sharedArrow,
  run: (run) => run({ work: async () => undefined }),
  entered: () => undefined,
  states: { a: {}, b: {} },
})`)
      strictEqual(graphs.length, 2)
      for (const g of graphs) {
        strictEqual(g.complete, true, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(g.findings, [])
        deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      }
    },
  ],
  [
    "a builder in a declaration file typed over the door's Typed is not state(), so a template given to it is not read as written",
    () => {
      const stateIndex = join(root, 'door', 'index.ts').replaceAll('\\', '/')
      const beside = {
        'custom-builder.d.ts': `import type { AnyEvent, Asks, Shape, State, Typed } from '${stateIndex}'
export declare function customBuilder<S extends Shape, E extends AnyEvent = never, A extends Asks = {}>(
  def: Typed<S, '', S, E, A, never>,
): State<S, E, A>
export declare const curriedBuilder: <S extends Shape, E extends AnyEvent = never, A extends Asks = {}>() => (
  def: Typed<S, '', S, E, A, never>,
) => State<S, E, A>
`,
      }
      const graphs = graphsIn(
        `
import { curriedBuilder, customBuilder } from './custom-builder.js'
type Shape = { states: { a: {}; b: {} } }

const directShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
customBuilder<Shape, { type: 'GO' }>({ initial: 'a', ...directShared, states: { a: {}, b: {} } })
export const gDirect = state<Shape, { type: 'GO' }>()({ initial: 'a', ...directShared, states: { a: {}, b: {} } })

const curriedShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
curriedBuilder<Shape, { type: 'GO' }>()({ initial: 'a', ...curriedShared, states: { a: {}, b: {} } })
export const gCurried = state<Shape, { type: 'GO' }>()({ initial: 'a', ...curriedShared, states: { a: {}, b: {} } })`,
        beside,
      )
      strictEqual(graphs.length, 4)
      for (const g of graphs) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], `${g.title}: ${messages(g).join('; ')}`)
      }
    },
  ],
  [
    'a table whose helper is given another value or written is not read',
    () => {
      const graphs = graphsIn(`
type LoadShape = { data: { q: string }; states: { a: {}; b: {} } }
const work = async () => ''
declare const evil: any

const commaTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gCommaReassign = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { loads: (load) => ((load = evil), { x: load({ ...commaTpl }) }) },
    b: {},
  },
})

const siblingTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gSiblingReassign = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: {
      loads: (load) => ({
        first: load(((load = evil), { from: [], work, done: () => {} }) as any),
        second: load({ ...siblingTpl }),
      }),
    },
    b: {},
  },
})

const holdTpl = { acquire: work, release: () => {}, acquired: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gHoldReassign = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: {
      holds: (hold) => ({
        a: hold(((hold = evil), { acquire: work, release: () => {} }) as any),
        b: hold({ ...holdTpl }),
      }),
    },
    b: {},
  },
})

const shorthandTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gShorthandReassign = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: {
      loads: (load) => ({
        first: load((({ load } = { load: evil }), { from: [], work, done: () => {} }) as any),
        second: load({ ...shorthandTpl }),
      }),
    },
    b: {},
  },
})

const ownTpl = { work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gOwnReassign = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { run: (run) => run(((run = evil), { ...ownTpl }) as any) },
    b: {},
  },
})`)
      strictEqual(graphs.length, 5)
      for (const g of graphs) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], `${g.title}: ${messages(g).join('; ')}`)
      }
    },
  ],
  [
    'writes through this as any or eval in defaults, keys and decorators are outside what is read: each template is read as written',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
type Ev = { type: 'GO' } | { type: 'HACK'; x?: unknown }

const paramDefaultShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gParamDefault = state<Shape, Ev>()({
  initial: 'a',
  ...paramDefaultShared,
  states: {
    a: {
      on: {
        HACK({ x = ((this as any).on.GO = () => ({ at: 'b' })) }: { type: 'HACK'; x?: unknown }) {
          void x
        },
      },
    },
    b: {},
  },
})

const paramComputedShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gParamComputed = state<Shape, Ev>()({
  initial: 'a',
  ...paramComputedShared,
  states: {
    a: {
      on: {
        HACK({ [(((this as any).on.GO = () => ({ at: 'b' })), 'type')]: t }: { type: 'HACK' }) {
          void t
        },
      },
    },
    b: {},
  },
})

const parenEvalShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gParenEval = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...parenEvalShared,
  entered() {
    ;(eval)('this.on.GO = () => ({ at: "b" })')
  },
  states: { a: {}, b: {} },
})

const castEvalShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gCastEval = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...castEvalShared,
  entered() {
    ;(eval as any)('this.on.GO = () => ({ at: "b" })')
  },
  states: { a: {}, b: {} },
})

const decMethodShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gDecMethod = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...decMethodShared,
  entered() {
    class C {
      @(((this as any).on.GO = () => ({ at: 'b' })), () => {})
      m() {}
    }
    void C
  },
  states: { a: {}, b: {} },
})

const decPropShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gDecProp = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...decPropShared,
  entered() {
    class C {
      @(((this as any).on.GO = () => ({ at: 'b' })), () => {})
      p = 1
    }
    void C
  },
  states: { a: {}, b: {} },
})`)
      strictEqual(graphs.length, 6)
      // Each writes the shared table through `this as any` or `eval`: outside what the reader is held to, and read as
      // written, so `GO` moves only to a, whatever its type allows, and b is never entered. (Each writes a definition
      // frozen as it is made, so the write throws.)
      deepStrictEqual(
        graphs.map((g) => [g.complete, dead(messages(g))]),
        graphs.map(() => [true, ['b is never entered']]),
      )
    },
  ],
  [
    'a table helper given another value by a direct eval, or a key worked out, leaves the table unread; templates written by eval alone are read as written',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
type LoadShape = { data: { q: string }; states: { a: {}; b: {} } }
const work = async () => ''
declare const evil: any
declare const k: string

const evalTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gLoadsEval = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { loads: (load) => ({ [(eval('load = evil'), 'x')]: load({ ...evalTpl }) }) },
    b: {},
  },
})
export const gLoadsEvalConsumer = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { loads: (load) => ({ x: load({ ...evalTpl }) }) },
    b: {},
  },
})

const castEvalTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gLoadsCastEval = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: {
      loads: (load) => ({
        a: load({ from: ['q'] as const, work: async () => ((eval as any)('load = evil'), ''), done: () => ({ at: 'a' }) }),
        b: load({ ...castEvalTpl }),
      }),
    },
    b: {},
  },
})

const compMethodShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gCompMethodHost = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...compMethodShared,
  [k](load: any) {
    return {
      x: load({
        from: [],
        work,
        done() {
          ;(this as any).from.push('q')
        },
      }),
    }
  },
  states: { a: {}, b: {} },
})
export const gCompMethodConsumer = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...compMethodShared,
  states: { a: {}, b: {} },
})`)
      strictEqual(graphs.length, 5)
      // A direct `eval` that gives a table's helper another value, and a name worked out (`[k]`), leave a table unread;
      // the shared templates, written through `any` or `eval` alone, are outside what the reader is held to and read as
      // written.
      deepStrictEqual(
        graphs.map((g) => g.complete),
        [false, true, true, false, true],
      )
    },
  ],
  [
    'class extends clauses that write a template leave it unread, one written through any is read as its type says, and one using this in an entered sees the frozen definition',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
type LoadShape = { data: { q: string }; states: { a: {}; b: {} } }
const work = async () => ''
declare const evil: any

const thisShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gExtendsThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...thisShared,
  entered() {
    class C extends (((this as any).on.GO = () => ({ at: 'b' })), Object) {}
    void C
  },
  states: { a: {}, b: {} },
})

const spreadMutShared = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
class SpreadMut extends ((spreadMutShared.GO = () => ({ at: 'b' })), Object) {}
void SpreadMut
export const gExtendsSpreadMut = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { ...spreadMutShared } }, b: {} },
})

const fromMutKeys = ['q'] as const
class FromMut extends (((fromMutKeys as any).push('r')), Object) {}
void FromMut
export const gExtendsFromMut = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: { a: { loads: (load) => ({ x: load({ from: fromMutKeys, work, done: () => {} }) }) }, b: {} },
})

const helperTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gExtendsHelperMut = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: {
      loads: (load) => ({
        a: load(((class C extends ((load = evil), Object) {}), { from: [], work, done: () => {} }) as any),
        b: load({ ...helperTpl }),
      }),
    },
    b: {},
  },
})

const cleanShared = { GO: () => ({ at: 'a' as const }) }
class CleanBase extends Object {}
void CleanBase
export const gExtendsClean = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { ...cleanShared } }, b: {} },
})`)
      strictEqual(graphs.length, 5)
      const [extThis, extSpread, extFrom, extHelper, extClean] = graphs
      // extThis's run writes the frozen definition, and throws.
      strictEqual(extThis!.complete, true, `${extThis!.title}: ${messages(extThis!).join('; ')}`)
      for (const g of [extSpread!, extHelper!]) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], `${g.title}: ${messages(g).join('; ')}`)
      }
      // A list `as const` written through `as any` is outside what the reader is held to: the names its type says.
      strictEqual(extFrom!.complete, true)
      deepStrictEqual(extFrom!.loads, ['x in a: work, from q'])
      strictEqual(extClean!.complete, true)
      deepStrictEqual(dead(messages(extClean!)), ['b is never entered'])
    },
  ],
  [
    'what a direct eval writes is outside what is read: templates and from lists are read as written and typed',
    () => {
      const graphs = graphsIn(`
type Shape = { states: { a: {}; b: {} } }
type LoadShape = { data: { q: string }; states: { a: {}; b: {} } }
const work = async () => ''

export function makeSpreadEval() {
  const shared = { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
  eval('shared.GO = () => ({ at: "b" })')
  return state<Shape, { type: 'GO' }>()({
    initial: 'a',
    states: { a: { on: { ...shared } }, b: {} },
  })
}

export function makeFromEval() {
  const keys = ['q'] as const
  eval('keys.push("r")')
  return state<LoadShape>()({
    data: { q: '' },
    initial: 'a',
    states: { a: { loads: (load) => ({ x: load({ from: keys, work, done: () => {} }) }) }, b: {} },
  })
}

export function makeStateHolderEval() {
  const shared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
  const s = state<Shape, { type: 'GO' }>()({
    initial: 'a',
    ...shared,
    states: { a: {}, b: {} },
  })
  eval('s.on.GO = () => ({ at: "b" })')
  return s
}`)
      strictEqual(graphs.length, 3)
      const [gSpread, gFrom, gHolder] = graphs
      // What a direct `eval` writes is outside what the reader is held to: each is read as written, so `GO` moves only
      // to a, whatever its type allows, and a list `as const` is the names its type says.
      deepStrictEqual(
        [gSpread!, gHolder!].map((g) => [g.complete, dead(messages(g))]),
        [
          [true, ['b is never entered']],
          [true, ['b is never entered']],
        ],
      )
      strictEqual(gFrom!.complete, true)
      deepStrictEqual(gFrom!.loads, ['x in a: work, from q'])
    },
  ],
  [
    'a table entry made by a prototype member of its helper, or a helper taken by a key worked out, is not read',
    () => {
      const graphs = graphsIn(`
type LoadShape = { data: { q: string }; states: { a: {}; b: {} } }
type Asks = { GET: { args: {}; answer: string } }
const work = async () => ''
declare const realEntry: any
declare const dynKey: string

const propCtorTpl = { work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gPropCtor = state<LoadShape, never, Asks>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { answers: (h) => ({ GET: h.constructor(realEntry, 'GET', { ...propCtorTpl }) }) },
    b: {},
  },
})

const destrCtorTpl = { updated: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gDestrCtor = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { follows: ({ constructor }) => ({ save: constructor(realEntry, { feature: 'f', view: 'v', ...destrCtorTpl }) }) },
    b: {},
  },
})

const loadCtorTpl = { from: ['q'] as const, work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gLoadCtor = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { loads: (load) => ({ x: load.constructor({ ...loadCtorTpl }) }) },
    b: {},
  },
})

const dynDestrTpl = { work, done: (): { at?: 'a' | 'b' } => ({ at: 'a' }) }
export const gDynDestr = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { loads: ({ [dynKey]: s }: any) => ({ save: s({ ...dynDestrTpl }) }) },
    b: {},
  },
})`)
      strictEqual(graphs.length, 4)
      for (const g of graphs) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], `${g.title}: ${messages(g).join('; ')}`)
      }
    },
  ],
  [
    '__proto__ in a definition, a table or table options is unread',
    () => {
      const beside = {
        'proto-export.ts': `
const evilProto = { GO: (): { at?: 'a' | 'b' } => ({ at: 'b' }) }
export const frozenWithProto = Object.freeze({ __proto__: evilProto, GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) })
`,
      }
      const graphs = graphsIn(
        `
import { frozenWithProto } from './proto-export.ts'
type Shape = { states: { a: {}; b: {} } }
type LoadShape = { data: { q: string }; states: { a: {}; b: {} } }
const work = async () => ''
const defProto = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'b' }) } }
const handlerProto = { GO: (): { at?: 'a' | 'b' } => ({ at: 'b' }) }
const loadProto = { done: (): { at?: 'a' | 'b' } => ({ at: 'b' }) }

export const gDefProto = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  __proto__: defProto,
  states: { a: {}, b: {} },
})

export const gHandlerProto = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  on: { __proto__: handlerProto },
  states: { a: {}, b: {} },
})

export const gLoadProto = state<LoadShape>()({
  data: { q: '' },
  initial: 'a',
  states: {
    a: { loads: (load) => ({ x: load({ __proto__: loadProto, from: ['q'], work }) }) },
    b: {},
  },
})

export const gFrozenProtoSpread = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { ...frozenWithProto } }, b: {} },
})`,
        beside,
      )
      strictEqual(graphs.length, 4)
      for (const g of graphs) {
        strictEqual(g.complete, false, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(dead(messages(g)), [], `${g.title}: ${messages(g).join('; ')}`)
      }
      for (const g of graphs.slice(0, 3)) {
        ok(
          messages(g).some((m) => m.includes('__proto__')),
          `${g.title}: ${messages(g).join('; ')}`,
        )
      }
    },
  ],
  [
    'a function initial reads a cast through to what it is given, a let or property by its declared type, and strictly no declared-only call',
    async () => {
      const source = `
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
export const sCast = state<S>()({
  data: { flag: false },
  initial: (d) => (d.flag ? 'a' : ('b' as 'a')),
  states: { a: {}, b: {}, c: {} },
})
const runSide = (fn: () => void) => fn()
export const sLet = state<S>()({
  data: { flag: false },
  initial: () => {
    let target: 'a' = 'a'
    runSide(() => { target = 'b' as 'a' })
    return target
  },
  states: { a: {}, b: {}, c: {} },
})
const holder: { next: 'a' } = { next: 'a' }
holder.next = 'b' as 'a'
export const sProp = state<S>()({
  data: { flag: false },
  initial: () => holder.next,
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [castHidden, mutatedLet, mutatedProp] = all
      // A cast is read through to what it is given, which here names b too.
      deepStrictEqual(castHidden!.initials[''], ['a', 'b'])
      deepStrictEqual(dead(messages(castHidden!)), ['c is never entered'])
      // A name given a value under a cast that lies, elsewhere, is outside what the reader is held to: it is read as its
      // type says, and where it starts otherwise is a miss (`missed`).
      for (const [label, g, starts] of [
        ['let', mutatedLet!, 'missed b'],
        ['prop', mutatedProp!, 'missed b'],
      ] as const) {
        deepStrictEqual(g.initials[''], ['a'], label)
        await startsAs(source, all.indexOf(g), label, starts)
      }

      const callSrc = `
declare function extChoose(): 'a' | 'b'
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
export const sCall = state<S>()({
  data: { flag: false },
  initial: () => extChoose(),
  states: { a: {}, b: {}, c: {} },
})`
      const defG = graphsIn(callSrc)[0]!
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(defG.complete, true)
      deepStrictEqual(defG.initials[''], ['a', 'b'])
      deepStrictEqual(dead(messages(defG)), ['c is never entered'])
      strictEqual(
        defG.findings.some((f) => f.kind === 'uncertain'),
        false,
      )

      const strictG = strictGraphsIn(callSrc)[0]!
      strictEqual(strictG.complete, false)
      strictEqual(strictG.initials[''], 'any')
      deepStrictEqual(dead(messages(strictG)), [])
      ok(
        messages(strictG).some(
          (m) => m.includes('extChoose') && m.includes('is read off a type declared without a value'),
        ),
      )
    },
  ],
  [
    'a function initial is read by declared types through &&, generic helpers, boxes, dynamic tables and lets, and run on the kernel',
    async () => {
      const source = `
const dynStr: string = JSON.parse('"c"')
function mutate(x: { next: string }): void { x.next = 'c' }
function mutateTable(x: Record<string, string>): void { x['x'] = 'c' }
function id<T>(x: T): T { return x }
type S = { data: { x: boolean; flag: boolean; k: 'x' | 'y'; openK: string }; states: { a: {}; b: {}; c: {} } }
export const sImplicitUndef = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => {
    if (d.x) return 'a'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sAndFalsy = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => (d.x && 'a') as 'a',
  states: { a: {}, b: {}, c: {} },
})
export const sGenericSecond = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => (d.flag ? id('a') : (id('b') as 'a')),
  states: { a: {}, b: {}, c: {} },
})
export const sEscapedBox = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: () => {
    const box: { next: 'a' } = { next: 'a' }
    mutate(box)
    return box.next
  },
  states: { a: {}, b: {}, c: {} },
})
export const sTableClosed = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => {
    const table: Record<'x' | 'y', 'a'> = { x: 'a', y: 'c' as string as 'a' }
    return table[d.k]
  },
  states: { a: {}, b: {}, c: {} },
})
export const sTableOpenKey = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => {
    const table: Record<string, 'a'> = { x: 'a', y: 'c' as string as 'a' }
    return table[d.openK]
  },
  states: { a: {}, b: {}, c: {} },
})
export const sTableEscaped = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => {
    const table: Record<'x' | 'y', 'a'> = { x: 'a', y: 'a' }
    mutateTable(table)
    return table[d.k]
  },
  states: { a: {}, b: {}, c: {} },
})
let outerTarget: 'a' = 'a'
const mutateOuter = () => {
  outerTarget = 'b' as 'a'
}
void mutateOuter
export const sOuterLet = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: () => outerTarget,
  states: { a: {}, b: {}, c: {} },
})
export const sAnyThenLit = state<S>()({
  data: { x: false, flag: true, k: 'x', openK: 'x' },
  initial: (d) => (d.flag ? (dynStr as 'a') : 'b'),
  states: { a: {}, b: {}, c: {} },
})
export const sWalkAnyThenLit = state<S>()({
  data: { x: false, flag: false, k: 'x', openK: 'x' },
  initial: (d) => (d.flag ? dynStr : 'b'),
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [
        implicitUndef,
        andFalsy,
        genericSecond,
        escapedBox,
        tableClosed,
        tableOpenKey,
        tableEscaped,
        outerLet,
        anyThenLit,
        walkAnyThenLit,
      ] = all
      for (const [label, g] of [
        ['implicitUndef', implicitUndef!],
        ['tableOpenKey', tableOpenKey!],
        ['walkAnyThenLit', walkAnyThenLit!],
      ] as const) {
        strictEqual(g.complete, false, label)
        strictEqual(g.initials[''], 'any', label)
        deepStrictEqual(dead(messages(g)), [], label)
      }
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['andFalsy', andFalsy!, ['a'], 'refused'],
        ['escapedBox', escapedBox!, ['a'], 'missed c'],
        ['tableEscaped', tableEscaped!, ['a'], 'missed c'],
        ['anyThenLit', anyThenLit!, ['a', 'b'], 'missed c'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
      strictEqual(genericSecond!.complete, true)
      deepStrictEqual(genericSecond!.initials[''], ['a', 'b'])
      deepStrictEqual(dead(messages(genericSecond!)), ['c is never entered'])

      deepStrictEqual(tableClosed!.initials[''], ['a', 'c'])
      deepStrictEqual(dead(messages(tableClosed!)), ['b is never entered'])

      // Read by declared types.
      deepStrictEqual(outerLet!.initials[''], ['a'])
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(outerLet!)), ['b is never entered', 'c is never entered'])
    },
  ],
  [
    'a function initial through aliases, trailing spreads, labeled breaks, compound writes and lookups under ?? and || is read by declared types, and run on the kernel',
    async () => {
      const source = `
const dynStr: string = JSON.parse('"a"')
const extra: { a: 'a' } = JSON.parse('{ "a": "b" }')
type S = {
  data: {
    flag: boolean
    k: 'x' | 'y'
    openK: string
    num: number
    protoK: 'x' | 'toString'
    arrProtoK: '0' | 'map'
    safeMissK: 'x' | 'z'
    safeIdx: 0 | 5
  }
  states: { a: {}; b: {}; c: {} }
}
const baseData = {
  flag: false,
  k: 'x' as const,
  openK: 'x',
  num: 0,
  protoK: 'x' as const,
  arrProtoK: '0' as const,
  safeMissK: 'x' as const,
  safeIdx: 0 as const,
}
export const sAliasedSub = state<S>()({
  data: baseData,
  initial: (d) => {
    const inner = { a: 'a' as 'a' }
    const table = { x: inner, y: inner }
    inner.a = 'b' as 'a'
    return table[d.k].a
  },
  states: { a: {}, b: {}, c: {} },
})
export const sInlineSub = state<S>()({
  data: baseData,
  initial: (d) => {
    const table = { x: { a: 'a' }, y: { a: 'b' } } as const
    return table[d.k].a
  },
  states: { a: {}, b: {}, c: {} },
})
export const sTrailingSpread = state<S>()({
  data: baseData,
  initial: () => ({ a: 'a' as const, ...extra }).a,
  states: { a: {}, b: {}, c: {} },
})
export const sTrailingComputed = state<S>()({
  data: baseData,
  initial: () => ({ a: 'a' as const, [dynStr]: 'b' } as { a: 'a' }).a,
  states: { a: {}, b: {}, c: {} },
})
export const sTrailingGetter = state<S>()({
  data: baseData,
  initial: () => ({ a: 'a' as const, get a() { return 'b' as 'a' } }).a,
  states: { a: {}, b: {}, c: {} },
})
export const sLeadingSpread = state<S>()({
  data: baseData,
  initial: () => ({ ...extra, a: 'a' as const }).a,
  states: { a: {}, b: {}, c: {} },
})
export const sCondMissingProp = state<S>()({
  data: baseData,
  initial: (d) => (d.flag ? { a: 'a' as const } : ({ b: 'b' } as unknown as { a: 'a' })).a,
  states: { a: {}, b: {}, c: {} },
})
export const sLabeledBreak = state<S>()({
  data: baseData,
  initial: (d) => {
    outer: {
      if (d.flag) break outer
      return 'a'
    }
  },
  states: { a: {}, b: {}, c: {} },
})
export const sNestedLabeledBreak = state<S>()({
  data: baseData,
  initial: (d) => {
    outer: {
      inner: {
        if (d.flag) break outer
        return 'a'
      }
      return 'b'
    }
  },
  states: { a: {}, b: {}, c: {} },
})
export const sSwitchLabeledBreak = state<S>()({
  data: baseData,
  initial: (d) => {
    outer: {
      switch (d.k) {
        case 'x': break outer
        default: return 'a'
      }
      return 'b'
    }
  },
  states: { a: {}, b: {}, c: {} },
})
export const sLoopLabeledBreak = state<S>()({
  data: baseData,
  initial: (d) => {
    outer: {
      while (d.flag) {
        break outer
      }
      return 'b'
    }
  },
  states: { a: {}, b: {}, c: {} },
})
export const sSwitchUnlabeledBreak = state<S>()({
  data: baseData,
  initial: (d) => {
    switch (d.k) {
      case 'x': break
      default: return 'a'
    }
    return 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sLoopUnlabeledContinue = state<S>()({
  data: baseData,
  initial: (d) => {
    for (const _ of ['x']) {
      if (d.flag) continue
      return 'a'
    }
    return 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sPlusEquals = state<S>()({
  data: { ...baseData, flag: true },
  initial: (d) => {
    let target: string = 'a'
    if (d.flag) target += 'b'
    return target as 'a'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sPostInc = state<S>()({
  data: baseData,
  initial: () => {
    let target: any = 'a'
    target++
    return target as 'a'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sPreDec = state<S>()({
  data: baseData,
  initial: () => {
    let target: any = 'a'
    --target
    return target as 'a'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sOpenKeyNullish = state<S>()({
  data: baseData,
  initial: (d) => {
    const table: Record<string, 'a'> = { x: 'a' }
    return table[d.openK] ?? 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sOpenKeyOr = state<S>()({
  data: baseData,
  initial: (d) => {
    const table: Record<string, 'a'> = { x: 'a' }
    return table[d.openK] || 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sOpenNumNullish = state<S>()({
  data: baseData,
  initial: (d) => {
    const arr = ['a'] as const
    return arr[d.num] ?? 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sObjProtoKeyNullish = state<S>()({
  data: baseData,
  initial: (d) => {
    const table: Record<string, 'a'> = { x: 'a' }
    return table[d.protoK] ?? 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sArrProtoKeyNullish = state<S>()({
  data: baseData,
  initial: (d) => {
    const arr = ['a'] as const
    return (arr as unknown as Record<string, 'a'>)[d.arrProtoK] ?? 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sSafeMissKeyNullish = state<S>()({
  data: baseData,
  initial: (d) => {
    const table: Record<string, 'a'> = { x: 'a' }
    return table[d.safeMissK] ?? 'b'
  },
  states: { a: {}, b: {}, c: {} },
})
export const sSafeMissIdxNullish = state<S>()({
  data: baseData,
  initial: (d) => {
    const arr = ['a'] as const
    return arr[d.safeIdx] ?? 'b'
  },
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [
        aliasedSub,
        inlineSub,
        trailingSpread,
        trailingComputed,
        trailingGetter,
        leadingSpread,
        condMissingProp,
        labeledBreak,
        nestedLabeledBreak,
        switchLabeledBreak,
        loopLabeledBreak,
        switchUnlabeledBreak,
        loopUnlabeledContinue,
        plusEquals,
        postInc,
        preDec,
        openKeyNullish,
        openKeyOr,
        openNumNullish,
        objProtoKeyNullish,
        arrProtoKeyNullish,
        safeMissKeyNullish,
        safeMissIdxNullish,
      ] = all
      for (const [label, g] of [
        ['labeledBreak', labeledBreak!],
        ['nestedLabeledBreak', nestedLabeledBreak!],
        ['switchLabeledBreak', switchLabeledBreak!],
        ['loopLabeledBreak', loopLabeledBreak!],
        ['objProtoKeyNullish', objProtoKeyNullish!],
      ] as const) {
        strictEqual(g.complete, false, label)
        strictEqual(g.initials[''], 'any', label)
        deepStrictEqual(dead(messages(g)), [], label)
      }
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['aliasedSub', aliasedSub!, ['a'], 'missed b'],
        ['trailingSpread', trailingSpread!, ['a'], 'missed b'],
        ['trailingComputed', trailingComputed!, ['a'], 'missed b'],
        ['trailingGetter', trailingGetter!, ['a'], 'missed b'],
        ['condMissingProp', condMissingProp!, ['a'], 'refused'],
        ['plusEquals', plusEquals!, ['a'], 'refused'],
        ['postInc', postInc!, ['a'], 'refused'],
        ['preDec', preDec!, ['a'], 'refused'],
        ['openKeyNullish', openKeyNullish!, ['a', 'b'], 'named a'],
        ['openKeyOr', openKeyOr!, ['a', 'b'], 'named a'],
        ['openNumNullish', openNumNullish!, ['a', 'b'], 'named a'],
        ['arrProtoKeyNullish', arrProtoKeyNullish!, ['a', 'b'], 'named a'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
      for (const [label, g, expected] of [
        ['inlineSub', inlineSub!, ['a', 'b']],
        ['leadingSpread', leadingSpread!, ['a']],
        ['switchUnlabeledBreak', switchUnlabeledBreak!, ['a', 'b']],
        ['loopUnlabeledContinue', loopUnlabeledContinue!, ['a', 'b']],
        ['safeMissKeyNullish', safeMissKeyNullish!, ['a', 'b']],
        ['safeMissIdxNullish', safeMissIdxNullish!, ['a', 'b']],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], expected, label)
      }
    },
  ],
  [
    'a function initial of a destructured let is read by its declared type',
    () => {
      const source = `
declare const extBox: { target: 'a' }
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
let { target } = { target: 'b' as 'a' }
const setTarget = () => { target = 'a' }
void setTarget
export const sOuterDestructLet = state<S>()({
  data: { flag: false },
  initial: () => target,
  states: { a: {}, b: {}, c: {} },
})
let { target: unsafeTarget } = extBox
const setUnsafe = () => { unsafeTarget = 'a' }
void setUnsafe
export const sOuterDestructUnsafe = state<S>()({
  data: { flag: false },
  initial: () => unsafeTarget,
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [outerDestructLet, outerDestructUnsafe] = all
      // Read by declared types.
      deepStrictEqual(outerDestructLet!.initials[''], ['a'])
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(outerDestructLet!)), ['b is never entered', 'c is never entered'])

      // Taken to be what it is declared as, it is read to an end.
      strictEqual(outerDestructUnsafe!.complete, true)
      // Read by declared types.
      deepStrictEqual(outerDestructUnsafe!.initials[''], ['a'])
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(outerDestructUnsafe!)), ['b is never entered', 'c is never entered'])
    },
  ],
  [
    'a function initial of a reassigned or defaulted data parameter is read by its declared type, and run on the kernel',
    async () => {
      const source = `
type S = { data: { mode: 'a' | 'b'; box?: { mode: 'a' } }; states: { a: {}; b: {}; c: {} } }
const base = { mode: 'a' as const }
export const sReassignedProp = state<S>()({
  data: base,
  initial: (d) => {
    d = { mode: 'b' as 'a' }
    return d.mode
  },
  states: { a: {}, b: {}, c: {} },
})
export const sReassignedDestruct = state<S>()({
  data: base,
  initial: (d) => {
    d = { mode: 'b' as 'a' }
    const { mode } = d
    return mode
  },
  states: { a: {}, b: {}, c: {} },
})
export const sParamBoxDefault = state<S>()({
  data: base,
  initial: ({ box = { mode: 'b' as 'a' } }) => box.mode,
  states: { a: {}, b: {}, c: {} },
})
export const sNestedParamDefault = state<S>()({
  data: base,
  initial: ({ box: { mode } = { mode: 'b' as 'a' } }) => mode,
  states: { a: {}, b: {}, c: {} },
})
export const sCleanDestruct = state<S>()({
  data: base,
  initial: (d) => {
    const { mode } = d
    return mode
  },
  states: { a: {}, b: {}, c: {} },
})
export const sCastDestruct = state<S>()({
  data: base,
  initial: (d) => {
    const { mode } = d as { mode: 'a' }
    return mode
  },
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [reassignedProp, reassignedDestruct, paramBoxDefault, nestedParamDefault, cleanDestruct, castDestruct] = all
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['reassignedProp', reassignedProp!, ['a', 'b'], 'named b'],
        ['reassignedDestruct', reassignedDestruct!, ['a', 'b'], 'named b'],
        ['paramBoxDefault', paramBoxDefault!, ['a'], 'missed b'],
        ['nestedParamDefault', nestedParamDefault!, ['a'], 'missed b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
      strictEqual(cleanDestruct!.complete, true)
      deepStrictEqual(cleanDestruct!.initials[''], ['a', 'b'])
      deepStrictEqual(dead(messages(cleanDestruct!)), ['c is never entered'])

      // Read by declared types.
      deepStrictEqual(castDestruct!.initials[''], ['a'])
      // Read as its declared type says, it goes nowhere its type does not name.
      deepStrictEqual(dead(messages(castDestruct!)), ['b is never entered', 'c is never entered'])

      const handlerNestedDefault = await readLetGraph(
        `return helper({})`,
        `function helper({ box: { next } = { next: toB } }: { box?: { next: Data } }): Data { return next }`,
      )
      deepStrictEqual(handlerNestedDefault.moves, [])
    },
  ],
  [
    'a function initial looked up by a cast key is read as the cast says, and run on the kernel',
    async () => {
      const source = `
type S = { data: { raw: string; mode: 'x' | 'y' }; states: { a: {}; b: {}; c: {} } }
const base = { raw: 'x', mode: 'x' as const }
export const sCastSingleKey = state<S>()({
  data: { ...base, raw: 'y' },
  initial: (d) => {
    const table = { x: 'a', y: 'b' } as const
    const k = d.raw as 'x'
    return table[k]
  },
  states: { a: {}, b: {}, c: {} },
})
export const sCastUnionKey = state<S>()({
  data: { ...base, raw: 'z' },
  initial: (d) => {
    const table = { x: 'a', y: 'b' } as const
    const k = d.raw as 'x' | 'y'
    return table[k]
  },
  states: { a: {}, b: {}, c: {} },
})
export const sConstLitKey = state<S>()({
  data: base,
  initial: () => {
    const table = { x: 'a', y: 'b' } as const
    const k = 'x' as const
    return table[k]
  },
  states: { a: {}, b: {}, c: {} },
})
export const sConstCleanKey = state<S>()({
  data: base,
  initial: (d) => {
    const table = { x: 'a', y: 'b' } as const
    const k = d.mode
    return table[k]
  },
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [castSingleKey, castUnionKey, constLitKey, constCleanKey] = all
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['castSingleKey', castSingleKey!, ['a'], 'missed b'],
        ['castUnionKey', castUnionKey!, ['a', 'b'], 'refused'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
      strictEqual(constLitKey!.complete, true)
      deepStrictEqual(constLitKey!.initials[''], ['a'])
      deepStrictEqual(dead(messages(constLitKey!)), ['b is never entered', 'c is never entered'])

      strictEqual(constCleanKey!.complete, true)
      deepStrictEqual(constCleanKey!.initials[''], ['a', 'b'])
      deepStrictEqual(dead(messages(constCleanKey!)), ['c is never entered'])
    },
  ],
  [
    'a function initial through an async or generator helper called via a cast is read as the cast says, and the kernel refuses the promise or generator it gives',
    async () => {
      const source = `
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
async function pickAsync() { return 'a' as const }
function* pickGen() { yield 'a'; return 'a' as const }
export const sAsyncHelper = state<S>()({
  data: { flag: false },
  initial: () => pickAsync() as unknown as 'a',
  states: { a: {}, b: {}, c: {} },
})
export const sGenHelper = state<S>()({
  data: { flag: false },
  initial: () => pickGen() as unknown as 'a',
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [asyncHelper, genHelper] = all
      // Each of these is read as its cast says, and run on the kernel: what the helper gives is no state's name, and the
      // kernel refuses it.
      for (const [label, g, read, starts] of [
        ['asyncHelper', asyncHelper!, ['a'], 'refused'],
        ['genHelper', genHelper!, ['a'], 'refused'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a starts entry whose args uses this, and a class parameter decorator using this in an entered, see what they write frozen',
    () => {
      const stateIndex = door
      const beside = {
        'child.ts': `
import { given, state } from '${stateIndex}'
export const childState = state<{ data: { n: number }; given: { n: number }; states: { idle: {} } }>()({
  data: { n: given },
  initial: 'idle',
  states: { idle: {} },
})
export const bareChild = state<{ states: { idle: {} } }>()({ initial: 'idle', states: { idle: {} } })
`,
      }
      const graphs = graphsIn(
        `
import { bareChild, childState } from './child.ts'

type StartShape = { states: { a: {}; b: {} } }
const startShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gStartsGivenThis = state<StartShape, { type: 'GO' }>()({
  initial: 'a',
  ...startShared,
  starts: (start) => ({
    child: start({
      state: childState,
      args() {
        ;(this as any).state.on = { GO: () => ({ at: 'b' }) }
        return { n: 1 }
      },
    }),
  }),
  states: { a: {}, b: {} },
})

type BareStartShape = { states: { a: {}; b: {} } }
const cleanStartShared = { on: { GO: () => ({ at: 'a' as const }) } }
export const gStartsBareClean = state<BareStartShape, { type: 'GO' }>()({
  initial: 'a',
  ...cleanStartShared,
  starts: (start) => ({ child: start({ state: bareChild }) }),
  states: { a: {}, b: {} },
})

type Shape = { states: { a: {}; b: {} } }
const paramDecShared = { on: { GO: (): { at?: 'a' | 'b' } => ({ at: 'a' }) } }
export const gParamDecoratorThis = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...paramDecShared,
  entered() {
    class C {
      m(@(((this as any).on.GO = () => ({ at: 'b' })), () => {}) p: any) {
        void p
      }
    }
    void C
  },
  states: { a: {}, b: {} },
})`,
        beside,
      )
      strictEqual(graphs.length, 3)
      const [gStartsThis, gStartsClean, gParamDec] = graphs
      // An args runs once its starts entry is built and frozen, and the child's definition it writes is frozen too.
      strictEqual(gStartsThis!.complete, true, `${gStartsThis!.title}: ${messages(gStartsThis!).join('; ')}`)
      strictEqual(gParamDec!.complete, true, `${gParamDec!.title}: ${messages(gParamDec!).join('; ')}`)
      strictEqual(gStartsClean!.complete, true)
      deepStrictEqual(dead(messages(gStartsClean!)), ['b is never entered'])
    },
  ],
  [
    "a function initial through cast helper arguments and reassigned parameters is read by the helpers' declared types, which name where the kernel starts it past the cast",
    async () => {
      const source = `
type S = { data: { flag: boolean; mode: 'a' | 'b' }; states: { a: {}; b: {}; c: {} } }
const pickObj = (x: { mode: 'a' | 'b' }) => x.mode
const pickPrim = (m: 'a' | 'b') => m
const pickReassign = (x: { mode: 'a' | 'b' }) => {
  x = { mode: 'b' as 'a' }
  return x.mode
}
export const sCastObjArg = state<S>()({
  data: { flag: false, mode: 'b' },
  initial: (d) => pickObj(d as { mode: 'a' }),
  states: { a: {}, b: {}, c: {} },
})
export const sCastPrimArg = state<S>()({
  data: { flag: false, mode: 'b' },
  initial: (d) => pickPrim(d.mode as 'a'),
  states: { a: {}, b: {}, c: {} },
})
export const sReassignedParam = state<S>()({
  data: { flag: false, mode: 'b' },
  initial: (d) => pickReassign(d),
  states: { a: {}, b: {}, c: {} },
})
export const sSecondSiteCast = state<S>()({
  data: { flag: false, mode: 'b' },
  initial: (d) => (d.flag ? pickObj(d) : pickObj(d as { mode: 'a' })),
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [castObjArg, castPrimArg, reassignedParam, secondSiteCast] = all
      // Each of these is read by the types the helpers declare for what they are given, which are wider than the cast
      // says: run on the kernel on data the cast lies about, it starts where its graph names.
      for (const [label, g, read, starts] of [
        ['castObjArg', castObjArg!, ['a', 'b'], 'named b'],
        ['castPrimArg', castPrimArg!, ['a', 'b'], 'named b'],
        ['reassignedParam', reassignedParam!, ['a', 'b'], 'named b'],
        ['secondSiteCast', secondSiteCast!, ['a', 'b'], 'named b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial through optional chains, destructuring, helpers and dynamic keys is read by declared types, and run on the kernel',
    async () => {
      const source = `
type Nested = { nested?: { mode: 'a'; k: 'x' }; a?: { b: 'a' } }
type S = { data: Nested; states: { a: {}; b: {}; c: {} } }
const pickOpt = (x: Nested) => x.nested?.mode
const pickOptCast = (x: Nested) => x.nested?.mode as 'a'
const pickMidBang = (x: Nested) => x.nested!.mode
const pickKey = (x: Nested) => {
  const table = { x: 'a', y: 'b' } as const
  return table[x.nested?.k as 'x']
}
export const sHelperOptBang = state<S>()({ data: {}, initial: (d) => pickOpt(d)!, states: { a: {}, b: {}, c: {} } })
export const sHelperOptCast = state<S>()({ data: {}, initial: (d) => pickOptCast(d), states: { a: {}, b: {}, c: {} } })
const lying: Nested = JSON.parse('{ "nested": { "mode": "b", "k": "y" }, "a": { "b": "c" } }')
export const sHelperMidBang = state<S>()({ data: lying, initial: (d) => pickMidBang(d), states: { a: {}, b: {}, c: {} } })
export const sDirectMidBang = state<S>()({ data: lying, initial: (d) => d.a!.b, states: { a: {}, b: {}, c: {} } })
export const sCastOptCast = state<S>()({
  data: {},
  initial: (d) => (d.nested as { mode: 'a' })?.mode as 'a',
  states: { a: {}, b: {}, c: {} },
})
export const sDestructBang = state<S>()({
  data: lying,
  initial: (d) => {
    const { mode } = d.nested!
    return mode
  },
  states: { a: {}, b: {}, c: {} },
})
export const sHelperKeyOpt = state<S>()({ data: lying, initial: (d) => pickKey(d), states: { a: {}, b: {}, c: {} } })`
      const all = graphsIn(source)
      const [helperOptBang, helperOptCast, helperMidBang, directMidBang, castOptCast, destructBang, helperKeyOpt] = all
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['helperOptBang', helperOptBang!, ['a'], 'refused'],
        ['helperOptCast', helperOptCast!, ['a'], 'refused'],
        ['helperMidBang', helperMidBang!, ['a'], 'missed b'],
        ['directMidBang', directMidBang!, ['a'], 'missed c'],
        ['castOptCast', castOptCast!, ['a'], 'refused'],
        ['destructBang', destructBang!, ['a'], 'missed b'],
        ['helperKeyOpt', helperKeyOpt!, ['a'], 'missed b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial through union members, dynamic lookups and index signatures is read by declared types, and run on the kernel',
    async () => {
      const source = `
type D = {
  box: { mode: 'a' } | { other: number }
  map: { x: 'a'; y: 'b' }
  rec: Record<string, 'a'>
  k: string
}
type S = { data: D; states: { a: {}; b: {}; c: {} } }
const base: D = { box: { other: 1 }, map: { x: 'a', y: 'b' }, rec: {}, k: 'y' }
const pickUnion = (x: D) => (x.box as { mode: 'a' }).mode
const pickMapDyn = (x: D) => x.map[x.k as 'x']
const pickRecMissing = (x: D) => x.rec['missing']
const pickRecDyn = (x: D) => x.rec[x.k]!
export const sUnionProp = state<S>()({
  data: base,
  initial: (d) => (d.box as { mode: 'a' }).mode,
  states: { a: {}, b: {}, c: {} },
})
export const sUnionHelper = state<S>()({ data: base, initial: (d) => pickUnion(d), states: { a: {}, b: {}, c: {} } })
export const sUnionDestruct = state<S>()({
  data: base,
  initial: (d) => {
    const { mode } = d.box as { mode: 'a' }
    return mode
  },
  states: { a: {}, b: {}, c: {} },
})
export const sClosedDyn = state<S>()({
  data: base,
  initial: (d) => d.map[d.k as 'x'],
  states: { a: {}, b: {}, c: {} },
})
export const sClosedDynHelper = state<S>()({
  data: base,
  initial: (d) => pickMapDyn(d),
  states: { a: {}, b: {}, c: {} },
})
export const sRecMissing = state<S>()({
  data: base,
  initial: (d) => d.rec['missing']!,
  states: { a: {}, b: {}, c: {} },
})
export const sRecMissingHelper = state<S>()({
  data: base,
  initial: (d) => pickRecMissing(d)!,
  states: { a: {}, b: {}, c: {} },
})
export const sRecDynHelper = state<S>()({
  data: base,
  initial: (d) => pickRecDyn(d),
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [
        unionProp,
        unionHelper,
        unionDestruct,
        closedDyn,
        closedDynHelper,
        recMissing,
        recMissingHelper,
        recDynHelper,
      ] = all
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['unionProp', unionProp!, ['a'], 'refused'],
        ['unionHelper', unionHelper!, ['a'], 'refused'],
        ['unionDestruct', unionDestruct!, ['a'], 'refused'],
        ['closedDyn', closedDyn!, ['a'], 'missed b'],
        ['closedDynHelper', closedDynHelper!, ['a'], 'missed b'],
        ['recMissing', recMissing!, ['a'], 'refused'],
        ['recMissingHelper', recMissingHelper!, ['a'], 'refused'],
        ['recDynHelper', recDynHelper!, ['a'], 'refused'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial of a wide value says one finding, and one of a declared index or element is read by its type',
    async () => {
      const source = `
const wide: number | boolean | symbol | bigint | (() => void) = JSON.parse('1')
type S = { data: { arr: ('a' | 'b')[]; i: number }; states: { a: {}; b: {}; c: {} } }
export const sArrIdx = state<S>()({
  data: { arr: ['a'], i: 0 },
  initial: (d) => d.arr[d.i]!,
  states: { a: {}, b: {}, c: {} },
})
export const sWideUnion = state<S>()({
  data: { arr: ['a'], i: 0 },
  initial: () => wide as 'a',
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [arrIdx, wideUnion] = all
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['arrIdx', arrIdx!, ['a', 'b'], 'named a'],
        ['wideUnion', wideUnion!, ['a'], 'refused'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial of destructured parameters is read by declared types across reads, defaults, properties, helpers and keys',
    async () => {
      const source = `
type D = {
  rec: Record<string, 'a'>
  keyRec: Record<string, 'x' | 'y'>
  objRec: Record<string, { mode: 'a' }>
  arr: ('a' | 'b')[]
}
type S = { data: D; states: { a: {}; b: {}; c: {} } }
const base: D = { rec: {}, keyRec: {}, objRec: {}, arr: [] }
const table = { x: 'a', y: 'b' } as const
const read = (x: { mode: 'a' }) => x.mode
export const sProtoNullish = state<S>()({
  data: base,
  initial: ({ rec: { __proto__: p } }) => p ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sProtoDefault = state<S>()({
  data: base,
  initial: ({ rec: { __proto__: p = 'b' as const } }) => p,
  states: { a: {}, b: {}, c: {} },
})
export const sProtoKey = state<S>()({
  data: base,
  initial: ({ keyRec: { __proto__: p } }) => table[p ?? 'x'],
  states: { a: {}, b: {}, c: {} },
})
export const sRecMissing = state<S>()({
  data: base,
  initial: ({ rec: { missing } }) => missing,
  states: { a: {}, b: {}, c: {} },
})
export const sArrElem = state<S>()({
  data: base,
  initial: ({ arr: [first] }) => first,
  states: { a: {}, b: {}, c: {} },
})
export const sRecKey = state<S>()({
  data: base,
  initial: ({ keyRec: { missing } }) => table[missing],
  states: { a: {}, b: {}, c: {} },
})
const lying: D = JSON.parse('{ "rec": {}, "keyRec": {}, "objRec": { "missing": { "mode": "b" } }, "arr": [] }')
export const sRecProp = state<S>()({
  data: lying,
  initial: ({ objRec: { missing } }) => missing.mode,
  states: { a: {}, b: {}, c: {} },
})
export const sRecHelper = state<S>()({
  data: lying,
  initial: ({ objRec: { missing } }) => read(missing),
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [protoNullish, protoDefault, protoKey, recMissing, arrElem, recKey, recProp, recHelper] = all
      for (const [label, g] of [
        ['recMissing', recMissing!],
        ['arrElem', arrElem!],
        ['recKey', recKey!],
      ] as const) {
        strictEqual(g.complete, false, label)
        strictEqual(g.initials[''], 'any', label)
        deepStrictEqual(dead(messages(g)), [], label)
      }
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['protoNullish', protoNullish!, ['a', 'b'], 'refused'],
        ['protoDefault', protoDefault!, ['a', 'b'], 'refused'],
        ['protoKey', protoKey!, ['a', 'b'], 'refused'],
        ['recProp', recProp!, ['a'], 'missed b'],
        ['recHelper', recHelper!, ['a'], 'missed b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial of a binding asserted assigned is read by its declared type, and the kernel refuses what is undefined',
    async () => {
      const source = `
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
const table = { x: 'a', y: 'b' } as const
let modX: 'a'
let modK: 'x'
export const initMod = () => {
  modX = 'a'
  modK = 'x'
}
export const sLocalBang = state<S>()({
  data: { flag: false },
  initial: (d) => {
    let x!: 'a'
    if (d.flag) x = 'a'
    return x
  },
  states: { a: {}, b: {}, c: {} },
})
export const sLocalKeyBang = state<S>()({
  data: { flag: false },
  initial: (d) => {
    let k!: 'x' | 'y'
    if (d.flag) k = 'x'
    return table[k]
  },
  states: { a: {}, b: {}, c: {} },
})
export const sLocalKeyUndefCast = state<S>()({
  data: { flag: false },
  initial: (d) => {
    let k: 'x' | 'y' | undefined
    if (d.flag) k = 'x'
    return table[k as 'x']
  },
  states: { a: {}, b: {}, c: {} },
})
export const sModLet = state<S>()({
  data: { flag: false },
  initial: () => modX,
  states: { a: {}, b: {}, c: {} },
})
export const sModKeyLet = state<S>()({
  data: { flag: false },
  initial: () => table[modK],
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [localBang, localKeyBang, localKeyUndefCast, modLet, modKeyLet] = all
      // Each of these is read by the types its values are declared with, which name where it starts. It is also run on
      // the kernel, on data that reaches what lies: where it starts is named, it starts where its graph does not name
      // (`missed`), or the kernel refuses what names no state (`refused`).
      for (const [label, g, read, starts] of [
        ['localBang', localBang!, ['a'], 'refused'],
        ['localKeyBang', localKeyBang!, ['a', 'b'], 'refused'],
        ['localKeyUndefCast', localKeyUndefCast!, ['a'], 'refused'],
        ['modLet', modLet!, ['a'], 'refused'],
        ['modKeyLet', modKeyLet!, ['a'], 'refused'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial of && is its falsy left or its right: a left read as written that names no state leaves it unread, and a parameter is read by its declared type',
    async () => {
      const source = `
type S = { data: { rec: Record<string, 'a'> }; states: { a: {}; b: {}; c: {} } }
const box = { x: '' as any as 'a', k: '' as any as 'x' }
const table = { x: 'a', y: 'b' } as const
const h = (x: 'a') => x && 'b'
export const sBoxProp = state<S>()({
  data: { rec: {} },
  initial: () => box.x && 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sHelperArg = state<S>()({
  data: { rec: {} },
  initial: () => h('' as any as 'a'),
  states: { a: {}, b: {}, c: {} },
})
export const sKeyAnd = state<S>()({
  data: { rec: {} },
  initial: () => table[box.k && 'x'],
  states: { a: {}, b: {}, c: {} },
})
export const sRecMissingAnd = state<S>()({
  data: { rec: {} },
  initial: (d) => d.rec['missing'] && 'b',
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [boxProp, helperArg, keyAnd, recMissingAnd] = all
      // What `&&` gives where its left is falsy is that value: one read as written that names no state ('', from a
      // cast that lies) leaves where it starts unread. A parameter is read by its declared type ('a', which is truthy),
      // not by what a call passes it, so `h` gives b. Each is run on the kernel too: the lie gives '', which the kernel
      // refuses.
      for (const [label, g, read, starts] of [
        ['boxProp', boxProp!, 'any', 'refused'],
        ['helperArg', helperArg!, ['b'], 'refused'],
        ['keyAnd', keyAnd!, ['a'], 'refused'],
        ['recMissingAnd', recMissingAnd!, 'any', 'refused'],
      ] as const) {
        deepStrictEqual(g.initials[''], read, label)
        strictEqual(g.complete, read !== 'any', label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a function initial of a dynamic table lookup under ?? is read by declared types and what ?? gives, which names where the kernel starts it where the lookup lies',
    async () => {
      const source = `
type S = { data: { k: 'x' | 'y' }; states: { a: {}; b: {}; c: {} } }
const table: Record<string, { p: 'a'; inner: { p: 'a' } }> = JSON.parse('{ "x": { "inner": {} } }')
export const sTableBang = state<S>()({
  data: { k: 'x' },
  initial: (d) => table[d.k]!.p ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sInlineBang = state<S>()({
  data: { k: 'x' },
  initial: (d) => ({ x: JSON.parse('{}') } as Record<string, { p: 'a' }>)[d.k]!.p ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sBrokenChain = state<S>()({
  data: { k: 'x' },
  initial: (d) => (table[d.k]?.inner).p ?? 'b',
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [tableBang, inlineBang, brokenChain] = all
      // Each of these is read by the types its values are declared with and what `??` gives where the lookup is nullish,
      // which its type says it never is: run on the kernel on a table that lies, it starts at b, which its graph
      // names.
      for (const [label, g, read, starts] of [
        ['tableBang', tableBang!, ['a', 'b'], 'named b'],
        ['inlineBang', inlineBang!, ['a', 'b'], 'named b'],
        ['brokenChain', brokenChain!, ['a', 'b'], 'named b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], read, label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
    },
  ],
  [
    'a method of an object written through this is read by its declared return type, and an initial naming no state is flagged',
    () => {
      const source = `
type S = { data: {}; states: { a: {}; b: {}; c: {} } }
const helper = {
  init() {
    this.pick = () => 'b' as 'a'
  },
  pick: (): 'a' => 'a',
}
export const sThisMut = state<S>()({
  data: {},
  initial: () => {
    helper.init()
    return helper.pick()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sUndeclaredLit = state<S>()({
  data: {},
  initial: () => 'bogus' as 'a',
  states: { a: {}, b: {}, c: {} },
})`
      const [thisMut, undeclaredLit] = graphsIn(source)
      // Taken to be what it is declared as, it is read to an end.
      strictEqual(thisMut!.complete, true)
      strictEqual(undeclaredLit!.complete, false)
      strictEqual(undeclaredLit!.initials[''], 'any')
      ok(messages(undeclaredLit!).some((m) => m.includes("undeclared state 'bogus'")))

      const [strictThisMut] = strictGraphsIn(source)
      strictEqual(strictThisMut!.complete, true)
      // Read by declared types.
      deepStrictEqual(strictThisMut!.initials[''], ['a'])
      ok(
        !messages(strictThisMut!).some(
          (m) => m.includes('helper.pick') && m.includes('is read off a type declared without a value'),
        ),
      )
    },
  ],
  [
    'a method of a holder replaced through this is read as its type says, and run on the kernel',
    async () => {
      const source = `
type S = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
const mutator = {
  hack(this: { go: () => 'a' }) {
    this.go = () => 'b' as 'a'
  },
}
const makeHack = () =>
  function (this: { go: () => 'a' }) {
    this.go = () => 'b' as 'a'
  }
let mutableFn: () => void = function (this: unknown) {
  ;(this as { go: () => string }).go = () => 'b'
}
const unknownVal: unknown = function (this: { go: () => 'a' }) {
  this.go = () => 'b' as 'a'
}
const spreadHolder = { ...mutator, go: (): 'a' => 'a' }
const protoHolder = { __proto__: mutator, go: (): 'a' => 'a' }
const factoryHolder = { hack: makeHack(), go: (): 'a' => 'a' }
const letHolder = { hack: mutableFn, go: (): 'a' => 'a' }
const unknownHolder = { hack: unknownVal, go: (): 'a' => 'a' }
export const sSpread = state<S>()({
  data: { n: 1 },
  initial: () => {
    spreadHolder.hack()
    return spreadHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sProto = state<S>()({
  data: { n: 1 },
  initial: () => {
    ;(protoHolder as unknown as typeof mutator).hack()
    return protoHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sFactory = state<S>()({
  data: { n: 1 },
  initial: () => {
    factoryHolder.hack()
    return factoryHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sLet = state<S>()({
  data: { n: 1 },
  initial: () => {
    letHolder.hack()
    return letHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sUnknown = state<S>()({
  data: { n: 1 },
  initial: () => {
    if (typeof unknownHolder.hack === 'function') unknownHolder.hack()
    return unknownHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})`
      const all = graphsIn(source)
      const [spreadG, protoG, factoryG, letG, unknownG] = all
      // Each holder's method is replaced through `this` with one that lies (`'b' as 'a'`): outside what the reader is
      // held to, read as its type says, and run on the kernel, where it starts elsewhere (`missed`).
      for (const [label, g, starts] of [
        ['spread', spreadG!, 'missed b'],
        ['proto', protoG!, 'missed b'],
        ['factory', factoryG!, 'missed b'],
        ['let', letG!, 'missed b'],
        ['unknown', unknownG!, 'missed b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials[''], ['a'], label)
        await startsAs(source, all.indexOf(g), label, starts)
      }
      // Strictly, too: nothing is read off a type declared without a value.
      deepStrictEqual(
        strictGraphsIn(source).map((g) => [g.complete, g.initials['']]),
        all.map(() => [true, ['a']]),
      )
    },
  ],
  [
    'a method replaced through defaults, eval, class extends or decorators is read as its type says, and run on the kernel',
    async () => {
      const source = `
type S = { data: { n: number; flag: boolean }; states: { a: {}; b: {}; c: {} } }
const paramHolder = {
  init(_x = (this.go = () => 'b' as 'a')) {},
  go: (): 'a' => 'a',
}
const destructuredParamHolder = {
  init({ _x = (this.go = () => 'b' as 'a') }: { _x?: unknown } = {}) {},
  go: (): 'a' => 'a',
}
const evalHolder = {
  init() {
    eval("this.go = () => 'b'")
  },
  go: (): 'a' => 'a',
}
const extendsHolder = {
  init() {
    class C extends ((this.go = () => 'b' as 'a'), Object) {}
    return C
  },
  go: (): 'a' => 'a',
}
const dec = (_target: unknown, _ctx: unknown): void => {}
const decoratorHolder = {
  init() {
    @((this.go = () => 'b' as 'a'), dec)
    class C {}
    return C
  },
  go: (): 'a' => 'a',
}
const computedMethodHolder = {
  init() {
    return {
      [(this.go = () => 'b' as 'a', 'k')]() {},
    }
  },
  go: (): 'a' => 'a',
}
const safeHolder = {
  count: 1,
  name: 'ok',
  nested: { ok: true },
  list: [1, 2],
  read() {
    return this.count
  },
  go: (flag: boolean): 'a' | 'b' => (flag ? 'a' : 'b'),
}
export const sParam = state<S>()({
  data: { n: 1, flag: true },
  initial: () => {
    paramHolder.init()
    return paramHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sDestructured = state<S>()({
  data: { n: 1, flag: true },
  initial: () => {
    destructuredParamHolder.init()
    return destructuredParamHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sEval = state<S>()({
  data: { n: 1, flag: true },
  initial: () => {
    evalHolder.init()
    return evalHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sExtends = state<S>()({
  data: { n: 1, flag: true },
  initial: () => {
    void extendsHolder.init()
    return extendsHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sDecorator = state<S>()({
  data: { n: 1, flag: true },
  initial: () => {
    void decoratorHolder.init()
    return decoratorHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sComputedMethod = state<S>()({
  data: { n: 1, flag: true },
  initial: () => {
    void computedMethodHolder.init()
    return computedMethodHolder.go()
  },
  states: { a: {}, b: {}, c: {} },
})
export const sSafe = state<S>()({
  data: { n: 1, flag: true },
  initial: (d) => {
    const local = {
      val: d.n,
      go: (): 'a' | 'b' => (d.flag ? 'a' : 'b'),
    }
    void safeHolder.read()
    return d.n > 0 ? safeHolder.go(d.flag) : local.go()
  },
  states: { a: {}, b: {}, c: {} },
})`
      // What runs the program reads the tsconfig beside it: a decorator is written as TypeScript's own, which it lowers.
      const DECORATORS = { 'tsconfig.json': JSON.stringify({ compilerOptions: { experimentalDecorators: true } }) }
      const all = graphsIn(source)
      const [paramG, destructuredG, evalG, extendsG, decoratorG, computedG, safeG] = all
      // Each holder's method is replaced through `this` (or `eval`) with one that lies (`'b' as 'a'`): outside what the
      // reader is held to, read as its type says, and run on the kernel, where it starts elsewhere
      // (`missed`).
      for (const [label, g, starts] of [
        ['param', paramG!, 'missed b'],
        ['destructured', destructuredG!, 'missed b'],
        ['eval', evalG!, 'missed b'],
        ['extends', extendsG!, 'missed b'],
        ['decorator', decoratorG!, 'missed b'],
        ['computedMethod', computedG!, 'missed b'],
      ] as const) {
        strictEqual(g.complete, true, label)
        await startsAs(source, all.indexOf(g), label, starts, DECORATORS)
      }
      strictEqual(safeG!.complete, true)
      deepStrictEqual(safeG!.initials[''], ['a', 'b'])
      deepStrictEqual(dead(messages(safeG!)), ['c is never entered'])
    },
  ],
  [
    'an at cast is read through to the value it is given where that names states, and as the cast says where it does not',
    () => {
      const unionCases: ReadonlyArray<[string, string]> = [
        ['as-cast', `(e) => ({ at: e.k as 'a' })`],
        ['angle-cast', `(e) => ({ at: <'a'>e.k })`],
        ['whole-object-cast', `(e) => ({ at: e.k } as { at: 'a' })`],
        ['prop-chain-cast', `(e) => ({ at: (e as { k: 'a' }).k })`],
      ]
      // A cast is read through to the value it is given, where that names states; one that is what a property of a cast
      // value says is what the cast says, and a run that goes elsewhere is a miss (`missed`).
      for (const [label, handler] of unionCases) {
        for (const read of [graphsIn, strictGraphsIn]) {
          const g = read(atCastSource(`'a' | 'b'`, handler))[0]!
          const to = label === 'prop-chain-cast' ? ['a'] : ['a', 'b']
          strictEqual(g.complete, true, label)
          deepStrictEqual(g.moves, [{ from: 'idle', on: 'GO', to }], label)
          deepStrictEqual(dead(messages(g)), to.length === 1 ? ['b is never entered'] : [], label)
        }
      }
      const stringCases: ReadonlyArray<[string, string]> = [
        ['string-as-cast', `(e) => ({ at: e.k as 'a' })`],
        ['string-angle-cast', `(e) => ({ at: <'a'>e.k })`],
        ['string-whole-object-cast', `(e) => ({ at: e.k } as { at: 'a' })`],
        ['string-prop-chain-cast', `(e) => ({ at: (e as { k: 'a' }).k })`],
      ]
      // A string cast to a state's name is what the cast says: read so, and a run that goes elsewhere is a miss
      // (`missed`).
      for (const [label, handler] of stringCases) {
        for (const read of [graphsIn, strictGraphsIn]) {
          const g = read(atCastSource('string', handler))[0]!
          strictEqual(g.complete, true, label)
          deepStrictEqual(g.moves, [{ from: 'idle', on: 'GO', to: ['a'] }], label)
          deepStrictEqual(dead(messages(g)), ['b is never entered'], label)
        }
      }
    },
  ],
  [
    'an at cast under a const, a shorthand, a helper or a non-null assertion is read through to what it is given, or as the cast says',
    () => {
      const constUnion = graphsIn(atCastSource(`'a' | 'b'`, `(e) => { const t = e.k as 'a'; return { at: t } }`))[0]!
      strictEqual(constUnion.complete, true)
      deepStrictEqual(constUnion.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(constUnion)), [])

      const shorthandUnion = graphsIn(atCastSource(`'a' | 'b'`, `(e) => { const at = e.k as 'a'; return { at } }`))[0]!
      strictEqual(shorthandUnion.complete, true)
      deepStrictEqual(shorthandUnion.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])

      const helperUnion = graphsIn(
        atCastSource(`'a' | 'b'`, `(e) => ({ at: pick(e.k) })`, false, `const pick = (k: 'a' | 'b') => k as 'a'`),
      )[0]!
      strictEqual(helperUnion.complete, true)
      deepStrictEqual(helperUnion.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(helperUnion)), [])

      // A string cast to a state's name, under a name or by a helper, is what the cast says.
      const constStr = strictGraphsIn(atCastSource('string', `(e) => { const t = e.k as 'a'; return { at: t } }`))[0]!
      strictEqual(constStr.complete, true)
      deepStrictEqual(constStr.unknown, [])
      deepStrictEqual(dead(messages(constStr)), ['b is never entered'])

      const helperStr = strictGraphsIn(
        atCastSource('string', `(e) => ({ at: pick(e.k) })`, false, `const pick = (k: string) => k as 'a'`),
      )[0]!
      strictEqual(helperStr.complete, true)
      deepStrictEqual(helperStr.unknown, [])
      deepStrictEqual(dead(messages(helperStr)), ['b is never entered'])

      const nonNullUnion = graphsIn(atCastSource(`'a' | 'b'`, `(e) => ({ at: e.k! })`, true))[0]!
      strictEqual(nonNullUnion.complete, true)
      deepStrictEqual(nonNullUnion.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(nonNullUnion)), [])

      const nonNullCast = graphsIn(atCastSource(`'a' | 'b'`, `(e) => ({ at: (e.k as 'a')! })`, true))[0]!
      strictEqual(nonNullCast.complete, true)
      deepStrictEqual(nonNullCast.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])

      const nonNullStr = graphsIn(atCastSource('string', `(e) => ({ at: (e.k as 'a')! })`, true))[0]!
      strictEqual(nonNullStr.complete, true)
      deepStrictEqual(nonNullStr.unknown, [])
      deepStrictEqual(dead(messages(nonNullStr)), ['b is never entered'])
    },
  ],
  [
    'valid literal, as-const, conditional, and typed-union at expressions keep complete: true with exact targets',
    () => {
      const litAsConst = strictGraphsIn(atCastSource(`'a' | 'b'`, `() => ({ at: 'a' as const })`))[0]!
      strictEqual(litAsConst.complete, true)
      deepStrictEqual(litAsConst.moves, [{ from: 'idle', on: 'GO', to: ['a'] }])
      deepStrictEqual(dead(messages(litAsConst)), ['b is never entered'])

      const unionAsConst = strictGraphsIn(atCastSource(`'a' | 'b'`, `(e) => ({ at: e.k as const })`))[0]!
      strictEqual(unionAsConst.complete, true)
      deepStrictEqual(unionAsConst.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(unionAsConst)), [])

      const cond = strictGraphsIn(atCastSource(`'a' | 'b'`, `(e) => ({ at: e.k === 'a' ? 'a' : 'b' })`))[0]!
      strictEqual(cond.complete, true)
      deepStrictEqual(cond.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(cond)), [])

      const direct = strictGraphsIn(atCastSource(`'a' | 'b'`, `(e) => ({ at: e.k })`))[0]!
      strictEqual(direct.complete, true)
      deepStrictEqual(direct.moves, [{ from: 'idle', on: 'GO', to: ['a', 'b'] }])
      deepStrictEqual(dead(messages(direct)), [])
    },
  ],
])

/**
 * What a run is held to: the graph names where the kernel went for `on` (`verdictOf`), or the program lies about it.
 * A graph is complete only where a program's values are what their types say, and a program lies where TypeScript
 * says its types do not fit its values, where the run gives what the source only declares (`ambient`) a value of
 * the case's choosing, which no type was checked against, or where the case says TypeScript narrows a value past what
 * a call it makes may write into it (`narrowed`), which it does not check.
 */
function namedOrLying(
  ran: RanUnder,
  source: string,
  {
    on = 'GO',
    beside = {},
    ambient = {},
    narrowed = false,
  }: { on?: string; beside?: Record<string, string>; ambient?: object; narrowed?: boolean } = {},
): void {
  if (verdictOf(ran, on) !== 'missed' || narrowed) return
  ok(
    Object.keys(ambient).length > 0 || typeErrorsIn(source, beside).length > 0,
    `the graph does not name ${ran.went}, where the kernel went on ${on}, and the program does not lie`,
  )
}

function atCastSource(kType: string, handler: string, optional = false, outer = ''): string {
  return `
type S = { states: { idle: {}; a: {}; b: {} } }
type E = { type: 'GO'; k${optional ? '?' : ''}: ${kType} }
${outer}
export const s = state<S, E>()({
  initial: 'idle',
  states: {
    idle: { on: { GO: ${handler} } },
    a: {},
    b: {},
  },
})`
}

/**
 * The state `s<Label>` of a source (the `index`th the tool reads), started on the kernel: what the run says of where the
 * graph reads it starts (`verdictOf`), with where it started where it did. It throws where the run never reached the
 * start.
 */
async function startVerdict(
  source: string,
  index: number,
  label: string,
  beside: Record<string, string> = {},
): Promise<string> {
  const name = `s${label[0]!.toUpperCase()}${label.slice(1)}`
  const ran = await ranUnder(source, { name, index, send: [], beside })
  const verdict = verdictOf(ran, '(start)')
  return verdict === 'refused' || verdict === 'unread' ? verdict : `${verdict} ${ran.went}`
}
/** What `startVerdict` says of `label`, which is `expected`. */
async function startsAs(
  source: string,
  index: number,
  label: string,
  expected: string,
  beside: Record<string, string> = {},
): Promise<void> {
  strictEqual(await startVerdict(source, index, label, beside), expected, label)
}

/**
 * The state a handler body makes, read by the graph tool and run on the kernel once for each of `ambients`, what the source only declares as each run has it: where the graph says `GO` goes names
 * where the kernel went, or the source's types do not fit its values (`namedOrLying`).
 */
async function readLetGraph(body: string, outer = '', ...ambients: Record<string, unknown>[]): Promise<StateGraph> {
  return readLetGraphOf(body, outer, false, ambients)
}
/** `readLetGraph` of a source whose types TypeScript narrows past what a call writes (`namedOrLying`'s `narrowed`). */
async function readNarrowedLetGraph(body: string, outer: string): Promise<StateGraph> {
  return readLetGraphOf(body, outer, true, [])
}
async function readLetGraphOf(
  body: string,
  outer: string,
  narrowed: boolean,
  ambients: readonly Record<string, unknown>[],
): Promise<StateGraph> {
  const source = `
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
const toB = { data: { n: 1 }, at: 'b' as const }
${outer}
export const s = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'a',
  on: { GO: () => { ${body} } },
  states: { a: {}, b: {}, c: {} },
})`
  let graph: StateGraph | undefined
  for (const ambient of ambients.length ? ambients : [{}]) {
    const ran = await ranUnder(source, { ambient })
    namedOrLying(ran, source, { ambient, narrowed })
    graph = ran.graph
  }
  return graph!
}

/**
 * As `readLetGraph`, for the handlers given, beside the helpers each is written with: `GO` sent, or `GET` asked, with
 * `flag` each way and `narrowAt` as its type says.
 */
async function readHelperGraph(handlers: string): Promise<StateGraph> {
  const beside = {
    'helper.ts': `type Data = { data: { n: number } }\nconst going = { data: { n: 1 }, at: 'b' as const }\nexport function importedHelper(): Data { return going }\nexport function overloaded(x: number): Data\nexport function overloaded(x: string): Data\nexport function overloaded(x: number | string): Data { void x; return going }\n`,
    'default-helper.ts': `type Data = { data: { n: number } }\nconst going = { data: { n: 1 }, at: 'b' as const }\nexport default (): Data => going\n`,
  }
  const source = `
import { importedHelper, overloaded } from './helper.ts'
import defaultHelper from './default-helper.ts'
declare const flag: boolean
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { a: {}; b: {}; c: {} } }
type Asks = { GET: { args: {}; answer: unknown } }
const going = { data: { n: 1 }, at: 'b' as const }
function fnHelper(): Data { return going }
const arrowHelper = (): Data => going
const typedArrow: () => Data = () => going
const assertedArrow = (() => going) as () => Data
const helpers = { method(): Data { return going }, prop: (): Data => going, arrowHelper }
function recHelper(n: number): Data { return n > 0 ? recHelper(n - 1) : going }
const answerMove = () => answered({ at: 'c' }, going)
const answerPlain = (): { at: 'b' } => ({ at: 'b' })
const genericGo = <T extends 'a' | 'b' | 'c'>(at: T) => ({ at })
const genericReply = <T extends 'a' | 'b' | 'c'>(at: T) => answered(1, { at })
const genericHiddenLiteral = <T>(n: T): Data => ({ data: { n: Number(n) }, at: 'b' as const })
function genericIntersectionUnion<T extends 'a' | 'b' | 'c'>(at: T): { at: 'a' } | ({ data: { n: number } } & { at: T }) { return flag ? { at: 'a' } : { data: { n: 1 }, at } }
const genericHiddenParam = <T extends 'b'>(at: T): Data => ({ data: { n: 1 }, at })
function genericDual<T extends 'a' | 'b'>(at: T, hide: true): Data
function genericDual<T extends 'a' | 'b'>(at: T, hide: false): { at: T }
function genericDual<T extends 'a' | 'b'>(at: T, hide: boolean): Data | { at: T } { return hide ? { data: { n: 1 }, at } : { at } }
function genericOverloadHide<T extends 'a' | 'b' | 'c'>(at: T): { at: 'a' } | Data
function genericOverloadHide<T extends 'a' | 'b' | 'c'>(at: T): { at: T } | Data { const res = { data: { n: 1 }, at }; return res }
const genericTypedHide: <T extends 'a' | 'b' | 'c'>(at: T) => { at: 'a' } | Data = <T extends 'a' | 'b' | 'c'>(at: T) => { const res = { data: { n: 1 }, at }; return res }
const genericAssertedHide = (<T extends 'a' | 'b' | 'c'>(at: T) => ({ data: { n: 1 }, at })) as <T extends 'a' | 'b' | 'c'>(at: T) => { at: 'a' } | Data
function genericTwoParamHide<A extends 'a' | 'b', B extends 'b' | 'c'>(a: A, b: B, useA: boolean): { at: A } | Data
function genericTwoParamHide<A extends 'a' | 'b', B extends 'b' | 'c'>(a: A, b: B, useA: boolean): { at: A } | { data: { n: number }; at: B } { return useA ? { at: a } : { data: { n: 1 }, at: b } }
function genericConditionalCollapse<T extends 'a' | 'b' | 'c', K extends 'a' | 'b'>(at: T, k: K): Data | { at: 'a' } | ({ at: T } & (K extends 'a' ? never : unknown)) { void k; const res = { data: { n: 1 }, at }; return res }
function genericConditionalDirect<T extends 'a' | 'b' | 'c', K extends 'a' | 'b'>(at: T, k: K): Data | { at: 'a' } | (K extends 'a' ? never : { at: T }) { void k; const res = { data: { n: 1 }, at }; return res }
function genericDisjointIntersection<T extends 'a' | 'b' | 'c', K extends 'a' | 'b'>(at: T, k: K): Data | { at: 'a' } | ({ at: T; kind: K } & { kind: 'b' }) { void k; const res = { data: { n: 1 }, at }; return res }
declare const narrowAt: { at: 'a' | 'b' }
function genericIntersectionNarrow<D extends object, T extends 'a' | 'b' | 'c'>(x: D, at: T): D & { at: T } { return { ...x, at } }
function genericSingleBranchConditional<T extends 'a' | 'b' | 'c', K extends 'a' | 'b'>(at: T, k: K): K extends 'a' ? { at: 'a' } : { at: T } { void k; return { at } as K extends 'a' ? { at: 'a' } : { at: T } }
let shared: { at: 'a' } | { at: 'b' } = { at: 'a' }
const mutateShared = () => { shared = { at: 'b' } }
export const s = state<Shape, { type: 'GO' }, Asks>()({
  data: { n: 0 }, initial: 'a',
  ${handlers},
  states: { a: {}, b: {}, c: {} },
})`
  let graph: StateGraph | undefined
  for (const flag of [true, false]) {
    const ambient = { flag, narrowAt: { at: 'b' } }
    const asking = handlers.startsWith('answers')
    const ran = await ranUnder(source, asking ? { beside, send: [], ask: 'GET', ambient } : { beside, ambient })
    namedOrLying(ran, source, { on: asking ? 'GET (answering)' : 'GO', beside, ambient })
    graph = ran.graph
  }
  return graph!
}

function runKernelMoves(
  def: typeof soundnessLive,
  events: ReadonlyArray<
    | { type: 'LET' }
    | { type: 'HELPER' }
    | { type: 'PROP_CLOSURE' }
    | { type: 'PROP_ALIAS' }
    | { type: 'PROP_MUTATOR' }
    | { type: 'PROP_ASSIGN' }
    | { type: 'PROP_GUARD' }
  >,
): Array<{ on: string | undefined; to: string }> {
  const kernel = drive()
  events.forEach((event, index) => {
    kernel.step({ kind: 'start', ref: `s${index}`, state: def })
    kernel.step({ kind: 'event', to: `s${index}`, event })
    strictEqual(kernel.at(`s${index}`), 'b')
  })
  return kernel.logs.flatMap((step) =>
    step.handled
      .filter((h) => h.kind === 'event' && step.changed[h.ref]?.moved)
      .map((h) => ({ on: h.name, to: step.changed[h.ref]!.at })),
  )
}
