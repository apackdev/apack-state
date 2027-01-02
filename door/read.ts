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

/**
 * What is further in than a field: an object's fields cannot be assigned, at any depth, and a list is as it was
 * declared. A read-only object is taken wherever a writable one is expected, so saying it costs no caller anything. A
 * read-only list is not, so one further in is left writable in its type, and frozen.
 *
 * What is in a list is worked out at once, and a type that holds itself in one, as a type for JSON does, has no end. So
 * a list that holds itself is an `InsideList`, which is left until it is asked for what is in it. No other list is: of
 * lists that are left the compiler takes any three in each other for any other three, whatever they hold.
 *
 * It has to be sure of either at once, or a helper could do nothing with a `T[]`. By a field it is: it tries an `any`
 * for the `T`, and an `any[]` ends. The `_` keeps it from doing so where this stands, for every type there is. So a
 * type of a helper's own `T` that holds itself, as `T | Nested<T>[]`, is too deep for the compiler in that helper.
 */
type Inside<T, _ = 0> = T extends unknown
  ? Left<T> extends true
    ? T
    : T extends readonly unknown[]
      ? [_, { ends: Ends<T> }] extends [0, { ends: never }]
        ? InsideList<T>
        : { [K in keyof T]: Inside<T[K]> }
      : { readonly [K in keyof T]: Inside<T[K]> }
  : never

/**
 * A `never` where the list `T` is met again in the lists that are straight in it, or in those in turn, and `true` where
 * it is not. `Next` are the ones to look at. A `T` that holds another list which holds itself never runs out of them,
 * so it is looked for 30 steps in and no further. One that holds a longer list of itself each time is not met either,
 * and is too deep for the compiler.
 */
type Ends<T, Next = ListsIn<T>, Steps extends 0[] = []> = [Next] extends [never]
  ? true
  : MetIn<T, Next> extends true
    ? never
    : Steps['length'] extends 30
      ? true
      : Ends<T, ListsIn<Next>, [...Steps, 0]>
/**
 * Whether `T` is one of `Lists`. It is asked of each by itself: whether it fits any of them the compiler finds out of
 * a large union by looking into every kind for each kind. And it is asked first whether it fits, and by a type that has
 * a name: of a list that grows TypeScript 7 would say much more than that it is too deep otherwise, and TypeScript 6
 * would overflow its stack as it writes the declaration file.
 */
type MetIn<T, Lists> = true extends (Lists extends unknown ? ([T] extends [Lists] ? Exact<T, Lists> : never) : never)
  ? true
  : false
/** The lists straight in `T`, asked of each item by itself, since an `unknown` beside a list takes it in. */
type ListsIn<T> = T extends readonly unknown[] ? { [K in keyof T]: ListOf<T[K]> }[number] : never
/**
 * The lists `Item` may be, but for one with fields of its own and an interface that is one. What is read of those is a
 * table, which is left until it is asked for, and an interface may hold another of itself without end.
 */
type ListOf<Item> = Item extends unknown ? ({ [K in keyof Item]: 0 } extends readonly unknown[] ? Item : never) : never

/**
 * A list that is left until it is asked for what is in it, as the compiler leaves one that is written as a list, or as
 * a tuple with nothing spread in it but a list. So one with a first item and any number after it is written out too.
 */
type InsideList<T> = T extends readonly (infer Item)[]
  ? Exact<T, Item[]> extends true
    ? Inside<Item>[]
    : Exact<T, readonly Item[]> extends true
      ? readonly Inside<Item>[]
      : number extends T['length']
        ? InsideRest<T>
        : InsideTuple<T>
  : never
/**
 * A tuple with a rest. But for one of an item and then the rest it is as it was declared, with all that is in it. So it
 * is taken where its type is and nowhere else, and what is in it is frozen but is not said to be. In a helper with a `T`
 * of its own it is not given back: what is declared to hold the `T` is not what is read of it there. One with items
 * after its rest is asked for first: to `Exact` it is the same as one whose rest may be any of them, and what was read
 * as that would take a tuple that ends in none.
 */
type InsideRest<T extends readonly unknown[]> = T extends readonly [...unknown[], unknown]
  ? T
  : T extends readonly [infer One, ...(infer More)[]]
    ? Exact<T, [One, ...More[]]> extends true
      ? [Inside<One>, ...Inside<More>[]]
      : Exact<T, readonly [One, ...More[]]> extends true
        ? readonly [Inside<One>, ...Inside<More>[]]
        : T
    : T
/** A tuple of up to five items, each written out for the same reason, and any other as a table. */
type InsideTuple<T extends readonly unknown[]> = T extends [unknown]
  ? [Inside<T[0]>]
  : T extends [unknown, unknown]
    ? [Inside<T[0]>, Inside<T[1]>]
    : T extends [unknown, unknown, unknown]
      ? [Inside<T[0]>, Inside<T[1]>, Inside<T[2]>]
      : T extends [unknown, unknown, unknown, unknown]
        ? [Inside<T[0]>, Inside<T[1]>, Inside<T[2]>, Inside<T[3]>]
        : T extends [unknown, unknown, unknown, unknown, unknown]
          ? [Inside<T[0]>, Inside<T[1]>, Inside<T[2]>, Inside<T[3]>, Inside<T[4]>]
          : T extends readonly [unknown]
            ? readonly [Inside<T[0]>]
            : T extends readonly [unknown, unknown]
              ? readonly [Inside<T[0]>, Inside<T[1]>]
              : T extends readonly [unknown, unknown, unknown]
                ? readonly [Inside<T[0]>, Inside<T[1]>, Inside<T[2]>]
                : T extends readonly [unknown, unknown, unknown, unknown]
                  ? readonly [Inside<T[0]>, Inside<T[1]>, Inside<T[2]>, Inside<T[3]>]
                  : T extends readonly [unknown, unknown, unknown, unknown, unknown]
                    ? readonly [Inside<T[0]>, Inside<T[1]>, Inside<T[2]>, Inside<T[3]>, Inside<T[4]>]
                    : InsideTable<T>
/**
 * A tuple of more items, or with items that may be missing: a table of its items beside a list of what they are. That
 * is taken for the tuple it was made of, and that one alone. A copy of it by `...` is a list, and an item past its end
 * is no error but any of them.
 */
type InsideTable<T extends readonly unknown[]> = {
  [K in keyof T as Exclude<K, Exclude<keyof [], 'length'>>]: Inside<T[K]>
} & (T extends unknown[] ? Inside<T[number]>[] : readonly Inside<T[number]>[])

/**
 * What a field was declared to hold, of what is read from it, and anything else as it is. In a helper with a `T` what
 * is read stays open, and the compiler goes by all that it may come to, of which a `{}` is one for a `T & {}`. What it
 * was declared as says more. The `{}` is for what no field was read for, so that this has an answer there too.
 */
export type Declared<R> = { read: R } extends { read: AsRead<infer Field> | {} } ? Field : R
/**
 * `Held` and `Inside` with their tables left out, to find by what a field was declared to hold. By a table the compiler
 * would find the `T` of a `Partial<T>` that no field was read for, and look into a value that holds itself for ever.
 */
type AsRead<T> = T extends unknown ? (Left<T> extends true ? T : never) : never

/** What a field may be given: its own type, or that read from somewhere it cannot be written. */
export type Givable<D> = { readonly [K in keyof D]: D[K] | Read<D[K]> }
