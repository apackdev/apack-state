// What `starts`, `follows` and `loads` are asked from. Each is asked when its state is entered and again when a field
// its `from` names changes. One declared for each key of a field names that field as `each`, is asked again as its
// keys come and go, and is given its key first.
//
// What a view or a read is asked with is what it is asked for, so its `args` is given the fields `from` names and no
// other: a field it read and did not name could change without its being asked again. A state that is started is
// given what it starts with once, so its `args` reads its starter's data, all of it, as it is then, and `from` says
// only what starts it again.
//
// This is written as the contract has it: `each` a function of the data, `from` the fields that ask it again, and
// `args` given the data and the key. `standing` makes one of the other.
import { copyNames, type Declared, noArgs } from '../contract/index.ts'
import type { Read } from './read.ts'

/** A field whose value says which there are: a list of text, or a table by its keys. */
export type KeysField<D> = {
  [K in keyof D & string]: D[K] extends readonly string[] | Readonly<Record<string, unknown>> ? K : never
}[keyof D & string]

/** The fields a `from` names. */
type FieldsOf<From> = From extends readonly (infer Field)[] ? Field & string : never

/** The fields `K` of `D`, as they are read. */
type Named<D, K extends string> = Read<Pick<D, K & keyof D>>

/**
 * Whether it is declared for each key of a field, where `Many` names that field. The compiler puts a `never` in for a
 * `Many` that it has not found yet, and that passes for a text. An `args` that a generic function makes, as
 * `memo((data) => data.path)`, was told then that it is given a key.
 */
type IsEach<Many> = [Many] extends [never] ? false : [Many] extends [string] ? true : false

/**
 * What `args` is given, as the kernel gives it. One for each key is given its key, and after it the fields `from` names
 * where there is a `from`: an empty table for `from: []`, and nothing at all where there is none. One that is not is
 * given the fields `from` names, an empty table where it names none. A `from` of `undefined` is no `from`, a `from`
 * that may be `undefined` may give none, and one typed `any` says nothing of there being fields, so it gives none.
 */
export type ArgsGiven<D, From, Many> =
  IsEach<Many> extends true
    ? [From] extends [undefined]
      ? [key: string]
      : undefined extends From
        ? [key: string, from: Named<D, FieldsOf<From>> | undefined]
        : [key: string, from: Named<D, FieldsOf<From>>]
    : [
        from: 0 extends 1 & From
          ? Named<D, never>
          : undefined extends From
            ? Partial<Named<D, FieldsOf<From>>>
            : Named<D, FieldsOf<From>>,
      ]

/**
 * What a start's `args` is given: its key first where it is one of many, and its starter's data, read once. It does not
 * ask by `IsEach`: an `args` that goes through what gives it back, as `traced((key) => ({ key }))`, is typed while the
 * compiler has not found the `Many` yet, and keeps that type. It would be given the data where it is given a key.
 */
export type StartGiven<D, Many> = [Many] extends [string] ? [key: string, data: Read<D>] : [data: Read<D>]

/**
 * The key a handler of what was declared is given: text for one of many, and `undefined` for one alone. It asks as
 * `StartGiven` does, and for the same reason.
 */
export type KeyOf<Many> = [Many] extends [string] ? string : undefined

/**
 * `from` and `each`. `from` may be left out, or `undefined`, only where its type says it may be: a `from` whose type
 * names fields is there to give them. The two ways it is written are both read to work out its type, and the
 * required one is what keeps the `undefined` of a `from` that may be one: an optional property is read without it.
 * Whether there is one or one for each key is what the entry is, so `each` is a field's name or is not there: one that
 * may be `undefined` is no field's name, and is refused as any other value that is none.
 */
export type Asking<From, Many> = (undefined extends From
  ? {
      /** The fields it is asked from. It is asked again when one of them changes. */
      readonly from?: From
    }
  : {
      /** The fields it is asked from. It is asked again when one of them changes. */
      readonly from: From
    }) &
  ([Many] extends [undefined]
    ? { readonly each?: undefined }
    : {
        /** The field it is declared once for each key of: a list of text, or a table by its keys. */
        readonly each: Exclude<Many, undefined>
      })

/**
 * The fields a `from` may name: those of the state, or those given outright as `K`, and never the field `each` names,
 * which asks it again by itself.
 */
export type Nameable<D, K extends string, Many> = readonly Exclude<[K] extends [never] ? keyof D & string : K, Many>[]

/** What `from` is where it was not written: nothing, or, where the fields were given outright, those fields. */
export type Unwritten<K extends string, Many> = [K] extends [never] ? undefined : readonly Exclude<K, Many>[]

// ---- What its own delivery may not set ----

/** `F` where it is one of `All` and `All` has no other: one name, and not one of several. */
type Alone<F, All = F> = F extends unknown ? ([All] extends [F] ? F : never) : never

/** `F` where it is one field's name, and `never` where it is several, any text, `any` or no name at all. */
type OneField<F> = 0 extends 1 & F ? never : [F] extends [string] ? (string extends F ? never : Alone<F>) : never

/**
 * The fields a list names whatever it holds: each element of a list of fixed length whose type is one field. A list
 * that may be of any length, `undefined` and an element that may be one of several fields name none for certain.
 */
type Listed<T> = T extends readonly unknown[]
  ? number extends T['length']
    ? never
    : { [I in keyof T]: OneField<T[I]> }[number]
  : never

/** Whether one of the lists `From` may be does not name the field `F`. */
type Lacks<From, F> = From extends unknown ? (F extends Listed<From> ? never : true) : never

/** Each field of `Named` that every list `From` may be names. */
type Shared<From, Named> = Named extends string ? ([Lacks<From, Named>] extends [never] ? Named : never) : never

/**
 * The fields `from` names whatever it is: those every list it may be names. A `from` written out is one list, so all
 * its fields; one that may be one list or another names those they share; one that may be `undefined`, any list or
 * `any` names none for certain.
 */
type SurelyFrom<From> = Shared<From, Listed<From>>

/** Keep the required positions on either side of a rest, which may itself be empty. */
type WithoutRest<T, Fixed extends unknown[] = []> = T extends readonly [infer First, ...infer Rest]
  ? WithoutRest<Rest, [...Fixed, First]>
  : T extends readonly [...infer Rest, infer Last]
    ? WithoutRest<Rest, [...Fixed, Last]>
    : Fixed

/** Only changing holds narrow the selector. A wide array still counts, with no guaranteed positions. */
type ChangingLists<T> = T extends readonly [] | undefined
  ? never
  : T extends readonly unknown[]
    ? number extends T['length']
      ? WithoutRest<T>
      : T
    : never

/** An entry-only hold reads the whole state. A changing hold can rely only on fields in every nonempty list. */
export type HoldGiven<D, From> = 0 extends 1 & From
  ? Named<D, never>
  : [From] extends [readonly [] | undefined]
    ? Read<D>
    : Named<D, SurelyFrom<ChangingLists<From>> & string>

/**
 * The fields a declaration is surely asked from, as its types say: what `from` names for certain. A declaration for
 * each key, `Many` naming the field it is declared for, has none here: a change that sets a field it is asked from may
 * drop the key whose delivery it handles too, which the types cannot say, and the graph reads instead. Where the types
 * cannot say a field is one, it is not here either, and the graph says what it reads.
 */
export type Circling<From, Many> = [Many] extends [undefined] ? SurelyFrom<From> & string : never

// ---- What it is made into ----

type Table = Readonly<Record<string, unknown>>

/** The keys a field holds: a list as it is, and a table by its own keys. What is neither is handed on to be refused. */
const keysOf = (held: unknown): unknown =>
  Array.isArray(held) || held === null || typeof held !== 'object' ? held : Object.keys(held)

/** The fields named, and no other. */
const picked = (data: Table, from: readonly string[]): Table =>
  Object.freeze(Object.fromEntries(from.map((field) => [field, data[field]])))

/**
 * The contract's declaration of one written at the door: `each` a field's name made a function of the data that
 * gives its keys, and asked again from that field; `args` given what the door says it is given, the fields `from`
 * names or, for a start, the whole of its starter's data.
 */
export const standing = (entry: Table, reads: 'named' | 'whole'): Declared & Table => {
  const { each, from, args, ...rest } = entry
  const made: Record<string, unknown> = { ...rest }
  // Select arguments and track dependencies from the same snapshot, even when each adds another field.
  const named = copyNames(from, 'from')
  if (typeof each === 'string') {
    made['each'] = (data: Table): unknown => keysOf(data[each])
    // A `from` that is no list is handed on as it is, for the kernel to refuse
    made['from'] = from === undefined || named !== undefined ? [each, ...(named ?? [])] : from
  } else {
    // What is no field's name is handed on as it is, for the kernel to refuse
    if (each !== undefined) made['each'] = each
    if (from !== undefined) made['from'] = named ?? from
  }
  if (typeof args === 'function') {
    const given = args as (...given: unknown[]) => unknown
    made['args'] =
      reads === 'whole'
        ? typeof each !== 'string'
          ? (data: Table): unknown => given(data)
          : (data: Table, key: string): unknown => given(key, data)
        : typeof each !== 'string'
          ? (data: Table): unknown => given(picked(data, named ?? []))
          : named === undefined
            ? (_data: Table, key: string): unknown => given(key)
            : (data: Table, key: string): unknown => given(key, picked(data, named))
  } else if (!noArgs(args)) made['args'] = args
  return made as Declared & Table
}
