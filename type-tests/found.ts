// What a method finds in its `this` of a list, a table within, a flag and a function: what is written there, and what
// the ask names and it leaves out, each by the kind that it is. Beside each program that must not compile is one that
// must. How a row is told from the others is held in `beside.ts`.
import { defineNet } from '../door/index.ts'

declare const either: boolean
declare const flag: () => boolean
declare const made: { kind: 'a'; a: string }
declare const next: 'p' | 'q'
declare const big: () => bigint
declare const counts: Map<string, number>
declare const anything: unknown
declare const longer: [number, string?]
declare const vast: { v: number; n?: number }
declare const sized: { size: number }
declare const noted: { note: string }
declare const point: Point
declare const page: Page
declare const sheet: Sheet
declare const show: (of: Reply) => string
declare const spend: (of: Cost) => number
declare const when: (of: Dated) => number
declare const plain: { q: number }
declare const box: Box
declare const tree: Tree
declare const moded: Moded
declare const full: Required<Moded>
declare const modes: Moded[]
declare const stamped: Stamped
declare const maybes: { id: string; mode?: 'p' | 'q'; on?: boolean }[]
declare const filed: { id: string; mode: 'p' | 'q'; of: unknown; by: any }
declare class Money {
  private money: number
  sum(): number
}
declare class Cost {
  private cost: number
  sum(): number
}
interface Tagged {
  (of: string): number
  tag: string
}
interface Box {
  of: Lid
}
interface Lid {
  of: Pin
}
interface Pin {
  on: 'p'
}
interface Point {
  x: number
}
interface Page {
  wide: number
  up: Page | null
  down: Page[]
  of: Sheet
  by: { [name: string]: Page }
  find(name: string): Page | null
  add<P extends Page>(page: P): P
  on: ((this: Page, of: Page) => void) | null
}
interface Sheet extends Page {
  pages: Page[]
  sheets(): Sheet[]
  text: { mode: 'p' | 'q'; page: Page }
}
type Tree = { mode: 'p' | 'q'; kids: Tree[] }
type Moded = { id: string; mode: 'p' | 'q'; note?: string }
type Dated = { at: null; note?: string } | { at: Date; note?: number }
type Stamped = { id: string; at?: Date | null; pos?: { x: number }; v?: string | number | bigint; note?: string }
type Tags = { id: string; mode: 'p'; tags: string[] } | { id: string; mode: 'q'; tags: number[] }
type Sum = { v: number; w?: string }
type Word = { v: string; w?: number }
type Row = { id: string; mode: 'p' | 'q'; n?: number }
type Nev = { mode: 'p'; tags: string[] | null; n?: number } | { mode: 'q'; tags: null; s?: string }
type Kid = { q: number; r?: string }
type Part = { type: 'text'; value?: string } | { type: 'num'; value?: number }
type Reply = { ok: true; v: number } | { ok: false; e: string }
type Kind = { kind: 'a'; a: string } | { kind: 'b'; b: number }
type S = { data: { n: number } }
type Net<Args> = { here: { svc: { events: never; asks: { GET: { args: Args; answer: 1 } } } }; views: {} }
const asked = <A>() => defineNet<Net<A>>().state<S>()

// holds: door.load-asks
// A list is any list of what is asked for again, though the compiler read its items by their places
export const lists = {
  kinds: asked<{ parts: Part[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ type: 'text' }, { type: 'num' }],
          all(): Part[] {
            return this.parts
          },
          long(): number {
            return this.parts.reduce(
              (all, one) => all + (one.type === 'text' ? (one.value?.length ?? 0) : (one.value ?? 0)),
              0,
            )
          },
          add(): void {
            this.parts.push({ type: 'num', value: 1 })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongKind: asked<{ parts: Part[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ type: 'text' }],
          set(): void {
            // @ts-expect-error what a text holds is no number
            this.parts[0]!.value = 1
          },
          add(): void {
            // @ts-expect-error nor is it where one is added
            this.parts.push({ type: 'text', value: 1 })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A kind has the names of the others too, where another item is one, and holds nothing by them
  names: asked<{ parts: ({ text: string; size?: number } | { image: string; wide?: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ text: 'a' }, { image: 'b' }],
          all(): string[] {
            return this.parts.map((one) => one.text ?? one.image ?? '')
          },
          told(): string[] {
            return this.parts.map((one) => (one.text !== undefined ? one.text : one.image))
          },
          sizes(): number[] {
            return this.parts.map((one) => (one.text !== undefined ? (one.size ?? 0) : (one.wide ?? 0)))
          },
        }),
        done: () => {},
      }),
    }),
  }),
  either: asked<{ parts: Kind[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          n,
          parts: [n > 1 ? { kind: 'a', a: 'x' } : { kind: 'b', b: 1 }],
          long(): number {
            return this.parts.reduce((all, one) => all + (one.kind === 'a' ? one.a.length : one.b), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  kindOfEither: asked<{ parts: ({ kind: 'a'; size?: number } | { kind: 'b'; wide?: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          n,
          parts: [{ kind: n > 1 ? 'a' : 'b' }],
          long(): number {
            return this.parts.reduce((all, one) => all + (one.kind === 'a' ? (one.size ?? 0) : (one.wide ?? 0)), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  othersName: asked<{ parts: ({ text: string; size?: number } | { image: string; wide?: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ text: 'a', wide: 2 }, { image: 'b' }],
          told(): string {
            const [one] = this.parts
            return one?.text !== undefined ? (one.wide?.toFixed() ?? '') : ''
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ rows: { id: string; at: { x: number; y?: number }; kids: Kid[] }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            { id: 'a', at: { x: 1 }, kids: [] },
            { id: 'b', at: { x: 1, y: 2 }, kids: [{ q: 1 }] },
          ],
          high(): number {
            return this.rows.reduce((all, row) => all + (row.at.y ?? 0), 0)
          },
          add(): void {
            this.rows.push({ id: 'c', at: { x: 1, y: 2 }, kids: [{ q: 1, r: 'x' }] })
            this.rows[0]?.kids.push({ q: 2, r: 'x' })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A table within has what the ask names and it leaves out
  asked: asked<{ at: { x: number; y?: number }; by?: { x?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          at: { x: 1 },
          by: {},
          high(): number {
            return (this.at.y ?? 0) + (this.by.x ?? 0)
          },
          raise(): void {
            this.at.y = 2
          },
          wrong(): void {
            // @ts-expect-error it is a number there
            this.at.y = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  any: asked<{ at: any; run: any[]; call: any; on: (() => void) | { go: () => void; once?: boolean } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          at: { x: 1 },
          run: [{ size: 1 }],
          call: () => 1,
          on: { go: () => {} },
          first(): number {
            return this.at.x + (this.run[0]?.size ?? 0)
          },
          once(): boolean {
            return this.on.once ?? false
          },
          wrong(): number {
            // @ts-expect-error where any may be given, it is what is written
            return this.at.y
          },
          called(): number {
            // @ts-expect-error as a function is
            return this.call('a')
          },
          none(): number {
            // @ts-expect-error and so is an item
            return this.run[0]?.wide ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongRead: asked<{ rows: readonly Kid[]; tags: readonly string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [{ q: 1 }] as const,
          tags: Object.freeze([]),
          many(): number {
            return this.rows.length + this.tags.length
          },
          add(): void {
            // @ts-expect-error what can only be read is not added to
            this.rows.push({ q: 1 })
          },
          tag(): void {
            // @ts-expect-error nor is it where it is empty
            this.tags.push('x')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // What is declared is as loose here as where the compiler takes a `{ q: number }` for a `{ q: number; r?: string }`
  declared: asked<{ kids: Kid[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [plain, { q: 2, r: 'x' }],
          long(): number {
            return this.kids.reduce((all, kid) => all + (kid.r?.length ?? 0), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// Where what is asked for has places, each is what stands in it
export const places = {
  left: asked<{ of: [x?: string[], y?: number[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: [],
          many(): number {
            return (this.of[0]?.length ?? 0) + (this.of[1]?.length ?? 0)
          },
          all(): [x?: string[], y?: number[]] {
            return this.of
          },
          add(): void {
            // @ts-expect-error the first of the two would be no text
            this.of.push([1])
          },
        }),
        done: () => {},
      }),
    }),
  }),
  first: asked<{ of: [x?: string[], y?: number[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: [['a']],
          second(): number {
            return this.of[1]?.[0] ?? 0
          },
          wrong(): string {
            // @ts-expect-error the second is a list of numbers
            return this.of[1]?.[0] ?? ''
          },
        }),
        done: () => {},
      }),
    }),
  }),
  some: asked<{ kids: [Kid, ...Kid[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ q: 1 }],
          second(): number {
            return this.kids[1]?.q ?? 0
          },
          two(): number {
            const [one, two] = this.kids
            return one.q + (two?.r?.length ?? 0)
          },
          add(): number {
            this.kids.push({ q: 2, r: 'x' })
            return this.kids[1]!.q
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // What it has besides is there in each
  more: asked<{ kids: [Kid, ...Kid[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ q: 1, size: 2 }],
          sum(): number {
            return this.kids.reduce((all, kid) => all + kid.size + (kid.r?.length ?? 0), 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  othersOwn: asked<{ parts: ({ kind: 'a'; a: number } | { kind: 'b'; b?: number })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ kind: 'b', a: 1 }],
          sum(): number {
            return this.parts.reduce((all, one) => all + one.a, 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  someNames: asked<{ parts: [{ text: string } | { image: string }, ...({ text: string } | { image: string })[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ text: 'a' }, { image: 'b' }],
          all(): string[] {
            return this.parts.map((one) => one.text ?? one.image ?? '')
          },
          second(): string {
            return this.parts[1].text ?? this.parts[1].image
          },
        }),
        done: () => {},
      }),
    }),
  }),
  ownMore: asked<{ rows: { id: string; kids: Kid[]; size?: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [{ id: 'a', kids: [{ q: 1, more: 'x' }] }],
          first(): string {
            return this.rows[0]!.kids[0]!.more
          },
          add(): void {
            this.rows[0]!.kids.push({ q: 2, more: 'y' })
          },
          wrong(): void {
            // @ts-expect-error each of them has more here
            this.rows[0]!.kids.push({ q: 2 })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  head: asked<{ kids: [{ head: string }, ...Kid[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ head: 'x' }],
          first(): string {
            return this.kids[0].head
          },
          add(): number {
            this.kids.push({ q: 2, r: 'x' })
            return this.kids[1]?.q ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  headOf: asked<{ kids: [{ head: string }, ...Kid[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kids: [{ head: 'x' }, { q: 1 }],
          first(): string {
            return this.kids[0].head
          },
          rest(): number {
            return (this.kids[1].r?.length ?? 0) + (this.kids[2]?.q ?? 0)
          },
          wrong(): string | undefined {
            // @ts-expect-error a kid has no head
            return this.kids[2]?.head
          },
        }),
        done: () => {},
      }),
    }),
  }),
  past: asked<{ parts: [{ head: string }, ...({ text: string; size?: number } | { image: string })[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          parts: [{ head: 'x' }, { text: 'a', wide: 1 }, { image: 'b', wide: 2 }],
          all(): string[] {
            const [, ...more] = this.parts
            return more.map((one) => (one.text ?? one.image ?? '') + one.wide)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongPlace: asked<{ of: [{ id: string; size?: number }, ...{ id: string; note?: string }[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: [{ id: 'a' }, { id: 'b' }],
          first(): number {
            return this.of[0].size ?? 0
          },
          second(): string {
            return this.of[1].note ?? ''
          },
          wrong(): number {
            // @ts-expect-error only the first has a size
            return this.of[1].size ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  last: asked<{ of: [...{ q: number }[], { end: true }] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: [{ q: 1 }, { end: true }],
          end(): true {
            return this.of[1].end
          },
          first(): number {
            return this.of[0].q
          },
        }),
        done: () => {},
      }),
    }),
  }),
  wrongRest: asked<{ of: [x?: number, ...more: string[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: [],
          many(): number {
            return this.of.map((one) => one).length
          },
          add(): void {
            // @ts-expect-error the first would be no number
            this.of.push('a')
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A flag tells the kinds of a table within from each other, and is any flag where the ask has no such kinds
export const flags = {
  ownEither: asked<{ id: string; res: Reply }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                res: either ? { ok: true, v: 1 } : { ok: false, e: 'x' },
                size(): number {
                  return this.res.ok ? this.res.v : this.res.e.length
                },
              }
            : { id: 'b', res: { ok: true, v: 2 } },
        done: () => {},
      }),
    }),
  }),
  given: asked<{ id: string; res: Reply }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                res: { ok: true, v: 1 },
                text(): string {
                  return show(this.res)
                },
              }
            : { id: 'b', res: { ok: false, e: 'x' } },
        done: () => {},
      }),
    }),
  }),
  listed: asked<{ id: string; l: Reply[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                l: [{ ok: true, v: 1 }],
                texts(): string[] {
                  return this.l.map(show)
                },
              }
            : { id: 'b', l: [{ ok: false, e: 'x' }] },
        done: () => {},
      }),
    }),
  }),
  inRow: asked<{ rows: { id: string; res: Reply }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                rows: [
                  {
                    id: 'a',
                    res: { ok: true, v: 1 },
                    text(): string {
                      return show(this.res)
                    },
                  },
                ],
              }
            : { rows: [{ id: 'b', res: { ok: false, e: 'x' } }] },
        done: () => {},
      }),
    }),
  }),
  aRow: asked<{ rows: Reply[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                rows: [
                  {
                    ok: true,
                    v: 1,
                    text(): string {
                      return show(this)
                    },
                  },
                ],
              }
            : { rows: [{ ok: false, e: 'x' }] },
        done: () => {},
      }),
    }),
  }),
  orNone: asked<{ id: string; res: Reply | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                res: { ok: true, v: 1 },
                v(): number {
                  return this.res.v
                },
              }
            : { id: 'b', res: either ? { ok: false, e: 'x' } : null },
        done: () => {},
      }),
    }),
  }),
  wrongOwn: asked<{ id: string; res: Reply }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                res: { ok: true, v: 1 },
                v(): number {
                  return this.res.v
                },
                text(): string {
                  // @ts-expect-error it is written as the other kind
                  return this.res.e
                },
              }
            : { id: 'b', res: { ok: false, e: 'x' } },
        done: () => {},
      }),
    }),
  }),
  turned: asked<{ id: string; done: boolean }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                done: false,
                turn(): void {
                  this.done = !this.done
                },
              }
            : { id: 'b', done: true, size: 1 },
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A row beside one that the compiler cannot tell from it, where that may have any flag or text, may set its own
export const wider = {
  flags: asked<{ rows: { id: string; done: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              done: false,
              turn(): void {
                this.done = !this.done
              },
            },
            { id: 'b', done: flag() },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  texts: asked<{ rows: { id: string; mode: 'p' | 'q' }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              go(): void {
                this.mode = next
              },
            },
            {
              id: 'b',
              mode: next,
              up(): string {
                return this.id
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // What else they hold may differ
  beside: asked<{ rows: { id: string; done: boolean; tags: string[]; at?: { x: number } }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              done: false,
              tags: ['x'],
              at: { x: 1 },
              turn(): number {
                this.done = !this.done
                return this.tags.length + this.at.x
              },
            },
            { id: 'b', done: flag(), tags: [], at: { x: 2 } },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  any: asked<{ rows: any[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              done: false,
              turn(): void {
                this.done = !this.done
              },
            },
            { id: 'b', done: flag() },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  tables: asked<{ id: string; mode: 'p' | 'q' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                go(): void {
                  this.mode = next
                },
              }
            : {
                id: 'b',
                mode: next,
                up(): number {
                  return 1
                },
              },
        done: () => {},
      }),
    }),
  }),
  // One of another text is another row, and so is one with other names
  own: asked<{ rows: { id: string; mode: 'p' | 'q' }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              go(): 'p' {
                return this.mode
              },
            },
            { id: 'b', mode: 'q' },
            { id: 'c', mode: 'q', size: 1 },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // Where the ask has places each is told by its own, and is what is written there
  places: asked<{ xs: [{ id: string; note: string | null }, ...{ id: string; note: string | null }[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              id: 'a',
              note: 'x',
              long(): number {
                return this.note.length
              },
            },
            { id: 'b', note: either ? 'x' : null },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  last: asked<{ xs: [...{ id: string; done: boolean }[], { id: string; done: false }] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            { id: 'b', done: flag() },
            {
              id: 'a',
              done: false,
              turn(): void {
                // @ts-expect-error only those before the last may be done
                this.done = true
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  ownPlace: asked<{ xs: [{ id: string; size?: number }, ...{ id: string; size?: string }[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              id: 'a',
              all(): { id: string; size?: number } {
                return this
              },
              set(): void {
                this.size = 1
              },
              wrong(): void {
                // @ts-expect-error that is what those after it have
                this.size = 'x'
              },
            },
            { id: 'b' },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // One that may have another field may be without it
  mayLack: asked<{ xs: { id: string; mode: 'p' | 'q'; note?: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            moded,
            {
              id: 'a',
              mode: 'p',
              flip(): void {
                this.mode = this.mode === 'p' ? 'q' : 'p'
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  mayLackSpread: asked<{ xs: { id: string; mode: 'p' | 'q'; note?: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            ...modes,
            {
              id: 'a',
              mode: 'p',
              flip(): void {
                this.mode = this.mode === 'p' ? 'q' : 'p'
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  mayLackTable: asked<{ id: string; mode: 'p' | 'q'; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? moded
            : {
                id: 'a',
                mode: 'p',
                flip(): void {
                  this.mode = this.mode === 'p' ? 'q' : 'p'
                },
              },
        done: () => {},
      }),
    }),
  }),
  noted: asked<{ id: string; note: string | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                note: null,
                set(): void {
                  this.note = 'x'
                },
              }
            : { id: 'b', note: either ? 'x' : null },
        done: () => {},
      }),
    }),
  }),
  wrongPlace: asked<{ xs: [{ id: string; done: false }, ...{ id: string; done: boolean }[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              id: 'a',
              done: false,
              turn(): void {
                // @ts-expect-error none but those after the first may be done
                this.done = true
              },
            },
            { id: 'b', done: flag() },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  wrongText: asked<{ rows: { id: string; mode: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p' as const,
              go(): void {
                // @ts-expect-error no row beside it has another
                this.mode = 'q'
              },
            },
            { id: 'b', mode: 'p' as const },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  wrongOther: asked<{ rows: { id: string; mode: 'p' | 'q'; done: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              done: false,
              turn(): void {
                // @ts-expect-error the one with any flag has the other text
                this.done = true
              },
            },
            { id: 'b', mode: 'q', done: flag() },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A list in one of two tables is found as it is, where the other has all of the names of it
export const besides = {
  sum: asked<{ id: string; kids: Kid[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                kids: [{ q: 1 }],
                sum(): number {
                  return this.kids.reduce((all, kid) => all + kid.q, 0)
                },
              }
            : { id: 'b', kids: [{ q: 0 }, { q: 1 }] },
        done: () => {},
      }),
    }),
  }),
  grid: asked<{ id: string; grid: number[][] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                grid: [[], [1]],
                many(): number {
                  return this.grid.reduce((all, row) => all + row.length, 0)
                },
              }
            : { id: 'b', grid: [[1]] },
        done: () => {},
      }),
    }),
  }),
  kinds: asked<{ id: string; parts: Part[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                parts: [{ type: 'text' }, { type: 'num', value: 1 }],
                all(): Part[] {
                  return this.parts
                },
              }
            : { id: 'b', parts: [{ type: 'num' }] },
        done: () => {},
      }),
    }),
  }),
  wrong: asked<{ id: string; parts: Part[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                parts: [{ type: 'text' }],
                set(): void {
                  // @ts-expect-error what a text holds is no number
                  this.parts[0]!.value = 1
                },
              }
            : { id: 'b', parts: [] },
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// What the ask names and a table within leaves out is there in each of several tables, whether another has it or not
export const leftOut = {
  none: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: { x: 1 },
                raise(): void {
                  this.at.y = 2
                },
              }
            : { id: 'b', at: { x: 1 } },
        done: () => {},
      }),
    }),
  }),
  other: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: { x: 1 },
                raise(): number {
                  this.at.y = 2
                  return this.at.y
                },
              }
            : { id: 'b', at: { x: 1, y: 2 } },
        done: () => {},
      }),
    }),
  }),
  within: asked<{ x: { id: string; at: { x: number; y?: number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? {
                id: 'a',
                at: { x: 1 },
                raise(): string {
                  this.at.y = 2
                  return this.at.y.toFixed()
                },
                high(): number {
                  return this.at.y ?? 0
                },
              }
            : { id: 'b', at: { x: 1, y: 2 } },
        }),
        done: () => {},
      }),
    }),
  }),
  orNone: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1 && {
            id: 'a',
            at: { x: 1 },
            raise(): void {
              this.at.y = 2
            },
          },
        done: () => {},
      }),
    }),
  }),
  functions: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              at: { x: 1 },
              raise(): void {
                this.at.y = 2
              },
            })
          : ({ n }) => ({ id: 'b', at: { x: n, y: 2 } }),
        done: () => {},
      }),
    }),
  }),
  text: asked<{ x: { id: string; at: { x: number; mode?: 'p' | 'q' } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? {
                id: 'a',
                at: { x: 1 },
                set(): void {
                  this.at.mode = 'p'
                },
              }
            : { id: 'b', at: { x: 1, mode: 'q' } },
        }),
        done: () => {},
      }),
    }),
  }),
  declared: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: point,
                raise(): void {
                  this.at.y = 2
                },
              }
            : { id: 'b', at: point },
        done: () => {},
      }),
    }),
  }),
  wrong: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: { x: 1 },
                raise(): void {
                  // @ts-expect-error it is a number there
                  this.at.y = 'x'
                },
              }
            : { id: 'b', at: { x: 1, y: 2 } },
        done: () => {},
      }),
    }),
  }),
  orText: asked<{ by: Record<string, { k: 'a'; note?: string } | 'x'> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          by: {
            a: 'x',
            b: either
              ? 'x'
              : {
                  k: 'a',
                  told(): string {
                    return this.note ?? ''
                  },
                },
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A kind is told by the sort of thing that is in a field, too
export const sorts = {
  none: asked<{ part: { at: null; note?: string } | { at: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { at: null },
          own(): string {
            this.part.note = 'x'
            return this.part.note
          },
          all(): Dated {
            return this.part
          },
          wrong(): void {
            // @ts-expect-error it is a text where there is no date
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  date: asked<{ part: { at: null; note?: string } | { at: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                part: { at: new Date(0) },
                own(): number {
                  this.part.note = 1
                  return this.part.note
                },
              }
            : { part: { at: null } },
        done: () => {},
      }),
    }),
  }),
  list: asked<{
    part: { of: string[]; note?: string } | { of: Date; note?: number } | { of: () => void; note?: Date }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: ['x'] },
          own(): string {
            this.part.note = 'x'
            return this.part.note
          },
          wrong(): void {
            // @ts-expect-error that is a date's
            this.part.note = 1
          },
          wrongCall(): void {
            // @ts-expect-error and that a function's
            this.part.note = new Date(0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dated: asked<{
    part: { of: string[]; note?: string } | { of: Date; note?: number } | { of: () => void; note?: Date }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: new Date(0) },
          own(): number {
            this.part.note = 1
            return this.part.note
          },
          wrong(): void {
            // @ts-expect-error that is a list's
            this.part.note = 'x'
          },
          wrongCall(): void {
            // @ts-expect-error and that a function's
            this.part.note = new Date(0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  called: asked<{
    part: { of: string[]; note?: string } | { of: Date; note?: number } | { of: () => void; note?: Date }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: () => {} },
          own(): Date {
            this.part.note = new Date(0)
            return this.part.note
          },
          wrong(): void {
            // @ts-expect-error that is a list's
            this.part.note = 'x'
          },
          wrongDate(): void {
            // @ts-expect-error and that a date's
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A field may be of several sorts
  orNone: asked<{ part: { of: Date | null; note?: string } | { of: string | bigint; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          n,
          part: { of: n > 1 ? null : new Date(0) },
          big: { of: 1n },
          own(): string {
            this.part.note = 'x'
            return this.part.note
          },
        }),
        done: () => {},
      }),
    }),
  }),
  big: asked<{ part: { of: Date | null; note?: string } | { of: string | bigint; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: 1n },
          own(): number {
            this.part.note = 1
            return this.part.note
          },
          wrong(): void {
            // @ts-expect-error it is a number beside a number
            this.part.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  each: asked<{ part: { of: Iterable<string>; note?: string } | { of: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: ['x'] },
          more: { of: new Set('x') },
          own(): string {
            this.part.note = 'x'
            return this.part.note
          },
          wrong(): void {
            // @ts-expect-error a list is what may be gone through
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  set: asked<{ part: { of: Set<string>; note?: string } | { of: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: ['x'] },
          own(): number {
            this.part.note = 1
            return this.part.note
          },
          wrong(): void {
            // @ts-expect-error but no list is a set
            this.part.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyOrOn: asked<{ part: { of: boolean; note?: string } | { of: true; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { of: flag() },
          own(): void {
            this.part.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error what is always on has a number
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// Each of these is told from the other by one field, whose name is the same in both
export const first = {
  flag: asked<{ part: { f: false; note?: string } | { f: { id: string }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: false },
          all(): { f: false; note?: string } | { f: { id: string }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFlag: asked<{ part: { f: boolean; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: true },
          all(): { f: boolean; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  eitherFlag: asked<{ part: { f: false; note?: string } | { f: true; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: false },
          all(): { f: false; note?: string } | { f: true; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listed: asked<{ part: { f: number[]; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: [1] },
          all(): { f: number[]; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listedOrNone: asked<{ part: { f: (string | null)[]; note?: string } | { f: (number | null)[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['a', null] },
          all(): { f: (string | null)[]; note?: string } | { f: (number | null)[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  number: asked<{ part: { f: number; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: number; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  numbered: asked<{ part: { f: 1 | 2; note?: string } | { f: 'a' | 'b'; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: 1 | 2; note?: string } | { f: 'a' | 'b'; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrNumber: asked<{ part: { f: Date; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Date(0) },
          all(): { f: Date; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klass: asked<{ part: { f: new (of: number) => Date; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Date },
          all(): { f: new (of: number) => Date; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrTable: asked<{ part: { f: Date | null; note?: string } | { f: { from: Date; to: Date }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? new Date(0) : null },
          all(): { f: Date | null; note?: string } | { f: { from: Date; to: Date }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  allOptional: asked<{ part: { f: number; note?: string } | { f: { w?: number }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: number; note?: string } | { f: { w?: number }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigOrNumber: asked<{ part: { f: bigint; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1n },
          all(): { f: bigint; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrText: asked<{ part: { f: symbol; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Symbol() },
          all(): { f: symbol; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ part: { f: { x: false }; note?: string } | { f: { x: Date }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { x: false } },
          all(): { f: { x: false }; note?: string } | { f: { x: Date }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  through: asked<{ part: { f: Iterable<string>; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['a'] },
          all(): { f: Iterable<string>; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anything: asked<{ part: { f: {}; note?: string } | { f: null; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: {}; note?: string } | { f: null; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  places: asked<{ part: { f: [number, number]; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: [1, 2] },
          all(): { f: [number, number]; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfaced: asked<{ part: { f: Point; note?: string } | { f: Page; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: point },
          all(): { f: Point; note?: string } | { f: Page; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfacedOrNone: asked<{ part: { f: Page | null; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? page : null },
          all(): { f: Page | null; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOrNone: asked<{ part: { f: string | null; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? 'a' : null },
          all(): { f: string | null; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bothOrNone: asked<{ part: { f: string | null; note?: string } | { f: number | null; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? 'a' : null },
          all(): { f: string | null; note?: string } | { f: number | null; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFunction: asked<{ part: { f: Function; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: () => 1 },
          all(): { f: Function; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  left: asked<{ part: { f: undefined; note?: string } | { f: { id: string }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: undefined },
          all(): { f: undefined; note?: string } | { f: { id: string }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dated: asked<{ part: { f: Date; note?: string } | { f: Record<string, number>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Date(0) },
          all(): { f: Date; note?: string } | { f: Record<string, number>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dictionary: asked<{ part: { f: Record<string, string>; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { a: 'x' } },
          all(): { f: Record<string, string>; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  counted: asked<{ part: { f: Record<string, number>; note?: string } | { f: () => number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { a: 1 } },
          all(): { f: Record<string, number>; note?: string } | { f: () => number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  mapped: asked<{ part: { f: Map<string, number>; note?: string } | { f: Map<string, Point>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Map([['a', 1]]) },
          all(): { f: Map<string, number>; note?: string } | { f: Map<string, Point>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bytes: asked<{ part: { f: Uint8Array; note?: string } | { f: Iterable<string>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Uint8Array(1) },
          all(): { f: Uint8Array; note?: string } | { f: Iterable<string>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  secret: asked<{ part: { f: Money; note?: string } | { f: Cost; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Money() },
          all(): { f: Money; note?: string } | { f: Cost; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  made: asked<{ part: { f: new () => Money; note?: string } | { f: () => number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Money },
          all(): { f: new () => Money; note?: string } | { f: () => number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  five: asked<{
    part:
      | { f: { b: { b: { b: { b: { v: 1 } } } } }; note?: string }
      | { f: { b: { b: { b: { b: { v: 2 } } } } }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { b: { b: { b: { b: { v: 1 } } } } } },
          all():
            | { f: { b: { b: { b: { b: { v: 1 } } } } }; note?: string }
            | { f: { b: { b: { b: { b: { v: 2 } } } } }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigs: asked<{ part: { f: 1n; note?: string } | { f: 2n; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1n },
          all(): { f: 1n; note?: string } | { f: 2n; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrTable: asked<{ part: { f: symbol; note?: string } | { f: { x: number }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Symbol() },
          all(): { f: symbol; note?: string } | { f: { x: number }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  calledOrSymbol: asked<{ part: { f: (of: string) => number; note?: string } | { f: symbol; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: () => 1 },
          all(): { f: (of: string) => number; note?: string } | { f: symbol; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrCounted: asked<{ part: { f: Point; note?: string } | { f: Record<string, number>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: point },
          all(): { f: Point; note?: string } | { f: Record<string, number>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrDate: asked<{ part: { f: Point; note?: string } | { f: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { x: 1 } },
          all(): { f: Point; note?: string } | { f: Date; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  byNumber: asked<{ part: { f: Record<number, string>; note?: string } | { f: Point; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { 1: 'a' } },
          all(): { f: Record<number, string>; note?: string } | { f: Point; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOr: asked<{ part: { f: 'x' | Point; note?: string } | { f: 'x' | Record<string, number>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? 'x' : point },
          all(): { f: 'x' | Point; note?: string } | { f: 'x' | Record<string, number>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pairs: asked<{ part: { f: [string, number]; note?: string } | { f: [number, string]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['a', 1] },
          all(): { f: [string, number]; note?: string } | { f: [number, string]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listWithin: asked<{
    part: { f: { l: { l: string[] } }; note?: string } | { f: { l: { l: number[] } }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { l: { l: ['a'] } } },
          all(): { f: { l: { l: string[] } }; note?: string } | { f: { l: { l: number[] } }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klassOrDate: asked<{ part: { f: typeof Money; note?: string } | { f: Date | null; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Money },
          all(): { f: typeof Money; note?: string } | { f: Date | null; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unknowns: asked<{ part: { f: Record<string, unknown>; note?: string } | { f: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { a: 1 } },
          all(): { f: Record<string, unknown>; note?: string } | { f: Date; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  given: asked<{ part: { f: (of: string) => number; note?: string } | { f: (of: number) => number; note?: number } }>()(
    {
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            part: { f: (of: string) => of.length },
            all(): { f: (of: string) => number; note?: string } | { f: (of: number) => number; note?: number } {
              return this.part
            },
            own(): void {
              this.part.note = 'n'
            },
            wrong(): void {
              // @ts-expect-error that is what the other has
              this.part.note = 1
            },
          }),
          done: () => {},
        }),
      }),
    },
  ),
  klasses: asked<{ part: { f: new () => Money; note?: string } | { f: new () => Cost; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Money },
          all(): { f: new () => Money; note?: string } | { f: new () => Cost; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  lists: asked<{
    part: { f: { l: { l: { v: null }[] }[] }; note?: string } | { f: { l: { l: { v: Date }[] }[] }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { l: [{ l: [{ v: null }] }] } },
          all():
            | { f: { l: { l: { v: null }[] }[] }; note?: string }
            | { f: { l: { l: { v: Date }[] }[] }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// And so is the table that a method is in
export const firstOwn = {
  flag: asked<{ f: false; note?: string } | { f: { id: string }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: false,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFlag: asked<{ f: boolean; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: true,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  eitherFlag: asked<{ f: false; note?: string } | { f: true; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: false,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listed: asked<{ f: number[]; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: [1],
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listedOrNone: asked<{ f: (string | null)[]; note?: string } | { f: (number | null)[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['a', null],
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  number: asked<{ f: number; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  numbered: asked<{ f: 1 | 2; note?: string } | { f: 'a' | 'b'; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrNumber: asked<{ f: Date; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Date(0),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klass: asked<{ f: new (of: number) => Date; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Date,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrTable: asked<{ f: Date | null; note?: string } | { f: { from: Date; to: Date }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? new Date(0) : null,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  allOptional: asked<{ f: number; note?: string } | { f: { w?: number }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigOrNumber: asked<{ f: bigint; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1n,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrText: asked<{ f: symbol; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Symbol(),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ f: { x: false }; note?: string } | { f: { x: Date }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { x: false },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  through: asked<{ f: Iterable<string>; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['a'],
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anything: asked<{ f: {}; note?: string } | { f: null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  places: asked<{ f: [number, number]; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: [1, 2],
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfaced: asked<{ f: Point; note?: string } | { f: Page; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: point,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfacedOrNone: asked<{ f: Page | null; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? page : null,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOrNone: asked<{ f: string | null; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? 'a' : null,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bothOrNone: asked<{ f: string | null; note?: string } | { f: number | null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? 'a' : null,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFunction: asked<{ f: Function; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: () => 1,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dated: asked<{ f: Date; note?: string } | { f: Record<string, number>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Date(0),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dictionary: asked<{ f: Record<string, string>; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { a: 'x' },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  counted: asked<{ f: Record<string, number>; note?: string } | { f: () => number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { a: 1 },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  mapped: asked<{ f: Map<string, number>; note?: string } | { f: Map<string, Point>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Map([['a', 1]]),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bytes: asked<{ f: Uint8Array; note?: string } | { f: Iterable<string>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Uint8Array(1),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  secret: asked<{ f: Money; note?: string } | { f: Cost; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Money(),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  made: asked<{ f: new () => Money; note?: string } | { f: () => number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Money,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  five: asked<
    | { f: { b: { b: { b: { b: { v: 1 } } } } }; note?: string }
    | { f: { b: { b: { b: { b: { v: 2 } } } } }; note?: number }
  >()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { b: { b: { b: { b: { v: 1 } } } } },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigs: asked<{ f: 1n; note?: string } | { f: 2n; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1n,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrTable: asked<{ f: symbol; note?: string } | { f: { x: number }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Symbol(),
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  calledOrSymbol: asked<{ f: (of: string) => number; note?: string } | { f: symbol; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: () => 1,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrCounted: asked<{ f: Point; note?: string } | { f: Record<string, number>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: point,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrDate: asked<{ f: Point; note?: string } | { f: Date; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { x: 1 },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  byNumber: asked<{ f: Record<number, string>; note?: string } | { f: Point; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { 1: 'a' },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOr: asked<{ f: 'x' | Point; note?: string } | { f: 'x' | Record<string, number>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? 'x' : point,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pairs: asked<{ f: [string, number]; note?: string } | { f: [number, string]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['a', 1],
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listWithin: asked<{ f: { l: { l: string[] } }; note?: string } | { f: { l: { l: number[] } }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { l: { l: ['a'] } },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klassOrDate: asked<{ f: typeof Money; note?: string } | { f: Date | null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Money,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unknowns: asked<{ f: Record<string, unknown>; note?: string } | { f: Date; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { a: 1 },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  given: asked<{ f: (of: string) => number; note?: string } | { f: (of: number) => number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: (of: string) => of.length,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klasses: asked<{ f: new () => Money; note?: string } | { f: new () => Cost; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Money,
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  lists: asked<
    { f: { l: { l: { v: null }[] }[] }; note?: string } | { f: { l: { l: { v: Date }[] }[] }; note?: number }
  >()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { l: [{ l: [{ v: null }] }] },
          own(): void {
            this.note = 'n'
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// The same of the other
export const secondOwn = {
  flag: asked<{ f: false; note?: string } | { f: { id: string }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { id: 'x' },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFlag: asked<{ f: boolean; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['a'],
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  eitherFlag: asked<{ f: false; note?: string } | { f: true; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: true,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listed: asked<{ f: number[]; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['a'],
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listedOrNone: asked<{ f: (string | null)[]; note?: string } | { f: (number | null)[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: [1, null],
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  number: asked<{ f: number; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  numbered: asked<{ f: 1 | 2; note?: string } | { f: 'a' | 'b'; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'a',
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrNumber: asked<{ f: Date; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klass: asked<{ f: new (of: number) => Date; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrTable: asked<{ f: Date | null; note?: string } | { f: { from: Date; to: Date }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { from: new Date(0), to: new Date(0) },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  allOptional: asked<{ f: number; note?: string } | { f: { w?: number }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { w: 1 },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigOrNumber: asked<{ f: bigint; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrText: asked<{ f: symbol; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ f: { x: false }; note?: string } | { f: { x: Date }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { x: new Date(0) },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  through: asked<{ f: Iterable<string>; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anything: asked<{ f: {}; note?: string } | { f: null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: null,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  places: asked<{ f: [number, number]; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['a'],
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfaced: asked<{ f: Point; note?: string } | { f: Page; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: page,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfacedOrNone: asked<{ f: Page | null; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOrNone: asked<{ f: string | null; note?: string } | { f: number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 1,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bothOrNone: asked<{ f: string | null; note?: string } | { f: number | null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? 1 : null,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFunction: asked<{ f: Function; note?: string } | { f: string; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 'x',
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dated: asked<{ f: Date; note?: string } | { f: Record<string, number>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { a: 1 },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dictionary: asked<{ f: Record<string, string>; note?: string } | { f: string[]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: ['x'],
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  counted: asked<{ f: Record<string, number>; note?: string } | { f: () => number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: () => 1,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  mapped: asked<{ f: Map<string, number>; note?: string } | { f: Map<string, Point>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Map([['a', point]]),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bytes: asked<{ f: Uint8Array; note?: string } | { f: Iterable<string>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Set(['x']),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  secret: asked<{ f: Money; note?: string } | { f: Cost; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Cost(),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  made: asked<{ f: new () => Money; note?: string } | { f: () => number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: () => 1,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  five: asked<
    | { f: { b: { b: { b: { b: { v: 1 } } } } }; note?: string }
    | { f: { b: { b: { b: { b: { v: 2 } } } } }; note?: number }
  >()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { b: { b: { b: { b: { v: 2 } } } } },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigs: asked<{ f: 1n; note?: string } | { f: 2n; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: 2n,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrTable: asked<{ f: symbol; note?: string } | { f: { x: number }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { x: 1 },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  calledOrSymbol: asked<{ f: (of: string) => number; note?: string } | { f: symbol; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Symbol(),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrCounted: asked<{ f: Point; note?: string } | { f: Record<string, number>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { a: 1 },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrDate: asked<{ f: Point; note?: string } | { f: Date; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Date(0),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  byNumber: asked<{ f: Record<number, string>; note?: string } | { f: Point; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: point,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOr: asked<{ f: 'x' | Point; note?: string } | { f: 'x' | Record<string, number>; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: either ? 'x' : { a: 1 },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pairs: asked<{ f: [string, number]; note?: string } | { f: [number, string]; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: [1, 'a'],
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listWithin: asked<{ f: { l: { l: string[] } }; note?: string } | { f: { l: { l: number[] } }; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { l: { l: [1] } },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klassOrDate: asked<{ f: typeof Money; note?: string } | { f: Date | null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Date(0),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unknowns: asked<{ f: Record<string, unknown>; note?: string } | { f: Date; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: new Date(0),
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  given: asked<{ f: (of: string) => number; note?: string } | { f: (of: number) => number; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: (of: number) => of,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klasses: asked<{ f: new () => Money; note?: string } | { f: new () => Cost; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: Cost,
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  lists: asked<
    { f: { l: { l: { v: null }[] }[] }; note?: string } | { f: { l: { l: { v: Date }[] }[] }; note?: number }
  >()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          f: { l: [{ l: [{ v: new Date(0) }] }] },
          own(): void {
            this.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// And the other from it
export const second = {
  flag: asked<{ part: { f: false; note?: string } | { f: { id: string }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { id: 'x' } },
          all(): { f: false; note?: string } | { f: { id: string }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFlag: asked<{ part: { f: boolean; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['a'] },
          all(): { f: boolean; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  eitherFlag: asked<{ part: { f: false; note?: string } | { f: true; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: true },
          all(): { f: false; note?: string } | { f: true; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listed: asked<{ part: { f: number[]; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['a'] },
          all(): { f: number[]; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listedOrNone: asked<{ part: { f: (string | null)[]; note?: string } | { f: (number | null)[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: [1, null] },
          all(): { f: (string | null)[]; note?: string } | { f: (number | null)[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  number: asked<{ part: { f: number; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 'x' },
          all(): { f: number; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  numbered: asked<{ part: { f: 1 | 2; note?: string } | { f: 'a' | 'b'; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 'a' },
          all(): { f: 1 | 2; note?: string } | { f: 'a' | 'b'; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrNumber: asked<{ part: { f: Date; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: Date; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klass: asked<{ part: { f: new (of: number) => Date; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 'x' },
          all(): { f: new (of: number) => Date; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrTable: asked<{ part: { f: Date | null; note?: string } | { f: { from: Date; to: Date }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { from: new Date(0), to: new Date(0) } },
          all(): { f: Date | null; note?: string } | { f: { from: Date; to: Date }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  allOptional: asked<{ part: { f: number; note?: string } | { f: { w?: number }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { w: 1 } },
          all(): { f: number; note?: string } | { f: { w?: number }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigOrNumber: asked<{ part: { f: bigint; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: bigint; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrText: asked<{ part: { f: symbol; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 'x' },
          all(): { f: symbol; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ part: { f: { x: false }; note?: string } | { f: { x: Date }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { x: new Date(0) } },
          all(): { f: { x: false }; note?: string } | { f: { x: Date }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  through: asked<{ part: { f: Iterable<string>; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: Iterable<string>; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anything: asked<{ part: { f: {}; note?: string } | { f: null; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: null },
          all(): { f: {}; note?: string } | { f: null; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  places: asked<{ part: { f: [number, number]; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['a'] },
          all(): { f: [number, number]; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfaced: asked<{ part: { f: Point; note?: string } | { f: Page; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: page },
          all(): { f: Point; note?: string } | { f: Page; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  interfacedOrNone: asked<{ part: { f: Page | null; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 'x' },
          all(): { f: Page | null; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOrNone: asked<{ part: { f: string | null; note?: string } | { f: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 1 },
          all(): { f: string | null; note?: string } | { f: number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bothOrNone: asked<{ part: { f: string | null; note?: string } | { f: number | null; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? 1 : null },
          all(): { f: string | null; note?: string } | { f: number | null; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anyFunction: asked<{ part: { f: Function; note?: string } | { f: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 'x' },
          all(): { f: Function; note?: string } | { f: string; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  left: asked<{ part: { f: undefined; note?: string } | { f: { id: string }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { id: 'x' } },
          all(): { f: undefined; note?: string } | { f: { id: string }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dated: asked<{ part: { f: Date; note?: string } | { f: Record<string, number>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { a: 1 } },
          all(): { f: Date; note?: string } | { f: Record<string, number>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dictionary: asked<{ part: { f: Record<string, string>; note?: string } | { f: string[]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: ['x'] },
          all(): { f: Record<string, string>; note?: string } | { f: string[]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  counted: asked<{ part: { f: Record<string, number>; note?: string } | { f: () => number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: () => 1 },
          all(): { f: Record<string, number>; note?: string } | { f: () => number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  mapped: asked<{ part: { f: Map<string, number>; note?: string } | { f: Map<string, Point>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Map([['a', point]]) },
          all(): { f: Map<string, number>; note?: string } | { f: Map<string, Point>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bytes: asked<{ part: { f: Uint8Array; note?: string } | { f: Iterable<string>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Set(['x']) },
          all(): { f: Uint8Array; note?: string } | { f: Iterable<string>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  secret: asked<{ part: { f: Money; note?: string } | { f: Cost; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Cost() },
          all(): { f: Money; note?: string } | { f: Cost; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  made: asked<{ part: { f: new () => Money; note?: string } | { f: () => number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: () => 1 },
          all(): { f: new () => Money; note?: string } | { f: () => number; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  five: asked<{
    part:
      | { f: { b: { b: { b: { b: { v: 1 } } } } }; note?: string }
      | { f: { b: { b: { b: { b: { v: 2 } } } } }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { b: { b: { b: { b: { v: 2 } } } } } },
          all():
            | { f: { b: { b: { b: { b: { v: 1 } } } } }; note?: string }
            | { f: { b: { b: { b: { b: { v: 2 } } } } }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  bigs: asked<{ part: { f: 1n; note?: string } | { f: 2n; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: 2n },
          all(): { f: 1n; note?: string } | { f: 2n; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  symbolOrTable: asked<{ part: { f: symbol; note?: string } | { f: { x: number }; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { x: 1 } },
          all(): { f: symbol; note?: string } | { f: { x: number }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  calledOrSymbol: asked<{ part: { f: (of: string) => number; note?: string } | { f: symbol; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Symbol() },
          all(): { f: (of: string) => number; note?: string } | { f: symbol; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrCounted: asked<{ part: { f: Point; note?: string } | { f: Record<string, number>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { a: 1 } },
          all(): { f: Point; note?: string } | { f: Record<string, number>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pointOrDate: asked<{ part: { f: Point; note?: string } | { f: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Date(0) },
          all(): { f: Point; note?: string } | { f: Date; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  byNumber: asked<{ part: { f: Record<number, string>; note?: string } | { f: Point; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: point },
          all(): { f: Record<number, string>; note?: string } | { f: Point; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  textOr: asked<{ part: { f: 'x' | Point; note?: string } | { f: 'x' | Record<string, number>; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: either ? 'x' : { a: 1 } },
          all(): { f: 'x' | Point; note?: string } | { f: 'x' | Record<string, number>; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  pairs: asked<{ part: { f: [string, number]; note?: string } | { f: [number, string]; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: [1, 'a'] },
          all(): { f: [string, number]; note?: string } | { f: [number, string]; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  listWithin: asked<{
    part: { f: { l: { l: string[] } }; note?: string } | { f: { l: { l: number[] } }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { l: { l: [1] } } },
          all(): { f: { l: { l: string[] } }; note?: string } | { f: { l: { l: number[] } }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  klassOrDate: asked<{ part: { f: typeof Money; note?: string } | { f: Date | null; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Date(0) },
          all(): { f: typeof Money; note?: string } | { f: Date | null; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unknowns: asked<{ part: { f: Record<string, unknown>; note?: string } | { f: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: new Date(0) },
          all(): { f: Record<string, unknown>; note?: string } | { f: Date; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  given: asked<{ part: { f: (of: string) => number; note?: string } | { f: (of: number) => number; note?: number } }>()(
    {
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            part: { f: (of: number) => of },
            all(): { f: (of: string) => number; note?: string } | { f: (of: number) => number; note?: number } {
              return this.part
            },
            own(): void {
              this.part.note = 1
            },
            wrong(): void {
              // @ts-expect-error that is what the other has
              this.part.note = 'n'
            },
          }),
          done: () => {},
        }),
      }),
    },
  ),
  klasses: asked<{ part: { f: new () => Money; note?: string } | { f: new () => Cost; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: Cost },
          all(): { f: new () => Money; note?: string } | { f: new () => Cost; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  lists: asked<{
    part: { f: { l: { l: { v: null }[] }[] }; note?: string } | { f: { l: { l: { v: Date }[] }[] }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { f: { l: [{ l: [{ v: new Date(0) }] }] } },
          all():
            | { f: { l: { l: { v: null }[] }[] }; note?: string }
            | { f: { l: { l: { v: Date }[] }[] }; note?: number } {
            return this.part
          },
          own(): void {
            this.part.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other has
            this.part.note = 'n'
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// What is declared is none of the tables that a method is in, whatever it holds: all of a page hangs together with it
export const declared = {
  one: asked<{ n: number; j?: { el: Page } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                n,
                j: { el: page },
                wide(): number {
                  return this.j.el.wide
                },
              }
            : { n, z: 1 },
        done: () => {},
      }),
    }),
  }),
  two: asked<{ mode: 'p' | 'q'; j?: { el: Page } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                mode: 'p',
                j: { el: page },
                own(): 'p' | 'q' {
                  return this.mode
                },
              }
            : { mode: 'q', j: { el: sheet } },
        done: () => {},
      }),
    }),
  }),
  rows: asked<{ id: string; l: { id: string; el: Page; size?: number }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                l: [{ id: 'a', el: page }],
                sizes(): number {
                  return this.l.reduce((all, one) => all + (one.size ?? one.el.wide), 0)
                },
              }
            : { id: 'b', l: [{ id: 'b', el: sheet }] },
        done: () => {},
      }),
    }),
  }),
  // It is no table beside one either
  beside: asked<{ id: string; mode: 'p' | 'q'; at?: Date | { x: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                at: new Date(0),
                own(): 'p' | 'q' {
                  return this.mode
                },
              }
            : { id: 'b', mode: 'q', at: { x: 1 } },
        done: () => {},
      }),
    }),
  }),
  wrong: asked<{ id: string; mode: 'p' | 'q'; at?: Date | { x: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                at: new Date(0),
                set(): void {
                  // @ts-expect-error that is no text of it
                  this.mode = 'zz'
                },
              }
            : { id: 'b', mode: 'q', at: { x: 1 } },
        done: () => {},
      }),
    }),
  }),
  within: asked<{ of: { of: { of: { on: 'p' } } }; x?: number } | { of: { of: { of: { on: 'q' } } }; y?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: box,
          wrong(): number | undefined {
            // @ts-expect-error and no more than another that is declared is gone into, by which this could be told
            return this.x
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // Here the other field tells it
  left: asked<
    | { of: { of: { of: { on: 'p' } } }; x: number; u?: number }
    | { of: { of: { of: { on: 'q' } } }; y: number; w?: number }
  >()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: box,
          x: 1,
          told(): number {
            return this.u ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// Beside a spread a method finds its own table, where all that it holds is to an ask what it is by itself
export const untold = {
  kinds: asked<{ x: { v: number } | { w: number }; size?: number; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                x: { v: n },
                ...sized,
                own(): number {
                  return this.size
                },
              }
            : {
                x: { w: n },
                ...noted,
                own(): string {
                  return this.note
                },
              },
        done: () => {},
      }),
    }),
  }),
  noTable: asked<{ x: number | { v: number }; size?: number; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                x: n,
                ...sized,
                own(): number {
                  return this.size
                },
              }
            : {
                x: 2 * n,
                ...noted,
                own(): string {
                  return this.note
                },
              },
        done: () => {},
      }),
    }),
  }),
  declared: asked<{ x: Page; size?: number; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                x: page,
                ...sized,
                own(): number {
                  return this.size
                },
              }
            : {
                x: sheet,
                ...noted,
                own(): string {
                  return this.note
                },
              },
        done: () => {},
      }),
    }),
  }),
  // A number that is one is more to an ask, as such a text is
  number: asked<{ id: string; step: 1 | 2 }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              step: 1,
              own(): 1 | 2 {
                return this.step
              },
            })
          : ({ n }) => ({ id: String(n), step: 2 }),
        done: () => {},
      }),
    }),
  }),
  // And what holds itself ends
  tree: asked<{ id: string; of: Tree; mode: 'p' | 'q' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                of: tree,
                own(): 'p' | 'q' {
                  return this.mode
                },
              }
            : { id: 'b', mode: 'q', of: tree },
        done: () => {},
      }),
    }),
  }),
  anyKey: asked<Record<string, { mode: 'p' | 'q' }>>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                [String(n)]: {
                  mode: 'p',
                  own(): 'p' | 'q' {
                    return this.mode
                  },
                },
              }
            : { b: { mode: 'q' } },
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A function that takes less than the ask says is handed all of it, as any function may be
export const called = {
  less: asked<{ on: (of: string) => string | number; row: { at?: (of: number) => void } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on: () => 'x',
          row: { at() {} },
          told(): string | number {
            this.row.at(1)
            return this.on('a')
          },
          none(): string {
            return this.on()
          },
          wrong(): string | number {
            // @ts-expect-error it takes a text
            return this.on(1)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // What it gives may hang on the `this` that it is found in
  own: asked<{ on(of: string): number; id: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          on() {
            return this.id.length
          },
          told(): number {
            return this.on('a')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  beside: asked<{ on: (of: string) => void }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                on: () => {},
                told(): void {
                  this.on('a')
                },
              }
            : { on: () => {}, wide: 1 },
        done: () => {},
      }),
    }),
  }),
  either: asked<{ on: ((of: string) => void) | ((of: string, by: number) => void) }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on: (of: string) => {
            of.trim()
          },
          told(): void {
            this.on('a', 1)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // One that takes it all is what is written
  all: asked<{ fmt: (of: string) => string | number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          fmt: (of) => of.length,
          told(): number[] {
            return ['a'].map(this.fmt)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  narrower: asked<{ on(of: string | number): string; to(of?: string): string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on(of: string) {
            return of.trim()
          },
          to(of: string) {
            return of.trim()
          },
          told(): string {
            return this.on('a') + this.to('a')
          },
          wrong(): string {
            // @ts-expect-error it is made to take a text, which the ask leaves to a method
            return this.on(1)
          },
          none(): string {
            // @ts-expect-error and one has to be given
            return this.to()
          },
        }),
        done: () => {},
      }),
    }),
  }),
  made: asked<{ on: new (of: string) => Date }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on: Date,
          told(): Date {
            return new this.on('a')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  any: asked<{ on(...of: string[]): number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on(of: string) {
            return of.length
          },
          told(): number {
            return this.on('a')
          },
          none(): number {
            // @ts-expect-error the ask may leave it out, and what is made may not
            return this.on()
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // So is one that takes a table with less in it
  table: asked<{ on: (of: { x: number; y?: number }) => number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on: ({ x }: { x: number }) => x,
          told(): number {
            return this.on({ x: 1, y: 2 })
          },
          wrong(): number {
            // @ts-expect-error it is a number
            return this.on({ x: 1, y: 'x' })
          },
        }),
        done: () => {},
      }),
    }),
  }),
  tagged: asked<{ of: { on: (of: string) => number; note?: string } | { on: Tagged; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { on: (of) => of.length },
          own(): void {
            this.of.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error a function that has no field is not the other
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  anything: asked<{ on(of: any): number; by(of: any, more: number): number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on(of: string) {
            return of.length
          },
          by(of: any) {
            return of ? 1 : 0
          },
          told(): number {
            return this.on('a') + this.by(1, 1)
          },
          wrong(): number {
            // @ts-expect-error it is made to take a text
            return this.on(1)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  typed: asked<{ on: (at: number, of: string) => void }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on: (at: number) => void at,
          told(): void {
            this.on(1, 'x')
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// All of that holds seven tables down, and no further: a table may hold itself
export const deep = {
  text: asked<{ a: { b: { c: { d: { e: { f: { g: { kind: 'p' | 'q' } } } } } } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                a: {
                  b: {
                    c: {
                      d: {
                        e: {
                          f: {
                            g: {
                              kind: 'p',
                              now(): 'p' | 'q' {
                                return this.kind
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              }
            : { a: { b: { c: { d: { e: { f: { g: { kind: 'q' } } } } } } } },
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// Of either of two functions a name may come by a spread in what each makes. So a method finds what both have there, or
// its own table where a text tells which that is
export const functions = {
  spread: asked<{ n: number; x: Kind }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              n: 1,
              x: {
                ...made,
                long(): number {
                  return this.a.length
                },
              },
            })
          : ({ n }) => ({ n, x: { kind: 'b', b: 1 } }),
        done: () => {},
      }),
    }),
  }),
  both: asked<{ n: number; x: Kind }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              n: 1,
              x: {
                ...made,
                long(): number {
                  return this.kind === 'a' ? this.a.length : 0
                },
              },
            })
          : () => ({
              n: 1,
              x: {
                kind: 'b',
                b: 1,
                long(): number {
                  return this.kind === 'b' ? this.b : 0
                },
              },
            }),
        done: () => {},
      }),
    }),
  }),
  list: asked<{ n: number; xs: Kind[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              n: 1,
              xs: [
                {
                  ...made,
                  long(): number {
                    return this.kind === 'a' ? this.a.length : 0
                  },
                },
              ],
            })
          : ({ n }) => ({
              n,
              xs: [
                {
                  kind: 'b',
                  b: 1,
                  long(): number {
                    return this.b
                  },
                },
              ],
            }),
        done: () => {},
      }),
    }),
  }),
  data: asked<Kind>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              ...made,
              n,
              long(): number {
                return this.a.length
              },
            })
          : ({ n }) => ({ kind: 'b', b: n }),
        done: () => {},
      }),
    }),
  }),
  kinds: asked<Kind>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              kind: 'a',
              a: 'x',
              own(): 'a' {
                return this.kind
              },
              long(): number {
                return this.a.length
              },
            })
          : ({ n }) => ({
              kind: 'b',
              b: n,
              own(): 'b' {
                return this.kind
              },
              long(): number {
                return this.b
              },
            }),
        done: () => {},
      }),
    }),
  }),
  text: asked<{ id: string; mode?: 'p' | 'q'; on?: () => void; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              mode: 'p',
              on: () => {},
              own(): 'p' | 'q' {
                return this.mode
              },
            })
          : () => ({ id: 'b', on: () => {}, note: 'x' }),
        done: () => {},
      }),
    }),
  }),
  empty: asked<{ id: string; tags: string[]; on?: () => void }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              tags: [],
              on: () => {},
              add(): void {
                this.tags.push('x')
              },
            })
          : ({ n }) => ({ id: 'b', tags: [], on: () => {}, wide: n }),
        done: () => {},
      }),
    }),
  }),
  wrong: asked<{ n: number; x: Kind }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              n: 1,
              x: {
                ...made,
                long(): number {
                  // @ts-expect-error only the other function makes it
                  return this.b
                },
              },
            })
          : ({ n }) => ({ n, x: { kind: 'b', b: 1 } }),
        done: () => {},
      }),
    }),
  }),
  wrongKind: asked<Kind>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              kind: 'a',
              a: 'x',
              set(): void {
                // @ts-expect-error it is the one kind
                this.kind = 'zz'
              },
            })
          : ({ n }) => ({
              kind: 'b',
              b: n,
              set(): void {
                // @ts-expect-error or the other
                this.kind = 'zz'
              },
            }),
        done: () => {},
      }),
    }),
  }),
  wrongText: asked<{ id: string; mode?: 'p' | 'q'; size?: number; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                ...sized,
                set(): void {
                  // @ts-expect-error nor is it any text beside a spread
                  this.mode = 'zz'
                },
              }
            : { id: 'b', ...noted, set(): void {} },
        done: () => {},
      }),
    }),
  }),
  // The key of the one is none of the other, and what is asked for by any key is asked for by it
  keyed: asked<{ n: number; by: Record<string, Kind> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              n: 1,
              by: {
                p: {
                  kind: 'a',
                  a: 'x',
                  long(): number {
                    return this.a.length
                  },
                },
              },
            })
          : () => ({ n: 1, by: { q: { kind: 'b', b: 1 } } }),
        done: () => {},
      }),
    }),
  }),
  // What the first makes is all that the compiler knows as it reads the second
  textOrNone: asked<{ of: { at: { on: 'p' }; w?: string } | { at: { on: null }; w?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              of: { at: { on: 'p' } },
              own(): void {
                this.of.w = 'x'
              },
            })
          : () => ({ of: { at: { on: null } } }),
        done: () => {},
      }),
    }),
  }),
  flagOrNone: asked<{
    of: { at: { on: true; w?: string } | { on: false; w?: number } } | { at: { on: null; w?: boolean } }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              of: { at: { on: true } },
              own(): void {
                this.of.at.w = 'x'
              },
              wrong(): void {
                // @ts-expect-error that is what there is where it is off
                this.of.at.w = 1
              },
            })
          : () => ({ of: { at: { on: null } } }),
        done: () => {},
      }),
    }),
  }),
  textsOrNone: asked<{ xs: { on: 'p' }[] } | { xs: { on: null }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              xs: [{ on: 'p' }],
              long(): number {
                return this.xs.length
              },
            })
          : () => ({ xs: [{ on: null }] }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// In a helper what is of its own `T` stays what it is, and all else is found as ever
export const helped = <T>(own: T, by: Record<string, T>, at: { x: T; y?: T }) => ({
  keyed: asked<{ x: { id: string; by?: Record<string, T> } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? {
                id: 'a',
                go(): number {
                  return this.id.length
                },
              }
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
  replies: asked<{ id: string; l: ({ ok: true; v: T } | { ok: false; e: string })[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                l: [
                  { ok: true, v: own },
                  { ok: false, e: 'x' },
                ],
                all(): (T | string)[] {
                  return this.l.map((one) => (one.ok ? one.v : one.e))
                },
              }
            : { id: 'b', l: [] },
        done: () => {},
      }),
    }),
  }),
  wider: asked<{ rows: { of: T; done: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              of: own,
              done: false,
              turn(): T {
                this.done = !this.done
                return this.of
              },
            },
            { of: own, done: flag() },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  may: asked<{ id: string; at: { x: T; y?: T } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          at,
          x(): T {
            return this.at.x
          },
          set(): T | undefined {
            this.at.y = own
            return this.at.y
          },
          wrong(): string {
            // @ts-expect-error it may be anything
            return this.at.x
          },
        }),
        done: () => {},
      }),
    }),
  }),
  mayBe: asked<{ id: string; at: { x: T; y?: T } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: { x: own },
                set(): void {
                  this.at.y = own
                },
              }
            : { id: 'b', at },
        done: () => {},
      }),
    }),
  }),
  own: asked<{ xs: T[]; of: [T, ...T[]] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [own],
          of: [own],
          first(): T | undefined {
            return this.xs[0]
          },
          one(): T {
            return this.of[0]
          },
          add(): void {
            this.xs.push(own)
            this.of.push(own)
          },
          wrong(): string | undefined {
            // @ts-expect-error it may be anything
            return this.xs[0]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  orNone: asked<{ rows: { mode: 'p' | 'q'; of: T | null }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              mode: 'p',
              of: own,
              flip(): T {
                this.mode = 'q'
                return this.of
              },
            },
            { mode: next, of: either ? own : null },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  noneOrText: asked<{ of: T | null; x: number } | { of: string; y: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: null,
          x: 1,
          told(): number {
            return this.x
          },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A `T` of a helper is told from a `null` where that is another kind, and from nothing where it is not
export const ownOrNone = <T extends string>(
  own: T,
  use: (of: { at: null; note?: string } | { at: T; note?: number }) => number,
  may: (of: { at: T | null; note?: string } | { at: Date; note?: number }) => number,
) => ({
  own: asked<{ of: { at: null; note?: string } | { at: T; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: own },
          all(): number {
            return use(this.of)
          },
          own(): void {
            this.of.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what a `null` has
            this.of.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  none: asked<{ of: { at: null; note?: string } | { at: T; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: null },
          all(): number {
            return use(this.of)
          },
          own(): void {
            this.of.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error that is what a `T` has
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  orOwn: asked<{ of: { at: T | null; note?: string } | { at: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: null },
          all(): number {
            return may(this.of)
          },
          own(): void {
            this.of.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error that is what a date has
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  either: asked<{ of: { at: T | null; note?: string } | { at: Date; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: either ? own : null },
          all(): number {
            return may(this.of)
          },
          own(): void {
            this.of.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  left: asked<{ of: { at?: undefined; note?: string } | { at: T; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: undefined },
          own(): void {
            this.of.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error that is what a `T` has
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  noneOrLeft: asked<{ of: { at: T | null; note?: string } | { at: T | undefined; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: either ? own : null },
          own(): void {
            this.of.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error that is what one has that may be nothing
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  leftOrNone: asked<{ of: { at: T | null; note?: string } | { at: T | undefined; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: either ? own : undefined },
          own(): void {
            this.of.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what one has that may be a `null`
            this.of.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  eitherOf: asked<{ of: { k: 'a'; at: T; note?: string } | { k: 'b'; at: T; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { k: either ? 'a' : 'b', at: own },
          told(): string | number {
            return this.of.note ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// What is no table is not in `this`, where a function may make that instead
export const noneMade = {
  flag: asked<{ tags: string[]; seen?: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1 && {
            tags: ['a'],
            seen: [],
            add(of: string): number {
              return this.tags.push(of)
            },
            all(): void {
              this.tags.forEach((t) => this.seen.push(t))
            },
            long(): number {
              return this.add('x') + this.tags.length
            },
          },
        done: () => {},
      }),
    }),
  }),
  none: asked<{ tags: string[]; seen?: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? null
            : {
                tags: ['a'],
                seen: [],
                add(of: string): number {
                  return this.tags.push(of)
                },
                all(): void {
                  this.tags.forEach((t) => this.seen.push(t))
                },
              },
        done: () => {},
      }),
    }),
  }),
  within: asked<{ of: { tags: string[]; seen?: string[] } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          of:
            n > 1
              ? null
              : {
                  tags: ['a'],
                  seen: [],
                  all(): void {
                    this.tags.forEach((t) => this.seen.push(t))
                  },
                },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// What may be either of two kinds is both of them, and where one of the two takes it all it is that
export const eitherKind = {
  one: asked<{ at: string | null; note?: string } | { at: number | null; note?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          at: either ? 'a' : null,
          own(): void {
            this.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error that is what a number has
            this.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  both: asked<{ kind: 'a'; a?: string } | { kind: 'b'; b?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          kind: either ? 'a' : 'b',
          q: 1,
          own(): number {
            return this.q
          },
          wrong(): string {
            // @ts-expect-error it is a number, whichever it is
            return this.q
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ of: { kind: 'a'; at: Date | null; a?: string } | { kind: 'b'; at: Point | null; b?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { kind: either ? 'a' : 'b', at: null },
          told(): string {
            return this.of.kind === 'a' ? (this.of.a ?? '') : String(this.of.b ?? 0)
          },
        }),
        done: () => {},
      }),
    }),
  }),
  any: asked<{ of: { at: any; note?: string } | { at: number; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { at: 'x' },
          own(): void {
            this.of.note = 'x'
          },
          wrong(): void {
            // @ts-expect-error it is no number
            this.of.note = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // Each of the two has what tells it
  handed: asked<{ part: Dated }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          part: { at: either ? null : new Date(0) },
          all(): number {
            return when(this.part)
          },
          told(): string {
            return this.part.at === null ? (this.part.note ?? '') : String(this.part.at.getTime())
          },
          wrong(): string {
            // @ts-expect-error beside a date it is a number
            return this.part.at === null ? '' : (this.part.note ?? '')
          },
        }),
        done: () => {},
      }),
    }),
  }),
  ofThree: asked<{
    of:
      | { kind: 'a'; at: 'x' | Point; note?: string }
      | { kind: 'b'; at: 'x' | Point; note?: number }
      | { kind: 'c'; at: 'x' | Point; note?: Date }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { kind: either ? 'a' : 'b', at: either ? 'x' : point },
          told(): string | number {
            return this.of.note ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  orNone: asked<{ of: { id: string; note?: string } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: either ? { id: 'a' } : null,
          told(): string {
            return this.of?.note ?? ''
          },
        }),
        done: () => {},
      }),
    }),
  }),
  withNone: asked<{ id: string; at: { mode: 'p' | 'q'; note?: string } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          at: either ? { mode: 'p' } : null,
          told(): string {
            return this.at?.note ?? ''
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// What a method gives may hang on the `this` that is found by the kind that it is in
export const hung = {
  call: asked<{ of: { run: () => number; note?: string } | { run: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: {
            run(): number {
              return this.note?.length ?? 0
            },
          },
          own(): void {
            this.of.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  table: asked<{ of: { at: { x: number; run?(): number }; note?: string } | { at: string; note?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: {
            at: {
              x: 1,
              run() {
                return this.x
              },
            },
          },
          own(): void {
            this.of.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// Each row of two lists finds its own, though either function may make it
export const rowsOfTwo = {
  own: asked<{ n?: number; xs: { id: string; wide: number; price?: Date }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              xs: [
                {
                  id: 'a',
                  wide: 1,
                  go(): number {
                    return this.wide
                  },
                },
              ],
            })
          : () => ({
              xs: [
                {
                  id: 'b',
                  price: new Date(0),
                  wide: 1,
                  go(): number {
                    return this.price.getTime()
                  },
                },
              ],
            }),
        done: () => {},
      }),
    }),
  }),
  wrong: asked<{ n?: number; xs: { id: string; wide: number; price?: Date }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              xs: [
                {
                  id: 'a',
                  wide: 1,
                  go(): number {
                    return this.wide
                  },
                },
              ],
            })
          : () => ({
              xs: [
                {
                  id: 'b',
                  price: new Date(0),
                  wide: 1,
                  go(): string {
                    // @ts-expect-error it is a date
                    return this.price
                  },
                },
              ],
            }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A row beside one from elsewhere, which has more than is asked for, sets its own as well
export const store = {
  needed: asked<{ rows: { id: string; mode: 'p' | 'q'; note?: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            full,
            {
              id: 'a',
              mode: 'p',
              flip(): void {
                this.mode = this.mode === 'p' ? 'q' : 'p'
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  table: asked<{ id: string; mode: 'p' | 'q'; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? full
            : {
                id: 'a',
                mode: 'p',
                flip(): void {
                  this.mode = this.mode === 'p' ? 'q' : 'p'
                },
              },
        done: () => {},
      }),
    }),
  }),
  more: asked<{ rows: { id: string; mode: 'p' | 'q' }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              flip(): void {
                this.mode = 'q'
              },
              wrong(): void {
                // @ts-expect-error it is one of two texts
                this.mode = 'zz'
              },
            },
            { id: 'b', mode: next, size: 1 },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  kind: asked<{ rows: ({ id: string; done: false; more?: number } | { id: string; done: boolean; more: number })[] }>()(
    {
      data: { n: 0 },
      loads: (load) => ({
        own: load('svc', 'GET', {
          from: ['n'],
          args: () => ({
            rows: [
              {
                id: 'a',
                done: false,
                turn(): void {
                  // @ts-expect-error only one with more may be done
                  this.done = true
                },
              },
              { id: 'b', done: flag(), more: 1 },
            ],
          }),
          done: () => {},
        }),
      }),
    },
  ),
  // An instance of a class stays one
  klass: asked<{ cost: { sum(): number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          cost: new Cost(),
          own(): number {
            return spend(this.cost)
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A table beside a `T`, and one that has all of a `T`, is what is asked for, and no more
export const ownBeside = <T extends { id: string; mode: 'p' | 'q' }>(own: T) => ({
  beside: asked<{ id: string; mode: 'p' | 'q'; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () =>
          either
            ? {
                id: 'a',
                mode: 'p',
                go(): 'p' | 'q' {
                  return this.mode
                },
                long(): number {
                  return this.note?.length ?? 0
                },
                wrong(): void {
                  // @ts-expect-error it is one of two texts
                  this.mode = 'zz'
                },
              }
            : own,
        done: () => {},
      }),
    }),
  }),
  spread: asked<{ id: string; mode: 'p' | 'q'; note?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          ...own,
          id: 'a',
          mode: 'p',
          go(): 'p' | 'q' {
            return this.mode
          },
          long(): number {
            return this.note?.length ?? 0
          },
          wrong(): void {
            // @ts-expect-error it is one of two texts
            this.mode = 'zz'
          },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A row beside a `T`, or beside all of a list of them, may be what is asked for
export const ownRows = <T extends { id: string; mode: 'p' | 'q' }, Owns extends T[]>(own: T, owns: Owns) => ({
  beside: asked<{ rows: { id: string; mode: 'p' | 'q' }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            own,
            {
              id: 'a',
              mode: 'p',
              extra: 1,
              flip(): number {
                this.mode = this.mode === 'p' ? 'q' : 'p'
                return this.extra
              },
              wrong(): void {
                // @ts-expect-error it is one of two texts
                this.mode = 'zz'
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  after: asked<{ rows: { id: string; mode: 'p' | 'q' }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? { rows: [...owns] }
            : {
                rows: [
                  ...owns,
                  {
                    id: 'a',
                    mode: 'p',
                    go(): 'p' | 'q' {
                      return this.mode
                    },
                    wrong(): void {
                      // @ts-expect-error it is one of two texts
                      this.mode = 'zz'
                    },
                  },
                ],
              },
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A row with some of a `T` in it finds what is written there and what is asked for
export const ownParts = <T extends object, K extends 'x' | 'y'>(part: Partial<T>, key: K) => ({
  row: asked<{ rows: { id: string; mode: string; note?: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              ...part,
              id: 'a',
              mode: 'p',
              extra: 1,
              go(): number {
                return this.id.length + this.extra
              },
              wrong(): number {
                // @ts-expect-error it is a text
                return this.id
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  key: asked<{ id: string; mode: 'p' | 'q' }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                [key]: part,
                id: 'a',
                mode: 'p',
                go(): 'p' | 'q' {
                  return this.mode
                },
                wrong(): void {
                  // @ts-expect-error nor is it any text beside a key that is found as it runs
                  this.mode = 'zz'
                },
              }
            : { id: 'b', mode: 'q' },
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A row beside one that is declared finds what is written in it, and may set a field that holds one thing
export const besideStored = {
  before: asked<{ rows: Moded[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              flip(): void {
                this.mode = 'q'
              },
              wrong(): void {
                // @ts-expect-error there is no such one
                this.mode = 'r'
              },
              self(): Moded {
                return this
              },
            },
            ...modes,
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  inOther: asked<{ rows: Moded[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              rows: [
                {
                  id: 'a',
                  mode: 'p',
                  flip(): void {
                    this.mode = 'q'
                  },
                },
              ],
            })
          : () => ({ rows: [...modes] }),
        done: () => {},
      }),
    }),
  }),
  text: asked<Moded>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                note: 'x',
                long(): number {
                  return this.note.length
                },
              }
            : moded,
        done: () => {},
      }),
    }),
  }),
  // What the other may be without, this row has
  maybe: asked<{ rows: { id: string; mode?: 'p' | 'q'; on?: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            ...maybes,
            {
              id: 'a',
              mode: 'p',
              on: false,
              turn(): 'p' | 'q' {
                this.on = true
                this.mode = 'q'
                return this.mode
              },
              self(): { id: string; mode?: 'p' | 'q'; on?: boolean } {
                return this
              },
              wrong(): void {
                // @ts-expect-error it may be left out, but not be none
                this.on = undefined
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  none: asked<Stamped>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: null,
                end(): void {
                  this.at = new Date(0)
                },
                wrong(): void {
                  // @ts-expect-error a text is no date
                  this.at = 'x'
                },
                when(): Date | null {
                  return this.at
                },
                self(): Stamped {
                  return this
                },
              }
            : stamped,
        done: () => {},
      }),
    }),
  }),
  // Whatever a row holds, it may be one that holds an `unknown` there
  unknown: asked<{ rows: { id: string; mode: 'p' | 'q'; of: unknown; by: any }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            filed,
            {
              id: 'a',
              mode: 'p',
              of: 1,
              by: 'x',
              flip(): number {
                this.mode = 'q'
                return this.of + this.by.length
              },
              wrong(): number {
                // @ts-expect-error a text has none
                return this.by.wide
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  table: asked<Stamped>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                pos: { x: 1 },
                left(): number {
                  return this.pos.x
                },
              }
            : stamped,
        done: () => {},
      }),
    }),
  }),
  number: asked<Stamped>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                v: 1,
                told(): string {
                  return this.v.toFixed()
                },
              }
            : stamped,
        done: () => {},
      }),
    }),
  }),
  big: asked<Stamped>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                v: 1n,
                more(): bigint {
                  return this.v + 1n
                },
              }
            : stamped,
        done: () => {},
      }),
    }),
  }),
  more: asked<{ rows: Stamped[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          rows: [
            {
              id: 'a',
              v: 1,
              told(): string {
                return this.v.toFixed()
              },
            },
            { id: 'b', v: n > 1 ? 1 : 'x', note: 'x' },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  bigOrTable: asked<{ rows: { id: string; v: bigint | { x: number } | null }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              v: big(),
              more(): bigint {
                return this.v + 1n
              },
            },
            { id: 'b', v: either ? big() : { x: 1 } },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  otherNames: asked<{ rows: { id: string; v: bigint | null; w?: 1 }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              v: big(),
              more(): bigint {
                return this.v + 1n
              },
            },
            { id: 'b', v: either ? null : big(), w: 1 },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // Where the two have the same names what one may hold the other may be set to
  sameNames: asked<{ rows: { id: string; v: string | null }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              v: String(1),
              clear(): void {
                this.v = null
              },
            },
            { id: 'b', v: either ? null : String(1) },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  sameLeft: asked<{ rows: { id: string; v: string | undefined }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              v: String(1),
              clear(): void {
                this.v = undefined
              },
            },
            { id: 'b', v: either ? undefined : String(1) },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  noName: asked<{ rows: { id: string }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              at: null,
              clear(): null {
                this.at = null
                return this.at
              },
            },
            { id: 'b', at: either ? null : { x: 1 } },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A row beside one of another kind may set only what leaves it one of those that are asked for
export const sameKind = {
  either: asked<{
    rows: ({ id: string; mode: 'p'; tags: string[] } | { id: string; mode: 'q'; tags: string[]; size?: number })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              tags: ['x'],
              flip(): void {
                this.mode = 'q'
              },
            },
            { id: 'b', mode: next, tags: [], n },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  empty: asked<{ rows: Tags[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              tags: [],
              add(): void {
                this.tags.push('x')
              },
              flip(): void {
                // @ts-expect-error beside a 'p' an empty list is one of texts
                this.mode = 'q'
              },
            },
            { id: 'b', mode: next, tags: [], n },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  texts: asked<{ rows: Tags[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              tags: ['x'],
              flip(): void {
                // @ts-expect-error a list of texts is only in a 'p'
                this.mode = 'q'
              },
              back(): void {
                this.mode = 'p'
              },
            },
            { id: 'b', mode: next, tags: [], n },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  lacking: asked<{
    rows: ({ id: string; mode: 'p' | 'q'; note?: string } | { id: string; mode: 'p'; note: number })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              flip(): void {
                this.mode = 'q'
              },
            },
            { id: 'b', mode: next, note: 'x' },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  noted: asked<{
    rows: ({ id: string; mode: 'p' | 'q'; note?: string } | { id: string; mode: 'p'; note: number })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              note: 1,
              flip(): void {
                // @ts-expect-error only a 'p' has a number
                this.mode = 'q'
              },
            },
            { id: 'b', mode: next },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  pattern: asked<{
    rows: ({ id: string; mode: 'p'; ink?: `#${string}` } | { id: string; mode: 'q'; ink?: `.${string}` })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              ink: '#f00',
              flip(): void {
                // @ts-expect-error a 'q' has a text of another pattern
                this.mode = 'q'
              },
            },
            { id: 'b', mode: next },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  handler: asked<{
    rows: (
      | { id: string; mode: 'p'; at?: { on: (of: string) => void } }
      | { id: string; mode: 'q'; at?: { on: (of: number) => void } }
    )[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              at: { on: () => {} },
              flip(): void {
                // @ts-expect-error a 'q' is handed numbers
                this.mode = 'q'
              },
            },
            { id: 'b', mode: next },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  extra: asked<{ rows: Tags[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              id: 'a',
              mode: 'p',
              tags: [],
              on: false,
              turn(): void {
                this.on = true
              },
            },
            { id: 'b', mode: 'p', tags: [], on: flag() },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{
    rows: (
      | { kind: 'a'; mode: 'p' | 'q'; of: { x: number; up?(): number } }
      | { kind: 'b'; mode: 'p' | 'q'; b: number }
    )[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          rows: [
            {
              kind: 'a',
              mode: 'p',
              of: {
                x: 1,
                up(): number {
                  return this.x
                },
              },
              flip(): number {
                this.mode = 'q'
                return this.of.up()
              },
            },
            { kind: 'a', mode: next, of: { x: 2 } },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // So may one beside a list of others
  otherList: asked<{
    rows: ({ id: string; on: true; at?: { x: number } } | { id: string; on: false; at?: { x: string } })[]
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) => ({
          rows:
            n > 1
              ? [
                  {
                    id: 'a',
                    on: true,
                    at: { x: 1 },
                    turn(): void {
                      // @ts-expect-error what is off has a text
                      this.on = false
                    },
                  },
                ]
              : [{ id: 'b', on: flag(), n }],
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A table within finds its own where the other function makes another kind
export const otherKind = {
  none: asked<{ at: { mode: 'p' | 'q' } } | { at: null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              at: {
                mode: 'p',
                of(): 'p' | 'q' {
                  return this.mode
                },
              },
            })
          : () => ({ at: null }),
        done: () => {},
      }),
    }),
  }),
  list: asked<{ at: { mode: 'p' | 'q' }[] } | { at: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              at: [
                {
                  mode: 'p',
                  of(): 'p' | 'q' {
                    return this.mode
                  },
                },
              ],
            })
          : () => ({ at: 'x' }),
        done: () => {},
      }),
    }),
  }),
  failed: asked<{ at: { mode: 'p' | 'q' } } | { err: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              at: {
                mode: 'p',
                of(): 'p' | 'q' {
                  return this.mode
                },
              },
            })
          : () => ({ err: 'x' }),
        done: () => {},
      }),
    }),
  }),
  two: asked<{ at: 1 | 2; be: null } | { at: { x: number }; be: { y: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              at: {
                x: 1,
                up(): number {
                  return this.x
                },
              },
              be: {
                y: 1,
                up(): number {
                  return this.y
                },
              },
            })
          : () => ({ at: 1, be: null }),
        done: () => {},
      }),
    }),
  }),
  dated: asked<Dated>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              at: null,
              set(): void {
                // @ts-expect-error without a date it is a text
                this.note = 1
              },
            })
          : () => ({ at: either ? new Date(0) : null }),
        done: () => {},
      }),
    }),
  }),
  // The compiler takes the two for one that makes nothing there
  empty: asked<{ id: string; by: Record<string, { mode: 'p' | 'q' }> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              id: 'a',
              by: {
                a: {
                  mode: 'p',
                  own(): 'p' | 'q' {
                    return this.mode
                  },
                  wrong(): void {
                    // @ts-expect-error it is no table of them
                    this.mode = { mode: 'q' }
                  },
                },
              },
            })
          : () => ({ id: 'b', by: {} }),
        done: () => {},
      }),
    }),
  }),
  wholeEmpty: asked<Record<string, Record<string, { mode: 'p' | 'q' }>>>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              a: {
                a: {
                  mode: 'p',
                  own(): 'p' | 'q' {
                    return this.mode
                  },
                },
              },
            })
          : (_data) => ({}),
        done: () => {},
      }),
    }),
  }),
  otherName: asked<{ id: string; by: Record<string, { mode: 'p' | 'q' }> }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              id: String(n),
              by: {
                b: {
                  mode: 'q',
                  own(): 'p' | 'q' {
                    return this.mode
                  },
                },
              },
            })
          : () => ({ id: 'a', by: { a: { mode: 'p' } } }),
        done: () => {},
      }),
    }),
  }),
  spread: asked<{ x: Kind }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              x: {
                ...made,
                long(): number {
                  return this.a.length
                },
              },
            })
          : ({ n }) => ({ x: { kind: 'b', b: n } }),
        done: () => {},
      }),
    }),
  }),
  later: asked<{ of: { of: 'p'[] }; x: number } | { of: { of: number[] }; y: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              of: { of: ['p'] },
              x: 1,
              told(): number {
                return this.x
              },
            })
          : () => ({ of: { of: [1] }, y: 2 }),
        done: () => {},
      }),
    }),
  }),
  listBeside: asked<{ of: string[]; x?: number } | { of: Record<string, string>; y?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                of: ['x'],
                own(): void {
                  this.x = 1
                },
                wrong(): void {
                  // @ts-expect-error it has a list
                  this.y = 1
                },
              }
            : { of: { a: 'x' }, y: 2 },
        done: () => {},
      }),
    }),
  }),
  emptyBeside: asked<{ id: string; mode: 'p'; tags: string[] } | { id: string; mode: 'q'; tags: number[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                mode: 'p',
                tags: ['x'],
                wrong(): void {
                  // @ts-expect-error it has a text in its list, whatever the other has
                  this.mode = 'q'
                },
              }
            : { id: 'b', mode: next, tags: [] },
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A row in a list that may be either of two is of the kind that it is written as
export const eitherList = {
  place: asked<{ xs: [Sum] | Word[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              v: 1,
              set(): void {
                this.w = 'x'
              },
              wrong(): void {
                // @ts-expect-error beside a number it is a text
                this.w = 1
              },
              self(): Sum {
                return this
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  rows: asked<{ xs: Sum[] | Word[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            {
              v: 'x',
              set(): void {
                this.w = 1
              },
              wrong(): void {
                // @ts-expect-error beside a text it is a number
                this.w = 'x'
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  all: asked<Sum[] | Word[]>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          {
            v: 1,
            set(): void {
              this.w = 'x'
            },
            wrong(): void {
              // @ts-expect-error the same of the whole
              this.w = 1
            },
          },
        ],
        done: () => {},
      }),
    }),
  }),
  pairs: asked<[Sum] | [Word]>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          {
            v: 1,
            set(): void {
              this.w = 'x'
            },
            wrong(): void {
              // @ts-expect-error the same by its place
              this.w = 1
            },
          },
        ],
        done: () => {},
      }),
    }),
  }),
  longer: asked<[Sum] | [Sum, Word]>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          {
            v: 1,
            self(): Sum {
              return this
            },
          },
          {
            v: 'x',
            set(): void {
              this.w = 1
            },
          },
        ],
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A `T` that is a table is what a table is asked for
export const ownTable = <T extends { id: string }>(own: T) => ({
  within: asked<{
    of: { k: 'a'; at: { id: string }; note?: string } | { k: 'b'; at: { id: string }; note?: number }
  }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { k: 'b', at: own },
          own(): void {
            this.of.note = 1
          },
          wrong(): void {
            // @ts-expect-error that is what the other kind has
            this.of.note = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// Two tables that both have a method of one name, where one has nothing in a field: a method finds its own table
export const sameMethod = {
  map: asked<{ id: string; by: Map<string, number> | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                by: null,
                go(): void {
                  // @ts-expect-error it has none
                  void this.by.size
                },
              }
            : {
                id: 'b',
                by: new Map<string, number>(),
                go(): Map<string, number> {
                  return this.by
                },
              },
        done: () => {},
      }),
    }),
  }),
  stored: asked<{ id: string; mode: 'p' | 'q'; by: Map<string, number> | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? { id: 'a', mode: 'p', by: null, go() {} }
            : {
                id: 'b',
                mode: 'p',
                by: counts,
                go(): Map<string, number> {
                  return this.by
                },
              },
        done: () => {},
      }),
    }),
  }),
  table: asked<{ id: string; by: { v: number; w?: number } | null; n?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? { id: 'a', by: null, go() {} }
            : {
                id: 'b',
                by: { v: 1 },
                go(): number {
                  return this.by.v
                },
              },
        done: () => {},
      }),
    }),
  }),
  number: asked<{ id: string; by: number | null; n?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                by: null,
                go(): null {
                  return this.by
                },
              }
            : {
                id: 'b',
                by: Number(n),
                go(): number {
                  return this.by
                },
              },
        done: () => {},
      }),
    }),
  }),
  list: asked<{ id: string; by: string[] | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? { id: 'a', by: null, go() {} }
            : {
                id: 'b',
                by: ['x'],
                go(): number {
                  return this.by.length
                },
              },
        done: () => {},
      }),
    }),
  }),
  call: asked<{ id: string; by: ((of: string) => void) | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? { id: 'a', by: null, go() {} }
            : {
                id: 'b',
                by: () => {},
                go(): void {
                  this.by()
                },
              },
        done: () => {},
      }),
    }),
  }),
  // A pair is a pair there
  pair: asked<{ id: string; by: [number, string] | null; n?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                by: [1, 'x'],
                go(): { id: string; by: [number, string] | null } {
                  return this
                },
              }
            : {
                id: 'b',
                by: null,
                go(): string {
                  return this.id
                },
              },
        done: () => {},
      }),
    }),
  }),
  without: asked<{ id: string; by?: { v: number; w?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                go(): void {
                  // @ts-expect-error it is without
                  void this.by.v
                },
              }
            : {
                id: 'b',
                by: { v: 1 },
                go(): { v: number; w?: number } {
                  return this.by
                },
              },
        done: () => {},
      }),
    }),
  }),
  storedWithin: asked<{ x: { id: string; by: { v: number; n?: number } | null } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? { id: 'a', by: null, go() {} }
            : {
                id: 'b',
                by: vast,
                go(): { v: number; n?: number } {
                  return this.by
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  storedPair: asked<{ x: { id: string; by: [number, string?] | null } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? { id: 'a', by: null, go() {} }
            : {
                id: 'b',
                by: longer,
                go(): [number, string?] {
                  return this.by
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  // So where the other has something else there
  others: asked<{ id: string; by: Map<string, number> | { v: number; n?: number }; n?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                by: new Map<string, number>(),
                go(): Map<string, number> {
                  return this.by
                },
              }
            : {
                id: 'b',
                by: { v: 1 },
                go(): number {
                  return this.by.v
                },
              },
        done: () => {},
      }),
    }),
  }),
  otherCall: asked<{ id: string; by: (() => void) | { v: number; n?: number }; n?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                by: () => {},
                go(): () => void {
                  return this.by
                },
              }
            : {
                id: 'b',
                by: { v: 1 },
                go(): string {
                  return this.id
                },
              },
        done: () => {},
      }),
    }),
  }),
  otherNumber: asked<{ id: string; by: number | { v: number; n?: number }; n?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                by: Number(n),
                go(): number {
                  return this.by
                },
              }
            : {
                id: 'b',
                by: { v: 1 },
                go(): string {
                  return this.id
                },
              },
        done: () => {},
      }),
    }),
  }),
  // Where both have the same there, or one has no method, it finds what the ask names as well
  alike: asked<{ id: string; at: { x: number; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                at: point,
                up(): number {
                  return this.at.y ?? 0
                },
              }
            : { id: 'b', at: point },
        done: () => {},
      }),
    }),
  }),
  noMethod: asked<{ id: string; tags?: string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                id: 'a',
                tags: [],
                add(): void {
                  this.tags.push('t')
                },
              }
            : { id: 'b' },
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// The same in a helper, whose own `T` may stand there
export const sameMethodOf = <T>(v: T, at: { v: T; n?: number }, of: { v: number; n?: T }, by: Map<string, T>) => ({
  table: asked<{ x: { id: string; by?: { v: T; n?: number } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? { id: 'a', go() {} }
            : {
                id: 'b',
                by: at,
                go(): T {
                  return this.by.v
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ x: { id: string; by?: { v: number; n?: T } } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? { id: 'a', go() {} }
            : {
                id: 'b',
                by: of,
                go(): number {
                  return this.by.v
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
  map: asked<{ x: { id: string; by?: Map<string, T> } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: either
            ? { id: 'a', go() {} }
            : {
                id: 'b',
                by,
                go(): number {
                  return this.by.size
                },
              },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A table that is asked for beside something else: a method finds what the ask names of the table
export const besideDeclared = {
  date: asked<Row | Date>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          mode: 'p',
          go(): number {
            return this.n ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  dateOrNone: asked<Row | Date | null>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          mode: 'p',
          go(): number {
            return this.mode.length
          },
          wrong(): void {
            // @ts-expect-error no row has one
            this.getTime()
          },
        }),
        done: () => {},
      }),
    }),
  }),
  map: asked<Row | Map<string, number>>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          mode: 'p',
          go(): number {
            return this.n ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  call: asked<Row | (() => void)>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          mode: 'p',
          go(): number {
            return this.n ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  create: asked<{ x: Row | (new () => Date) }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            id: 'a',
            mode: 'p',
            go(): number {
              return this.n ?? 0
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  within: asked<{ x: Row | Date | string[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            id: 'a',
            mode: 'p',
            go(): number {
              return this.n ?? 0
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unlike: asked<{ e?: number; h?: number } | { a: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: 1,
          go(): void {
            this.h = 2
          },
          wrong(): void {
            // @ts-expect-error the other kind has it
            this.a = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  orText: asked<{ e?: number; h?: number } | string>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          e: 1,
          go(): number {
            return this.h ?? 0
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unlikeWithin: asked<{ x: { k: 'a'; e?: number; h?: number } | { a: unknown } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            k: 'a',
            go(): void {
              this.h = 2
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  functions: asked<{ x: { z: number } | Row }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              x: {
                id: 'a',
                mode: 'p',
                go(): number {
                  return this.mode.length
                },
              },
            })
          : ({ n }) => ({ x: { id: String(n), mode: next } }),
        done: () => {},
      }),
    }),
  }),
  // So where the kind comes by a spread, and the table may be missing or nothing
  optional: asked<{ x?: { kind: 'a'; a: string } | { kind: 'b'; a: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            ...made,
            go(): string {
              return this.a
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  orNone: asked<{ x: { kind: 'a'; a: string } | { kind: 'b'; a: number } | null }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            ...made,
            go(): string {
              return this.a
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// So beside a `T` of a helper
export const besideOwn = <T extends string>(v: T) => ({
  whole: asked<T | Row>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          mode: 'p',
          go(): Row {
            return this
          },
        }),
        done: () => {},
      }),
    }),
  }),
  orNone: asked<T | null | Row>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          id: 'a',
          mode: 'p',
          go(): number {
            return this.mode.length
          },
        }),
        done: () => {},
      }),
    }),
  }),
  list: asked<Iterable<T | Row>>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          v,
          {
            id: 'a',
            mode: 'p',
            go(): number {
              return this.mode.length
            },
          },
        ],
        done: () => {},
      }),
    }),
  }),
  names: asked<Record<string, T | Row>>()({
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
  pair: asked<{ xs: [T, Row] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: ({ n }) =>
          n > 1
            ? {
                xs: [
                  v,
                  {
                    id: 'a',
                    mode: 'p',
                    go(): Row {
                      return this
                    },
                  },
                ],
              }
            : { xs: [v, { id: 'b', mode: 'q' }] },
        done: () => {},
      }),
    }),
  }),
  kind: asked<{ x: { kind: T; at?: string } | { kind: 'b'; to: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            kind: v,
            up(): string {
              return this.at ?? ''
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A `T` that is a table
export const besideTable = <T extends { z: number }>(v: T) => ({
  functions: asked<{ x: T | Row }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              x: {
                id: 'a',
                mode: 'p',
                go(): number {
                  return this.mode.length
                },
              },
            })
          : ({ n }) => ({ x: { id: String(n), mode: next } }),
        done: () => {},
      }),
    }),
  }),
  wide: asked<{ n: number; row: T & { wide: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          n: 1,
          row: {
            ...v,
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
  own: asked<{ x: T }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: {
            ...v,
            wide: 1,
            go(): number {
              return this.wide
            },
          },
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// A new row after stored ones, in which a `T` of a helper stands beside something else
export const storedRows = <T>(
  rows: { id: string; v: T | null; done: boolean }[],
  texts: { id: string; v: T | 'k'; done: boolean }[],
  nevs: Nev[],
  nev: never,
) => ({
  orNone: asked<{ xs: { id: string; v: T | null; done: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            ...rows,
            {
              id: 'a',
              v: null,
              done: false,
              go(): void {
                this.done = true
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  orText: asked<{ xs: { id: string; v: T | 'k'; done: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            ...texts,
            {
              id: 'a',
              v: 'k',
              done: false,
              go(): void {
                this.done = true
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  place: asked<{ xs: { id: string; v: T | null; done: boolean }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            rows[0]!,
            {
              id: 'a',
              v: null,
              done: false,
              go(): void {
                this.done = true
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // What can not be there makes it no other kind
  never: asked<{ xs: Nev[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          xs: [
            ...nevs,
            {
              mode: 'p',
              tags: nev,
              go(): void {
                this.mode = 'p'
              },
              wrong(): void {
                // @ts-expect-error no other kind has what is there
                this.mode = 'q'
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
})

// holds: door.load-asks
// What tells the kinds may be a text by its pattern, a function by what it takes, and anything
export const kindsBy = {
  pattern: asked<{ of: { of: 'k'; s?: string } | { of: `a-${string}`; s?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { of: 'a-x' },
          go(): number | undefined {
            return this.of.s
          },
          wrong(): void {
            // @ts-expect-error that is what the other kind has
            this.of.s = 'x'
          },
        }),
        done: () => {},
      }),
    }),
  }),
  digits: asked<{ of: { of: `${number}`; s?: string } | { of: `a-${string}`; s?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { of: '12' },
          go(): string | undefined {
            return this.of.s
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // It may be of both
  text: asked<{ of: { of: string; s?: string } | { of: `a-${string}`; s?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { of: 'a-x' },
          go(): string | number | undefined {
            return this.of.s
          },
        }),
        done: () => {},
      }),
    }),
  }),
  unknown: asked<{ of: { of: unknown; s?: string } | { of: true; s?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { of: anything },
          go(): { of: unknown; s?: string } | { of: true; s?: number } {
            return this.of
          },
        }),
        done: () => {},
      }),
    }),
  }),
  error: asked<{ of: { of: Error; s?: string } | { of: { x?: number }; s?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { of: new Error('') },
          go(): { of: Error; s?: string } | { of: { x?: number }; s?: number } {
            return this.of
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A function tells by what it takes alone: what it gives may hang on the `this` that is being found
  calls: asked<{ on: (n: number) => void; x?: number } | { on: (of: string) => void; y?: number }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          on: (_of: string) => {},
          go(): void {
            this.y = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
  object: asked<{ of: { on: {}; x?: number } | { on: null; y?: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          of: { on: () => {} },
          go(): void {
            this.of.x = 1
          },
        }),
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A list that is given for an `object`
export const listForAny = {
  whole: asked<object>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          {
            id: 'a',
            go(): number {
              return this.id.length
            },
          },
        ],
        done: () => {},
      }),
    }),
  }),
  two: asked<object | null>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          {
            id: 'a',
            go(): number {
              return this.id.length
            },
          },
          { id: 'b', on: true },
        ],
        done: () => {},
      }),
    }),
  }),
  lists: asked<object>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          [
            {
              id: 'a',
              go(): number {
                return this.id.length
              },
            },
          ],
        ],
        done: () => {},
      }),
    }),
  }),
  field: asked<{ x: object }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => ({
          x: [
            {
              id: 'a',
              go(): number {
                return this.id.length
              },
            },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  any: asked<unknown>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: () => [
          {
            id: 'a',
            go(): number {
              return this.id.length
            },
          },
        ],
        done: () => {},
      }),
    }),
  }),
}

// holds: door.load-asks
// A function that the other kind takes is handed what the ask says, in the second of two functions as well
export const otherHandler = {
  within: asked<{ opts: { x: number }; n?: number } | { opts: { text(s: string): void }; s?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({ opts: { x: 1 } })
          : () => ({
              opts: {
                text: (s) => {
                  s.trim()
                },
              },
            }),
        done: () => {},
      }),
    }),
  }),
  method: asked<{ opts: { x?: number } } | { opts: { text(s: string): void } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({
              opts: {
                text(s) {
                  s.trim()
                },
              },
            })
          : () => ({ opts: {} }),
        done: () => {},
      }),
    }),
  }),
  field: asked<{ on: (n: number) => void; n?: number } | { on: string; s?: string }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({ on: 'x' })
          : () => ({
              on: (n) => {
                n.toFixed()
              },
            }),
        done: () => {},
      }),
    }),
  }),
  wrong: asked<{ opts: { x: number } } | { opts: { text(s: string): void } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? () => ({ opts: { x: 1 } })
          : () => ({
              opts: {
                text: (s) => {
                  // @ts-expect-error it is handed a text
                  s.toFixed()
                },
              },
            }),
        done: () => {},
      }),
    }),
  }),
}
