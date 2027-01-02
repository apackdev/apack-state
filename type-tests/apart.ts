// Tables told apart: programs in which a method stands in one of several tables that one place may hold, and finds its
// own. Each is short, and each was got wrong by some form of the types on the way. Beside those that must compile are
// those that must not. What a method finds in its own table is held in `found.ts`, and rows of a list in `beside.ts`.
import { defineNet } from '../door/index.ts'

declare const either: boolean
declare const flag: () => boolean
declare const count: () => number
/** What a helper gives whose type nothing says. */
declare function parsed<T>(text: string): T
declare const now: () => Date
declare const counts: Map<string, number>
/** A type that holds itself. */
type Tree = { id: string; kids?: Tree[] }
/** Rows of two kinds, that have another type under the same name. */
type Row = { b: string[] } | { b: number }
type Kind = { c: string } | { c: number }
/** A text and a number of their own kind, each of which has a name that no other has. */
type Id = string & { readonly __id: 'user' }
type Price = number & { readonly __price: true }
declare const id: Id
declare const price: Price
type S = { data: { n: number } }
type Net<Args> = { here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }; views: {} }
const asked = <A>() => defineNet<Net<A>>().state<S>()
declare const programs: (...each: unknown[]) => void

// A `Record` may be set to more keys than are written, beside another table as well
// holds: door.load-asks
export const records = programs(
  asked<{ b: Record<string, number> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                b: { a: 1 },
                up(): void {
                  this.b = { a: 1, z: 1 }
                },
              }
            : { b: { a: 1 } },
        done: () => {},
      }),
    }),
  }),
  <T>(by: Record<string, T>) =>
    asked<{ x: { id: string; by?: Record<string, T> } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: either
              ? { id: 'a', go(): void {} }
              : {
                  id: 'c',
                  by,
                  go(): Record<string, T> {
                    return this.by
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(by: Record<string, T>) =>
    asked<{ x: { id: string; by?: Record<string, T> } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: either
              ? { id: 'a', go(): void {} }
              : {
                  id: 'c',
                  by,
                  go(): number {
                    return Object.keys(this.by).length
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  asked<{ xs: ({ k: 'a'; at: { x: number; y?: number } } | { k: 'b'; n: Record<string, null> })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  k: 'a',
                  at: {
                    x: 1,
                    up(): number {
                      return this.y ?? 0
                    },
                  },
                },
              ]
            : [{ k: 'b', n: {} }],
        }),
        done: () => {},
      }),
    }),
  }),
  <T>(by: Record<string, { v: T }>) =>
    asked<{ x: { id: string; by?: Record<string, { v: T }> } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: either
              ? { id: 'a', go() {} }
              : {
                  id: 'c',
                  by,
                  go(): number {
                    return Object.keys(this.by).length
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  asked<{ xs: ({ k: 'a'; at: { x: number; y?: number } } | { k: 'b'; n: Record<string, null> })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    k: 'a',
                    at: {
                      x: 1,
                      up(): number {
                        return this.y ?? 0
                      },
                    },
                  },
                ]
              : [{ k: 'b', n: {} }],
        }),
        done: () => {},
      }),
    }),
  }),
  <T>() =>
    asked<
      { c?: Record<string, Date>; b?: Record<string, T> } | { e: T | null; b: T[]; c?: { d: string; e?: number } }
    >()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            c: {
              d: 'x',
              e: 1,
              go(): number {
                return this.e
              },
            },
            e: null,
            b: [],
          }),
          done: () => {},
        }),
      }),
    }),
  asked<{
    xs: ({ k: 'a'; e: Map<string, number>; at: { x: number; y?: number } } | { k: 'b'; n: Record<string, null> })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  k: 'a',
                  e: counts,
                  at: {
                    x: 1,
                    up(): number {
                      return this.y ?? 0
                    },
                  },
                },
              ]
            : [{ k: 'b', n: {} }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{
    xs: ({ k: 'a'; e: Map<string, number>; at: { x: number; y?: number } } | { k: 'b'; n: Record<string, null> })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    k: 'a',
                    e: counts,
                    at: {
                      x: 1,
                      up(): number {
                        return this.y ?? 0
                      },
                    },
                  },
                ]
              : [{ k: 'b', n: {} }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'k0'; e?: string; a?: Record<string, number | undefined> } | { k: 'k2'; a: { c?: boolean } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'k0',
                ...(flag() ? { e: 'y' } : {}),
                ...(flag() ? { a: { a: 1 } } : {}),
                go(): null | undefined {
                  // @ts-expect-error it finds its own
                  return this.a
                },
              }
            : { k: 'k0' },
        done: () => {},
      }),
    }),
  }),
  asked<{
    xs: (
      | { k: 'k1'; a: Record<string, null> }
      | { k: 'k2'; d: () => number; c: { b?: string | null; c: Map<string, number> }; e: Map<string, number> }
    )[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    k: 'k2',
                    d: () => 1,
                    c: {
                      c: new Map<string, number>(),
                      up(): void {
                        this.b = either ? 'x' : null
                      },
                    },
                    e: counts,
                  },
                ]
              : [{ k: 'k1', a: {} }],
        }),
        done: () => {},
      }),
    }),
  }),
)

// In a helper a field may be its own `T`, of which nothing can be told
// holds: door.load-asks
export const helpers = programs(
  <T>() =>
    asked<{ b: T | ((n: number) => void) }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: () => {},
            up(): void {
              this.b(1)
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: [T | null, T] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: [null, t],
            up(): void {
              this.b = [null, t]
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ b: T | { v: number; w?: string } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: { v: 1 },
            up(): string | undefined {
              return this.b.w
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ x: { b: [T | null, T] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: {
              b: [null, t],
              up(): void {
                this.b = [null, t]
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e?: T; a: number[] } | { z?: string; a?: Date[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            e: t,
            a: [1],
            up(): void {
              this.a = []
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ x: { e: Date } | { a: T } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  e: now(),
                  go(): Date {
                    return this.e
                  },
                }
              : { a: t },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { a: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: either
            ? () => ({
                e: [t, 1],
                go(): [T, number] {
                  return this.e
                },
              })
            : () => ({ a: t }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ c: T; q?: { b: { of: T }[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  c: t,
                  q: {
                    b: [{ of: t }],
                    up(): void {
                      this.b = []
                    },
                  },
                }
              : { c: t },
          done: () => {},
        }),
      }),
    }),
  asked<{ c: string; q?: { b: Date[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                c: 'x',
                q: {
                  b: [new Date()],
                  up(): void {
                    this.b = []
                  },
                },
              }
            : { c: 'x' },
        done: () => {},
      }),
    }),
  }),
  <T>() =>
    asked<{ k: 'a'; e?: { e: T } } | { k: 'b'; e?: { e: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            k: 'b',
            e: {
              e: count(),
              go(): number {
                return this.e
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { a: T; f?: Date }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: either
            ? () => ({
                e: [t, 1],
                go(): [T, number] {
                  return this.e
                },
              })
            : () => ({ a: t }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ a: string; e?: { e: T } } | { b: string; e?: { e: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: 'x',
            e: {
              e: count(),
              go(): number {
                return this.e
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ c: T; q?: { b: ((of: T) => void)[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  c: t,
                  q: {
                    b: [() => {}],
                    up(): void {
                      this.b = []
                    },
                  },
                }
              : { c: t },
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ x: T | { id: string; mode: 'p' | 'q'; n?: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: {
              id: 'a',
              mode: 'p',
              go(): number {
                return this.mode.length
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(by: { v: { w: T } }) =>
    asked<{ x: { id: string; by?: { v: { w: T } } } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: either
              ? { id: 'a', go() {} }
              : {
                  id: 'c',
                  by,
                  go(): T {
                    return this.by.v.w
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(box: { of: T }) =>
    asked<{ x: { id: string; by?: { of: T } } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: either
              ? { id: 'a', go(): void {} }
              : {
                  id: 'c',
                  by: box,
                  go(): { of: T } {
                    return this.by
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(by: { v: T; n?: number }) =>
    asked<{ x: { id: string; by?: { v: T; n?: number } } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: either
              ? { id: 'a', go() {} }
              : {
                  id: 'c',
                  by,
                  go(): T {
                    return this.by.v
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
  <T extends object>(part: Partial<T>) =>
    asked<{ rows: { id: string; note?: string }[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            rows: [
              {
                ...part,
                id: 'a',
                extra: 1,
                go(): number {
                  return this.id.length + this.extra
                },
              },
            ],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(own: T) =>
    asked<{ sub: { v: T; note?: string } | { v: null; note?: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            sub: {
              v: own,
              go(): string | undefined {
                return this.note
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T extends { id: string; mode: 'p' | 'q' }>(own: T) =>
    asked<{ x: { id: string; mode: 'p' | 'q'; note?: string } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  id: 'a',
                  mode: 'p',
                  at() {
                    return 2
                  },
                }
              : { ...own },
          }),
          done: () => {},
        }),
      }),
    }),
  <T extends { id: string; mode: 'p' | 'q' }>(own: T, first: boolean) =>
    asked<{ x: { id: string; mode: 'p' | 'q'; note?: string } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({ x: first ? { id: 'a', mode: 'p', go: () => 1 } : own }),
          done: () => {},
        }),
      }),
    }),
  <T>(next: 'p' | 'q') =>
    asked<{ x: T | { id: string; mode: 'p' | 'q'; n?: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  id: 'a',
                  mode: 'p',
                  go(): number {
                    return this.mode.length
                  },
                }
              : { id: 'b', mode: next },
          }),
          done: () => {},
        }),
      }),
    }),
  (optp: { c?: 'p' }) =>
    asked<{ k: 'k0'; a: boolean } | { k: 'k1'; a: { e?: number; d: number | undefined }; c?: 'p' }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  k: 'k1',
                  a: { d: 1 },
                  ...optp,
                  go(): 'p' {
                    // @ts-expect-error it finds its own
                    return this.c
                  },
                }
              : { k: 'k1', a: { d: 2 } },
          done: () => {},
        }),
      }),
    }),
  (a0: { id: string; v: number; w?: string }, bs0: { id: string; v: string; w?: number }[]) =>
    asked<[{ id: string; v: number; w?: string }, ...{ id: string; v: string; w?: number }[]]>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => [
            a0,
            ...bs0,
            {
              id: 'a',
              v: 'x',
              go(): void {
                // @ts-expect-error its own kind takes no such thing
                this.w = 'x'
              },
            },
          ],
          done: () => {},
        }),
      }),
    }),
  (part: { size?: number }) =>
    asked<{ rows: ({ id: string; size?: number } | { id: string; wide: number })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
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
      }),
    }),
  <T>(id: string & { readonly brand: T }, next: string & { readonly brand: T }) =>
    asked<{ e: [string & { readonly brand: T }, number] } | { e: string & { readonly brand: T } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: either
            ? () => ({
                e: [id, 1],
                up(): void {
                  this.e = [next, 2]
                },
              })
            : () => ({ e: id }),
          done: () => {},
        }),
      }),
    }),
  <T>(num: number & { readonly unit: T }) =>
    asked<{ x: { v: string; w?: number & { readonly unit: T }; a?: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  v: 'x',
                  w: num,
                  go(): number | undefined {
                    return this.a
                  },
                }
              : { v: 'x' },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(own: T) =>
    asked<{ a: number } | { d: { of: T } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            d: {
              of: own,
              go(): T {
                return this.of
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(own: T) =>
    asked<{ a: number } | { d: T; f: string }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            d: own,
            f: 'x',
            go(): string {
              return this.f
            },
          }),
          done: () => {},
        }),
      }),
    }),
)

// There it may be a list of them, or either of the two
// holds: door.load-asks
export const helperLists = programs(
  <T>(t: T) =>
    asked<{ b: T | T[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: [t],
            up(): void {
              this.b = []
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: (T | T[])[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: [[t]],
            up(): void {
              this.b.push([])
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: T | { v: T[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: { v: [t] },
            up(): void {
              this.b.v = []
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: T | { v: T | T[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: { v: [t] },
            up(): void {
              this.b.v = []
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: [T[], number] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: [[], 1],
            up(): void {
              this.b = [[t], 2]
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ c: T; q: { b: T | T[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            c: t,
            q: {
              b: [t],
              up(): void {
                this.b = []
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: T[] } | { a: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t],
                  go(): T[] {
                    return this.e
                  },
                }
              : { a: t },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ x: { b: [T[], number] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: {
              b: [[], 1],
              up(): void {
                this.b = [[t], 2]
              },
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: T | T[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: either
            ? () => ({
                b: [t],
                up(): void {
                  this.b = []
                },
              })
            : () => ({ b: [t], at(): void {} }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: ({ e: T } | { a?: T })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    e: t,
                    go(): T {
                      return this.e
                    },
                  },
                ]
              : [{ a: t }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: { b: T | T[] }[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: [
              {
                b: [t],
                up(): void {
                  this.b = []
                },
              },
              { b: [t] },
            ],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ f: number[] } | { d: null; f?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  f: [],
                  go(): void {
                    this.f.push(1)
                  },
                }
              : { d: null },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ c: T; q?: { b: T[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  c: t,
                  q: {
                    b: [t],
                    up(): void {
                      this.b = []
                    },
                  },
                }
              : { c: t },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ b: T | T[]; c?: string }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            b: [t],
            up(): void {
              this.b = [t, t]
            },
            at(): string | undefined {
              return this.c
            },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: ({ e: T } | { a: T })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    e: t,
                    go(): T {
                      return this.e
                    },
                  },
                ]
              : [{ a: t }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ c: T; q?: { b: T[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  c: t,
                  q: {
                    b: [t, t],
                    up(): void {
                      this.b = [t]
                    },
                  },
                }
              : { c: t },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { d: null; e?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t, 1],
                  go(): [T, number] {
                    return this.e
                  },
                }
              : { d: null },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: { c: T; q?: { b: T | T[] } }[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: [
              {
                c: t,
                q: {
                  b: [t],
                  up(): void {
                    this.b = []
                  },
                },
              },
              { c: t },
            ],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ b: Date } | { d: (T | null)[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  d: flag() ? [null] : [],
                  go(): Date {
                    // @ts-expect-error it finds its own
                    return this.b
                  },
                }
              : { b: now() },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { a?: number } | { d: null; e?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t, 1],
                  go(): [T, number] {
                    return this.e
                  },
                }
              : { a: 1 },
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ f: (n: number, m: string) => void } | { d: null; f?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  f: () => {},
                  go(): void {
                    this.f(1, 'x')
                  },
                }
              : { d: null },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { d: null; e?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t, 1],
                  go(): [T, number] {
                    return this.e
                  },
                }
              : { d: null },
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ d: (T | null)[] } | { b: Date }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  d: flag() ? [null] : [],
                  go(): (T | null)[] {
                    return this.d
                  },
                }
              : { b: now() },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { d: null; e: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t, 1],
                  go(): [T, number] {
                    return this.e
                  },
                }
              : { d: null, e: t },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { d: null; e?: T | null }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t, 1],
                  go(): [T, number] {
                    return this.e
                  },
                }
              : { d: null },
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ x: { b: Date } | { d: (T | null)[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  d: flag() ? [null] : [],
                  go(): Date {
                    // @ts-expect-error it finds its own
                    return this.b
                  },
                }
              : { b: now() },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(tn: T | null) =>
    asked<{ xs: ({ a: () => number } | { b: T | null })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    b: tn,
                    go(): () => number {
                      // @ts-expect-error it finds its own
                      return this.a
                    },
                  },
                ]
              : [{ a: count }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ f: { v: number; w?: string } } | { d: null; f?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  f: { v: 1 },
                  go(): string | undefined {
                    return this.f.w
                  },
                }
              : { d: null },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ e: [T, number] } | { a: 1; d: null; e?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [t, 1],
                  go(): [T, number] {
                    return this.e
                  },
                }
              : { a: 1, d: null },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T, box: { of: T }) =>
    asked<{ x: { e: { of: T } } | { a: T } | { d: null; e?: T } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  e: box,
                  go(): { of: T } {
                    return this.e
                  },
                }
              : { a: t },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: ({ e: 1 | 2; c: number } | { d?: number } | { e?: T })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    e: t,
                    go(): string {
                      // @ts-expect-error it finds its own
                      return this.e
                    },
                  },
                ]
              : [{ e: t }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ xs: ({ k: 'a'; e?: { e: T } } | { k: 'b'; e?: { e: number } })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: [
              {
                k: 'b',
                e: {
                  e: count(),
                  go(): number {
                    return this.e
                  },
                },
              },
            ],
          }),
          done: () => {},
        }),
      }),
    }),
  <T extends { id: string; mode: 'p' | 'q' }>(own: T) =>
    asked<{ xs: { id: string; mode: 'p' | 'q'; note?: string }[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: [
              { id: 'a', mode: 'p' },
              {
                ...own,
                at() {
                  return 2
                },
              },
            ],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(vs: T[]) =>
    asked<{ xs: { id: string; by?: T[]; n?: number }[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    id: 'a',
                    by: vs,
                    go(): T[] {
                      return this.by
                    },
                  },
                ]
              : [
                  {
                    id: 'b',
                    go(): string {
                      return this.id
                    },
                  },
                ],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(ts: T[]) =>
    asked<{ e?: Date; a?: T[] } | { e?: number[]; a?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  e: [1],
                  go(): number[] | undefined {
                    return this.e
                  },
                }
              : { a: ts },
          done: () => {},
        }),
      }),
    }),
  <T>(ts: T[]) =>
    asked<{ xs: ({ b: number[] } | { e: T[] })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    b: [1],
                    go(): number[] {
                      return this.b
                    },
                  },
                ]
              : [{ e: ts }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T, ts: T[]) =>
    asked<{ id: string; c: { e: T[] } | { a: T[]; e?: 'w' } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  id: 'a',
                  c: {
                    e: ts,
                    go(): T[] {
                      return this.e
                    },
                    up(): void {
                      this.e = [t]
                    },
                  },
                }
              : { id: 'b', c: { a: [], e: 'w' } },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{
      xs: ({ e?: T; d: number[] } | { c?: number; d: T | null } | { c?: string; b?: { b: T }; a?: { b: 'p' } })[]
    }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    a: { b: 'p' },
                    go(): { b: 'p' } {
                      return this.a
                    },
                  },
                ]
              : [{ d: t }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T, ts: T[]) =>
    asked<{ id: string; c: { b: T } | { e: T[] } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  id: 'a',
                  c: {
                    b: t,
                    go(): T {
                      return this.b
                    },
                  },
                }
              : {
                  id: 'b',
                  c: {
                    e: ts,
                    go(): T[] {
                      return this.e
                    },
                  },
                },
          done: () => {},
        }),
      }),
    }),
  (s_kidstbs: { kids: { q: number }[] }, so_tagslst: { tags?: string[] }) =>
    asked<{ xs: { id: string; kids?: { q: number }[]; tall?: number; wide?: number; tags?: string[] }[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: either
              ? [
                  {
                    id: 'a',
                    ...s_kidstbs,
                    at(): number {
                      return this.kids.length
                    },
                  },
                  {
                    id: 'b',
                    tall: either ? 1 : 2,
                    up(): number {
                      const { tall } = this
                      return tall
                    },
                  },
                ]
              : [
                  {
                    id: 'c',
                    wide: 1,
                    ...so_tagslst,
                    up(): number {
                      void this.tags
                      return Math.max(this.wide, 1)
                    },
                  },
                ],
          }),
          done: () => {},
        }),
      }),
    }),
)

// And it may come by a spread, or stand beside one that does
// holds: door.load-asks
export const helperSpreads = programs(
  <T>(t: T) =>
    asked<{ x: { e: T } | { a?: T } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  e: t,
                  go(): T {
                    return this.e
                  },
                }
              : { ...(flag() && { a: t }) },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ x: { a: T } | { b?: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  ...(flag() ? { b: 1 } : {}),
                  at(): T {
                    // @ts-expect-error it finds its own
                    return this.a
                  },
                }
              : { a: t },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: ({ b?: T; d?: Date } | { d?: RegExp })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    d: new Date(),
                    go(): Date {
                      return this.d
                    },
                  },
                ]
              : [{ ...(flag() && { b: t }) }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ xs: ({ e: number[] } | { a?: T })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    e: [1],
                    go(): number[] {
                      return this.e
                    },
                  },
                ]
              : [{ ...(flag() && { a: t }) }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T, ts: T[]) =>
    asked<{ xs: ({ e?: T[] } | { a: T; e?: 'w' })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    ...(flag() && { e: ts }),
                    go(): T[] | undefined {
                      return this.e
                    },
                  },
                ]
              : [{ a: t, e: 'w' }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ xs: ({ e?: number } | { a: T[]; e?: 'w' })[] }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            xs: flag()
              ? [
                  {
                    ...(flag() && { e: 1 }),
                    go(): number | undefined {
                      return this.e
                    },
                  },
                ]
              : [{ a: [], e: 'w' }],
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(ts: T[]) =>
    asked<{ e?: Date; a?: T[] } | { e?: number[]; a?: T }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () =>
            flag()
              ? {
                  ...(flag() ? { e: [1] } : {}),
                  go(): Date | undefined {
                    // @ts-expect-error it finds its own
                    return this.e
                  },
                }
              : { a: ts },
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ x: { e?: { c: number }; a?: T } | { e?: { v: number } } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  ...(flag() ? { e: { v: 1 } } : {}),
                  go(): { c: number } | undefined {
                    // @ts-expect-error it finds its own
                    return this.e
                  },
                }
              : { a: t },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(ts: T[]) =>
    asked<{ x: { e?: { c: number }; a?: T[] } | { e?: { v: number }; a?: T } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  ...(flag() ? { e: { v: 1 } } : {}),
                  go(): { c: number } | undefined {
                    // @ts-expect-error it finds its own
                    return this.e
                  },
                }
              : { a: ts },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>() =>
    asked<{ x: { e?: { c: number }; a?: T | null } | { e?: { v: number } } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  ...(flag() ? { e: { v: 1 } } : {}),
                  go(): { c: number } | undefined {
                    // @ts-expect-error it finds its own
                    return this.e
                  },
                }
              : { a: null },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T, ft: (of: T) => void) =>
    asked<{ x: { e: { d: (of: T) => void; a?: string } | { d: T; c: T[] }; q: number } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  e: {
                    d: ft,
                    ...(flag() && { a: 'x' }),
                    go(): T {
                      // @ts-expect-error it finds its own
                      return this.d
                    },
                  },
                  q: 1,
                }
              : { e: { d: t, c: [t] }, q: 1 },
          }),
          done: () => {},
        }),
      }),
    }),
  <T>(t: T) =>
    asked<{ x: { e?: { c: number }; a?: T } | { e?: { v: number } } }>()({
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            x: flag()
              ? {
                  ...(flag() ? { e: { v: 1 } } : {}),
                  go(): { v: number } | undefined {
                    return this.e
                  },
                }
              : {
                  a: {
                    ...t,
                    v: 1,
                    up(): number {
                      return this.v
                    },
                  },
                },
          }),
          done: () => {},
        }),
      }),
    }),
)

// Either of two functions makes the table, and the compiler may read the second before the first is known
// holds: door.load-asks
export const functions = programs(
  asked<{ b?: string } | { a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              b: 1,
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 'x'
              },
            })
          : () => ({}),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: string } | { a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              b: 1,
              at(): string | undefined {
                // @ts-expect-error it finds its own
                return this.b
              },
            })
          : () => ({}),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: string } | { a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              b: 1,
              at(): string | undefined {
                // @ts-expect-error it finds its own
                return this.b
              },
            })
          : () => ({}),
        done: () => {},
      }),
    }),
  }),
  asked<{ c: { c?: 'p' } } | { b: (n: number) => void }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              b: () => {},
              go(): void {
                this.b()
              },
            })
          : () => ({ c: { c: 'p' } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ id: string; b?: string } | { id: string; a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              b: 1,
              at(): string | undefined {
                // @ts-expect-error it finds its own
                return this.b
              },
            })
          : () => ({ id: 'b' }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: number; d?: string; e?: 'p' | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              b: 1,
              e: null,
              go(): number {
                return this.b
              },
              up(): void {
                this.d = 'y'
              },
            })
          : () => ({ ...(flag() && { d: 'x' }), e: 'p' }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; at: { x: number; y?: number } } | { k: 'b'; n: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  k: 'a',
                  at: {
                    x: 1,
                    up(): number {
                      return this.y ?? 0
                    },
                  },
                },
              ]
            : [{ k: 'b', n: 1 }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: { id: string; at: { x: number; y?: number }; n?: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  id: 'a',
                  at: {
                    x: 1,
                    up(): number {
                      return this.y ?? 0
                    },
                  },
                },
              ]
            : [{ id: 'b', n: 1, at: { x: 2 } }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: { id: string; tall?: number; wide?: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  id: 'b',
                  tall: 1,
                  up(): number {
                    return this.tall
                  },
                },
              ]
            : [
                {
                  id: 'c',
                  wide: 1,
                  up(): number {
                    return this.wide
                  },
                },
              ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; at: { x: Map<string, number>; y?: number } } | { k: 'b'; n: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  k: 'a',
                  at: {
                    x: counts,
                    up(): number {
                      return this.y ?? 0
                    },
                  },
                },
              ]
            : [{ k: 'b', n: 1 }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; d: () => number; at: { x: number; y?: number } } | { k: 'b'; n: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: either
            ? [
                {
                  k: 'a',
                  d: () => 1,
                  at: {
                    x: 1,
                    up(): number {
                      return this.y ?? 0
                    },
                  },
                },
              ]
            : [{ k: 'b', n: 1 }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ id: string; of: { at: { a: 'p' | 'q'; w?: number } } | { at: { b: 'p' | 'q'; w?: string } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              of: {
                at: {
                  a: 'p',
                  go(): 'p' | 'q' {
                    return this.a
                  },
                },
              },
            })
          : () => ({ id: 'b', of: { at: { b: 'q' } } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ of: { a: { b: { c: 'p'[] } } }; x?: number } | { of: { a: { b: { c: number[] } } }; y?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              of: { a: { b: { c: ['p'] } } },
              go(): number {
                return this.x ?? 0
              },
            })
          : () => ({ of: { a: { b: { c: [1] } } }, y: 2 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ id: string; of: { at: { a: 'p' | 'q'; w?: number } } | { at: { b: 'p' | 'q'; w?: string } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              of: {
                at: {
                  a: 'p',
                  go(): 'p' | 'q' {
                    return this.a
                  },
                },
              },
            })
          : () => ({ id: 'b', of: { at: { b: 'q' } } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              ],
            })
          : () => ({ a: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                {
                  b: ['x'],
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.b = 1
                  },
                },
              ],
            })
          : () => ({ a: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              ],
            })
          : () => ({ d: [] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                {
                  b: ['x'],
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.b = 1
                  },
                },
              ],
            })
          : () => ({ d: [] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({ a: 1 })
          : () => ({
              d: [
                { c: 1 },
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                  up(): void {
                    this.b = ['y']
                  },
                },
              ],
            }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({ a: 1 })
          : () => ({
              d: [
                { c: 1 },
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              ],
            }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                { c: 1 },
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              ],
            })
          : () => ({ a: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                { c: 1 },
                {
                  b: ['x'],
                  go(): number {
                    // @ts-expect-error it finds its own
                    return this.c
                  },
                },
              ],
            })
          : () => ({ a: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[]; n?: number } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                { c: 1 },
                {
                  b: ['x'],
                  go(): number {
                    return this.n ?? 0
                  },
                },
              ],
            })
          : () => ({ a: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: (of: number) => number; f: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              f: 'x',
              d(of: number) {
                return this.f.length + of
              },
            })
          : () => ({ a: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({ d: ['x'] })
          : () => ({
              d: [
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              ],
            }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              d: [
                {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              ],
            })
          : () => ({ d: ['x'] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e: [Id, number] } | { e: Price }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              e: [id, 1],
              go(): [Id, number] {
                return this.e
              },
            })
          : () => ({ e: price }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e: [Id, number] } | { e: Price }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              e: [id, 1],
              go(): [number, Id] {
                // @ts-expect-error it finds its own
                return this.e
              },
            })
          : () => ({ e: price }),
        done: () => {},
      }),
    }),
  }),
)

// Either of two lists has the row
// holds: door.load-asks
export const lists = programs(
  asked<{ xs: ({ e: number; b?: number } | { c?: string; b?: string } | null)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: flag()
            ? [
                {
                  b: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.b = 1
                  },
                },
              ]
            : [null],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: { x: { id: string; note?: string } | null }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: flag()
            ? [
                {
                  x: {
                    id: 'a',
                    up(): void {
                      this.note = 'x'
                    },
                  },
                },
              ]
            : [{ x: null }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; b?: Date } | { k: 'b'; b?: number[] } | null)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: flag()
            ? [
                {
                  k: 'b',
                  b: [1],
                  go(): number[] {
                    return this.b
                  },
                },
              ]
            : [null],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: { b?: string[]; a: { e?: 1 | 2 } | { e: () => number } }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: flag()
            ? [{ a: { e: 1 } }]
            : [
                {
                  a: {
                    e: () => 1,
                    go(): 1 | 2 {
                      // @ts-expect-error it finds its own
                      return this.e
                    },
                  },
                },
              ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ d?: 'p' } | { b?: number; d?: { a: null; d: 1 | 2 } })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: flag()
            ? [
                {
                  ...(flag() && { b: 1 }),
                  d: { a: null, d: 2 },
                  go(): 'p' | undefined {
                    // @ts-expect-error it finds its own
                    return this.d
                  },
                },
              ]
            : [{ d: 'p' }],
        }),
        done: () => {},
      }),
    }),
  }),
)

// A table stands beside one with nothing in it
// holds: door.load-asks
export const empty = programs(
  asked<{ b?: Date; c?: null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                c: null,
                up(): void {
                  this.b = now()
                },
              }
            : {},
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: string } | { a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() ? { a: 1 } : {}),
                b: 1,
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 'x'
                },
              }
            : {},
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: string } | { a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { a: 1 }),
                b: 1,
                at(): string | undefined {
                  // @ts-expect-error it finds its own
                  return this.b
                },
              }
            : {},
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: { c?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && {
                  b: {
                    ...(flag() && { c: 1 }),
                    go(): number {
                      // @ts-expect-error it finds its own
                      return this.c
                    },
                  },
                }),
                go() {},
              }
            : { b: {} },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: string } | { a?: number; b: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() ? { a: 1 } : {}),
                b: 1,
                at(): string | undefined {
                  // @ts-expect-error it finds its own
                  return this.b
                },
              }
            : {},
        done: () => {},
      }),
    }),
  }),
  asked<{ e?: { b?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && {
                  e: {
                    b: 1,
                    go(): 'p' {
                      // @ts-expect-error it finds its own
                      return this.b
                    },
                  },
                }),
                go(): void {},
              }
            : { ...(flag() && { e: {} }) },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: { c?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag()
                  ? {
                      b: {
                        ...(flag() && { c: 1 }),
                        go(): number {
                          // @ts-expect-error it finds its own
                          return this.c
                        },
                      },
                    }
                  : { b: {} }),
                go() {},
              }
            : { b: {} },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: { c?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag()
                  ? {
                      b: {
                        ...(flag() && { c: 1 }),
                        go(): number {
                          // @ts-expect-error it finds its own
                          return this.c
                        },
                      },
                    }
                  : { b: { c: 2 } }),
                go() {},
              }
            : { b: {} },
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'k1'; e?: 'p' } | { k: 'k2'; e: { b?: () => number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'k2',
                e: flag() ? {} : { b: count },
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.e = 'p'
                },
              }
            : { k: 'k1' },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: { c?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && {
                  b: {
                    ...(flag() && { c: 1 }),
                    go(): number {
                      // @ts-expect-error it finds its own
                      return this.c
                    },
                  },
                }),
                go() {},
              }
            : { ...(flag() && { b: {} }) },
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'k1'; e?: number[] } | { k: 'k2'; e: { b?: () => number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'k2',
                e: flag() ? {} : { b: count },
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.e = [1]
                },
              }
            : { k: 'k1' },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: { of: { c?: number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && {
                  b: {
                    of: {
                      ...(flag() && { c: 1 }),
                      go(): number {
                        // @ts-expect-error it finds its own
                        return this.c
                      },
                    },
                  },
                }),
                go() {},
              }
            : { b: { of: {} } },
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'k1'; e?: Date } | { k: 'k2'; e: { b?: () => number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'k2',
                e: flag() ? {} : { b: count },
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.e = new Date()
                },
              }
            : { k: 'k1' },
        done: () => {},
      }),
    }),
  }),
  asked<{ rows: ({ k: 'k1'; e?: 'p' } | { k: 'k2'; e: { b?: () => number } })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              k: 'k2',
              e: flag() ? {} : { b: count },
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.e = 'p'
              },
            },
            { k: 'k1' },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
)

// A field comes by a spread, so it may be missing
// holds: door.load-asks
export const spreads = programs(
  asked<{ e: number } | { e: Date } | { e?: boolean }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          ...(flag() ? { e: 1 } : {}),
          up(): void {
            this.e = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ of: { b?: 1 } | { b: Date; e?: (n: number) => void } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ of: { b: new Date(), ...(flag() && { e() {} }) } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ of: { b?: 1 } | { b: Date; e?: (n: number) => void } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ of: { b: new Date(), ...(flag() && { e: () => {} }) } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: 'p'; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: 'p' }),
                at(): 'p' | undefined {
                  return this.b
                },
              }
            : { b: 'p' },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: true; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: true }),
                at(): true | undefined {
                  return this.b
                },
              }
            : { c: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{ e: string[] } | { e: 1 | 2 }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { e: ['x'] }
            : {
                ...(flag() ? { e: 1 } : {}),
                go(): string[] {
                  // @ts-expect-error it finds its own
                  return this.e
                },
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ b?: 1 } | { b: Date; e?: (n: number) => void })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ xs: [{ b: new Date(), ...(flag() && { e: () => {} }) }] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ of: { b?: 1 } | { b: Date; e?: { e: (n: number) => void } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ of: { b: new Date(), ...(flag() && { e: { e: () => {} } }) } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: 'p' | 'q'; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: 'p' }),
                at(): 'p' | 'q' | undefined {
                  return this.b
                },
              }
            : { b: 'q' },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: { e: 1 } | { e: () => number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          a: flag()
            ? { e: 1 }
            : {
                ...(flag() ? { e: () => 1 } : {}),
                go(): 1 {
                  // @ts-expect-error it finds its own
                  return this.e
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: 'p' | 'q'; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: 'p' }),
                at(): ('p' | 'q') | undefined {
                  return this.b
                },
              }
            : { b: 'p' },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: { ...(flag() && { d: { b: null, e: () => 1 } }) } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e?: 1 | 2 } | { e?: 'p' | 'q' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { e: 1 }
            : {
                ...(flag() ? { e: 'p' } : {}),
                go(): 'p' | 'q' | undefined {
                  return this.e
                },
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: 'p' | 'q'; a: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: 'q' }),
                a: 'x',
                up(): 'p' | 'q' | undefined {
                  return this.b
                },
              }
            : { a: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: 'p'; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: 'p' }),
                at(): 'p' | undefined {
                  return this.b
                },
              }
            : { ...(flag() && { c: 'x' }) },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            ...(flag() && {
              d: {
                b: null,
                e() {
                  return 1
                },
              },
            }),
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: { d?: { e?: (n: number) => void } | { b: null; e?: () => number } }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ xs: [{ ...(flag() && { d: { b: null, e: () => 1 } }) }] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e?: 1 | 2 } | { e?: string } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? { e: 1 }
            : {
                ...(flag() ? { e: 'x' } : {}),
                go(): string | undefined {
                  return this.e
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: ['p', number]; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: ['p', 1] }),
                at(): ['p', number] | undefined {
                  return this.b
                },
              }
            : { c: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: { c?: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && {
                  b: [
                    {
                      ...(flag() && { c: 1 }),
                      go(): number {
                        // @ts-expect-error it finds its own
                        return this.c
                      },
                    },
                  ],
                }),
                go() {},
              }
            : { b: [{}] },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { a?: string[] } | { a: 'p' | 'q' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                ...(flag() && { a: [] }),
                go(): string[] | undefined {
                  return this.a
                },
              }
            : { a: 'p' },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: { ...(flag() && { d: { b: null, e: () => 1 } }), go(): void {} } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: ['p', number]; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: ['p', 1] }),
                at(): ['p', number] | undefined {
                  return this.b
                },
              }
            : { b: ['p', 1] },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: 'p' | 'q'; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: 'p' }),
                at(): ('p' | 'q') | undefined {
                  return this.b
                },
              }
            : { ...(flag() && { c: 'x' }) },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: { ...(flag() && { d: { b: null, ...(flag() && { e: () => 1 }) } }) } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'a'; b: number } | { k: 'b'; d?: number[]; e?: boolean }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'b',
                ...(flag() && { d: [1] }),
                go(): number[] {
                  // @ts-expect-error it finds its own
                  return this.d
                },
              }
            : { k: 'b' },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            ...(flag() && {
              d: {
                b: null,
                e: () => 1,
                go(): null {
                  return this.b
                },
              },
            }),
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'a'; d?: number | undefined } | { k: 'b'; d?: 'p' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'a',
                ...(flag() ? { d: 1 } : {}),
                go(): 'p' {
                  // @ts-expect-error it finds its own
                  return this.d
                },
              }
            : { k: 'a', d: undefined },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: ['p', number]; c?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                ...(flag() && { b: ['p', 1] }),
                at(): ['p', number] | undefined {
                  return this.b
                },
              }
            : { ...(flag() && { c: 'x' }) },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number }; g?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: flag() ? { ...(flag() && { d: { b: null, e: () => 1 } }) } : { g: 1 } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: number; d?: string; e?: 'p' | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                b: 1,
                e: null,
                go(): number {
                  return this.b
                },
                up(): void {
                  this.d = 'y'
                },
              }
            : { ...(flag() && { d: 'x' }), e: 'p' },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { k: 'k0'; b?: 1 | 2 } | { k: 'k1'; b: Date; e?: { e: (n: number) => void } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: { k: 'k1', b: new Date(), ...(flag() && { e: { e: () => {} } }), go(): void {} } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { e?: (n: number) => void } | { b: null; e?: () => number }; g?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: flag() ? { ...(flag() && { d: { b: null, e: () => 1 } }), go(): void {} } : { g: 1 } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { a?: 'p'; e?: (n: number) => void } | { c?: number | undefined; b: null; e?: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ x: { ...(flag() && { d: { b: null, e: () => 1 } }), go(): void {} } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'a' } | { k: 'b'; c?: { e?: () => number; d?: null } | { e: Date; d?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'b',
                ...(flag() && {
                  c: {
                    e: now(),
                    up(): void {
                      this.d = 1
                    },
                  },
                }),
              }
            : { k: 'a' },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { b?: string[]; a: { e?: 1 | 2 } | { e: () => number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? { a: { e: 1 }, go(): void {} }
            : {
                ...(flag() && { b: [] }),
                a: {
                  e: () => 1,
                  go(): 1 | 2 {
                    // @ts-expect-error it finds its own
                    return this.e
                  },
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d?: Map<string, number>; a: 'p' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 2
            ? { a: 'p' }
            : n > 1
              ? { d: counts, a: 'p', go(): void {} }
              : {
                  ...(flag() ? { d: counts } : {}),
                  a: 'p',
                  go(): Map<string, number> {
                    // @ts-expect-error it finds its own
                    return this.d
                  },
                },
        done: () => {},
      }),
    }),
  }),
  asked<{ a?: number; c?: string[]; d: null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 2
            ? { a: 1, d: null, go(): void {} }
            : n > 1
              ? { c: ['x'], d: null }
              : {
                  ...(flag() && { a: 1 }),
                  c: ['x'],
                  d: null,
                  go(): number | undefined {
                    // @ts-expect-error it finds its own
                    return this.c
                  },
                },
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ b: { b: (n: number) => void } } | { a?: null[]; d?: string | null })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [{ b: { b: () => {} } }]
              : [
                  {
                    ...(n > 1 ? { a: [null, null] } : {}),
                    d: String(n),
                    go(): string {
                      return this.d
                    },
                  },
                ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'k0'; b?: 1 | 2 } | { k: 'k1'; b: Date; e?: { e: (n: number) => void } })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [{ k: 'k1', b: new Date(), ...(n > 1 && { e: { e: () => {} } }) }]
              : [{ k: 'k1', b: new Date(), go(): void {} }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b: { d: Date; a?: boolean } | { a: number }; c: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                b: flag()
                  ? { a: 1 }
                  : {
                      d: new Date(),
                      ...(flag() && { a: true }),
                      go(): boolean | undefined {
                        return this.a
                      },
                    },
                c: 'x',
              }
            : { b: { d: new Date() }, c: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ b: { b: (n: number) => void } } | { a?: null[]; d?: string | null })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [{ b: { b: () => {} } }]
              : [
                  {
                    ...(n > 1 ? { a: [null, null] } : {}),
                    d: String(n),
                    go(): { b: (n: number) => void } {
                      // @ts-expect-error it finds its own
                      return this.b
                    },
                  },
                ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: { b?: 'p'; a?: () => number; d?: 'p' } } | { d: string | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                a: flag()
                  ? { b: 'p', d: 'p', go(): void {} }
                  : {
                      ...(flag() ? { b: 'p' } : {}),
                      a: () => 1,
                      d: 'p',
                      go(): (() => number) | undefined {
                        return this.a
                      },
                    },
              }
            : { d: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{
    k: 'k2'
    b?: (n: number) => void
    e?: { k: 'k0'; c?: 1 | 2 } | { k: 'k1'; a: (of: Date) => void; b: 1 | 2 }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                k: 'k2',
                e: {
                  k: 'k1',
                  a: () => {},
                  b: 1,
                  at(): () => void {
                    return this.a
                  },
                },
              }
            : { k: 'k2', ...(flag() && { e: { k: 'k0', c: 1 } }) },
        done: () => {},
      }),
    }),
  }),
  asked<{
    xs: ({ b: { b: (n: number) => void } } | { a?: null[]; d?: string | null } | { b?: 'p'; c: 'p' | 'q' })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [{ b: { b: () => {} } }]
              : [
                  {
                    ...(n > 1 ? { a: [null, null] } : {}),
                    d: String(n),
                    go(): { b: (n: number) => void } {
                      // @ts-expect-error it finds its own
                      return this.b
                    },
                  },
                ],
        }),
        done: () => {},
      }),
    }),
  }),
)

// A method sets a field of its own, to what its kind takes and no more
// holds: door.load-asks
export const setters = programs(
  asked<{ e?: Date; a: number[] } | { z?: string; a?: Date[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: new Date(),
          a: [1],
          up(): void {
            this.a = []
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e?: Date; a: number[] } | { z?: string; a?: Date[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: new Date(),
          a: [1],
          up(): void {
            this.a = [2, 3]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; b?: number } | { c?: string; b?: string } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            b: 'x',
            up(): void {
              // @ts-expect-error its own kind takes no such thing
              this.b = 1
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e: number; a: number[] } | { z?: string; a?: { v: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: count(),
          a: [1],
          up(): void {
            this.a = []
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e: number; a: string[] } | { z: string; a: { v: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: count(),
          a: ['x'],
          up(): void {
            this.a = []
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e: number; a: number[] } | { z?: string; a?: { v: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: count(),
          a: [1],
          up(): void {
            this.a = [2, 3]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e: number; a: ('p' | 'q')[] } | { z: string; a: { v: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: count(),
          a: ['p'],
          up(): void {
            this.a = []
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e?: Date; a: number[] } | { z?: string; a?: Date[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            e: new Date(),
            a: [1],
            up(): void {
              this.a = []
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e?: Date; a: number[] } | { z?: string; a?: Date[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            e: new Date(),
            a: [1],
            up(): void {
              this.a = [2, 3]
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; b?: number } | { c?: string; b?: string } | null)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              b: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
            null,
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; b?: number } | { c?: string; b?: string } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                b: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 1
                },
              }
            : null,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; a: number[] } | { z?: string; a?: { v: number }[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            e: count(),
            a: [1],
            up(): void {
              this.a = []
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; a: string[] } | { z: string; a: { v: number }[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            e: count(),
            a: ['x'],
            up(): void {
              this.a = []
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e?: Date; a: number[] } | { z?: string; a?: Date[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              e: new Date(),
              a: [1],
              up(): void {
                this.a = []
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b: ((n: number) => void)[] } | { a: { c: string | null }; b: number[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          a: { c: 'x' },
          b: [1, 2],
          up(): void {
            this.b = [3]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ part: { on: { name: string }; x?: number } | { on: null; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { on: () => {} },
          go(): void {
            this.part.x = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ part: { on: { name: string }; x?: number } | { on: null; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { on: () => {} },
          go(): void {
            // @ts-expect-error its own kind takes no such thing
            this.part.y = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; a: number[] } | { z?: string; a?: { v: number }[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            e: count(),
            a: [1],
            up(): void {
              this.a = [2, 3]
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; b?: number } | { c?: string; b?: string } | string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                b: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 5
                },
              }
            : ['x'],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e?: Date; a: number[] } | { z?: string; a?: Date[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              e: new Date(),
              a: [1],
              up(): void {
                this.a = [2, 3]
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; a: ('p' | 'q')[] } | { z: string; a: { v: number }[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            e: count(),
            a: ['p'],
            up(): void {
              this.a = []
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; b?: number } | { c?: string; b?: string } | null)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            flag()
              ? {
                  b: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.b = 1
                  },
                }
              : null,
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; a: number[] } | { z?: string; a?: { v: number }[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              e: count(),
              a: [1],
              up(): void {
                this.a = []
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; a: string[] } | { z: string; a: { v: number }[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              e: count(),
              a: ['x'],
              up(): void {
                this.a = []
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; a: number[] } | { z?: string; a?: { v: number }[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              e: count(),
              a: [1],
              up(): void {
                this.a = [2, 3]
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ part: { on: { name: string }; x?: number } | { on: { v: number }; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { on: () => {} },
          go(): void {
            this.part.x = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; a: ('p' | 'q')[] } | { z: string; a: { v: number }[] })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              e: count(),
              a: ['p'],
              up(): void {
                this.a = []
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a?: { a: number }; b: ((n: number) => void)[] } | { a: { c: string | null }; b: number[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          a: { c: 'x' },
          b: [1, 2],
          up(): void {
            this.b = [3]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: number } | { b?: { k: 'a'; e: string } | { k: 'b'; e?: number; c: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                b: {
                  k: 'b',
                  c: 2,
                  up(): void {
                    this.e = 1
                  },
                },
              }
            : { b: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ id: string; part: { f: Function; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          part: { f: () => 1 },
          go(): void {
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: number | { k: 'a'; e: string } | { k: 'b'; e?: number; c: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                b: flag()
                  ? {
                      k: 'b',
                      c: 2,
                      up(): void {
                        this.e = 1
                      },
                    }
                  : { k: 'a', e: 'x' },
              }
            : { b: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ b?: number } | { b?: { k: 'a'; e: string } | { k: 'b'; e?: number; c: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                b: flag()
                  ? {
                      k: 'b',
                      c: 2,
                      up(): void {
                        this.e = 1
                      },
                    }
                  : { k: 'a', e: 'x' },
              }
            : { b: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { d?: { k: 'a'; b: Date } | { k: 'b'; d: string[] } | null } | { c?: 'p'; d: Date } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            d: flag()
              ? { k: 'b', d: ['x'] }
              : {
                  k: flag() ? 'a' : 'a',
                  b: now(),
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.k = 'b'
                  },
                },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ z: 1; b?: number } | { z: 2; b?: { k: 'a'; e: string } | { k: 'b'; e?: number; c: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                z: 2,
                b: flag()
                  ? {
                      k: 'b',
                      c: 2,
                      up(): void {
                        this.e = 1
                      },
                    }
                  : { k: 'a', e: 'x' },
              }
            : { z: 1, b: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{
    id: string
    of:
      | { at: { b: { b: { b: { b: { v: string[] } } } } }; note?: string }
      | { at: { b: { b: { b: { b: { v: number[] } } } } }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          of: { at: { b: { b: { b: { b: { v: ['x'] } } } } } },
          go(): void {
            // @ts-expect-error its own kind takes no such thing
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { b: string[] } | { b: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                d: {
                  b: ['x'],
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.b = 1
                  },
                },
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { k: 'k0'; n: number } | { k: 'k2'; e?: null } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                d: {
                  k: 'k2',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.k = 'k0'
                  },
                },
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    up(): void {
                      // @ts-expect-error its own kind takes no such thing
                      this.b = 1
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    up(): void {
                      // @ts-expect-error its own kind takes no such thing
                      this.b = 1
                    },
                  },
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ k: 'p'; b: string[] } | { k: 'q'; b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              k: 'p',
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: (string | { b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            'x',
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                b: ['x'],
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 1
                },
              },
            ],
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { e: ({ b: string[] } | { b: number })[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            e: [
              {
                b: ['x'],
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 1
                },
              },
            ],
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: Iterable<{ b: string[] } | { b: number }> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: readonly ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: [{ b: string[] } | { b: number }, number] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
            1,
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    up(): void {
                      // @ts-expect-error its own kind takes no such thing
                      this.b = 1
                    },
                  },
                ],
              }
            : { d: null },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: { b: string[] } | { b: number } | string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: {
                  b: ['x'],
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.b = 1
                  },
                },
              }
            : { d: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] | { z: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    up(): void {
                      // @ts-expect-error its own kind takes no such thing
                      this.b = 1
                    },
                  },
                ],
              }
            : { d: { z: 1 } },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number; c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                d: [
                  { b: 1, c: 1 },
                  {
                    b: ['x'],
                    up(): void {
                      // @ts-expect-error its own kind takes no such thing
                      this.b = 1
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  [
                    {
                      b: ['x'],
                      up(): void {
                        // @ts-expect-error its own kind takes no such thing
                        this.b = 1
                      },
                    },
                  ],
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: Row[][] } | { d: [number, ...Row[]]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  1,
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
                i: 'x',
              }
            : {
                d: [
                  [
                    {
                      b: ['x'],
                      up(): void {
                        // @ts-expect-error its own kind takes no such thing
                        this.b = 1
                      },
                    },
                  ],
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: [number, ...Row[][]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            1,
            [
              {
                b: ['x'],
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 1
                },
              },
            ],
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string } | { b: number })[] } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                this.b = ['y']
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: [string, number] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: ['x', 1] }
            : {
                d: [
                  {
                    b: 1,
                    up(): void {
                      // @ts-expect-error its own kind takes no such thing
                      this.b = ['x']
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: (Row | string)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            'x',
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] | string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.b = 1
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row } | { d: Row[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            b: ['x'],
            up(): void {
              // @ts-expect-error its own kind takes no such thing
              this.b = 1
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: (string | string[])[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.c = 1
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: (Kind | string)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.c = 1
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: [string, Kind]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.c = 1
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: (string | null)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.c = 1
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: [string | null, number]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.c = 1
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.c = 1
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.c = 1
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: string[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.c = 1
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: (string | null)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.c = 1
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.c = 1
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: string[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  up(): void {
                    // @ts-expect-error its own kind takes no such thing
                    this.c = 1
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[][][]; h: number } | { d: (Row | string)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  [
                    [
                      {
                        b: ['x'],
                        up(): void {
                          // @ts-expect-error its own kind takes no such thing
                          this.b = 1
                        },
                      },
                    ],
                  ],
                ],
                h: 1,
              }
            : {
                d: [
                  'x',
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
                i: 'x',
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[][]; h: number } | { d: [string, Row]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  [
                    {
                      b: ['x'],
                      up(): void {
                        // @ts-expect-error its own kind takes no such thing
                        this.b = 1
                      },
                    },
                  ],
                ],
                h: 1,
              }
            : {
                d: [
                  'x',
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
                i: 'x',
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: Iterable<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.c = 1
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: Iterable<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.c = 1
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: Set<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.c = 1
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: Set<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.c = 1
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: Map<string, number>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.c = 1
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: Map<string, number>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              up(): void {
                // @ts-expect-error its own kind takes no such thing
                this.c = 1
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row; h: number } | { d: (Row | 'p' | 'q')[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            b: ['x'],
            up(): void {
              // @ts-expect-error its own kind takes no such thing
              this.b = 1
            },
          },
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: (Row | 'p' | 'q')[]; h: number } | { d: Row[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                b: ['x'],
                up(): void {
                  // @ts-expect-error its own kind takes no such thing
                  this.b = 1
                },
              },
            ],
          ],
          i: 'x',
        }),
        done: () => {},
      }),
    }),
  }),
)

// What tells a kind may be a text, a function, a list, or a field that only it has
// holds: door.load-asks
export const kinds = programs(
  asked<{ x: 'p' | { k: 'a'; v?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { x: 'p' }
            : {
                x: {
                  k: 'a',
                  v: 1,
                  go(): number {
                    return this.v
                  },
                },
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ('p' | { k: 'a'; v?: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { xs: ['p'] }
            : {
                xs: [
                  {
                    k: 'a',
                    v: 1,
                    go(): number {
                      return this.v
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; b?: number } | { c?: string; b?: string } | 'p')[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              b: 'x',
              go(): string {
                return this.b
              },
            },
            'p',
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ f: (n: number, m: string) => void } | { d: null; f?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                f: () => {},
                go(): void {
                  this.f(1, 'x')
                },
              }
            : { d: null },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; b?: number } | { c?: string; b?: string } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                b: 'x',
                go(): string {
                  return this.b
                },
              }
            : null,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; b?: number } | { c?: string; b?: string } | string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                b: 'x',
                go(): string {
                  return this.b
                },
              }
            : ['x'],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ e: number; b?: number } | { c?: string; b?: string } | 'p')[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            flag()
              ? {
                  b: 'x',
                  go(): string {
                    return this.b
                  },
                }
              : 'p',
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ f: { v: number; w?: string } } | { d: null; f?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                f: { v: 1 },
                go(): string | undefined {
                  return this.f.w
                },
              }
            : { d: null },
        done: () => {},
      }),
    }),
  }),
  asked<{ x: { e: number; b?: number } | { c?: string; b?: string } | 'p' | 'q' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                b: 'x',
                go(): string {
                  return this.b
                },
              }
            : flag()
              ? 'p'
              : 'q',
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ e?: string; b: boolean } | { b: string[]; e: (n: number) => void } | { e?: () => number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                e: 'x',
                b: false,
                go(): boolean {
                  return this.b
                },
              }
            : { b: ['x'], e: () => {} },
        done: () => {},
      }),
    }),
  }),
  asked<{ sub: { v: (of: string) => void; note?: string } | { v: (of: number) => void; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          sub: { v: (_of: string) => {} },
          go(): string | undefined {
            return this.sub.note
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; at: { x: number; y?: number } } | { k: 'b'; n: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    k: 'a',
                    at: {
                      x: 1,
                      up(): number {
                        return this.y ?? 0
                      },
                    },
                  },
                ]
              : [{ k: 'b', n: 1 }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: { id: string; at: { x: number; y?: number }; n?: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    id: 'a',
                    at: {
                      x: 1,
                      up(): number {
                        return this.y ?? 0
                      },
                    },
                  },
                ]
              : [{ id: 'b', n: 1, at: { x: 2 } }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; at: { x: Map<string, number>; y?: number } } | { k: 'b'; n: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    k: 'a',
                    at: {
                      x: counts,
                      up(): number {
                        return this.y ?? 0
                      },
                    },
                  },
                ]
              : [{ k: 'b', n: 1 }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ xs: ({ k: 'a'; d: () => number; at: { x: number; y?: number } } | { k: 'b'; n: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          xs:
            n > 1
              ? [
                  {
                    k: 'a',
                    d: () => 1,
                    at: {
                      x: 1,
                      up(): number {
                        return this.y ?? 0
                      },
                    },
                  },
                ]
              : [{ k: 'b', n: 1 }],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { b: 1 | 2; e?: { b?: string[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                b: 2,
                e: {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { b: 1 | 2; e?: { k: 'k1'; n?: number } | { k: 'k2' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => {
          if (n > 1)
            return {
              b: 2,
              e: {
                k: 'k1',
                at(): 'k1' {
                  return this.k
                },
              },
            }
          return { a: 1 }
        },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: [{ b: string[] } | { b: number }] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: 'x',
              go(): string {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ k: 'p'; b: string[] } | { k: 'q'; b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              k: 'p',
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ c: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: ['x'],
              go(): string[] {
                return this.c
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { b: string[] } | { b: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            b: ['x'],
            go(): string[] {
              return this.b
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: (string | { b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: (null | { b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  null,
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                b: ['x'],
                go(): string[] {
                  return this.b
                },
              },
            ],
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { e: ({ b: string[] } | { b: number })[] } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            e: [
              {
                b: ['x'],
                go(): string[] {
                  return this.b
                },
              },
            ],
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: Iterable<{ b: string[] } | { b: number }> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: readonly ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: [{ b: string[] } | { b: number }, number] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
            1,
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { b: string[] } | ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[]; m?: number } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): number {
                return this.m ?? 0
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { a: n },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { d: null },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: { b: string[] } | { b: number } | string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: {
                  b: ['x'],
                  go(): string[] {
                    return this.b
                  },
                },
              }
            : { d: 'x' },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  { b: 1 },
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] | { z: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { d: { z: 1 } },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            { c: 1 },
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            { c: 1 },
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: { b?: string[] } | { c: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            b: ['x'],
            go(): string[] {
              return this.b
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  { c: 1 },
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: [] }
            : {
                d: [
                  { c: 1 },
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b?: string[] } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  { c: 1 },
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[]; n?: number } | { c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  { c: 1 },
                  {
                    b: ['x'],
                    go(): number {
                      return this.n ?? 0
                    },
                  },
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number; c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: 1,
              c: 1,
              go(): number {
                return this.c
              },
            },
            {
              b: ['x'],
              up(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number; c: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                d: [
                  {
                    b: 1,
                    c: 1,
                    go(): number {
                      return this.c
                    },
                  },
                  {
                    b: ['x'],
                    up(): string[] {
                      return this.b
                    },
                  },
                ],
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: ({ b: string[] } | { b: number })[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                b: ['x'],
                go(): string[] {
                  return this.b
                },
              },
            ],
            [],
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  [
                    {
                      b: ['x'],
                      go(): string[] {
                        return this.b
                      },
                    },
                  ],
                ],
              }
            : { d: [[]] },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  [
                    {
                      b: ['x'],
                      go(): string[] {
                        return this.b
                      },
                    },
                  ],
                ],
              }
            : { d: [] },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number }[])[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
            [{ b: 1 }],
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ a: number } | { d: { b: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ a: number } | { d: { b: string } }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ a: number } | { d: { b: string[] } | { b: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ a: number } | { d: string }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ k: 'a'; a: number } | { k: 'b'; d: { b: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => ({ k: 'b', d: parsed('x') }), done: () => {} }),
    }),
  }),
  asked<{ k: 'a'; a: number } | { k: 'b'; d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => ({ k: 'b', d: parsed('x') }), done: () => {} }),
    }),
  }),
  asked<{ a: number } | { d: { b: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') ?? [] }), done: () => {} }),
    }),
  }),
  asked<{ a: number } | { d: { b: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: ({ n }) => ({ d: n > 1 ? parsed('x') : [] }), done: () => {} }),
    }),
  }),
  asked<{ d: ({ b: string[] } | { b: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') ?? [] }), done: () => {} }),
    }),
  }),
  asked<{ a: number } | { d: { b: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => (flag() ? { d: parsed('x') } : { a: 1 }), done: () => {} }),
    }),
  }),
  asked<{ a: number } | { d(): number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d(): number {
            return 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number; e?: string } | { d(): number; f: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          d() {
            return this.f.length
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number; e?: string } | { d: (of: number) => number; f: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          d(of) {
            return this.f.length + of
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: (of: number) => number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => ({ d: (of) => of + 1 }), done: () => {} }),
    }),
  }),
  asked<{ a: number } | { d: (of: number) => number; f: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                f: 'x',
                d(of) {
                  return this.f.length + of
                },
              }
            : { a: 1 },
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: (of: number) => number; f: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          d(of) {
            // @ts-expect-error it finds its own
            return this.a + of
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ k: 'a'; a: number } | { k: 'b'; d: { b: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          k: 'b',
          d: [],
          go(): number {
            return this.d.length
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number; g?: string } | { d: { b: string }[]; g: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [],
          g: 1,
          go(): number {
            return this.g
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number; g?: string } | { d: { b: string }[]; g: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          a: 1,
          go(): number {
            // @ts-expect-error it finds its own
            return this.g
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: 'p' | 'q' }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ kind: 'a'; v: number; go?(): number } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kind: flag() ? 'a' : 'b',
          v: 1,
          go(): number {
            return this.v
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ kind: 'a'; v: number; tags?: string[] } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ kind: flag() ? 'a' : 'b', v: 1, tags: ['x'] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ kind: 'a'; v: number; tags?: string[] } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kind: flag() ? 'a' : 'b',
          v: 1,
          tags: ['x'],
          go(): number {
            return this.v
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ kind: 'a'; v: number; w?: number } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', { from: ['n'], args: () => ({ kind: flag() ? 'a' : 'b', v: 1, w: 1 }), done: () => {} }),
    }),
  }),
  asked<{ kind: 'a'; v: number; row?: { id: string } } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({ kind: flag() ? 'a' : 'b', v: 1, row: { id: 'x' } }),
        done: () => {},
      }),
    }),
  }),
  asked<{ kind: 'a'; v: number; w?: number } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({ kind: n > 1 ? 'a' : 'b', v: 1, w: 1 }),
        done: () => {},
      }),
    }),
  }),
  asked<{ kind: 'a'; v: number; tags?: string[] } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({ kind: n > 1 ? 'a' : 'b', v: 1, tags: ['x'] }),
        done: () => {},
      }),
    }),
  }),
  asked<{ kind: 'a'; v: number; tags?: string[] } | { kind: 'b'; v: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          kind: n > 1 ? 'a' : 'b',
          v: 1,
          tags: ['x'],
          go(): number {
            return this.v
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: string | { b: string } }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: parsed('x') }), done: () => {} }) }),
  }),
  asked<{ a: number } | { d: string | { b: string } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: 'x',
          go(): string {
            return 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number; c: string } | { d: string | { b: string }; c: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: 'x',
          c: 1,
          go(): number {
            return this.c
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: Tree[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): number {
                      // @ts-expect-error it finds its own
                      return this.b
                    },
                  },
                ],
              }
            : {
                d: [
                  {
                    id: 'x',
                    go(): string {
                      return this.id
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[]; h: number } | { d: Tree[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
                h: 1,
              }
            : {
                d: [
                  {
                    id: 'x',
                    go(): string {
                      return this.id
                    },
                  },
                ],
                i: 'x',
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ of: number } | { of: string })[]; h: number } | { d: Row[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  {
                    of: 1,
                    go(): string {
                      // @ts-expect-error it finds its own
                      return this.of
                    },
                  },
                ],
                h: 1,
              }
            : {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
                i: 'x',
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: ({ b: string } | { b: number })[] } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: 'x',
              go(): string {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ a: number } | { d: [number, ...Row[][]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            1,
            [
              {
                b: ['x'],
                go(): string[] {
                  return this.b
                },
              },
            ],
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{
    x: { d: ({ b: string } | { b: number })[]; h: number } | { d: ({ c: string } | { c: number })[]; i: string }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: flag()
            ? {
                d: [
                  {
                    b: 'x',
                    go(): string {
                      return this.b
                    },
                  },
                ],
                h: 1,
              }
            : {
                d: [
                  {
                    c: 'x',
                    go(): string {
                      return this.c
                    },
                  },
                ],
                i: 'x',
              },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({ own: load('svc', 'GET', { from: ['n'], args: () => ({ d: ['x'] }), done: () => {} }) }),
  }),
  asked<{ d: Row[] } | { d: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: ['x'] }
            : {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: ('p' | 'q')[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: ['p'] }
            : {
                d: [
                  {
                    b: ['x'],
                    go(): string[] {
                      return this.b
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: boolean[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: [flag()] }
            : {
                d: [
                  {
                    b: 1,
                    go(): number {
                      return this.b
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: (string | null)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: [null, 'x'] }
            : {
                d: [
                  {
                    b: 1,
                    go(): number {
                      return this.b
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[] } | { d: [string, number] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? { d: ['x', 1] }
            : {
                d: [
                  {
                    b: 1,
                    go(): number {
                      return this.b
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: (Row | string)[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            'x',
            {
              b: ['x'],
              go(): string[] {
                return this.b
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row[][] } | { d: Tree[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          flag()
            ? {
                d: [
                  [
                    {
                      b: ['x'],
                      go(): number {
                        // @ts-expect-error it finds its own
                        return this.b
                      },
                    },
                  ],
                ],
              }
            : {
                d: [
                  [
                    {
                      id: 'x',
                      go(): string {
                        return this.id
                      },
                    },
                  ],
                ],
              },
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row } | { d: Row[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            b: ['x'],
            go(): string[] {
              return this.b
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: (string | string[])[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  go(): string {
                    return this.c
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: (Kind | string)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  go(): string {
                    return this.c
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: [string, Kind]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  go(): string {
                    return this.c
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: (string | null)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              go(): string {
                return this.c
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: [string | null, number]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              go(): string {
                return this.c
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              go(): string {
                return this.c
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                go(): string {
                  return this.c
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: string[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                go(): string {
                  return this.c
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: (string | null)[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                go(): string {
                  return this.c
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: string[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  go(): string {
                    return this.c
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][][]; h: number } | { d: string[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              [
                {
                  c: 'x',
                  go(): string {
                    return this.c
                  },
                },
              ],
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: Iterable<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                go(): string {
                  return this.c
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: Iterable<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              go(): string {
                return this.c
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: Set<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                go(): string {
                  return this.c
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: Set<string>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              go(): string {
                return this.c
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[][]; h: number } | { d: Map<string, number>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                c: 'x',
                go(): string {
                  return this.c
                },
              },
            ],
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Kind[]; h: number } | { d: Map<string, number>; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            {
              c: 'x',
              go(): string {
                return this.c
              },
            },
          ],
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: Row; h: number } | { d: (Row | 'p' | 'q')[]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: {
            b: ['x'],
            go(): string[] {
              return this.b
            },
          },
          h: 1,
        }),
        done: () => {},
      }),
    }),
  }),
  asked<{ d: (Row | 'p' | 'q')[]; h: number } | { d: Row[][]; i: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          d: [
            [
              {
                b: ['x'],
                go(): string[] {
                  return this.b
                },
              },
            ],
          ],
          i: 'x',
        }),
        done: () => {},
      }),
    }),
  }),
)
