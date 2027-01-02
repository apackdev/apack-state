// What `this` is in a method of a table that an `args` makes, where the table is one of several, or has fields that the
// ask does not name: a method finds all that its own table makes, however that is written, and nothing of another.
// That a `this` is found at all is held in `args.ts`.
import { defineNet } from '../door/index.ts'

declare const either: boolean
declare const some: string
declare const maybe: number | undefined
declare const deepOrNot: { deep: number } | null
declare const size: () => number
declare const broad: { wide: number }
declare const nested: { inner: { id: string } }
type Row = { id: string; go?(): number; tag?: 'a' | 'b' | null; parent?: string | null; open?: boolean; inner?: Row }
declare const declaredRow: Row
type Sized = { kind?: 'a'; size: number; go?(): number } | { kind: 'b'; wide: number; go?(): number } | { kind: 'c' }
type Asked = { n: number; row?: Row; rows?: Row[]; byId?: Record<string, Row>; sized?: Sized[]; any?: unknown }
type RowNet<Args = Asked> = {
  here: { svc: { events: never; asks: { ROWS: { args: Args; answer: 1 } } } }
  views: { items: { rows: { args: Args; rows: 1 } } }
}
const rows = defineNet<RowNet>().state<{ data: { n: number } }>()

// holds: door.load-asks
// holds: handler.net-checked
export const argsWithRows = rows({
  data: { n: 0 },
  loads: (load) => ({
    // A key that is found as it runs names no field, and the others are still told apart by theirs
    keys: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        byId: {
          [`k${n}`]: {
            id: 'a',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        },
        rows: [
          {
            id: 'a',
            [some]: 1,
            wide: n + 1,
            go(): number {
              return this.wide
            },
          },
          {
            id: 'b',
            tall: size(),
            go(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongKeys: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        byId: {
          [`k${n}`]: {
            id: 'a',
            wide: 1,
            go(): number {
              // @ts-expect-error the table that it is in has it, and not the one that this is
              return this.n
            },
          },
        },
      }),
      done: () => {},
    }),
    // What a table is spread from is not written in it, and may be in either of two
    spread: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            ...broad,
            go(): number {
              return this.wide
            },
          },
          {
            id: 'b',
            tall: 1,
            go(): number {
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
    // So may one that the ask names
    spreadAsked: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: either
          ? {
              id: 'a',
              ...nested,
              go(): number {
                return this.inner.id.length
              },
            }
          : {
              id: 'b',
              tall: 1,
              go(): number {
                return this.tall
              },
            },
      }),
      done: () => {},
    }),
    wrongSpread: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            ...broad,
            go(): number {
              // @ts-expect-error the other row makes that
              return this.tall
            },
          },
          { id: 'b', tall: 1 },
        ],
      }),
      done: () => {},
    }),
    // A `null` or an `undefined` of its own tells a row as well as another thing does
    none: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            wide: either
              ? {
                  deep: 1,
                  up(): number {
                    return this.deep
                  },
                }
              : null,
            go(): number {
              return this.wide ? this.wide.deep : 0
            },
          },
          {
            id: 'b',
            tall: deepOrNot,
            go(): number {
              return this.tall ? this.tall.deep : 0
            },
          },
          {
            id: 'c',
            tall: 1,
            wide: null,
            go(): number {
              return this.tall
            },
          },
        ],
        byId: {
          a: {
            id: 'a',
            only: null,
            go(): number {
              const only: null = this.only
              return only ?? 1
            },
          },
          b: { id: 'b' },
        },
      }),
      done: () => {},
    }),
    // Two rows with the same fields are told apart by what is written in one: a tag, a flag or a `null`
    tags: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            tag: 'a',
            own: 1,
            go(): number {
              return this.own
            },
          },
          {
            id: 'b',
            tag: 'b',
            own: 'x',
            go(): number {
              return this.own.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    parents: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          { id: 'a', parent: null, owner: undefined },
          {
            id: 'b',
            parent: 'a',
            owner: 'x',
            go(): number {
              return this.parent.length + this.owner.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    flags: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: either
          ? {
              id: 'a',
              open: true,
              own: 1,
              go(): number {
                return this.own
              },
            }
          : {
              id: 'b',
              open: false,
              own: 'x',
              go(): number {
                return this.own.length
              },
            },
      }),
      done: () => {},
    }),
    wrongParent: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            parent: null,
            go(): number {
              // @ts-expect-error it is a `null` in this row
              return this.parent.length
            },
          },
          { id: 'b', parent: 'a' },
        ],
      }),
      done: () => {},
    }),
    // Two rows of one kind, beside kinds that no row is of
    alike: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        sized: [
          {
            kind: 'a',
            size: 1,
            own: size(),
            go(): number {
              return this.own
            },
          },
          {
            kind: 'a',
            size: 1,
            other: { deep: 'x' },
            go(): number {
              return this.other.deep.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    constOrFalse: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) =>
        either &&
        ({
          n,
          row: {
            id: 'a',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        } as const),
      done: () => {},
    }),
    // A table in a field of its own has a `this` of its own, at any depth
    within: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            own: {
              first: {
                wide: n + 1,
                up(): number {
                  return this.wide
                },
              },
              second: [
                {
                  tall: 'x',
                  up(): number {
                    return this.tall.length
                  },
                },
              ],
              up(): number {
                return this.first.wide
              },
            },
            go(): number {
              return this.own.first.wide
            },
          },
          {
            id: 'c',
            either: either
              ? {
                  wide: 1,
                  up(): number {
                    return this.wide
                  },
                }
              : {
                  tall: 'x',
                  up(): number {
                    return this.tall.length
                  },
                },
          },
          {
            id: 'b',
            tall: 1,
            go(): number {
              return this.tall
            },
          },
        ],
        any: [
          {
            wide: 1,
            up(): number {
              return this.wide
            },
          },
          {
            tall: 'x',
            up(): number {
              return this.tall.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongWithin: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            own: {
              first: {
                wide: 1,
                up(): object {
                  // @ts-expect-error the table that it is in has it
                  return this.first
                },
              },
            },
          },
          { id: 'b', tall: 1 },
        ],
      }),
      done: () => {},
    }),
    // A kind may be told by a field that is not there
    absent: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        sized: [
          {
            size: 1,
            own: 1,
            go(): number {
              return this.own
            },
          },
          {
            kind: 'b',
            wide: 1,
            other: 'x',
            go(): number {
              return this.other.length
            },
          },
        ],
      }),
      done: () => {},
    }),
    // Of two functions, one of which takes the data as it says itself, and of two that the ask hands it
    declared: load('svc', 'ROWS', {
      from: ['n'],
      args: either
        ? (of: { n: number }) => ({
            n: of.n,
            row: {
              id: 'a',
              wide: maybe,
              go(): number {
                return this.wide ?? 0
              },
            },
          })
        : () => ({ n: 1, row: { id: 'b' } }),
      done: () => {},
    }),
    handed: load('svc', 'ROWS', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            row: {
              id: 'a',
              ...broad,
              go(): number {
                return this.wide
              },
            },
          })
        : ({ n }) => ({
            n,
            row: {
              id: 'b',
              tall: size(),
              go(): number {
                return this.tall
              },
            },
          }),
      done: () => {},
    }),
    wrongHanded: load('svc', 'ROWS', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            row: {
              id: 'a',
              wide: size(),
              go(): number {
                // @ts-expect-error the other makes that
                return this.tall
              },
            },
          })
        : ({ n }) => ({ n, row: { id: 'b', tall: size() } }),
      done: () => {},
    }),
    // What is made `as const` is not known until its methods are read
    constant: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) =>
        ({
          n,
          row: {
            id: 'a',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        }) as const,
      done: (outcome) => void outcome.ok,
    }),
    constantOfNone: load('svc', 'ROWS', {
      args: () =>
        ({
          n: 1,
          row: {
            id: 'a',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        }) as const,
      done: (outcome) => void outcome.ok,
    }),
    constantOfTwo: load('svc', 'ROWS', {
      from: ['n'],
      args: either
        ? ({ n }) =>
            ({
              n,
              row: {
                id: 'a',
                wide: 1,
                go(): number {
                  return this.wide
                },
              },
            }) as const
        : () => false,
      done: (outcome) => void outcome.ok,
    }),
    constantOrNone: load('svc', 'ROWS', {
      args: either
        ? () =>
            ({
              n: 1,
              row: {
                id: 'a',
                wide: 1,
                go(): number {
                  return this.wide
                },
              },
            }) as const
        : () => false,
      done: (outcome) => void outcome.ok,
    }),
    wrongConstant: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) =>
        ({
          n,
          row: {
            id: 'a',
            wide: 1,
            go(): number {
              // @ts-expect-error nothing makes that
              return this.tall
            },
          },
        }) as const,
      done: (outcome) => void outcome.ok,
    }),
  }),
})
// holds: door.load-asks
// A row that has all that a helper is given, and a field besides
export const argsWithRowsOf = <T extends { id: string }>(own: T) =>
  defineNet<RowNet<{ n: number; row?: T }>>().state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load('svc', 'ROWS', {
        from: ['n'],
        args: ({ n }) => ({
          n,
          row: {
            ...own,
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        }),
        done: () => {},
      }),
    }),
  })

// A field of the helper's own `T` may be a method for all that the compiler knows there, and each finds its own table
// holds: door.load-asks
export const argsWithFieldsOf = <T extends 'a' | 'b'>(own: T) =>
  defineNet<RowNet<{ n: number; row: { of: T; go?(): unknown } }>>().state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load('svc', 'ROWS', {
        args: () => ({
          n: 1,
          row: {
            of: own,
            go() {
              return this.of
            },
          },
        }),
        done: () => {},
      }),
      wrong: load('svc', 'ROWS', {
        args: () => ({
          n: 1,
          row: {
            of: own,
            go(): number {
              // @ts-expect-error it is the text that the helper is given
              return this.of
            },
          },
        }),
        done: () => {},
      }),
    }),
  })

type Named = { n: number; row?: { id: string } }
// holds: handler.net-checked
// What a getter of a row gives is found by what the row makes, before the view has it and before `updated` is read
export const argsWithGetters = defineNet<{
  here: {}
  views: { items: { rows: { args: Named; rows: 1 }; written: { args: { n: number; row?: { id: string } }; rows: 1 } } }
}>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  follows: (follow) => ({
    named: follow({
      feature: 'items',
      view: 'rows',
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: {
          name: 'a',
          get id() {
            return this.name
          },
        },
      }),
      updated: (one) => void one,
    }),
    written: follow({
      feature: 'items',
      view: 'written',
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: {
          name: 'a',
          get id() {
            return this.name
          },
        },
      }),
      updated: (one) => void one,
    }),
  }),
})

// One of very many kinds may be told by a table within it, and there may be a list of lists of them
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
type Code = `${1 | 2 | 3 | 4}${Digit}${Digit}`
type ByHead = { [K in Code]: { head: { code: K }; size: number; go?(): number } }[Code]
type Many = { n: number; heads?: ByHead[]; lists?: ByHead[][] }
declare const byHead: ByHead
// holds: door.load-asks
export const argsWithRowsOfManyKinds = defineNet<RowNet<Many>>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    heads: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        heads: [
          byHead,
          {
            head: { code: '142' },
            size: 1,
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        ],
        lists: [[byHead, { head: { code: '143' }, size: 1 }]],
      }),
      done: () => {},
    }),
  }),
})

type Declared = {
  n: number
  mark?: 'a' | 'b'
  pair?: [number, number]
  row?: { kind: 'a' | 'b'; at?: [number, number] }
}
declare const declared: () => Declared
declare const declaredKind: Required<Declared>['row']

// What one function writes out is read by what is asked for beside another whose type is declared, which says of a
// field only that it may be there
// holds: door.load-asks
// holds: handler.net-checked
export const argsBesideDeclared = defineNet<RowNet<Declared>>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    named: load('svc', 'ROWS', {
      from: ['n'],
      args: either ? ({ n }) => ({ n, mark: 'a', pair: [1, 2] }) : declared,
      done: () => {},
    }),
    wrongName: load('svc', 'ROWS', {
      from: ['n'],
      // @ts-expect-error the mark is an 'a' or a 'b'
      args: either ? ({ n }) => ({ n, mark: 'c' }) : declared,
      done: () => {},
    }),
    within: load('svc', 'ROWS', {
      from: ['n'],
      args: either ? ({ n }) => ({ n, row: { kind: 'b', at: [1, 2] } }) : () => ({ n: 1, row: declaredKind }),
      done: () => {},
    }),
    withMethod: load('svc', 'ROWS', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            mark: 'a',
            own: 1,
            twice(): number {
              return this.own * 2
            },
          })
        : declared,
      done: () => {},
    }),
  }),
  follows: (follow) => ({
    named: follow({
      feature: 'items',
      view: 'rows',
      from: ['n'],
      args: either ? ({ n }) => ({ n, mark: 'a', pair: [1, 2] }) : declared,
      updated: () => {},
    }),
  }),
})

type Groups = { n: number; groups?: (Row | Row[])[] }
declare function parsed<T>(text: string): T

// An item that is a row or a list of rows: a method that the ask names finds the row that it is in
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithRowsOrLists = defineNet<RowNet<Groups>>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    either: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        groups: [
          {
            id: 'a',
            go() {
              return this.id.length
            },
          },
          [
            {
              id: 'b',
              go() {
                return this.id.length
              },
            },
          ],
        ],
      }),
      done: () => {},
    }),
    // What nothing says the type of is what the ask takes there
    unsaid: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({ n, groups: parsed('[]') }),
      done: () => {},
    }),
    wrong: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        groups: [
          [
            {
              id: 'b',
              // @ts-expect-error it gives a text where a number is asked for
              go() {
                return this.id
              },
            },
          ],
        ],
      }),
      done: () => {},
    }),
  }),
})

// A row with a method beside one that has none, and nothing that is written tells the two apart
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithPlainRows = rows({
  data: { n: 0 },
  loads: (load) => ({
    beside: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          { id: 'a' },
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    before: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
          { id: 'a' },
        ],
      }),
      done: () => {},
    }),
    getter: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          { id: 'a' },
          {
            id: 'b',
            wide: size(),
            get twice(): number {
              return this.wide * 2
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A field that a spread gives is not written, and by the one that the other row writes this is not that row
    spreadBeside: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            tall: size(),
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
    // What a function gives may hang on the `this` that is being found, so it does not tell one row from another
    sameName: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', up: () => 1 },
          { id: 'b', wide: 1, up: () => 2 },
        ],
      }),
      done: () => {},
    }),
    sameMethod: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            up() {
              return this.id
            },
          },
          {
            id: 'b',
            wide: size(),
            up() {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A method that may be missing is none that is written there
    declaredRow: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          declaredRow,
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    // One whose name is found as it runs has a `this`
    wrongComputed: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            [some](): number {
              // @ts-expect-error the other row has it, and not the one that this is
              return this.wide
            },
          },
          {
            id: 'b',
            wide: size(),
            go: () => 1,
          },
        ],
      }),
      done: () => {},
    }),
    // A setter is a field as any other to the compiler, and has a `this`
    setter: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            tall: 1,
            set height(to: number) {
              this.tall = to
            },
          },
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongSetter: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            tall: 1,
            set height(to: number) {
              // @ts-expect-error the other row has it, and not the one that this is
              this.wide = to
            },
          },
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    ownSetter: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            set height(to: string) {
              this.id = to
            },
          },
          {
            id: 'b',
            height: 'c',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongOwnSetter: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            set height(to: number) {
              // @ts-expect-error the other row has it, and not the one that this is
              this.wide = to
            },
          },
          {
            id: 'b',
            height: 1,
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    // A field that a getter gives can only be read, and that getter has a `this`
    getterBeside: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            get name(): string {
              return this.id
            },
          },
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrongGetter: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          {
            id: 'a',
            get tall(): number {
              // @ts-expect-error the other row has it, and not the one that this is
              return this.wide
            },
          } as const,
          {
            id: 'b',
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        ],
      }),
      done: () => {},
    }),
    // Each field of a row written `as const` can only be read, and such a row has no `this`
    asConst: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a' } as const,
          {
            id: 'b',
            ...broad,
            go(): number {
              return this.wide
            },
          },
        ],
        row: either
          ? ({ id: 'a' } as const)
          : {
              id: 'b',
              wide: size(),
              go(): number {
                return this.wide
              },
            },
        byId: {
          a: { id: 'a' } as const,
          b: {
            id: 'b',
            [some]: 1,
            wide: size(),
            go(): number {
              return this.wide
            },
          },
        },
      }),
      done: () => {},
    }),
    // What tells one row from another is not looked for in a table within, and there each finds its own again
    within: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        rows: [
          { id: 'a', inner: { id: 'a' } },
          {
            id: 'b',
            inner: {
              id: 'b',
              wide: size(),
              go(): number {
                return this.wide
              },
            },
          },
        ],
      }),
      done: () => {},
    }),
    wrong: load('svc', 'ROWS', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          { id: 'a' },
          {
            id: 'b',
            wide: size(),
            go(): number {
              // @ts-expect-error neither of the rows has it
              return this.tall
            },
          },
        ],
      }),
      done: () => {},
    }),
  }),
})

type Json = string | number | Json[] | { [key: string]: Json }
declare class Held {
  private own: number
  json: Json
  get up(): number
}
declare const first: unique symbol, second: unique symbol
type Keyed = {
  n: number
  byNumber?: Record<number, Row>
  byText?: Record<`k${string}`, Row>
  bySymbol?: { [key: symbol]: Row }
  held?: Held | { json: number[] }
  groups?: { byName?: Record<string, Row>; list?: Row[] }[]
  lists?: Row[][]
  mixed?: { [key: string]: unknown; row: Row }
  numbered?: { [key: number]: Row | string; id: string }
}
// Rows by any key that is not a name of its own, each a table to itself
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithRowsByKey = defineNet<RowNet<Keyed>>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    keyed: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        byNumber: {
          1: { id: 'a' },
          2: {
            id: 'b',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        },
        byText: {
          k1: { id: 'a' },
          k2: {
            id: 'b',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        },
        bySymbol: {
          [first]: { id: 'a' },
          [second]: {
            id: 'b',
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        },
      }),
      done: () => {},
    }),
    wrong: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        byNumber: {
          1: { id: 'a', tall: 1 },
          2: {
            id: 'b',
            wide: 1,
            go(): number {
              // @ts-expect-error the other row has it, and not the one that this is
              return this.tall
            },
          },
        },
      }),
      done: () => {},
    }),
    // Of rows in each of several tables or lists any may be the one that a method is in
    groups: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        groups: [
          { byName: { a: { id: 'a' } }, list: [{ id: 'a' }] },
          {
            byName: {
              a: {
                id: 'b',
                wide: size(),
                go(): number {
                  return this.wide
                },
              },
            },
            list: [
              {
                id: 'b',
                wide: size(),
                go(): number {
                  return this.wide
                },
              },
            ],
          },
        ],
        lists: [
          [{ id: 'a' }],
          [
            {
              id: 'b',
              wide: size(),
              go(): number {
                return this.wide
              },
            },
          ],
        ],
      }),
      done: () => {},
    }),
    // Beside other keys a name has what is asked of it, and what has none of them is a table to itself
    mixed: load('svc', 'ROWS', {
      args: () => ({
        n: 1,
        mixed: {
          row: {
            id: 'a',
            wide: 1,
            go(): number {
              return this.tag ? 1 : this.wide
            },
          },
        },
        numbered: {
          id: 'a',
          1: { id: 'b' },
          extra: {
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        },
      }),
      done: () => {},
    }),
    // Of a list only the items are asked for: what else a list has holds the list itself, and of a value that holds
    // values of its own kind that has no end
    held: load('svc', 'ROWS', { args: () => ({ n: 1, held: { json: [1] } }), done: () => {} }),
  }),
})
