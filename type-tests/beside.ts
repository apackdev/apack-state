// What `this` is in a method of a row beside others, by what the rows hold: a list, a table, a date, a function, a
// setter or a getter, or a field that is of a helper's own `T`. Where a field comes by a spread is held in `spread.ts`
// too, and how long such a list may be in `checks/door/refusals.test.mjs`.
import { defineNet } from '../door/index.ts'

declare const parsed: <T>(text: string) => T
declare const either: boolean
declare const first: boolean
declare const some: string
declare const count: () => number
declare const flag: () => boolean
declare const list: () => string[]
declare const rows: () => { id: string }[]
declare const deepOrNone: { deep: number } | null
declare const high: { tall: number }
declare const broad: { wide: number }
declare const sized: { size: number }
declare const noted: { note: string }
declare const tagged: { tags: string[] }
declare const posed: { pos: { x: number } }
declare const timed: { at: Date }
declare const mapped: { by: Map<string, number> }
declare const called: { run: () => number }
declare const keyed: { keys: Record<string, number> }
declare const branded: { kind: string & { readonly brand: 'kind' } }
declare class Money {
  constructor(of: number)
  add(): number
}
declare const priced: { price: Money }
declare class Held {
  private own: number
  kind: 'h'
  go?(): number
}
declare const part: { size?: number }
declare const labelled: { tags?: string[] }
declare class Shelf {
  private own: number
  items: string[]
}
declare const shelf: Shelf
declare const holds: (of: Shelf) => number
declare class Ids extends Array<{ id: string }> {
  total(): number
}
declare const ids: Ids
declare const frozen: readonly { id: string }[]
declare const letters: readonly ['a', 'b']
type KindA = 'a' & { readonly brand: 'kind' }
type KindB = 'b' & { readonly brand: 'kind' }
declare const kindA: KindA
declare const kindB: KindB
declare const finished: { done: boolean }
declare const highNoted: { tall: number; note: string }
declare const declared: { readonly id: string; tall: number }
declare const ofLines: { kind: 'a'; lines: string[] }
declare const ofA: { kind: 'a'; a: number }
type Tree = { id: string; kids?: Tree[] }
type Net<Args> = { here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }; views: {} }
type S = { data: { n: number } }

// In a list each row finds just what is written in it, whatever the others are
// holds: door.load-asks
// holds: handler.net-checked
export const listsByPlace = defineNet<Net<{ rows: { id: string; tags?: string[]; size?: number }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...high,
            go(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            go(): number {
              return this.wide
            },
          },
          {
            id: 'c',
            go(): number {
              return this.id.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    getter: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...high,
            get full(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            get full(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    spreads: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...sized,
            ...noted,
            get full(): number {
              return this.note.length
            },
          },
          { id: 'b', done: true },
          { id: 'c', ...high, done: false },
          {
            id: 'd',
            ...called,
            go(): number {
              return this.run()
            },
          },
        ],
      }),
      done: () => {},
    }),
    byConst: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            step: -1,
            of: ['b'],
            as: 'c' as const,
            size: 1,
            go(): number {
              return this.size
            },
          },
          { id: 'b', wide: 1 },
        ],
      }),
      done: () => {},
    }),
    computed: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            [some]: 1,
            go(): number {
              return this.id.length
            },
          },
          {
            id: 'b',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            go(): number {
              // @ts-expect-error only another row has it
              return this.wide
            },
          },
          { id: 'b', wide: count() },
        ],
      }),
      done: () => {},
    }),
    // What the ask does not name is no field of the row
    wrongMaybe: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            go(): number {
              // @ts-expect-error only another row has it
              return this.wide ?? 0
            },
          },
          { id: 'b', wide: count() },
        ],
      }),
      done: () => {},
    }),
    wrongNone: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            none: undefined,
            go(): number {
              // @ts-expect-error only another row has it
              return this.wide
            },
          },
          { id: 'b', wide: 1 },
        ],
      }),
      done: () => {},
    }),
    wrongSpread: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...high,
            go(): number {
              return 1
            },
          },
          {
            id: 'b',
            ...broad,
            go(): number {
              return 1
            },
            at(): number {
              // @ts-expect-error only another row has it
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongGetter: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...tagged,
            up(): number {
              return 1
            },
            go(): number {
              return 1
            },
          },
          {
            id: 'b',
            ...noted,
            get full(): number {
              // @ts-expect-error no row has it
              return this.pos.x
            },
          },
          {
            id: 'c',
            ...sized,
            get full(): number {
              // @ts-expect-error only another row has it
              return this.note.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    // By a key that is found as it runs a field may be anything that the row holds
    wrongComputed: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            [some]: 1,
            go(): number {
              // @ts-expect-error it may be a text, as the `id` is
              return this.wide
            },
          },
          { id: 'b', wide: 1 },
        ],
      }),
      done: () => {},
    }),
    // It may ask for what the ask names
    asked: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            go(): number {
              return this.tags?.length ?? 0
            },
          },
          { id: 'b', tags: list() },
        ],
      }),
      done: () => {},
    }),
  }),
})

// So does one where the ask has it otherwise: of one or more, of a list of lists, or of anything to go through
// holds: door.load-asks
// holds: handler.net-checked
export const listsAsked = defineNet<
  Net<{
    rows: {
      full: [{ id: string }, ...{ id: string }[]]
      each: { id: string }[][]
      any: Iterable<{ id: string }>
      keyed: { id: string; [more: string]: unknown }[]
    }[]
  }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    full: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [
              {
                id: 'a',
                size: count(),
                go(): number {
                  return this.size
                },
              },
              {
                id: 'b',
                wide: count(),
                go(): number {
                  return this.wide
                },
              },
            ],
            each: [],
            any: [],
            keyed: [],
          },
        ],
      }),
      done: () => {},
    }),
    wrongFull: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [
              {
                id: 'a',
                size: count(),
                go(): number {
                  // @ts-expect-error only another row has it
                  return this.wide
                },
              },
              {
                id: 'b',
                wide: count(),
                go(): number {
                  return this.wide
                },
              },
            ],
            each: [],
            any: [],
            keyed: [],
          },
        ],
      }),
      done: () => {},
    }),
    each: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [
              [
                {
                  id: 'a',
                  size: count(),
                  go(): number {
                    return this.size
                  },
                },
              ],
              [
                {
                  id: 'b',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
              ],
            ],
            any: [],
            keyed: [],
          },
        ],
      }),
      done: () => {},
    }),
    wrongEach: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [
              [
                {
                  id: 'a',
                  size: count(),
                  go(): number {
                    // @ts-expect-error only another row has it
                    return this.wide
                  },
                },
              ],
              [
                {
                  id: 'b',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
              ],
            ],
            any: [],
            keyed: [],
          },
        ],
      }),
      done: () => {},
    }),
    any: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [],
            any: [
              {
                id: 'a',
                ...high,
                go(): number {
                  return this.tall
                },
              },
              {
                id: 'b',
                ...broad,
                go(): number {
                  return this.wide
                },
              },
            ],
            keyed: [],
            none(): boolean {
              return this.any.length === 0
            },
          },
        ],
      }),
      done: () => {},
    }),
    anyEmpty: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [],
            any: [],
            keyed: [],
            add(): void {
              this.any.push({ id: 'c' })
            },
          },
        ],
      }),
      done: () => {},
    }),
    eachBySpread: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [
              [
                {
                  id: 'a',
                  ...high,
                  go(): number {
                    return this.tall
                  },
                },
                {
                  id: 'b',
                  ...broad,
                  go(): number {
                    return this.wide
                  },
                },
              ],
              [],
            ],
            any: [],
            keyed: [],
            none(): boolean {
              return this.each[0]?.length === 0
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongAny: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [],
            any: [
              {
                id: 'a',
                size: count(),
                go(): number {
                  // @ts-expect-error only another row has it
                  return this.wide
                },
              },
              {
                id: 'b',
                wide: count(),
                go(): number {
                  return this.wide
                },
              },
            ],
            keyed: [],
          },
        ],
      }),
      done: () => {},
    }),
    keyed: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            full: [{ id: 'a' }],
            each: [],
            any: [],
            keyed: [
              {
                id: 'a',
                size: count(),
                go(): number {
                  return this.size
                },
              },
              {
                id: 'b',
                wide: count(),
                go(): number {
                  return this.wide
                },
              },
            ],
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// So does one of a list within a row, however deep that is, and of a tree
// holds: door.load-asks
// holds: handler.net-checked
export const listsWithin = defineNet<
  Net<{
    rows: {
      id: string
      xs?: { id: string }[]
      at?: { of: { xs: { id: string }[] } }
      kids?: Tree[]
      far?: { a: { b: { c: { d: { xs: { id: string }[] } } } } }
    }[]
    by?: Record<string, { id: string }[]>
    more?: (string | { id: string })[]
    pair?: [{ id: string }, { n: number }]
  }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    row: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            xs: [
              {
                id: 'a',
                ...high,
                go(): number {
                  return this.tall
                },
              },
              {
                id: 'b',
                ...broad,
                go(): number {
                  return this.wide
                },
              },
            ],
          },
        ],
      }),
      done: () => {},
    }),
    table: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            at: {
              of: {
                xs: [
                  {
                    id: 'a',
                    ...high,
                    go(): number {
                      return this.tall
                    },
                  },
                  {
                    id: 'b',
                    ...broad,
                    go(): number {
                      return this.wide
                    },
                  },
                ],
              },
            },
            none(): boolean {
              return this.at.of.xs.length === 0
            },
          },
        ],
      }),
      done: () => {},
    }),
    far: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            far: {
              a: {
                b: {
                  c: {
                    d: {
                      xs: [
                        {
                          id: 'a',
                          ...high,
                          go(): number {
                            return this.tall
                          },
                        },
                        {
                          id: 'b',
                          ...broad,
                          go(): number {
                            return this.wide
                          },
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    tree: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            kids: [
              {
                id: 'a',
                ...high,
                go(): number {
                  return this.tall
                },
                kids: [
                  {
                    id: 'b',
                    ...broad,
                    go(): number {
                      return this.wide
                    },
                  },
                  {
                    id: 'c',
                    ...sized,
                    go(): number {
                      return this.size
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            xs: [
              {
                id: 'a',
                go(): number {
                  // @ts-expect-error only another row has it
                  return this.tall
                },
              },
              { id: 'b', ...high },
            ],
          },
        ],
      }),
      done: () => {},
    }),
    add: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            at: { of: { xs: [{ id: 'a' }] } },
            add(): void {
              this.at.of.xs.push({ id: 'c' })
            },
          },
        ],
      }),
      done: () => {},
    }),
    byKeyAdd: load('svc', 'GET', {
      args: () => ({
        rows: [],
        by: { q: [{ id: 'a' }] },
        add(): void {
          this.by.q.push({ id: 'c' })
        },
      }),
      done: () => {},
    }),
    byKey: load('svc', 'GET', {
      args: () => ({
        rows: [],
        by: {
          q: [
            {
              id: 'a',
              ...high,
              go(): number {
                return this.tall
              },
            },
            {
              id: 'b',
              ...broad,
              go(): number {
                return this.wide
              },
            },
          ],
        },
        none(): boolean {
          return this.by.q.length === 0
        },
      }),
      done: () => {},
    }),
    mixed: load('svc', 'GET', {
      args: () => ({
        rows: [],
        more: [
          'a',
          {
            id: 'a',
            ...high,
            go(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            go(): number {
              return this.wide
            },
          },
        ],
        none(): boolean {
          return this.more.length === 0
        },
      }),
      done: () => {},
    }),
    // What is asked for as a pair is one to a method too
    pair: load('svc', 'GET', {
      args: () => ({
        rows: [],
        pair: [
          {
            id: 'a',
            ...high,
            go(): number {
              return this.tall
            },
          },
          {
            n: 1,
            ...broad,
            go(): number {
              return this.wide
            },
          },
        ],
        up(): number {
          return this.pair[1].wide
        },
      }),
      done: () => {},
    }),
    // What a call makes stands beside what is written
    mapped: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'q',
            xs: [
              {
                id: 'z',
                ...high,
                go(): number {
                  return this.tall
                },
              },
              ...some.split('').map((id) => ({
                id,
                n: 1,
                go(): number {
                  return this.n
                },
              })),
            ],
            ids(): string {
              return this.xs[7]?.id ?? ''
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A method beside a list finds a list as any other: it may be empty, and may be written
// holds: door.load-asks
// holds: handler.net-checked
export const listsBeside = defineNet<
  Net<{
    rows: {
      id: string
      xs: { id: string; size?: number; tags?: string[] }[]
      at?: { ys: { id: string }[] }
      by?: Record<string, { zs: { id: string }[] }>
      done?: boolean
    }[]
  }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    length: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [{ id: 'b' }, { id: 'c' }],
            none(): boolean {
              return this.xs.length === 0
            },
            third(): string {
              return this.xs[2]?.id ?? ''
            },
          },
        ],
      }),
      done: () => {},
    }),
    add: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [{ id: 'b' }],
            add(): void {
              this.xs.push({ id: 'c' })
              this.xs = []
            },
          },
        ],
      }),
      done: () => {},
    }),
    empty: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [],
            add(): void {
              this.xs.push({ id: 'c', size: 1 })
            },
            ids(): string {
              return this.xs.map((it) => it.id).join()
            },
          },
        ],
      }),
      done: () => {},
    }),
    // What one of the items has is found by asking whether it is there
    rows: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [
              { id: 'b', wide: 1 },
              { id: 'c', tall: 1 },
            ],
            go(): number {
              return this.xs.reduce((sum, it) => sum + ('wide' in it ? it.wide : it.tall), 0)
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [{ id: 'b', wide: 1 }, { id: 'c' }],
            go(): number {
              // @ts-expect-error the second has none
              return this.xs.reduce((sum, it) => sum + it.wide, 0)
            },
          },
        ],
      }),
      done: () => {},
    }),
    within: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [],
            at: { ys: [{ id: 'b' }] },
            by: { q: { zs: [{ id: 'b' }] } },
            none(): boolean {
              return this.at.ys.length === 0 && this.by.q.zs.length === 0
            },
            clear(): void {
              this.at.ys = []
            },
          },
        ],
      }),
      done: () => {},
    }),
    items: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: [{ id: 'b', tags: [] }],
            add(): void {
              this.xs[0]?.tags.push('t')
            },
          },
        ],
      }),
      done: () => {},
    }),
    truths: load('svc', 'GET', {
      args: () => ({
        rows: [
          { id: 'a', xs: [] },
          { id: 'b', xs: [], done: false },
        ],
        all(): void {
          for (const it of this.rows) it.done = true
        },
      }),
      done: () => {},
    }),
    perhaps: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: either ? [{ id: 'b' }] : [],
            none(): boolean {
              return this.xs.length === 0
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A list that a call gives stays what that gives
    called: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            xs: some.split('').map((id) => ({ id, wide: 1 })),
            go(): number {
              return this.xs.reduce((sum, it) => sum + it.wide, 0)
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// What comes by a spread may be missing, beside one that has as many fields
// holds: door.load-asks
export const mayLack = defineNet<Net<{ rows: { id: string }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    spread: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                note: 'x',
                ...labelled,
                go(): number {
                  return (this.tags ?? []).length
                },
              }
            : first
              ? { id: 'b', note: 'x', size: 2 }
              : {
                  id: 'c',
                  wide: 3,
                  go(): number {
                    return this.wide
                  },
                },
        ],
      }),
      done: () => {},
    }),
  }),
})

// What was made elsewhere a method finds as it was given: an instance of a class, a list that is frozen, and a pair
// holds: door.load-asks
// holds: handler.net-checked
export const listsAsGiven = defineNet<
  Net<{
    rows: {
      id: string
      shelf?: Shelf
      ids?: { id: string }[]
      own?: Ids
      frozen?: readonly { id: string }[]
      letters?: readonly string[]
      pairs?: [number, string][]
      sets?: [number, { id: string }[]][]
      set?: [number, { id: string }[]]
      mixed?: ({ id: string } | { id: string }[])[]
      like?: ArrayLike<{ id: string }>
    }[]
  }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    ofClass: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            shelf,
            up(): number {
              return holds(this.shelf)
            },
          },
        ],
      }),
      done: () => {},
    }),
    ofListClass: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ids,
            up(): number {
              return this.ids.total()
            },
          },
        ],
      }),
      done: () => {},
    }),
    idsAsAsked: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ids,
            own: ids,
            up(): number {
              return this.own.total()
            },
          },
        ],
      }),
      done: () => {},
    }),
    frozen: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            frozen,
            up(): number {
              return this.frozen.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongFrozen: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            frozen,
            add(): void {
              // @ts-expect-error it cannot be added to
              this.frozen.push({ id: 'c' })
            },
          },
        ],
      }),
      done: () => {},
    }),
    letters: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            letters,
            up(): number {
              return this.letters[1].length
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A pair in a list is one too, and a list in that pair a list as any other
    pairs: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            pairs: [
              [1, 'a'],
              [2, 'b'],
            ],
            up(): number {
              return this.pairs[0]?.[0] ?? 0
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A list that others are put before is one to a method as well
    more: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ids: [...ids, { id: 'b' }],
            clear(): void {
              this.ids = []
            },
          },
        ],
      }),
      done: () => {},
    }),
    sets: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            sets: [[1, []]],
            add(): void {
              this.sets[0]?.[1].push({ id: 'c' })
            },
          },
        ],
      }),
      done: () => {},
    }),
    set: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            set: [1, [{ id: 'b' }]],
            none(): boolean {
              return this.set[1].length === 0
            },
          },
        ],
      }),
      done: () => {},
    }),
    mixed: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            mixed: [{ id: 'b' }, [{ id: 'c' }]],
            first(): string {
              const it = this.mixed[0]
              return it && 'id' in it ? it.id : ''
            },
          },
        ],
      }),
      done: () => {},
    }),
    like: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            like: [
              {
                id: 'b',
                ...high,
                go(): number {
                  return this.tall
                },
              },
              {
                id: 'c',
                ...broad,
                go(): number {
                  return this.wide
                },
              },
            ],
          },
        ],
      }),
      done: () => {},
    }),
    wrongLike: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            like: [
              {
                id: 'b',
                size: count(),
                go(): number {
                  // @ts-expect-error only another row has it
                  return this.tall
                },
              },
              {
                id: 'c',
                tall: count(),
                go(): number {
                  return this.tall
                },
              },
            ],
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// In a helper an item may be its own `T`, or have one in it
// holds: door.load-asks
export const listsOfOwn = <T extends { id: string }>(own: T, owns: T[]) =>
  defineNet<
    Net<{ rows: T[]; some?: { id: string; of?: T }[]; more?: { id: string }[]; both?: [T, { id: string }[]][] }>
  >().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      itself: load('svc', 'GET', {
        args: () => ({
          rows: [own],
          none(): boolean {
            return this.rows.length === 0
          },
          first(): T | undefined {
            return this.rows[0]
          },
        }),
        done: () => {},
      }),
      within: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            {
              id: 'a',
              of: own,
              ...high,
              go(): number {
                return this.tall
              },
            },
            {
              id: 'b',
              ...broad,
              go(): number {
                return this.wide
              },
            },
          ],
          first(): T | undefined {
            return this.some[0]?.of
          },
        }),
        done: () => {},
      }),
      beside: load('svc', 'GET', {
        args: () => ({
          rows: [],
          more: [own, { id: 'b', wide: 1 }],
          none(): boolean {
            return this.more.length === 0
          },
        }),
        done: () => {},
      }),
      given: load('svc', 'GET', {
        args: () => ({
          rows: owns,
          first(): T | undefined {
            return this.rows[0]
          },
          none(): boolean {
            return this.rows.length === 0
          },
        }),
        done: () => {},
      }),
      pair: load('svc', 'GET', {
        args: () => ({
          rows: [],
          both: [[own, [{ id: 'b' }]]],
          add(): void {
            this.both[0]?.[1].push({ id: 'c' })
          },
          first(): T | undefined {
            return this.both[0]?.[0]
          },
        }),
        done: () => {},
      }),
    }),
  })

// A row after others, which come from elsewhere, finds what is written in it
// holds: door.load-asks
// holds: handler.net-checked
export const listsAfterOthers = defineNet<Net<{ rows: { id: string }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    one: load('svc', 'GET', {
      args: () => ({
        rows: [
          ...rows(),
          {
            id: 'a',
            size: 1,
            go(): number {
              return this.size
            },
          },
        ],
      }),
      done: () => {},
    }),
    two: load('svc', 'GET', {
      args: () => ({
        rows: [
          ...rows(),
          {
            id: 'a',
            ...high,
            go(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    between: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...high,
            go(): number {
              return this.tall
            },
          },
          ...rows(),
          {
            id: 'b',
            ...broad,
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          ...rows(),
          {
            id: 'a',
            size: 1,
            go(): number {
              // @ts-expect-error only another row has it
              return this.wide
            },
          },
          {
            id: 'b',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// Of a pair each list is what the ask has in that place
// holds: door.load-asks
// holds: handler.net-checked
export const pairsByPlace = defineNet<
  Net<{ rows: { id: string }[]; of: [string[], number[]]; each: [string[], number[]][] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    pair: load('svc', 'GET', {
      args: () => ({
        rows: [],
        of: [[], []],
        each: [],
        add(): void {
          this.of[0].push('a')
          this.of[1].push(1)
        },
      }),
      done: () => {},
    }),
    pairs: load('svc', 'GET', {
      args: () => ({
        rows: [],
        of: [[], []],
        each: [[[], []]],
        add(): void {
          this.each[0]?.[0].push('a')
          this.each[0]?.[1].push(1)
        },
      }),
      done: () => {},
    }),
    wrongPair: load('svc', 'GET', {
      args: () => ({
        rows: [],
        of: [[], []],
        each: [],
        add(): void {
          // @ts-expect-error a number is asked for there
          this.of[1].push('a')
        },
      }),
      done: () => {},
    }),
    wrongPairs: load('svc', 'GET', {
      args: () => ({
        rows: [],
        of: [[], []],
        each: [[[], []]],
        add(): void {
          // @ts-expect-error a text is asked for there
          this.each[0]?.[0].push(1)
        },
      }),
      done: () => {},
    }),
  }),
})

// Nor need anything be known of the `T`
// holds: door.load-asks
export const listsOfAnyOwn = <T>(own: T) =>
  defineNet<Net<{ rows: { id: string }[]; both: [T, { id: string }[]][]; pair: [T, { id: string }[]] }>>().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      pair: load('svc', 'GET', {
        args: () => ({
          rows: [],
          both: [],
          pair: [own, [{ id: 'b' }]],
          none(): boolean {
            return this.pair[1].length === 0
          },
        }),
        done: () => {},
      }),
      pairs: load('svc', 'GET', {
        args: () => ({
          rows: [],
          pair: [own, []],
          both: [[own, [{ id: 'b' }]]],
          none(): boolean {
            return this.both[0]?.[1].length === 0
          },
        }),
        done: () => {},
      }),
    }),
  })

// What only another row has is refused, a list or a table too: a method that read it would throw
// holds: door.load-asks
// holds: handler.net-checked
export const rowsWithFields = defineNet<
  Net<{ rows: { id: string; tags?: string[]; pos?: { x: number } }[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    list: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.tags.length
                },
              }
            : { id: 'b', tags: list() },
        ],
      }),
      done: () => {},
    }),
    table: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.pos.x
                },
              }
            : { id: 'b', pos: { x: 1 } },
        ],
      }),
      done: () => {},
    }),
    listOfAnother: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.tags.length
                },
              }
            : {
                id: 'b',
                tags: list(),
                at(): number {
                  return this.tags.length
                },
              },
        ],
      }),
      done: () => {},
    }),
    ofThree: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.tags.length
                },
              }
            : first
              ? { id: 'b', tags: list() }
              : {
                  id: 'c',
                  size: 1,
                  up(): number {
                    return this.size
                  },
                },
        ],
      }),
      done: () => {},
    }),
    // It may ask for what the ask takes and another row has
    asked: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): number {
                  return this.tags?.length ?? 0
                },
              }
            : { id: 'b', tags: list() },
        ],
      }),
      done: () => {},
    }),
    // What the ask does not take is nothing there, and may be read as that
    notAsked: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): number {
                  return this.size ?? 0
                },
              }
            : { id: 'b', size: count(), tags: list() },
        ],
      }),
      done: () => {},
    }),
    computed: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                [some]: 1,
                wide: count(),
                up(): number {
                  return this.wide
                },
              }
            : {
                id: 'b',
                size: 1,
                up(): number {
                  return this.size
                },
              },
        ],
      }),
      done: () => {},
    }),
    // A field that is written `undefined` does not give the others away
    writtenNone: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                none: undefined,
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.size
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    besideNone: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                none: undefined,
                size: 1,
                up(): number {
                  return this.size
                },
              }
            : { id: 'b', wide: 1 },
        ],
      }),
      done: () => {},
    }),
    written: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                up(): void {
                  this.tags = ['t']
                },
              }
            : { id: 'b', tags: list() },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A row with a method finds itself beside a plain one that has something else
// holds: door.load-asks
// holds: handler.net-checked
export const rowsBesidePlain = defineNet<Net<{ rows: { id: string }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    list: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                size: count(),
                up(): number {
                  return this.size
                },
              }
            : { id: 'b', ...tagged },
        ],
      }),
      done: () => {},
    }),
    none: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                size: count(),
                up(): number {
                  return this.size
                },
              }
            : { id: 'b', wide: null },
        ],
      }),
      done: () => {},
    }),
    tables: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                size: count(),
                up(): number {
                  return this.size
                },
              }
            : { id: 'b', pos: { x: 1 }, at: { y: 1 } },
        ],
      }),
      done: () => {},
    }),
    // Of three rows, none with a spread, that have some of each other's fields
    three: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                wide: 1,
                tall: 1,
                go(): number {
                  return this.tall
                },
              }
            : first
              ? {
                  id: 'b',
                  tall: count(),
                  go(): number {
                    return this.tall
                  },
                }
              : {
                  id: 'c',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
        ],
      }),
      done: () => {},
    }),
    wrongOfThree: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                wide: 1,
                tall: 1,
                go(): number {
                  return this.tall
                },
              }
            : first
              ? {
                  id: 'b',
                  tall: count(),
                  go(): number {
                    // @ts-expect-error only another row has it
                    return this.wide
                  },
                }
              : {
                  id: 'c',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
        ],
      }),
      done: () => {},
    }),
    // A `null` in one of them is not what another has there
    nullOfThree: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                wide: either ? { deep: 1 } : null,
                go(): number {
                  return this.wide ? this.wide.deep : 0
                },
              }
            : first
              ? {
                  id: 'b',
                  tall: deepOrNone,
                  go(): number {
                    return this.tall ? this.tall.deep : 0
                  },
                }
              : {
                  id: 'c',
                  tall: 1,
                  wide: null,
                  go(): number {
                    return this.tall
                  },
                },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A field that comes by a spread may hold anything
// holds: door.load-asks
// holds: handler.net-checked
export const rowsWithSpread = defineNet<Net<{ rows: { id: string }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    list: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...tagged,
                up(): number {
                  return this.tags.length
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    table: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...posed,
                up(): number {
                  return this.pos.x
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    date: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...timed,
                up(): number {
                  return this.at.getTime()
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    map: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...mapped,
                up(): number {
                  return this.by.size
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    object: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...priced,
                up(): number {
                  return this.price.add()
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    work: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...called,
                up(): number {
                  return this.run()
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    record: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...keyed,
                up(): number {
                  return this.keys.a ?? 0
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    brand: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...branded,
                up(): number {
                  return this.kind.length
                },
              }
            : { id: 'b', size: 1 },
        ],
      }),
      done: () => {},
    }),
    workAlone: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...called,
                up(): number {
                  return this.run()
                },
              }
            : { id: 'b' },
        ],
      }),
      done: () => {},
    }),
    wrongWork: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...called,
                up(): string {
                  // @ts-expect-error it gives a number
                  return this.run()
                },
              }
            : { id: 'b' },
        ],
      }),
      done: () => {},
    }),
    // Where a spread hides which of two rows it is, by a method of the same name, it is refused and not guessed
    sameName: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...high,
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.wide
                },
              }
            : { id: 'b', ...broad, up: () => 1 },
        ],
      }),
      done: () => {},
    }),
    // What a spread may leave out is the row's own as well
    mayBeMissing: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...part,
                up(): number {
                  return this.size ?? 0
                },
              }
            : {
                id: 'b',
                wide: count(),
                up(): number {
                  return this.wide
                },
              },
        ],
      }),
      done: () => {},
    }),
    besideNull: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...high,
                up(): number {
                  return 1
                },
              }
            : first
              ? {
                  id: 'b',
                  up(): number {
                    return 1
                  },
                }
              : {
                  id: 'c',
                  ...tagged,
                  tall: null,
                  up(): number {
                    return this.tags.length
                  },
                },
        ],
      }),
      done: () => {},
    }),
    besideDeclared: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? declared
            : first
              ? {
                  id: 'b',
                  ...broad,
                  go(): number {
                    return this.wide
                  },
                }
              : {
                  id: 'c',
                  tall: 1,
                  go(): number {
                    return this.tall
                  },
                },
        ],
      }),
      done: () => {},
    }),
    // A function may come by one too, beside a method
    oneOfTwoWorks: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...tagged,
                up(): number {
                  // @ts-expect-error a spread hides which it is
                  return this.tags.length
                },
              }
            : {
                id: 'b',
                ...called,
                up(): number {
                  // @ts-expect-error only another row has it
                  return this.tags.length
                },
              },
        ],
      }),
      done: () => {},
    }),
    besideWorks: load('svc', 'GET', {
      args: () => ({
        rows: [
          { id: 'a', ...tagged, up: () => 1, go: () => 1 },
          {
            id: 'b',
            ...noted,
            get full(): number {
              // @ts-expect-error only another row has it
              return this.tags.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    ofThree: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            ...sized,
            get full(): number {
              return this.size
            },
          },
          { id: 'b', done: true },
          { id: 'c', ...high, done: false },
        ],
      }),
      done: () => {},
    }),
    listOfRow: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...high,
                up(): number {
                  return this.tall
                },
              }
            : first
              ? {
                  id: 'b',
                  wide: count(),
                  up(): number {
                    return this.wide
                  },
                }
              : { id: 'c', tags: list() },
        ],
      }),
      done: () => {},
    }),
  }),
})

// So it may where the ask names the fields
// holds: door.load-asks
// holds: handler.net-checked
export const rowsAsked = defineNet<
  Net<{ rows: { id: string; tall?: number; wide?: number; note?: string; done?: boolean; tags?: string[] }[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                note: some,
                ...finished,
                go(): number {
                  return this.note.length
                },
              }
            : first
              ? {
                  id: 'b',
                  ...highNoted,
                  get size(): number {
                    return this.tall
                  },
                }
              : { id: 'c', done: false },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? { id: 'a', done: false }
            : first
              ? {
                  id: some,
                  ...broad,
                  get full(): number {
                    // @ts-expect-error only another row has it
                    return Number(this.done.valueOf())
                  },
                }
              : { id: some, done: flag(), tags: [] },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A setter, and a getter after a spread, are to the compiler fields as any other
// holds: door.load-asks
// holds: handler.net-checked
export const rowsWithSetters = defineNet<Net<{ rows: { id: string; tall?: number }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    asked: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                set mark(of: number) {
                  this.tall = of
                },
              }
            : { id: 'b', tall: count() },
        ],
      }),
      done: () => {},
    }),
    beside: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...sized,
                set mark(of: number) {
                  this.size = of
                },
              }
            : first
              ? {
                  id: 'b',
                  wide: null,
                  get full(): number {
                    return this.id.length
                  },
                }
              : {
                  id: 'c',
                  note: some,
                  wide: 3,
                  get full(): number {
                    return this.id.length
                  },
                },
        ],
      }),
      done: () => {},
    }),
    getter: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                wide: 3,
                get size(): number {
                  return this.wide
                },
              }
            : first
              ? {
                  id: 'b',
                  wide: 3,
                  tall: count(),
                  at(): number {
                    return this.wide
                  },
                }
              : {
                  id: 'c',
                  ...noted,
                  tall: count(),
                  get size(): number {
                    return this.note.length
                  },
                },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                ...noted,
                done: false,
                get mark(): string {
                  return this.id
                },
              }
            : first
              ? {
                  id: 'b',
                  reach(): number {
                    return this.id.length
                  },
                }
              : {
                  id: 'c',
                  ...sized,
                  done: flag(),
                  get full(): number {
                    // @ts-expect-error only another row has it
                    return this.note.length
                  },
                },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A table within finds itself where the rows are alike but for what is in it
// holds: door.load-asks
// holds: handler.net-checked
export const rowsWithin = defineNet<Net<{ rows: { id: string }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    two: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                at: {
                  x0: count(),
                  go(): number {
                    return this.x0
                  },
                },
              }
            : {
                id: 'b',
                at: {
                  x1: count(),
                  go(): number {
                    return this.x1
                  },
                },
              },
        ],
      }),
      done: () => {},
    }),
    three: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? { id: 'a', at: { x0: count() } }
            : first
              ? {
                  id: 'b',
                  at: {
                    x1: count(),
                    go(): number {
                      return this.x1
                    },
                  },
                }
              : { id: 'c' },
        ],
      }),
      done: () => {},
    }),
    besideCall: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? { id: 'a', at: { x0: count() } }
            : first
              ? {
                  id: 'b',
                  tall: count(),
                  at: {
                    x1: count(),
                    go(): number {
                      return this.x1
                    },
                  },
                }
              : { id: 'c' },
        ],
      }),
      done: () => {},
    }),
    ofTwoLists: load('svc', 'GET', {
      args: () => ({
        rows: either
          ? [
              {
                id: 'a',
                size: 1,
                at: { x0: 1 },
                set hi(of: number) {
                  this.size = of
                },
              },
            ]
          : [
              {
                id: 'b',
                wide: count(),
                at: {
                  x1: count(),
                  go(): number {
                    return this.x1
                  },
                },
              },
            ],
      }),
      done: () => {},
    }),
    wrongOfTwoLists: load('svc', 'GET', {
      args: () => ({
        rows: either
          ? [
              {
                id: 'a',
                size: 1,
                at: { x0: 1 },
                set hi(of: number) {
                  // @ts-expect-error the row of the other list has it
                  this.wide = of
                },
              },
            ]
          : [
              {
                id: 'b',
                wide: count(),
                at: {
                  x1: count(),
                  go(): number {
                    return this.x1
                  },
                },
              },
            ],
      }),
      done: () => {},
    }),
    besideSpread: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                at: {
                  x0: count(),
                  go(): number {
                    return this.x0
                  },
                },
              }
            : first
              ? {
                  id: 'b',
                  ...high,
                  at: {
                    x1: count(),
                    go(): number {
                      return this.x1
                    },
                  },
                }
              : {
                  id: 'c',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                at: {
                  x0: count(),
                  go(): number {
                    // @ts-expect-error the other table has it
                    return this.x1
                  },
                },
              }
            : {
                id: 'b',
                at: {
                  x1: count(),
                  go(): number {
                    return this.x1
                  },
                },
              },
        ],
      }),
      done: () => {},
    }),
  }),
})

// Of kinds that are asked for and not all made
// holds: door.load-asks
// holds: handler.net-checked
export const kindsNotMade = defineNet<
  Net<{ rows: ({ id: 'a'; label?(): string } | { id: 'b'; wide?: number })[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    one: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            size: count(),
            label(): string {
              return this.id + this.size
            },
          },
        ],
      }),
      done: () => {},
    }),
    // What a getter gives may be left to the compiler
    untyped: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                size: count(),
                get hi() {
                  return this.size
                },
                get lo() {
                  return this.hi
                },
              }
            : {
                id: 'b',
                wide: count(),
                go() {
                  return this.wide
                },
              },
        ],
      }),
      done: () => {},
    }),
    both: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                size: count(),
                get hi(): number {
                  return this.size
                },
              }
            : {
                id: 'b',
                wide: count(),
                get hi(): number {
                  return this.wide
                },
              },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                size: count(),
                get hi(): number {
                  // @ts-expect-error the other kind has it
                  return this.wide
                },
              }
            : {
                id: 'b',
                wide: count(),
                get hi(): number {
                  return this.wide
                },
              },
        ],
      }),
      done: () => {},
    }),
    asConst: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'b' as const,
            wide: count(),
            size: 1,
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A kind may be told by a number, a pair or a table, and one by itself finds itself by that
// holds: door.load-asks
// holds: handler.net-checked
export const kindsToldOtherwise = defineNet<
  Net<{
    rows: (
      | { is: -1; low: number }
      | { is: 1; high: number }
      | { is: ['b']; text: string }
      | { is: { t: 'c' }; tags: string[] }
    )[]
  }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    minus: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            is: -1,
            low: count(),
            go(): number {
              return this.low
            },
          },
        ],
      }),
      done: () => {},
    }),
    pair: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            is: ['b'],
            text: some,
            go(): number {
              return this.text.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    table: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            is: { t: 'c' },
            tags: list(),
            go(): number {
              return this.tags.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    list: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            is: -1,
            low: count(),
            go(): number {
              return this.low
            },
          },
          {
            is: ['b'],
            text: some,
            go(): number {
              return this.text.length
            },
          },
          {
            is: { t: 'c' },
            tags: list(),
            go(): number {
              return this.tags.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            is: -1,
            low: count(),
            go(): number {
              // @ts-expect-error the other kind has it
              return this.high
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A kind that comes by a spread, beside another
// holds: door.load-asks
// holds: handler.net-checked
export const kindsWithSpread = defineNet<
  Net<{ rows: ({ kind: 'a'; lines: string[]; total?(): number } | { kind: 'b'; text: string } | { kind: 'c' })[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                ...ofLines,
                total(): number {
                  return this.lines.length
                },
              }
            : { kind: 'b', text: 'x' },
        ],
      }),
      done: () => {},
    }),
    alone: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            ...ofLines,
            total(): number {
              return this.lines.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongAlone: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            ...ofLines,
            up(): number {
              // @ts-expect-error no kind that is made has it
              return this.text.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    which: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                ...ofLines,
                up(): 'a' {
                  return this.kind
                },
              }
            : { kind: 'b', text: 'x' },
        ],
      }),
      done: () => {},
    }),
    getter: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                ...ofLines,
                get size(): number {
                  return this.lines.length
                },
              }
            : { kind: 'b', text: 'x' },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                ...ofLines,
                get size(): number {
                  // @ts-expect-error the other kind has it
                  return this.text.length
                },
              }
            : { kind: 'b', text: 'x' },
        ],
      }),
      done: () => {},
    }),
  }),
})

// So in lists of lists, where a class stands beside the kinds
// holds: door.load-asks
export const listsOfKinds = defineNet<
  Net<{ rows: ({ kind: 'a'; a: number; go?(): number } | { kind: 'b'; b: number } | Held)[][] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? [
                {
                  ...ofA,
                  go(): number {
                    return this.a
                  },
                },
              ]
            : [
                {
                  kind: 'b',
                  b: 1,
                  up(): number {
                    return this.b
                  },
                },
              ],
        ],
      }),
      done: () => {},
    }),
  }),
})

// A field that the ask types as an `any` may hold anything
// holds: door.load-asks
// holds: handler.net-checked
export const rowsOfAny = defineNet<Net<{ rows: { id: string; at?: any }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            at: {
              x0: 1,
              go(): number {
                return this.x0
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    beside: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                id: 'a',
                at: {
                  x0: count(),
                  set to(of: number) {
                    this.x0 = of
                  },
                },
              }
            : {
                id: 'b',
                at: {
                  x1: count(),
                  set to(of: number) {
                    this.x1 = of
                  },
                },
              },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            id: 'a',
            at: {
              x0: 1,
              go(): number {
                // @ts-expect-error neither has it
                return this.x1
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// holds: door.load-asks
export const kindsOfAny = defineNet<
  Net<{ rows: ({ kind: 'a'; a: any; go?(): number } | { kind: 'b'; b: number })[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            kind: 'a',
            a: { x: 1 },
            size: count(),
            go(): number {
              return this.size
            },
          },
        ],
      }),
      done: () => {},
    }),
    spread: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            ...ofA,
            size: count(),
            go(): number {
              return this.size
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

// A kind may be told by an `undefined`
// holds: door.load-asks
// holds: handler.net-checked
export const kindsOfNone = defineNet<
  Net<{ rows: ({ kind?: 'a'; wide: number; go?(): number } | { kind?: undefined; tall: number })[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            kind: undefined,
            tall: count(),
            up(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            kind: undefined,
            tall: count(),
            up(): number {
              // @ts-expect-error the other kind has it
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    leftOut: load('svc', 'GET', {
      args: () => ({
        rows: [
          {
            tall: count(),
            up(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    beside: load('svc', 'GET', {
      args: () => ({
        rows: [
          either
            ? {
                kind: 'a',
                wide: 1,
                up(): number {
                  return this.wide
                },
              }
            : {
                kind: undefined,
                tall: count(),
                up(): number {
                  return this.tall
                },
              },
        ],
      }),
      done: () => {},
    }),
  }),
})

// In a helper a field may be of its `T`, by itself, in a list or in a table
// holds: door.load-asks
// holds: handler.net-checked
export const rowsOfOwn = <T, K extends string>(own: T, key: K) =>
  defineNet<Net<{ rows: { id: string; v?: T }[]; some: { id: string }[] }>>().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      list: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  own: [own],
                  up(): number {
                    return this.own.length
                  },
                }
              : {
                  id: 'b',
                  size: count(),
                  go(): number {
                    return this.size
                  },
                },
          ],
        }),
        done: () => {},
      }),
      table: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  own: { q: own },
                  size: 1,
                  up(): number {
                    return this.size
                  },
                }
              : {
                  id: 'b',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
          ],
        }),
        done: () => {},
      }),
      key: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  own: { q: key },
                  size: 1,
                  up(): number {
                    return this.size
                  },
                }
              : {
                  id: 'b',
                  wide: count(),
                  go(): number {
                    return this.wide
                  },
                },
          ],
        }),
        done: () => {},
      }),
      itself: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  own,
                  set hi(of: T) {
                    this.own = of
                  },
                }
              : {
                  id: 'b',
                  own,
                  size: count(),
                  go(): number {
                    return this.size
                  },
                },
          ],
        }),
        done: () => {},
      }),
      wrong: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  own: [own],
                  up(): number {
                    // @ts-expect-error only another row has it
                    return this.size
                  },
                }
              : {
                  id: 'b',
                  size: count(),
                  go(): number {
                    return this.size
                  },
                },
          ],
        }),
        done: () => {},
      }),
    }),
  })

// holds: door.load-asks
export const rowsOfOwnAsked = <T, K extends string>(own: T, key: K) =>
  defineNet<Net<{ rows: []; some: { id: string; many?: K[]; one?: { t: T } }[] }>>().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      many: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  many: [key],
                  up(): number {
                    return this.many.length
                  },
                }
              : {
                  id: 'b',
                  size: count(),
                  up(): number {
                    return this.size
                  },
                },
          ],
        }),
        done: () => {},
      }),
      within: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            either
              ? {
                  id: 'a',
                  one: {
                    t: own,
                    go(): T {
                      return this.t
                    },
                  },
                }
              : {
                  id: 'b',
                  size: count(),
                  up(): number {
                    return this.size
                  },
                },
          ],
        }),
        done: () => {},
      }),
    }),
  })

// holds: door.load-asks
// holds: handler.net-checked
export const kindsOfOwn = <T>(own: T) =>
  defineNet<Net<{ rows: ({ kind: 'a'; v: T; at?: string } | { kind: 'b'; v: number })[] }>>().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        args: () => ({
          rows: [
            {
              kind: 'a',
              v: own,
              up(): string {
                return this.at ?? ''
              },
            },
          ],
        }),
        done: () => {},
      }),
      wrong: load('svc', 'GET', {
        args: () => ({
          rows: [
            {
              kind: 'b',
              v: 1,
              up(): string {
                // @ts-expect-error the other kind has it
                return this.at ?? ''
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  })

// holds: door.load-asks
// holds: handler.net-checked
// Where one function that takes the data makes the one or the other, a method keeps a kind that is written in its table
export const eitherOfData = defineNet<{
  here: {
    svc: {
      events: never
      asks: {
        GET: { args: { kind: 'p'; at?(): string } | { kind: 'q'; tags: string[]; to?: [number, number] }; answer: 1 }
        OF: {
          args: {
            id: string
            in?: { of: { kind: 'p' | 'q' }[] }
            to?: [number, number]
            is?: 1 | 2
            size?: number
            rows?: { mode: 'p' | 'q'; to?: [number, number] }[]
            xs?: { id: string }[]
          }
          answer: 1
        }
      }
    }
  }
  views: {}
}>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    one: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              kind: 'p',
              at(): string {
                return this.kind
              },
            }
          : {
              kind: 'q',
              tags: [],
              to: [1, 2],
              up(): number {
                return this.tags.length + this.to.length
              },
            },
      done: () => {},
    }),
    empty: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              kind: some === 'p' ? 'q' : 'q',
              tags: [],
              add(): void {
                this.tags.push('t')
              },
            }
          : { kind: 'p' },
      done: () => {},
    }),
    perhaps: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) =>
        n > 1 && {
          kind: 'p',
          at(): string {
            return this.kind
          },
        },
      done: () => {},
    }),
    table: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: 'a',
              in: {
                of: [
                  {
                    kind: 'p',
                    at(): string {
                      return this.kind
                    },
                  },
                ],
              },
            }
          : { id: 'b', in: { of: [] } },
      done: () => {},
    }),
    pair: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: 'a',
              to: [1, 2],
              at(): number {
                return this.to[1]
              },
            }
          : { id: 'b', to: [1, 2] },
      done: () => {},
    }),
    number: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: some,
              is: 1,
              at(): number {
                return this.is
              },
            }
          : { id: 'b', is: 2 },
      done: () => {},
    }),
    getter: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: some,
              size: count(),
              get up() {
                return this.size
              },
            }
          : { id: 'b' },
      done: () => {},
    }),
    row: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1 && {
          id: 'a',
          rows: [
            {
              mode: 'p',
              to: [1, 2],
              at(): 'p' | 'q' {
                return this.mode
              },
              up(): number {
                return this.to[0]
              },
            },
          ],
        },
      done: () => {},
    }),
    spread: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: some,
              wide: count(),
              up(): number {
                return this.wide
              },
            }
          : n
            ? {
                id: some,
                ...high,
                up(): number {
                  return this.tall
                },
              }
            : { id: some, ...sized },
      done: () => {},
    }),
    rows: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: some,
              rows: [
                {
                  mode: 'p',
                  size: count(),
                  go() {
                    return this.size
                  },
                },
              ],
            }
          : {
              id: some,
              rows: [
                {
                  mode: 'q',
                  wide: 1,
                  go() {
                    return this.wide
                  },
                },
              ],
            },
      done: () => {},
    }),
    texts: load('svc', 'OF', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              id: some,
              xs: [
                {
                  id: some,
                  size: count(),
                  at() {
                    return this.size
                  },
                },
              ],
            }
          : {
              id: 'b',
              xs: [
                {
                  id: 'q',
                  wide: 1,
                  at() {
                    return this.wide
                  },
                },
              ],
            },
      done: () => {},
    }),
    orNone: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? ({ n }) =>
            n > 1
              ? {
                  kind: 'p',
                  at(): string {
                    return this.kind
                  },
                }
              : { kind: 'q', tags: [] }
        : () => null,
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              kind: 'p',
              up(): number {
                // @ts-expect-error the other kind has it
                return this.tags.length
              },
            }
          : { kind: 'q', tags: [] },
      done: () => {},
    }),
  }),
})

// holds: door.load-asks
// holds: handler.net-checked
// Two functions of which one takes the data: that is read after the other, and may make more items
export const eitherOfTwo = defineNet<
  Net<{ rows: { id: string; kind?: 'p' | 'q'; pos?: [number, number] }[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () => ({ rows: [{ id: 'a' }] })
        : ({ n }) => ({
            rows: [
              { id: 'b' },
              {
                id: 'c',
                size: n,
                go(): number {
                  return this.size
                },
              },
            ],
          }),
      done: () => {},
    }),
    kinds: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () => ({ rows: [{ id: 'a', size: 1 }] })
        : ({ n }) => ({
            rows: [
              { id: 'b', kind: 'p' },
              { id: 'c', kind: 'q', pos: [1, 2] },
            ],
            n,
          }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () => ({ rows: [{ id: 'a', wide: 1 }] })
        : ({ n }) => ({
            rows: [
              { id: 'b' },
              {
                id: 'c',
                size: n,
                go(): number {
                  // @ts-expect-error only another row has it
                  return this.wide
                },
              },
            ],
          }),
      done: () => {},
    }),
  }),
})

// holds: door.load-asks
// The kinds of the two may be texts with a brand, and a getter in one leave its type to the compiler
export const kindsOfTwo = defineNet<
  Net<{ rows: ({ kind: KindA; a: number; mode?: 'x' | 'y' } | { kind: KindB; b: number })[] }>
>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? ({ n }) => ({ rows: [{ kind: kindA, a: n, mode: 'x' }] })
        : () => ({ rows: [{ kind: kindB, b: 1 }] }),
      done: () => {},
    }),
  }),
})
export const gettersOfTwo = defineNet<Net<{ x: { id: string }; xs: { id: string }[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () => ({
            x: {
              id: 'a',
              size: count(),
              get hi(): number {
                return this.size
              },
            },
            xs: [],
          })
        : ({ n }) => ({
            x: {
              id: 'b',
              wide: count(),
              get hi() {
                return this.wide
              },
            },
            xs: [],
            n,
          }),
      done: () => {},
    }),
    orNone: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () => ({
            x: {
              id: 'a',
              size: count(),
              get hi(): number {
                return this.size
              },
            },
            xs: [],
          })
        : () => null,
      done: () => {},
    }),
  }),
})

// holds: door.load-asks
// holds: handler.net-checked
// So is an ask whose whole is a list, and one that a function gives with a `false`
export const listsWhole = defineNet<Net<{ id: string }[] | { kind: string }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => [
        {
          id: 'a',
          ...high,
          go(): number {
            return this.tall
          },
        },
        {
          id: 'b',
          ...broad,
          go(): number {
            return this.wide
          },
        },
      ],
      done: () => {},
    }),
    perhaps: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) =>
        n > 1 && [
          {
            id: 'a',
            ...high,
            go(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            go(): number {
              return this.wide
            },
          },
        ],
      done: () => {},
    }),
    table: load('svc', 'GET', {
      args: () => ({
        kind: 'a',
        ...high,
        go(): number {
          return this.tall
        },
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () => [
        {
          id: 'a',
          go(): number {
            // @ts-expect-error only another row has it
            return this.tall
          },
        },
        { id: 'b', ...high },
      ],
      done: () => {},
    }),
  }),
})

// holds: door.load-asks
// A table may ask for lists by any key
const asked = <A>() => defineNet<Net<A>>().state<S>()
export const listsByKey = {
  byKey: asked<{ [key: string]: Iterable<{ id: string }> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        args: () => ({
          q: [
            {
              id: 'a',
              ...high,
              go(): number {
                return this.tall
              },
            },
            {
              id: 'b',
              ...broad,
              go(): number {
                return this.wide
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
}

type Kid = { q: number; r?: string }
type Tagged = { kind: 'a'; tags: string[] } | { kind: 'b'; tags: number[] }
declare class Counter {
  q: number
  add(): number
}
declare const counter: Counter
declare const fixed: readonly [{ id: string }, { id: string }]
// holds: door.load-asks
// holds: handler.net-checked
// What a method finds in its table is what is written there, and may be handed on as what is asked for
export const asWritten = {
  // A kind may be told by a `true` or a `false`
  byTruth: asked<{ reply: { ok: true; items: string[] } | { ok: false; error: string } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          reply: either ? { ok: true, items: ['a'] } : { ok: false, error: 'b' },
          size(): number {
            return this.reply.ok ? this.reply.items.length : this.reply.error.length
          },
        }),
        done: () => {},
      }),
    }),
  }),
  rowsByTruth: asked<{ tasks: ({ done: true; at: number } | { done: false; tags: string[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          tasks: [
            { done: true, at: 1 },
            { done: false, tags: ['a'] },
          ],
          size(): number {
            return this.tasks.reduce((sum, it) => sum + (it.done ? it.at : it.tags.length), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A field that the ask names may be missing in one of the items
  optional: asked<{ kids: Kid[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ q: 1 }, { q: 2, r: 'a' }],
          all(): Kid[] {
            return this.kids
          },
          texts(): string[] {
            return this.kids.map((kid) => kid.r ?? '')
          },
          add(): void {
            this.kids.push({ q: 3, r: 'b' })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  nonEmpty: asked<{ kids: [Kid, ...Kid[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ q: 1 }, { q: 2 }],
          first(): number {
            return this.kids[0].q
          },
          all(): [Kid, ...Kid[]] {
            return this.kids
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // An empty list is what is asked for where that is one list, and by itself where it may be either of two
  noneOfTwo: asked<{ all: string[] | number[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          all: [],
          give(): string[] | number[] {
            return this.all
          },
        }),
        done: () => {},
      }),
    }),
  }),
  noneOfKinds: asked<{ row: Tagged }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          row: { kind: 'b', tags: [] },
          give(): Tagged {
            return this.row
          },
        }),
        done: () => {},
      }),
    }),
  }),
  byName: asked<{ parts: ({ text: string } | { image: string })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ text: 'a' }, { image: 'b' }],
          size(): number {
            return this.parts.reduce((sum, it) => sum + ('text' in it ? it.text.length : it.image.length), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  classes: asked<{ all: { q: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          all: [counter, { q: 1 }],
          size(): number {
            return this.all.reduce((sum, it) => sum + ('add' in it ? it.add() : it.q), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyKeys: asked<{ all: Record<string, string>[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          all: [{ a: 'a' }, { a: 'a', b: 'b' }],
          give(): Record<string, string>[] {
            return this.all
          },
          texts(): string[] {
            return this.all.map((it) => it.b ?? '')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // So where one function makes the one or the other, and where the other has no method
  besidePlain: asked<{ id: string; kids: Kid[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                kids: [{ q: n }],
                sum(): number {
                  return this.kids.reduce((sum, kid) => sum + kid.q, 0)
                },
              }
            : { id: 'b', kids: [{ q: 0 }] },
        done: () => {},
      }),
    }),
  }),
  eitherFunction: asked<{ id: string; mode: 'p' | 'q'; kids: Kid[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              id: 'a',
              n,
              mode: 'p',
              kids: [],
              at(): 'p' | 'q' {
                return this.mode
              },
              add(): void {
                this.kids.push({ q: this.n })
              },
            })
          : ({ n }) => ({ id: 'b', mode: 'q', kids: [{ q: n }] }),
        done: () => {},
      }),
    }),
  }),
  // A text in a table within is kept too
  within: asked<{ id: string; at: { mode: 'p' | 'q' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: { mode: 'p' },
                now(): 'p' | 'q' {
                  return this.at.mode
                },
              }
            : { id: 'b', at: { mode: 'q' } },
        done: () => {},
      }),
    }),
  }),
  nulls: asked<{ x: { id: string; due: number | null } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? {
                id: 'a',
                due: null,
                late(): boolean {
                  return this.due !== null && this.due < 5
                },
              }
            : { id: 'b', due: null },
        }),
        done: () => {},
      }),
    }),
  }),
  helper: <T>(by: Record<string, T>) =>
    asked<{ id: string; by?: Record<string, T> }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: ({ n }) =>
            n > 1
              ? {
                  id: 'a',
                  size(): number {
                    return 0
                  },
                }
              : {
                  id: 'b',
                  by,
                  size(): number {
                    return Object.keys(this.by).length
                  },
                },
          done: () => {},
        }),
      }),
    }),
  rowOrTexts: asked<{ xs: ({ id: string; size?: number } | string[])[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [{ id: 'a' }, ['b']],
          sizes(): (number | undefined)[] {
            return this.xs.map((it) => ('length' in it ? it.length : it.size))
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A table that has no method may stand beside one with more, which has the same list or something for its `null`
  besideList: asked<{ id: string; tags: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          either
            ? { id: some, tags: [] }
            : {
                id: some,
                tags: [],
                size: count(),
                add(): void {
                  this.tags.push('a')
                },
              },
        done: () => {},
      }),
    }),
  }),
  besideNull: asked<{ row: { id: string; wide?: number | null } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          row: either
            ? {
                id: 'a',
                wide: count(),
                up(): number {
                  return this.wide
                },
              }
            : either
              ? { id: 'b', at: { q: count() } }
              : { id: 'c', wide: null },
        }),
        done: () => {},
      }),
    }),
  }),
  // What has places in the ask has them for a method, whether they are at the start, at the end or may be missing
  second: asked<{ kids: [{ id: string }, ...Kid[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ id: 'a' }, { q: 2 }],
          second(): string | undefined {
            return this.kids[1].r
          },
        }),
        done: () => {},
      }),
    }),
  }),
  last: asked<{ all: [...{ id: string }[], string[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          all: [{ id: 'a' }, ['b']],
          give(): [...{ id: string }[], string[]] {
            return this.all
          },
        }),
        done: () => {},
      }),
    }),
  }),
  mayBeMissing: asked<{ of: [x?: string[], y?: number[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: [['a'], [1]],
          many(): number {
            return this.of[1].length
          },
        }),
        done: () => {},
      }),
    }),
  }),
  ofTexts: (two: [number, string]) =>
    asked<{ tags: (string | number)[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            tags: two,
            text(): string {
              return this.tags[1]
            },
          }),
          done: () => {},
        }),
      }),
    }),
  // A kind with a brand may come by a spread. Each of two functions makes its own one, with a getter only one names
  kindBySpread: (kindA: { kind: 'a' & { readonly brand: 'kind' }; a: number }) =>
    asked<{ row: { kind: 'a'; a: number; go?(): number } | { kind: 'b'; b: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            row: either
              ? {
                  ...kindA,
                  go(): number {
                    return this.a
                  },
                }
              : {
                  kind: 'b',
                  b: 1,
                  up(): number {
                    return this.b
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  kindOfEach: asked<{ row: { id: 'a'; hi?: number } | { id: 'b'; wide?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              row: {
                id: 'a',
                size: count(),
                get hi(): number {
                  return this.size
                },
              },
            })
          : ({ n }) => ({
              row: {
                id: 'b',
                wide: count(),
                get hi() {
                  return this.wide
                },
              },
              n,
            }),
        done: () => {},
      }),
    }),
  }),
  // Beside a key that is found as it runs a `null` still tells one table from another
  besideKey: asked<{ row: { id: string } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          row: either
            ? {
                id: 'a',
                due: null,
                [some]: 1,
                go(): null {
                  return this.due
                },
              }
            : {
                id: 'b',
                due: 5,
                go(): number {
                  return this.due
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  // So is a list or a text found six tables down, and in a table that may be missing
  deepList: asked<{ a: { b: { c: { d: { e: { f: { tags: string[] } } } } } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          a: { b: { c: { d: { e: { f: { tags: [] } } } } } },
          add(): void {
            this.a.b.c.d.e.f.tags.push('a')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  deepText: asked<{ a: { b: { c: { d: { e: { f: { kind: 'p' | 'q' } } } } } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                a: { b: { c: { d: { e: { f: { kind: 'p' } } } } } },
                now(): 'p' | 'q' {
                  return this.a.b.c.d.e.f.kind
                },
              }
            : { a: { b: { c: { d: { e: { f: { kind: 'q' } } } } } } },
        done: () => {},
      }),
    }),
  }),
  inMissing: asked<{ a?: { tags?: string[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          a: { tags: [] },
          add(): void {
            this.a.tags.push('a')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A list that is declared stays what it is, and so does an item
  wrongFrozen: asked<{ rows: readonly { id: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: fixed,
          add(): void {
            // @ts-expect-error it cannot be added to
            this.rows.push({ id: 'c' })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongConst: asked<{ rows: readonly { id: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: Object.freeze([{ id: 'a' }, { id: 'b' }] as const),
          turn(): void {
            // @ts-expect-error nor turned
            this.rows.reverse()
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongDeclared: asked<{ rows: { id: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [declared, { id: 'b', size: 1 }],
          sizes(): string[] {
            // @ts-expect-error what is declared may have any other `size`
            return this.rows.map((it) => it.size?.toFixed() ?? '')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongTexts: asked<{ xs: ({ id: string; size?: number } | string[])[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [{ id: 'a' }, ['b']],
          sizes(): unknown[] {
            // @ts-expect-error only a row may have one
            return this.xs.map((it) => ('length' in it ? it.size : 0))
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongKind: asked<{ parts: ({ text: string } | { image: string })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ text: 'a' }],
          images(): unknown[] {
            // @ts-expect-error only the other kind has one
            return this.parts.map((it) => it.image)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongUnderKey: asked<{ row: { id: string } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          row: either
            ? {
                id: some,
                [some](): number {
                  // @ts-expect-error a method under such a key has its own table too, and no `size` in it
                  return this.size
                },
              }
            : { id: some, size: count() },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongTags: asked<{ row: Tagged }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          row: { kind: 'b', tags: [] },
          add(): void {
            // @ts-expect-error the other kind has texts
            this.row.tags.push('a')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongTruth: asked<{ reply: { ok: true; items: string[] } | { ok: false; error: string } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          reply: { ok: true, items: [] },
          fail(): void {
            // @ts-expect-error it would be the other kind without its `error`
            this.reply.ok = false
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
export const listsWholeAny = defineNet<Net<Iterable<{ id: string }>>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    own: load('svc', 'GET', {
      args: () => [
        {
          id: 'a',
          ...high,
          go(): number {
            return this.tall
          },
        },
        {
          id: 'b',
          ...tagged,
          go(): number {
            return this.tags.length
          },
        },
      ],
      done: () => {},
    }),
  }),
})

type Views = {
  here: {}
  views: {
    items: {
      get: { args: { rows: { id: string; tags?: string[] }[] }; rows: number }
      at: { args: { rows: { id: string }[]; at: { rows: { id: string }[] } }; rows: number }
      any: { args: { any: any; rows: { id: string }[] }; rows: number }
    }
  }
}
// holds: door.load-asks
// holds: handler.net-checked
// What the `args` of a follow makes is read so too, where a getter alone uses a `this`, and where a helper parses it
export const listsOfViews = defineNet<Views>().state<S>()({
  data: { n: 0 },
  follows: (follow) => ({
    own: follow({
      feature: 'items',
      view: 'get',
      args: () => ({
        rows: [
          {
            id: 'a',
            size: count(),
            go(): number {
              return this.size
            },
          },
          {
            id: 'b',
            wide: count(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      updated: () => {},
    }),
    getter: follow({
      feature: 'items',
      view: 'at',
      args: () => ({
        rows: [{ id: 'a' }],
        at: {
          rows: [
            {
              id: 'a',
              size: count(),
              get hi() {
                return this.size
              },
            },
            {
              id: 'b',
              wide: count(),
              get hi() {
                return this.wide
              },
            },
          ],
        },
      }),
      updated: () => {},
    }),
    parsed: follow({ feature: 'items', view: 'get', args: () => parsed('{}'), updated: () => {} }),
    any: follow({
      feature: 'items',
      view: 'any',
      args: () => ({
        any: some,
        rows: [],
        look(): unknown {
          return this.any
        },
      }),
      updated: () => {},
    }),
    wrong: follow({
      feature: 'items',
      view: 'get',
      args: () => ({
        rows: [
          {
            id: 'a',
            go(): number {
              // @ts-expect-error only another row has it
              return this.wide
            },
          },
          { id: 'b', wide: count() },
        ],
      }),
      updated: () => {},
    }),
  }),
})
