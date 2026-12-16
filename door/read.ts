// What data is, as an author sees it. A kernel holds only plain data and freezes every plain object and array it
// holds, through, so the door types what it hands an author as that: nothing plain can be assigned, at any depth,
// and a list a field holds cannot be changed in place. Changes go back through what a handler returns.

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
 */
type Inside<T> = T extends unknown
  ? Left<T> extends true
    ? T
    : T extends readonly unknown[]
      ? { [K in keyof T]: Inside<T[K]> }
      : { readonly [K in keyof T]: Inside<T[K]> }
  : never

/** What a field may be given: its own type, or that read from somewhere it cannot be written. */
export type Givable<D> = { readonly [K in keyof D]: D[K] | Read<D[K]> }

// Only lists made readonly by prepare's view should regain their declared type in work.
// The optional key follows a list through destructuring and spread. A declared readonly
// list (including an explicit prepare return annotation) has no such key.
declare const ORIGINAL: unique symbol
type PreparedField<T> = T extends unknown[] ? Held<T> & { readonly [ORIGINAL]?: T } : Held<T>
export type PrepareArgs<T> = T extends unknown
  ? Left<T> extends true
    ? T
    : T extends unknown[]
      ? Read<T> & { readonly [ORIGINAL]?: T }
      : { readonly [K in keyof T]: PreparedField<T[K]> }
  : never

type WorkFields<T> = { [K in keyof T]: WorkInput<T[K]> }
export type WorkInput<T> = T extends unknown
  ? Left<T> extends true
    ? T
    : T extends readonly unknown[]
      ? typeof ORIGINAL extends keyof T
        ? NonNullable<T[typeof ORIGINAL]>
        : WorkFields<T>
      : WorkFields<T>
  : never
