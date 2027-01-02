// What `this` is in a method of a table that an `args` makes, where an ask takes a table of one of several kinds: a
// method finds the fields of its own kind and all that its own table makes, and nothing of another kind or of the table
// around it. Which kind it is may be told by a spread, by a text with a brand, or by a field that is left out.
// What a method finds in rows of a single kind is held in `rows.ts`.
import { defineNet } from '../door/index.ts'

declare const either: boolean
declare const count: () => number
type Branded<Of> = Of & { readonly brand: 'kind' }
declare const branded: Branded<'a'>, eitherBrand: Branded<'a' | 'b'>
declare const base: { kind: 'a'; a: number }, baseUnnamed: { a: number }
type Kind = { kind: 'a'; a: number; go?(): number } | { kind: 'b'; b: number }
type Unnamed = { a: number; go?(): number } | { b: number }
type ByBrand = { kind: Branded<'a'>; a: number; go?(): number } | { kind: Branded<'b'>; b: number }
type MayBrand = { kind: Branded<'a'> | undefined; a: number; go?(): number } | { kind: Branded<'b'>; b: number }
type ByNone = { a: number; b: undefined; go?(): number } | { a: undefined; b: number }
type Alike = { kind: 'a'; v: number; go?(): number } | { kind: 'b'; v: number }
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
type Code = `${1 | 2}${Digit}${Digit}`
type Optional = { [K in Code]: { code?: K; size: number; go?(): number } }[Code]
declare const optional: Optional
type Brands = { [K in `${1 | 2}${Digit}${Digit}`]: { code: Branded<K>; size: number } }[`${1 | 2}${Digit}${Digit}`]
declare const anyBrand: Brands
type Kinds = {
  n: number
  one?: Kind
  unnamed?: Unnamed
  byBrand?: ByBrand
  mayBrand?: MayBrand
  byNone?: ByNone
  alike?: Alike
  many?: Optional[]
  brands?: Brands
  byNumber?: Record<number, Kind>
  byText?: Record<`k${string}`, Kind>
}
type KindNet<Args = Kinds> = {
  here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }
  views: { items: { get: { args: Args; rows: 1 } } }
}
const kinds = defineNet<KindNet>().state<{ data: { n: number } }>()

// holds: door.load-asks
// holds: handler.net-checked
export const argsWithKinds = kinds({
  data: { n: 0 },
  loads: (load) => ({
    // What a table is spread from is not written in it, and by that it is the kind that has no such field
    spread: load('svc', 'GET', {
      args: () => ({
        n: 1,
        one: {
          ...base,
          go(): number {
            return this.a
          },
        },
      }),
      done: () => {},
    }),
    spreadOwn: load('svc', 'GET', {
      args: () => ({
        n: 1,
        one: {
          ...base,
          size: count(),
          go(): number {
            return this.size
          },
        },
      }),
      done: () => {},
    }),
    spreadUnnamed: load('svc', 'GET', {
      args: () => ({
        n: 1,
        unnamed: {
          ...baseUnnamed,
          go(): number {
            return this.a
          },
        },
      }),
      done: () => {},
    }),
    wrongSpread: load('svc', 'GET', {
      args: () => ({
        n: 1,
        one: {
          ...base,
          go(): number {
            // @ts-expect-error the table that it is in has it, and not the one that this is
            return this.n
          },
        },
      }),
      done: () => {},
    }),
    wrongKind: load('svc', 'GET', {
      args: () => ({
        n: 1,
        one: {
          ...base,
          go(): number {
            // @ts-expect-error a kind that this is not has it
            return this.b
          },
        },
      }),
      done: () => {},
    }),
    // A text with a brand is no key to the compiler, and tells a kind as any other does
    brand: load('svc', 'GET', {
      args: () => ({
        n: 1,
        byBrand: {
          kind: branded,
          a: 1,
          go(): number {
            return this.a
          },
        },
        one: {
          kind: branded,
          a: 1,
          go(): number {
            return this.a
          },
        },
      }),
      done: () => {},
    }),
    mayBrand: load('svc', 'GET', {
      args: () => ({
        n: 1,
        mayBrand: {
          kind: either ? branded : undefined,
          a: 1,
          go(): number {
            return this.a
          },
        },
      }),
      done: () => {},
    }),
    noBrand: load('svc', 'GET', {
      args: () => ({
        n: 1,
        mayBrand: {
          kind: undefined,
          a: 1,
          go(): number {
            return this.a
          },
        },
      }),
      done: () => {},
    }),
    wrongBrand: load('svc', 'GET', {
      args: () => ({
        n: 1,
        byBrand: {
          kind: branded,
          a: 1,
          go(): number {
            // @ts-expect-error a kind that this is not has it
            return this.b
          },
        },
      }),
      done: () => {},
    }),
    none: load('svc', 'GET', {
      args: () => ({
        n: 1,
        byNone: {
          a: 1,
          b: undefined,
          go(): number {
            return this.a
          },
        },
      }),
      done: () => {},
    }),
    // One that may be either of two finds what both of them have
    alike: load('svc', 'GET', {
      args: () => ({
        n: 1,
        alike: {
          kind: either ? 'a' : 'b',
          v: 1,
          go(): number {
            return this.v
          },
        },
      }),
      done: () => {},
    }),
    alikeByBrand: load('svc', 'GET', {
      args: () => ({
        n: 1,
        alike: {
          kind: eitherBrand,
          v: 1,
          go(): number {
            return this.v
          },
        },
      }),
      done: () => {},
    }),
    byNumber: load('svc', 'GET', {
      args: () => ({
        n: 1,
        byNumber: {
          1: {
            ...base,
            go(): number {
              return this.a
            },
          },
          2: { kind: 'b', b: 1 },
        },
        byText: {
          k1: {
            ...base,
            size: 1,
            go(): number {
              return this.size
            },
          },
          k2: { kind: 'b', b: 1 },
        },
      }),
      done: () => {},
    }),
    // Each of hundreds of kinds, told by a field that may be missing or by a text with a brand
    many: load('svc', 'GET', {
      args: () => ({
        n: 1,
        brands: {
          ...anyBrand,
          wide: 1,
          go(): number {
            return this.wide
          },
        },
        many: [
          optional,
          {
            code: '142',
            size: 1,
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
  follows: (follow) => ({
    spread: follow({
      feature: 'items',
      view: 'get',
      from: ['n'],
      args: ({ n }) => ({
        n,
        one: {
          ...base,
          go(): number {
            return this.a
          },
        },
      }),
      updated: () => {},
    }),
  }),
})

// All that an ask takes may be of several kinds itself
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfKinds = defineNet<KindNet<Alike>>().state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    plain: load('svc', 'GET', { args: () => ({ kind: either ? 'a' : 'b', v: 1 }), done: () => {} }),
    method: load('svc', 'GET', {
      args: () => ({
        kind: either ? 'a' : 'b',
        v: 1,
        go(): number {
          return this.v
        },
      }),
      done: () => {},
    }),
    // @ts-expect-error the `v` of either kind is a number
    wrong: load('svc', 'GET', { args: () => ({ kind: either ? 'a' : 'b', v: '1' }), done: () => {} }),
    wrongThis: load('svc', 'GET', {
      args: () => ({
        kind: either ? 'a' : 'b',
        v: 1,
        go(): number {
          // @ts-expect-error neither kind has it
          return this.none
        },
      }),
      done: () => {},
    }),
  }),
})
