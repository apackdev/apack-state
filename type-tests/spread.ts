// What `this` is in a method of a table that stands beside others, where not all that tells them apart is written in
// place: a field comes by a spread, is found by a call, or is a `null`. A method finds its own table then too, and what
// only another has is refused. What rows of one kind and tables of several find otherwise is held in `rows.ts` and
// `kinds.ts`, and what more a row beside others may hold in `beside.ts`.
import { defineNet } from '../door/index.ts'

declare const either: boolean
declare const first: boolean
declare const some: string
declare const count: () => number
declare const high: { tall: number }
declare const broad: { wide: number }
declare const base: { kind: 'a'; v: number }
declare const baseOfThree: { kind: 'a'; a: number }
type Branded<Of> = Of & { readonly brand: 'kind' }
declare const a: Branded<'a'>, b: Branded<'b'>
declare const branded: { kind: Branded<'a'>; a: number }
declare const bare: { a: number; b: undefined }
declare const unnamed: { a: number }
declare class Held {
  private own: number
  kind: 'h'
  go?(): number
}
type Row = { id: string; go?(): number }
type May = { id: string; tall?: number; go?(): number }
type Kind = { kind: 'a'; a: number; go?(): number } | { kind: 'b'; b: number }
type Alike = { kind: 'a'; v: number; go?(): number } | { kind: 'b'; v: string }
type Bare = { a: number; b: undefined; go?(): number } | { a: undefined; b: number }
type Named = { kind: Branded<'a'>; a: number; go?(): number } | { kind: Branded<'b'>; b: number; up?(): number }
type MayNamed = { kind: Branded<'a'> | 'c' | undefined; a: number; go?(): number } | { kind: Branded<'b'>; b: number }
type Three = { kind: 'a'; a: number; go?(): number } | { kind: 'b'; b: number } | { kind: 'c' }
type Pairs = { k: 'a'; p: [number, number] } | { k: 'b'; q: 'x' | 'y' }
type All = {
  n: number
  row?: Row
  rows?: Row[]
  may?: May[]
  one?: Kind
  alike?: Alike
  three?: Three
  bare?: Bare
  named?: Named
  mayNamed?: MayNamed
  held?: (Kind | Held)[]
  pairs?: Pairs
  any?: object
  orNone?: object | null
}
type Net<Args = All> = {
  here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }
  views: { items: { get: { args: Args; rows: 1 } } }
}
type S = { data: { n: number } }
const tables = defineNet<Net>().state<S>()

// holds: door.load-asks
// holds: handler.net-checked
export const argsWithSpreads = tables({
  data: { n: 0 },
  loads: (load) => ({
    // A field by a spread is not written in the row that it is in, and by that it is not the row that has no such field
    one: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            ...high,
            up(): number {
              return this.tall
            },
          },
          { id: 'b' },
        ],
      }),
      done: () => {},
    }),
    wrongOne: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            ...high,
            up(): string {
              // @ts-expect-error it is a number
              return this.tall
            },
          },
          { id: 'b' },
        ],
      }),
      done: () => {},
    }),
    each: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            ...high,
            up(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            at(): number {
              return this.wide
            },
          },
          {
            id: 'c',
            ...broad,
            tall: count(),
            to(): number {
              return this.wide + this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongEach: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            ...high,
            up(): number {
              // @ts-expect-error the other row has it
              return this.wide
            },
          },
          {
            id: 'b',
            ...broad,
            at(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    three: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', tall: 1 },
          { id: 'b', size: 1 },
          {
            id: 'c',
            ...high,
            up(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongThree: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', tall: 1 },
          { id: 'b', size: 1 },
          {
            id: 'c',
            ...high,
            up(): number {
              // @ts-expect-error another row has it
              return this.size
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A key that is found as it runs is no name, and does not hide the others
    computed: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            [some]: 1,
            wide: 1,
            go(): number {
              return this.wide
            },
          },
          {
            id: 'b',
            ...high,
            up(): number {
              return this.tall
            },
          },
          {
            id: 'c',
            in: {
              deep: 1,
              up(): number {
                return this.deep
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A method may be in a table within that the ask does not name, and then in only one of the rows
    within: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', in: { of: 1 } },
          {
            id: 'b',
            size: count(),
            in: {
              to: 1,
              at(): number {
                return this.to
              },
            },
          },
        ],
        may: [
          { id: 'a', in: { of: 1 } },
          {
            id: 'b',
            ...high,
            in: {
              id: 'q',
              to: 1,
              at(): number {
                return this.to
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    withinEach: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            in: {
              of: count(),
              at(): number {
                return this.of
              },
            },
          },
          {
            id: 'b',
            ...high,
            in: {
              to: count(),
              up(): number {
                return this.to
              },
            },
          },
        ],
        row: either
          ? {
              id: 'a',
              in: [
                {
                  of: count(),
                  at(): number {
                    return this.of
                  },
                },
              ],
            }
          : {
              id: 'b',
              ...broad,
              in: [
                {
                  to: count(),
                  up(): number {
                    return this.to
                  },
                },
              ],
            },
      }),
      done: () => {},
    }),
    // Where those have the same names the rows tell them apart
    withinAlike: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            in: {
              of: count(),
              at(): number {
                return this.of
              },
            },
          },
          { id: 'b', tall: count(), in: { of: some } },
        ],
        may: [
          {
            id: 'a',
            in: {
              of: 1,
              at(): number {
                return this.of
              },
            },
          },
          {
            id: 'b',
            wide: 1,
            in: {
              of: 'x',
              at(): string {
                return this.of
              },
            },
          },
        ],
        row: either
          ? {
              id: 'a',
              in: [
                {
                  of: [1],
                  get at(): number[] {
                    return this.of
                  },
                },
              ],
            }
          : {
              id: 'b',
              wide: 1,
              in: [
                {
                  of: ['x'],
                  get at(): string[] {
                    return this.of
                  },
                },
              ],
            },
      }),
      done: () => {},
    }),
    wrongWithinAlike: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            in: {
              of: 1,
              at(): string {
                // @ts-expect-error it is a number, and a text only in the other
                return this.of
              },
            },
          },
          {
            id: 'b',
            wide: 1,
            in: {
              of: 'x',
              at(): string {
                return this.of
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongWithin: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', in: { of: 1 } },
          {
            id: 'b',
            ...high,
            in: {
              to: 1,
              at(): number {
                // @ts-expect-error the table in the other row has it
                return this.of
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    // What is a `null` in one row may be something in another
    none: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', wide: null },
          {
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
    // A setter is no method to the compiler, but may be one by the name of a getter of another row
    setter: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            tall: count(),
            set hi(of: number) {
              this.tall = of
            },
          },
          { id: 'b', wide: 1 },
          {
            id: 'c',
            get hi(): number {
              return 1
            },
          },
        ],
      }),
      done: () => {},
    }),
    // Where a third row has another method, which the compiler lines the others up with
    third: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', in: { of: 1 } },
          {
            id: 'b',
            ...high,
            in: {
              to: count(),
              at(): number {
                return this.to
              },
            },
          },
          {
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
    // A `null` is nothing that a setter takes
    thirdNull: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', wide: null },
          {
            id: 'b',
            ...high,
            up(): number {
              return this.tall
            },
          },
          { id: 'c', at: () => 'x', tall: count() },
        ],
      }),
      done: () => {},
    }),
    // A row whose table within has a method, beside one that may have a setter
    thirdAlike: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            in: {
              of: count(),
              at(): number {
                return this.of
              },
            },
          },
          {
            id: 'b',
            tall: count(),
            in: {
              to: count(),
              at(): number {
                return this.to
              },
            },
          },
          {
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
    thirdOfTwo: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', tall: 1 },
          { id: 'b', wide: 1 },
          {
            id: 'c',
            ...high,
            up(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    thirdSetter: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            size: count(),
            set hi(of: number) {
              this.size = of
            },
          },
          {
            id: 'b',
            ...broad,
            set lo(of: number) {
              this.wide = of
            },
          },
          {
            id: 'c',
            tall: 1,
            up(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongThirdSetter: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            size: count(),
            set hi(of: number) {
              // @ts-expect-error another row has it
              this.wide = of
            },
          },
          { id: 'b', wide: count() },
          {
            id: 'c',
            tall: 1,
            up(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    setterAlone: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            set hi(of: number) {
              void of
            },
          },
          {
            id: 'b',
            ...high,
            set lo(of: number) {
              this.tall = of
            },
          },
        ],
      }),
      done: () => {},
    }),
    setterOfAnother: load('svc', 'GET', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            set at(of: string) {
              this.id = of
            },
          },
          {
            id: 'b',
            size: 1,
            at: 1,
            up(): number {
              return this.at
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongSetter: load('svc', 'GET', {
      args: () => ({
        n: 1,
        may: [
          {
            id: 'a',
            wide: count(),
            tall: count(),
            go(): number {
              return this.wide
            },
          },
          {
            id: 'b',
            set hi(of: number) {
              // @ts-expect-error the ask takes it, and this row has none
              const tall: number = this.tall
              void tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    // Which kind it is may come by a spread as well, where the kinds have fields of the same names or none
    kinds: load('svc', 'GET', {
      args: () => ({
        n: 1,
        alike: {
          ...base,
          go(): number {
            return this.v
          },
        },
        three: {
          ...baseOfThree,
          go(): number {
            return this.a
          },
        },
        one: {
          ...branded,
          go(): number {
            return this.a
          },
        },
        bare: {
          ...bare,
          go(): number {
            return this.a
          },
        },
        held: [
          {
            ...baseOfThree,
            go(): number {
              return this.a
            },
          },
          {
            kind: 'b',
            b: 1,
            up(): number {
              return this.b
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongKind: load('svc', 'GET', {
      args: () => ({
        n: 1,
        alike: {
          ...base,
          go(): number {
            // @ts-expect-error it is a number, as it is in this kind alone
            return this.v.length
          },
        },
      }),
      done: () => {},
    }),
    // What another kind has is no part of the one that is made, however few of its own fields are written
    wrongOther: load('svc', 'GET', {
      args: () => ({
        n: 1,
        one: {
          ...branded,
          go(): number {
            // @ts-expect-error a kind that this is not has it
            return this.b
          },
        },
      }),
      done: () => {},
    }),
    wrongMay: load('svc', 'GET', {
      args: () => ({
        n: 1,
        mayNamed: {
          kind: undefined,
          ...unnamed,
          go(): number {
            // @ts-expect-error a kind that this is not has it
            return this.b
          },
        },
      }),
      done: () => {},
    }),
    wrongEitherMay: load('svc', 'GET', {
      args: () => ({
        n: 1,
        mayNamed: {
          kind: either ? a : undefined,
          ...unnamed,
          go(): number {
            // @ts-expect-error a kind that this is not has it
            return this.b
          },
        },
      }),
      done: () => {},
    }),
    wrongOrFalse: load('svc', 'GET', {
      args: () =>
        either && {
          n: 1,
          one: {
            ...base,
            a: 1,
            go(): number {
              // @ts-expect-error a kind that this is not has it
              return this.b
            },
          },
        },
      done: () => {},
    }),
    // An ask that takes any table names none of its fields
    any: load('svc', 'GET', {
      args: () => ({
        n: 1,
        any: {
          size: count(),
          get up(): number {
            return this.size
          },
        },
        orNone: {
          size: count(),
          get up(): number {
            return this.size
          },
        },
      }),
      done: () => {},
    }),
    wrongAny: load('svc', 'GET', {
      args: () => ({
        n: 1,
        any: {
          size: count(),
          get up(): number {
            // @ts-expect-error it has none
            return this.wide
          },
        },
      }),
      done: () => {},
    }),
    // One of two functions is read by the data only when what the other makes is known
    constant: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () =>
            ({
              n: 1,
              wide: 1,
              up(): number {
                return this.wide
              },
            }) as const
        : ({ n }) => ({ n }),
      done: () => {},
    }),
    // TypeScript 5.7 finds nothing here by what is asked of both
    constantOfBlock: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? () => {
            return {
              n: 1,
              wide: 1,
              up(): number {
                return this.wide
              },
            } as const
          }
        : ({ n }) => ({ n }),
      done: () => {},
    }),
    kindOfEach: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            one: {
              kind: 'a',
              a: n,
              go() {
                return this.a
              },
            },
          })
        : () => ({ n: 1, one: { kind: 'b', b: 1 } }),
      done: () => {},
    }),
    brandOfEach: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            named: {
              kind: a,
              a: 1,
              go() {
                return this.a
              },
            },
          })
        : () => ({ n: 1, named: { kind: b, b: 1 } }),
      done: () => {},
    }),
    pairOfEach: load('svc', 'GET', {
      from: ['n'],
      args: either ? ({ n }) => ({ n, pairs: { k: 'a', p: [1, 2] } }) : () => ({ n: 1, pairs: { k: 'b', q: 'x' } }),
      done: () => {},
    }),
    wrongKindOfEach: load('svc', 'GET', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            one: {
              kind: 'a',
              a: n,
              go(): number {
                // @ts-expect-error the kind that the other function makes has it
                return this.b
              },
            },
          })
        : () => ({ n: 1, one: { kind: 'b', b: 1 } }),
      done: () => {},
    }),
  }),
  follows: (follow) => ({
    rows: follow({
      feature: 'items',
      view: 'get',
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            ...high,
            up(): number {
              return this.tall
            },
          },
          {
            id: 'b',
            ...broad,
            at(): number {
              return this.wide
            },
          },
          first ? { id: 'c' } : { id: 'd', wide: null },
        ],
      }),
      updated: () => {},
    }),
  }),
})

// The same where all that is asked for may be of several kinds
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfSpread = defineNet<Net<Kind>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    plain: load('svc', 'GET', {
      args: () =>
        either && {
          ...baseOfThree,
          go(): number {
            return this.a
          },
        },
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      args: () =>
        either && {
          ...baseOfThree,
          go(): number {
            // @ts-expect-error a kind that this is not has it
            return this.b
          },
        },
      done: () => {},
    }),
  }),
})

// Of kinds in what has to be there, told by a text with a brand
type Same = { kind: 'a'; v: number; go?(): number } | { kind: 'b'; v: number }
// holds: door.load-asks
export const argsOfBrands = defineNet<Net<{ same: Same; named: Named[] }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    // It may be either of the two, and has a field of its own
    either: load('svc', 'GET', {
      args: () => ({
        same: {
          kind: either ? a : b,
          v: 1,
          size: count(),
          go(): number {
            return this.size
          },
        },
        named: [],
      }),
      done: () => {},
    }),
    ofEach: load('svc', 'GET', {
      args: either
        ? () => ({
            same: { kind: 'a', v: 1 },
            named: [
              {
                kind: a,
                a: 1,
                go() {
                  return this.a
                },
              },
            ],
          })
        : () => ({ same: { kind: 'a', v: 1 }, named: [{ kind: b, b: 1 }] }),
      done: () => {},
    }),
  }),
})
// Of kinds that a field which may be missing tells apart, and of all that is no list or function
type Maybe = { kind?: 'a'; a: number; go?(): number } | { kind?: 'b'; b: number } | { kind?: 'c'; c: number }
// holds: door.load-asks
export const argsOfMaybe = defineNet<Net<Maybe>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    plain: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) => ({
        ...unnamed,
        a: n,
        go(): number {
          return this.a
        },
      }),
      done: () => {},
    }),
    spread: load('svc', 'GET', {
      args: () => ({
        ...unnamed,
        go(): number {
          return this.a
        },
      }),
      done: () => {},
    }),
  }),
})
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfAny = defineNet<Net<object>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    any: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) => ({
        wide: n,
        up(): number {
          return this.wide
        },
      }),
      done: () => {},
    }),
    wrong: load('svc', 'GET', {
      from: ['n'],
      args: ({ n }) => ({
        wide: n,
        up(): number {
          // @ts-expect-error it has none
          return this.tall
        },
      }),
      done: () => {},
    }),
  }),
})
// holds: door.load-asks
export const argsOfUnnamed = defineNet<Net<{ a: number; go?(): number } | { b: number }>>().state<S>()({
  data: { n: 0 },
  loads: (load) => ({
    orFalse: load('svc', 'GET', {
      args: () =>
        either && {
          ...unnamed,
          go(): number {
            return this.a
          },
        },
      done: () => {},
    }),
    own: load('svc', 'GET', {
      args: () =>
        either && {
          ...unnamed,
          size: count(),
          go(): number {
            return this.size
          },
        },
      done: () => {},
    }),
  }),
})

// In a helper a field may be of its own `T`, and what the ask takes be named by one
// holds: door.load-asks
export const rowsOfAny = <T>(own: T) =>
  defineNet<Net<{ rows: { id: string; v?: T; go?(): number }[]; some: { id: string }[] }>>().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      rows: load('svc', 'GET', {
        args: () => ({
          rows: [
            { id: 'a', v: own },
            {
              id: 'b',
              v: own,
              size: 1,
              go(): number {
                return this.size
              },
            },
          ],
          some: [
            { id: 'a', v: own },
            {
              id: 'b',
              v: own,
              size: 1,
              go(): number {
                return this.size
              },
            },
          ],
        }),
        done: () => {},
      }),
      // Beside a row with a method, where it is not known whether `v` is one too
      beside: load('svc', 'GET', {
        args: () => ({
          rows: [],
          some: [
            {
              id: 'a',
              v: own,
              up(): number {
                return 1
              },
            },
            {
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
      wrong: load('svc', 'GET', {
        args: () => ({
          rows: [
            { id: 'a', v: own, wide: 1 },
            {
              id: 'b',
              v: own,
              go(): number {
                // @ts-expect-error the other row has it
                return this.wide
              },
            },
          ],
          some: [],
        }),
        done: () => {},
      }),
    }),
  })
// holds: door.load-asks
export const rowsByName = <K extends string>(own: K) =>
  defineNet<
    Net<{
      rows: { [Name in `k${K}`]?: Row } & { row: Row }
      kinds: ({ kind: K; a: number; go?(): number } | { kind: 'z'; b: number })[]
    }>
  >().state<S>()({
    data: { n: 0 },
    loads: (load) => ({
      rows: load('svc', 'GET', {
        args: () => ({
          rows: {
            row: {
              id: 'a',
              size: 1,
              go(): number {
                return this.size
              },
            },
          },
          kinds: [
            {
              kind: own,
              a: 1,
              go(): number {
                return this.a
              },
            },
            { kind: 'z', b: 1 },
          ],
        }),
        done: () => {},
      }),
    }),
  })
