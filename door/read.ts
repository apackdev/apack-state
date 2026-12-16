// What data is, as an author sees it. A kernel holds only plain data and freezes every plain object and array it
// holds, through, so the door types what it hands an author as that: nothing plain can be assigned, at any depth,
// and a list a field holds cannot be changed in place. Changes go back through what a handler returns.
import type { Exact } from './plain.ts'

/**
 * What has nothing inside it to write. Asked first, so that a string marked as a kind of id, which is a string and an
 * object at once, stays the string it is.
 */
type Whole = string | number | bigint | boolean | symbol | null | undefined

/**
 * Whether `T` is left as it is: `unknown`, and `any`, which `unknown` is assignable to as well, since neither says
 * what is held and so neither is taken to be an object; a primitive (`Whole`); or a type that a table of its fields
 * is not.
 */
type Left<T> = unknown extends T ? true : T extends Whole ? true : [{ [K in keyof T]: T[K] }] extends [T] ? false : true

/**
 * A value as it is read. No field of a plain object or array in it can be assigned, at any depth, and a field that is
 * a list cannot be changed in place. A list further in than a field is typed as it was declared.
 *
 * Each half goes as far as it costs nothing. A read-only object is taken wherever a writable one is expected, so
 * read-only fields at every depth ask nothing of a helper that takes the object. A read-only list is refused where a
 * writable one is expected, which is the one thing the compiler holds a caller to: said of a field's own list it is
 * kept across a call, and said of every list inside a value it would refuse the value wherever its declared type is
 * asked for. What holds at every depth, whatever the types say, is that every plain object and array is frozen.
 */
export type Read<T> = T extends unknown ? (Left<T> extends true ? T : { readonly [K in keyof T]: Held<T[K]> }) : never

/** What a field holds, as it is read: a list that cannot be changed in place, and an object whose fields cannot be assigned. */
type Held<T> = T extends unknown ? (Left<T> extends true ? T : { readonly [K in keyof T]: Inside<T[K]> }) : never

// Direct array syntax lets TypeScript defer the element of a recursive list such as Json[].
// Only ordinary arrays can be rebuilt this way. Mapping preserves tuple positions, brands and extra keys.
type OrdinaryList<T extends readonly unknown[]> = Exact<T, T extends unknown[] ? T[number][] : readonly T[number][]>

// A union of scalars and tuples of that same union has no fields to protect. Check every
// alternative before keeping it intact, since a sibling can carry extra object properties.
type ScalarLists<T, All = T> = T extends Whole
  ? true
  : T extends readonly unknown[]
    ? keyof T extends keyof unknown[] | `${number}`
      ? [T[number]] extends [Whole]
        ? true
        : Exact<Exclude<T[number], Whole>, Exclude<All, Whole>>
      : false
    : false

// Look for the tuple itself among its elements. An open tuple can also fit an
// element typed object or unknown, but still needs its original tuple shape.
type RecursiveTuple<T extends readonly unknown[], Item = T[number]> = Item extends unknown ? Exact<T, Item> : never

type Items<T extends readonly unknown[]> = T extends unknown[] ? Inside<T[number]>[] : readonly Inside<T[number]>[]

// Keep an array base so the tuple remains assignable to its declared type and
// callbacks see the same objects as indexing. Defer positions and metadata until read.
type LazyTuple<T extends readonly unknown[]> = Items<T> & {
  [K in keyof T as K extends 'length' ? K : K extends keyof Items<T> ? never : K]: K extends 'length'
    ? T[K]
    : Inside<T[K]>
}

/**
 * What is further in than a field: an object's fields cannot be assigned, at any depth, and a list is as it was
 * declared. A read-only object is taken wherever a writable one is expected, so saying it costs no caller anything. A
 * read-only list is not, so one further in is left writable in its type, and frozen.
 */
type Inside<T> =
  ScalarLists<T> extends true
    ? T
    : T extends unknown
      ? Left<T> extends true
        ? T
        : T extends readonly unknown[]
          ? OrdinaryList<T> extends true
            ? Items<T>
            : true extends RecursiveTuple<T>
              ? LazyTuple<T>
              : { [K in keyof T]: Inside<T[K]> }
          : { readonly [K in keyof T]: Inside<T[K]> }
      : never

/** A field accepts its declared type, a whole value read elsewhere, or the field as read from data. */
export type Givable<D> = { readonly [K in keyof D]: D[K] | Read<D[K]> | Held<D[K]> }
