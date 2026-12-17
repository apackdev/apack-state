// A field is the one state's that declares it, so a state inside another does not declare a field again, and the
// refusal names it. Each refusal is under the `@ts-expect-error` that fails the build if it compiles. Nothing here
// runs.
import { given } from '../contract/index.ts'
import { state, defineNet } from '../door/index.ts'
import type { Refused, Unshadowed } from '../door/shadow.ts'

type Direct = { data: { error: string | null }; states: { a: { data: { error: string } }; b: {} } }
declare const untyped: any
type Two = {
  data: { error: string | null; note: string }
  states: { a: { data: { error: string; note: string } }; b: {} }
}
type Deep = {
  data: { error: string | null }
  states: { mid: { states: { idle: {}; leaf: { data: { error: string } } } } }
}
type Given = { data: { id: string }; states: { a: { given: { id: string } }; b: {} } }
type Siblings = { data: { n: number }; states: { a: { data: { note: string } }; b: { data: { note: number } } } }

// holds: data.field-one-owner
export const shadowed = [
  state<Direct>()({
    data: { error: null },
    initial: 'b',
    states: {
      // @ts-expect-error a state does not declare a field the state around it declares
      a: { data: { error: '' } },
      b: {},
    },
  }),
  state<Direct>()({
    data: { error: null },
    initial: 'b',
    states: {
      // @ts-expect-error whatever the value written for it is typed
      a: { data: { error: untyped } },
      b: {},
    },
  }),
  state<Two>()({
    data: { error: null, note: '' },
    initial: 'b',
    states: {
      // @ts-expect-error each field it declares again is named
      a: { data: { error: '', note: '' } },
      b: {},
    },
  }),
  state<Deep>()({
    data: { error: null },
    initial: 'mid',
    states: {
      mid: {
        initial: 'idle',
        states: {
          idle: {},
          // @ts-expect-error however far in it is
          leaf: { data: { error: '' } },
        },
      },
    },
  }),
  state<Given>()({
    data: { id: '' },
    initial: 'b',
    states: {
      // @ts-expect-error and whether it starts with a value or is given one
      a: { data: { id: given } },
      b: {},
    },
  }),
  defineNet<{ here: {}; peers: {}; views: {} }>().state<Direct>()({
    data: { error: null },
    initial: 'b',
    states: {
      // @ts-expect-error a definition that says what it can reach is held to the same
      a: { data: { error: '' } },
      b: {},
    },
  }),
  // States beside each other may each declare a field of one name, since only one of them is ever active
  state<Siblings>()({
    data: { n: 0 },
    initial: 'a',
    states: { a: { data: { note: '' } }, b: { data: { note: 0 } } },
  }),
]

// However far in: three states in
type Three = {
  data: { error: string | null }
  initial: 'a'
  states: { a: { initial: 'b'; states: { b: { initial: 'c'; states: { c: { data: { error: string } } } } } } }
}
// A field declared once, whatever it is named, is no field declared around it
type Once = { data: { a: number }; initial: 'x'; states: { x: { data: { error: string } } } }
type OnceIn = {
  data: { a: number }
  initial: 'x'
  states: { x: { initial: 'y'; states: { y: { data: { error: string } } } } }
}
// holds: data.field-one-owner
export const once = [
  state<Once>()({ data: { a: 0 }, initial: 'x', states: { x: { data: { error: '' } } } }),
  state<OnceIn>()({
    data: { a: 0 },
    initial: 'x',
    states: { x: { initial: 'y', states: { y: { data: { error: '' } } } } },
  }),
]

// The refusal names the field, as what the compiler says of it
type Shadowing = { data: { error: string }; initial: 'a'; states: { a: { data: { error: string } } } }
type Why =
  Unshadowed<Shadowing> extends { readonly states: { readonly a: { readonly data: Refused<infer W> } } } ? W : 'none'

// holds: data.field-one-owner
export const deep = [
  state<Three>()({
    data: { error: null },
    initial: 'a',
    states: {
      a: {
        initial: 'b',
        states: {
          b: {
            initial: 'c',
            states: {
              // @ts-expect-error three states in
              c: { data: { error: '' } },
            },
          },
        },
      },
    },
  }),
  (): Why => "the field 'error' is declared by a state around this one",
]
