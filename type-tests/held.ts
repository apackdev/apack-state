/**
 * A type may hold itself in a list, and a method beside such a value reads it. Each program that must compile has a type
 * of its own: the compiler takes one that it has worked out once already, whatever the door does.
 */
import { defineNet } from '../door/index.ts'

type Frozen = { name: string } | readonly Frozen[]
type Still = { name: string } | readonly Still[]
type LargerStill = { name: string; size: number } | readonly LargerStill[]
type Sum = { name: string } | [Sum, Sum]
type Total = { name: string } | [Total, Total]
type LargerTotal = { name: string; size: number } | [LargerTotal, LargerTotal]
type Group = { name: string } | [Group, ...Group[]]
type Fixed = { name: string } | readonly [Fixed, ...Fixed[]]
type Rule = { field: string } | ['and', Rule, Rule] | ['not', Rule] | ['any', ...Rule[]]
type Filter = { field: string } | ['and', Filter, Filter] | ['not', Filter] | ['any', ...Filter[]]
type Query = { field: string } | ['and', Query, Query] | ['not', Query] | ['any', ...Query[]]
type Nest = string | Nest[]
declare const held: {
  frozen: Frozen
  largerStill: LargerStill
  sum: Sum
  largerTotal: LargerTotal
  group: Group
  fixed: Fixed
  rule: Rule
  filter: Filter
  query: Query
  nest: Nest
}
const asking = <A>() =>
  defineNet<{ here: { files: { events: never; asks: { FIND: { args: A; answer: number } } } }; views: {} }>().state<{
    data: { n: number }
  }>()

// holds: data.read-only-through
export const heldBesideMethods = [
  asking<{ of: Rule }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          of: held.rule,
          read(): unknown {
            return this.of
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Group[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.group, held.group],
          put(): void {
            this.list = [held.group]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Fixed[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.fixed, held.fixed],
          put(): void {
            this.list = [held.fixed]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Filter[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.filter, held.filter],
          put(): void {
            this.list = [held.filter]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Sum[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.sum, held.sum],
          put(): void {
            this.list = [held.sum]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Frozen[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.frozen, held.frozen],
          put(): void {
            this.list = [held.frozen]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Nest[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.nest, held.nest],
          put(): void {
            this.list = [held.nest]
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ rows: { id: string; of: Query }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          rows: [
            {
              id: 'a',
              of: held.query,
              size: 1,
              up(): number {
                return this.size
              },
            },
            { id: 'b', of: held.query },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // One of a type that has more is taken too
  asking<{ list: Total[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.largerTotal, held.largerTotal],
          read(): unknown {
            return this.list
          },
        }),
        done: () => {},
      }),
    }),
  }),
  asking<{ list: Still[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.largerStill, held.largerStill],
          read(): unknown {
            return this.list
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // A method finds in it what was given, and no more than that
  asking<{ of: Rule }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          of: held.rule,
          read(): string {
            // @ts-expect-error it may be a list
            return this.of.field
          },
        }),
        done: () => {},
      }),
    }),
  }),
]
