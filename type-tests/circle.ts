// A follow's `updated` and a load's `done` and `progress` may not make their own declaration ask again while its state
// stays active: the kernel would report it as a circle, keep the change and ask it nothing again until a later step
// asks it for something else. The door refuses it first where its types prove the kernel would, and says why, naming
// the declaration, the field and what to write instead: a change that surely sets a field the declaration is surely
// asked from, with no move out of the state, where its `args` always asks for something. It refuses nothing the
// kernel takes but a change that sets a field to what it held, or that leaves `args` giving what it gave, which `same`
// lists. A change that may leave the field out, an `args` that may ask for nothing, a declaration with no `args`, a
// declaration for each key, the field `each` names, an edit, an event raised and handled in the same step and a field
// the types cannot say it is asked from all compile, and the graph reads what of them it can.
//
// Each refusal is under the `@ts-expect-error` that fails the build if it compiles. Every program here is also run:
// `checks/door/circle.test.mjs` hands each, on the reference and on `core/`, what its declaration is delivered, and
// holds that the kernel reports those of `refused`, `unseen`, `raised` and `byValue` as a circle and takes those of
// `accepted` and `same` with no defect.
import { given } from '../contract/index.ts'
import { type Circle, type Refused, state, defineNet } from '../door/index.ts'

type Rows = readonly string[]
type GetAsk = { args: { page: number }; answer: Rows; progress: number }
type Net = {
  here: { svc: { events: never; asks: { GET: GetAsk } } }
  peers: { far: { events: never; asks: { GET: GetAsk } } }
  views: { f: { v: { args: { page: number }; rows: Rows } } }
}
type Data = { page: number; note: string; rows: Rows; keys: Rows; hash: string | null; flow: string | undefined }
type S = {
  data: Data
  initial: 'a'
  states: { a: { initial: 'x'; states: { x: {}; y: {} } }; b: {} }
}
type Raised = { type: 'NEXT'; page: number }
type Child = { given: { id: string }; reports: Raised }

/** What a case's declaration is handed: rows, how its read ended, an update of it, or an event that ends in a step. */
export type Delivers = 'rows' | 'done' | 'progress' | 'call' | 'report'
export interface CircleCase {
  readonly name: string
  readonly delivers: Delivers
  readonly state: object
  /** What it is handed where not the rows the runner hands every case: the rows, or what its read ends with. */
  readonly handed?: unknown
}

const data: Data = { page: 1, note: '', rows: [], keys: ['k'], hash: 'h', flow: 'f' }
const plain = state<S, Raised, {}, Raised>()
const calling = state<S & { calls: { bump: 'single' } }, Raised, {}, Raised>()
const net = defineNet<Net>({ peers: { far: true } }).state<S, Raised, {}, Raised>()
const kid = state<Child, never, {}, Raised>()({
  data: { id: given },
  entered: ({ report }) => void report({ type: 'NEXT', page: 2 }),
})
const read = (): Rows => ['r']
const pageOnly = ['page'] as const
// The compiler can mark either the load or its handler, so keep them together under the same expectation.
const readPage = { from: pageOnly, work: read }
const askPage = { from: pageOnly, done: () => {} }
const setPage = (page: number) => ({ data: { page } })
const maybeFrom: readonly 'page'[] | undefined = ['page'] as readonly 'page'[] | undefined
const yes = true as boolean
const wide: ('page' | 'note')[] = ['page']
const untypedFrom: any = ['page']
const pages: 'page'[] = []
const pageOrNote: ['page' | 'note'] = ['page']
const anyName: [string] = ['page']
/** A state whose data is a table of any fields. */
const indexed = state<{ data: Record<string, number>; initial: 'a'; states: { a: {} } }, Raised, {}, Raised>()
/** A helper typed to change any of the fields, which may leave each out. */
const changed = (fields: Partial<Data>): Partial<Data> => fields
/** Raised and handled after the delivery: the field a declaration is asked from is set here. */
const raising = { NEXT: (event: Raised) => ({ data: { page: event.page } }) }

// What the kernel reports as a circle, and the types prove it
// holds: door.circle-at-compile
export const refused: readonly CircleCase[] = [
  {
    name: 'a follow whose rows set a field it is asked from',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          // @ts-expect-error a follow's rows set the field it is asked from
          updated: (_rows: Rows, { data }) => ({ data: { page: data.page + 1 } }),
        }),
      }),
    }),
  },
  {
    name: 'a load whose done sets a field it is asked from',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        // @ts-expect-error a load's done sets the field it is asked from
        list: load({ ...readPage, args: ({ page }) => page, done: (_outcome, { data }) => setPage(data.page + 1) }),
      }),
    }),
  },
  {
    name: 'a load whose progress sets a field it is asked from',
    delivers: 'progress',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        // @ts-expect-error and so does its progress
        list: load({ ...readPage, args: ({ page }) => page, progress: setPage, done: () => {} }),
      }),
    }),
  },
  {
    name: 'a load that asks, whose done sets a field it is asked from',
    delivers: 'done',
    state: net({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        // @ts-expect-error a load that asks is held alike. TypeScript 7 says the error of its last overload
        list: load('svc', 'GET', {
          from: ['page'],
          args: ({ page }) => ({ page }),
          done: (_ended, { data }) => ({ data: { page: data.page + 1 } }),
        }),
      }),
    }),
  },
  {
    name: 'a load that asks a peer, whose progress sets a field it is asked from',
    delivers: 'progress',
    state: net({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        // @ts-expect-error and its progress, asking a peer
        list: load({ peer: 'far' }, 'GET', { ...askPage, args: ({ page }) => ({ page }), progress: (n) => setPage(n) }),
      }),
    }),
  },
  {
    name: 'a follow of a view the net names, whose rows set a field it is asked from',
    delivers: 'rows',
    state: net({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          // @ts-expect-error a view the net names is followed alike
          updated: (rows) => ({ data: { page: rows.length } }),
        }),
      }),
    }),
  },
  {
    name: 'a follow asked from two fields, whose rows set the second',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page', 'note'],
          args: ({ page, note }) => ({ page, note }),
          // @ts-expect-error each field it names is one
          updated: () => ({ data: { note: 'seen' } }),
        }),
      }),
    }),
  },
  {
    name: 'a follow whose `from` is a constant written `as const`',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: pageOnly,
          args: ({ page }) => ({ page }),
          // @ts-expect-error a list of fixed length held in a constant names its fields as one written out does
          updated: () => ({ data: { page: 9 } }),
        }),
      }),
    }),
  },
  {
    name: 'a handler that sets it on one way through and not on another',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          // @ts-expect-error a change it may return is one the kernel refuses when it is returned
          updated: (rows: Rows) => (rows.length > 0 ? { data: { page: 9 } } : undefined),
        }),
      }),
    }),
  },
  {
    name: 'a move to a state inside the one that declares it',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: {
        a: {
          initial: 'x',
          states: { x: {}, y: {} },
          loads: (load) => ({
            // @ts-expect-error a move that stays inside the state that declares it does not leave it
            list: load({ ...readPage, args: ({ page }) => page, done: () => ({ at: 'a.y', data: { page: 2 } }) }),
          }),
        },
        b: {},
      },
    }),
  },
  {
    name: 'a move anywhere, by a declaration of the root, which is never left',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        // @ts-expect-error the root is never left, so no move of it leaves the state that declares it
        list: load({ ...readPage, args: ({ page }) => page, done: () => ({ at: 'b', data: { page: 2 } }) }),
      }),
    }),
  },
]

// What the kernel takes, and the door takes too
// holds: door.circle-at-compile
export const accepted: readonly CircleCase[] = [
  {
    name: 'a follow whose rows set another field',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          updated: (rows: Rows) => ({ data: { rows } }),
        }),
      }),
    }),
  },
  {
    name: 'a load whose done calls what sets the field it is asked from, which is the fix the refusal names',
    delivers: 'done',
    state: calling({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      calls: ({ single }) => ({
        bump: single({
          work: () => 2,
          done: (outcome) => (outcome.ok ? { data: { page: outcome.value } } : undefined),
        }),
      }),
      loads: (load) => ({
        list: load({
          from: ['page'],
          args: ({ page }) => page,
          work: read,
          done: (_outcome, { call }) => call('bump'),
        }),
      }),
    }),
  },
  {
    name: 'a field one declaration is asked from, set by another',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({ feature: 'f', view: 'v', from: ['page'], args: ({ page }) => ({ page }), updated: () => {} }),
      }),
      loads: (load) => ({ count: load({ work: read, done: () => ({ data: { page: 2 } }) }) }),
    }),
  },
  {
    name: 'a move that leaves the state that declares it',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: {
        a: {
          initial: 'x',
          states: { x: {}, y: {} },
          loads: (load) => ({
            list: load({
              from: ['page'],
              args: ({ page }) => page,
              work: read,
              done: () => ({ at: 'b', data: { page: 2 } }),
            }),
          }),
        },
        b: {},
      },
    }),
  },
  {
    name: 'a move that enters the state that declares it again',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: {
        a: {
          initial: 'x',
          states: { x: {}, y: {} },
          loads: (load) => ({
            list: load({
              from: ['page'],
              args: ({ page }) => page,
              work: read,
              done: () => ({ at: 'a', data: { page: 2 } }),
            }),
          }),
        },
        b: {},
      },
    }),
  },
  {
    name: 'a move to a state around the one that declares it',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: {
        a: {
          initial: 'x',
          states: {
            x: {
              loads: (load) => ({
                list: load({
                  from: ['page'],
                  args: ({ page }) => page,
                  work: read,
                  done: () => ({ at: 'a', data: { page: 2 } }),
                }),
              }),
            },
            y: {},
          },
        },
        b: {},
      },
    }),
  },
  {
    name: 'a load with no `from`, which is asked once',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({ list: load({ work: read, done: () => ({ data: { page: 2 } }) }) }),
    }),
  },
  {
    name: 'a follow whose `from` names nothing',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: [],
          args: () => ({ page: 1 }),
          updated: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'a declaration with no `args`, which asks for the same whatever its fields hold',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          updated: (rows: Rows) => ({ data: { page: rows.length } }),
        }),
      }),
    }),
  },
  {
    name: 'a change that clears the field to `null`, for which its args asks for nothing',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: ['hash'],
          args: ({ hash }) => (hash ? { hash } : null),
          work: read,
          done: () => ({ data: { hash: null, note: 'cleared' } }),
        }),
      }),
    }),
  },
  {
    name: 'a change that clears the field to `undefined`, for which its args asks for nothing',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['flow'],
          args: ({ flow }) => (flow ? { flow } : undefined),
          updated: () => ({ data: { flow: undefined } }),
        }),
      }),
    }),
  },
  {
    name: 'a change to a value for which its args gives `false`',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => page > 0 && { page },
          updated: () => ({ data: { page: 0 } }),
        }),
      }),
    }),
  },
  {
    name: 'a load for each key, whose done drops its own key',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          each: 'keys',
          args: (key) => ({ key }),
          work: read,
          done: (_outcome, { key, data }) => ({ data: { keys: data.keys.filter((one) => one !== key) } }),
        }),
      }),
    }),
  },
  {
    name: 'a load for each key, asked from a field too, whose done drops its own key and sets that field',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          each: 'keys',
          from: ['page'],
          args: (key, { page }) => ({ key, page }),
          work: read,
          done: (_outcome, { key, data: { keys, page } }) => ({
            data: { keys: keys.filter((one) => one !== key), page: page + 1 },
          }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` held in a list that may be of any length, which names no field for certain',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: pages,
          args: () => 1,
          work: read,
          done: (_outcome, { data }) => ({ data: { page: data.page + 1 } }),
        }),
      }),
    }),
  },
  {
    name: 'a load for each key, whose done adds a key and keeps its own',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          each: 'keys',
          args: (key) => ({ key }),
          work: read,
          done: (_outcome, { key }) => ({ data: { keys: [key, 'more'] } }),
        }),
      }),
    }),
  },
  {
    name: 'a follow for each key, whose rows drop every key and set what it no longer asks for',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          each: 'keys',
          from: ['page'],
          args: (key, { page }) => ({ key, page }),
          updated: () => ({ data: { keys: [], ...changed({ page: 5 }) } }),
        }),
      }),
    }),
  },
  {
    name: 'a change made by a helper whose type may leave the field out, and that does',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          updated: (rows: Rows) => ({ data: changed({ rows }) }),
        }),
      }),
    }),
  },
  {
    name: 'an edit of a draft that reads a field it is asked from and writes another',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: ['page'],
          args: ({ page }) => page,
          work: read,
          done: () => ({ data: (draft) => void (draft.note = `${draft.page}`) }),
        }),
      }),
    }),
  },
  {
    name: 'an edit of a draft that changes in place the list `each` names, keeping its own key',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({ each: 'keys', work: read, done: () => ({ data: (draft) => void draft.keys.push('more') }) }),
      }),
    }),
  },
  {
    name: 'a call whose done sets a field its args read, since a call is called and not asked from fields',
    delivers: 'call',
    state: calling({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      calls: ({ single }) => ({
        bump: single({ args: (data) => data.page, work: (page: number) => page, done: () => ({ data: { page: 9 } }) }),
      }),
      on: { NEXT: (_event, { call }) => call('bump') },
    }),
  },
  {
    name: 'a start whose state reports what sets the field it is asked from, which starts it anew',
    delivers: 'report',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      starts: (start) => ({ kid: start({ from: ['page'], args: (data) => ({ id: String(data.page) }), state: kid }) }),
      internal: raising,
    }),
  },
]

// What the kernel reports as a circle and the door does not refuse: a declaration for each key, whose change may drop
// the key it was delivered for, and what the types cannot prove. Each compiles, and the graph says what it reads
// holds: door.circle-at-compile
export const unseen: readonly CircleCase[] = [
  {
    name: 'a load for each key, asked from a field too, whose done sets that field and keeps its own key',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          each: 'keys',
          from: ['page'],
          args: (key, { page }) => ({ key, page }),
          work: read,
          done: (_outcome, { data }) => ({ data: { page: data.page + 1 } }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` of one place that may be one field or another',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: pageOrNote,
          args: ({ page }) => page,
          work: read,
          done: (_outcome, { data }) => ({ data: { page: data.page + 1 } }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` of one place that may be any text, over data whose fields are any text',
    delivers: 'done',
    state: indexed({
      data: { page: 1 },
      initial: 'a',
      states: { a: {} },
      loads: (load) => ({
        list: load({
          from: anyName,
          args: ({ page }) => page ?? 0,
          work: read,
          done: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'a change typed `any`',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({ from: ['page'], args: ({ page }) => page, work: read, done: (): any => ({ data: { page: 2 } }) }),
      }),
    }),
  },
  {
    name: 'a change cast to a type that does not have the field',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          updated: () => ({ data: { page: 2 } }) as unknown as { data: { note: string } },
        }),
      }),
    }),
  },
  {
    name: 'a change made by a helper whose type may leave the field out, and that sets it',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ page }),
          updated: () => ({ data: changed({ page: 2 }) }),
        }),
      }),
    }),
  },
  {
    name: 'an edit of a draft that writes a field it is asked from',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: ['page'],
          args: ({ page }) => page,
          work: read,
          done: () => ({ data: (draft) => void (draft.page += 1) }),
        }),
      }),
    }),
  },
  {
    name: 'an edit of a draft that changes in place a list it is asked from',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: ['rows'],
          args: ({ rows }) => rows.length,
          work: read,
          done: () => ({ data: (draft) => void draft.rows.push('more') }),
        }),
      }),
    }),
  },
  {
    name: 'an edit of a draft cast to `any`',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: ['page'],
          args: ({ page }) => page,
          work: read,
          done: () => ({ data: (draft) => void ((draft as any).page = 2) }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` that may be `undefined`',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: maybeFrom,
          args: (fields) => ({ ...fields }),
          updated: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` that may be one list or another',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: yes ? ['page'] : ['note'],
          args: (fields) => ({ ...fields }),
          updated: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` held in a list that may hold any of its fields',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: wide,
          args: (fields) => ({ ...fields }),
          updated: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'an `args` typed `any`',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }): any => ({ page }),
          updated: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'a `from` typed `any`',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: untypedFrom,
          args: (fields) => ({ ...fields }),
          updated: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
  {
    name: 'fields given outright as type arguments',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load<number, Rows, never, 'page'>({
          from: ['page'],
          args: ({ page }) => page,
          work: read,
          done: () => ({ data: { page: 2 } }),
        }),
      }),
    }),
  },
]

// What the kernel reports as a circle and only the kernel sees: an event a delivery raises, which the step handles
// before it asks again, so that what its handler sets is set in the step that heard the delivery. Each compiles, and
// the graph, which reads the handler of a delivery alone, says nothing of it
// holds: door.circle-at-compile
export const raised: readonly CircleCase[] = [
  {
    name: 'a load whose done raises an event whose handler sets the field it is asked from, in the same step',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      internal: raising,
      loads: (load) => ({
        list: load({
          from: ['page'],
          args: ({ page }) => page,
          work: read,
          done: (_outcome, { raise }) => raise({ type: 'NEXT', page: 2 }),
        }),
      }),
    }),
  },
]

// What the kernel reports as a circle or takes by the value a change gives, where its args may ask for nothing:
// neither the door nor the graph reads a value, so each compiles and the graph says nothing of it
// holds: door.circle-at-compile
export const byValue: readonly CircleCase[] = [
  {
    name: 'a change to a value for which an args that may ask for nothing asks for something else',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        list: load({
          from: ['hash'],
          args: ({ hash }) => (hash ? { hash } : null),
          work: read,
          done: () => ({ data: { hash: 'another' } }),
        }),
      }),
    }),
  },
]

// What the kernel takes and the types refuse: a change that gives a field it is asked from the value it holds, which
// sets nothing, or that leaves its args giving what it gave, which asks nothing again. The types cannot tell a value
// from another, and either change does nothing to what is asked, so leaving it out loses nothing
// holds: door.circle-at-compile
export const same: readonly CircleCase[] = [
  {
    name: 'a change that gives a field it is asked from the value it has',
    delivers: 'done',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      loads: (load) => ({
        // @ts-expect-error the types cannot tell the value from another
        list: load({ ...readPage, args: ({ page }) => page, done: (_outcome, { data }) => setPage(data.page) }),
      }),
    }),
  },
  {
    name: 'a change to a field its args reads and gives the same for',
    delivers: 'rows',
    state: plain({
      data,
      initial: 'a',
      states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
      follows: (follow) => ({
        list: follow({
          feature: 'f',
          view: 'v',
          from: ['page'],
          args: ({ page }) => ({ some: page > 0 }),
          // @ts-expect-error the types cannot tell that it gives what it gave
          updated: () => ({ data: { page: 7 } }),
        }),
      }),
    }),
  },
]

// What the refusal says: the declaration by its kind and its name, the field, and what to write instead. A handler
// refused for what it wanted compiles, and so says what the compiler says; one refused for anything else does not
const saying = <Why extends string>() =>
  (() => ({ data: { page: 0 } })) as unknown as (() => { data: { page: number } }) & Refused<Why>
const sayingNote = <Why extends string>() =>
  (() => ({ data: { note: '' } })) as unknown as (() => { data: { note: string } }) & Refused<Why>
type Names<
  Why,
  Declaration extends string,
  Field extends string,
> = Why extends `${Declaration} ${string}'${Field}'${string}set '${Field}' in the done of a call instead, which a later step takes`
  ? true
  : false
// holds: door.circle-at-compile
export const says = [
  plain({
    data,
    initial: 'a',
    states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
    follows: (follow) => ({
      rows: follow({
        feature: 'f',
        view: 'v',
        from: ['page'],
        args: ({ page }) => ({ page }),
        updated:
          saying<"follow rows is asked from the field 'page', so what it delivers may not set 'page' while its state stays active, which the kernel reports as a circle and does not ask it again for: set 'page' in the done of a call instead, which a later step takes">(),
      }),
      other: follow({
        feature: 'f',
        view: 'v',
        from: ['page'],
        args: ({ page }) => ({ page }),
        // @ts-expect-error it names the declaration it is, not another
        updated: saying<Circle<'follow rows', 'page'>>(),
      }),
    }),
    loads: (load) => ({
      slow: load({
        from: ['page'],
        args: ({ page }) => page,
        work: read,
        done: saying<Circle<'load slow', 'page'>>(),
        progress: saying<Circle<'load slow', 'page'>>(),
      }),
    }),
  }),
  net({
    data,
    initial: 'a',
    states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
    loads: (load) => ({
      asked: load('svc', 'GET', {
        from: ['page', 'note'],
        args: ({ page }) => ({ page }),
        done: sayingNote<Circle<'load asked', 'note'>>(),
      }),
    }),
  }),
  // A builder called where its entry's name is not to be seen says the declaration by its kind
  plain({
    data,
    initial: 'a',
    states: { a: { initial: 'x', states: { x: {}, y: {} } }, b: {} },
    loads: (load) => {
      const made = load({
        from: ['page'],
        args: ({ page }) => page,
        work: read,
        done: saying<Circle<'this load', 'page'>>(),
      })
      return { made }
    },
  }),
  ((): Names<Circle<'follow rows', 'page'>, 'follow rows', 'page'> => true)(),
  // @ts-expect-error a text that does not name the field is not what it says
  ((): Names<Circle<'follow rows', 'page'>, 'follow rows', 'note'> => true)(),
]
