/**
 * A type may hold itself in a list, and a method beside such a value reads it. Each type is met here for the first
 * time beside a method: the compiler takes one that it has worked out once already.
 */
import { defineNet } from '../door/index.ts'

type Frozen = { name: string } | readonly Frozen[]
type Larger = { name: string; size: number } | readonly Larger[]
type Sum = { name: string } | [Sum, Sum]
type LargerSum = { name: string; size: number } | [LargerSum, LargerSum]
type Group = { name: string } | [Group, ...Group[]]
type Fixed = { name: string } | readonly [Fixed, ...Fixed[]]
type Rule = { field: string } | ['and', Rule, Rule] | ['not', Rule] | ['any', ...Rule[]]
type Nest = string | Nest[]
declare const held: {
  frozen: Frozen
  larger: Larger
  sum: Sum
  largerSum: LargerSum
  group: Group
  fixed: Fixed
  rule: Rule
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
  asking<{ list: Rule[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.rule, held.rule],
          put(): void {
            this.list = [held.rule]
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
  asking<{ rows: { id: string; of: Rule }[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          rows: [
            {
              id: 'a',
              of: held.rule,
              size: 1,
              up(): number {
                return this.size
              },
            },
            { id: 'b', of: held.rule },
          ],
        }),
        done: () => {},
      }),
    }),
  }),
  // One of a type that has more is taken too
  asking<{ list: Sum[] }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load('files', 'FIND', {
        args: () => ({
          list: [held.largerSum, held.largerSum],
          read(): unknown {
            return this.list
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
          list: [held.larger, held.larger],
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
