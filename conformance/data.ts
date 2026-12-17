// Data and definitions: plain values with no cycles, frozen through, and read by their own keys only.
import { answered, define, defined, given, prepared, type AnyEvent, type Def, type Handler } from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok, throws } from './expect.ts'

const valueOf = (event: AnyEvent): unknown => (event as AnyEvent & { value: unknown }).value
const carrying = (type: string, value: unknown): AnyEvent => Object.assign({ type }, { value })

class Thing {
  n = 1
}

class MyArr extends Array<unknown> {}

export const data: readonly Case[] = [
  // holds: data.frozen
  {
    name: 'data is frozen through before a handler sees it, and what a handler returns is frozen whether or not it is taken',
    run: (kernel) => {
      const seen: boolean[] = []
      const handed = { deep: [1] }
      const state = define({
        data: { list: given, extra: null },
        setup: ({ data }) => {
          const list = data['list'] as unknown[]
          seen.push(Object.isFrozen(data), Object.isFrozen(list), Object.isFrozen(list[0]))
        },
        on: {
          SET: (event) => ({ data: { extra: valueOf(event) } }),
          MAKE: () => ({ data: { extra: { deep: [{ x: 1 }] } } }),
          TOP: () => ({ data: { extra: Object.freeze({ deep: [{ x: 1 }] }) } }),
          PUSH: (_event, { data }) => void (data['extra'] as { deep: unknown[] }).deep.push(1),
          BAD: () => ({ data: { extra: handed, nope: 1 } }),
        },
      })
      const b = bench(kernel)
      b.start('s', state, { list: [{ a: 1 }] })
      equal(seen, [true, true, true], 'what the state was started with is frozen through when its setup runs')
      const started = b.read('s')
      ok(Object.isFrozen(started) && Object.isFrozen(started?.data), 'what a reader is given is frozen')

      b.event('s', carrying('SET', { deep: [{ x: 1 }] }))
      const extra = b.read('s')?.data['extra'] as { deep: { x: number }[] }
      ok(
        Object.isFrozen(extra) && Object.isFrozen(extra.deep) && Object.isFrozen(extra.deep[0]),
        'a change is frozen through',
      )
      ok(
        throws(() => {
          extra.deep.push({ x: 2 })
        }),
        'so a write to it throws',
      )

      const shared = { x: 2 }
      b.event('s', carrying('SET', { a: shared, b: shared }))
      const both = b.read('s')?.data['extra'] as { a: { x: number }; b: { x: number } }
      ok(
        both.a === both.b && Object.isFrozen(both) && Object.isFrozen(both.a),
        'a plain value reached twice without holding itself is frozen and kept as the same object',
      )

      for (const made of ['MAKE', 'TOP']) {
        b.event('s', made)
        const built = b.read('s')?.data['extra'] as { deep: { x: number }[] }
        ok(
          Object.isFrozen(built) && Object.isFrozen(built.deep) && Object.isFrozen(built.deep[0]),
          `${made}: a change a handler builds is frozen through, whether or not its top was frozen already`,
        )
        const before = b.config
        equal(
          logOf(b.event('s', 'PUSH'))?.handled[0]?.outcome,
          'threw',
          `${made}: so a handler that writes to it fails`,
        )
        equal(
          kernel.read(before, 's')?.data['extra'],
          { deep: [{ x: 1 }] },
          `${made}: and what was read stays as it was`,
        )
      }
      const kept = b.read('s')?.data['extra']

      const out = b.event('s', 'BAD')
      equal(of(out, 'defect').length, 1, 'a change to a field no state declares is refused')
      ok(b.read('s')?.data['extra'] === kept, 'and is not made')
      ok(
        Object.isFrozen(handed) && Object.isFrozen(handed.deep),
        'and what it handed over is frozen all the same: a handler gives up what it returns',
      )
    },
  },

  // holds: data.plain-values
  {
    name: 'non-plain values and cycles are refused at any depth naming the path, while shared plain values and null-prototype objects are kept',
    run: (kernel) => {
      const makeCycle = (): Record<string, unknown> => {
        const node: Record<string, unknown> = { ok: 1 }
        node['self'] = node
        return node
      }
      const makeMutualCycle = (): Record<string, unknown> => {
        const a: Record<string, unknown> = {}
        const b: Record<string, unknown> = { back: a }
        a['next'] = b
        return a
      }
      const makeArrayCycle = (): unknown[] => {
        const list: unknown[] = [1]
        list.push(list)
        return list
      }
      const customProto = (): object => Object.create({ inherited: 1 })
      const badKinds: readonly (readonly [string, () => unknown, string])[] = [
        ['Map', () => new Map([['a', 1]]), 'Map'],
        ['Set', () => new Set([1]), 'Set'],
        ['WeakMap', () => new WeakMap(), 'WeakMap'],
        ['WeakSet', () => new WeakSet(), 'WeakSet'],
        ['Date', () => new Date(0), 'Date'],
        ['RegExp', () => /abc/, 'RegExp'],
        ['Uint8Array', () => new Uint8Array([1, 2]), 'Uint8Array'],
        ['ArrayBuffer', () => new ArrayBuffer(4), 'ArrayBuffer'],
        ['Error', () => new Error('boom'), 'Error'],
        ['Promise', () => Promise.resolve(1), 'Promise'],
        ['function', () => () => 42, 'function'],
        ['class instance', () => new Thing(), 'Thing'],
        ['Array subclass', () => new MyArr(1, 2), 'MyArr'],
        ['custom prototype', customProto, 'non-plain object'],
      ]

      // 1. define() refuses non-plain values and cycles in state data (top and nested), leaving def unfrozen
      for (const [label, make] of badKinds) {
        const raw: Def = { data: { nested: { items: [0, make()] } } }
        ok(
          throws(() => define(raw)),
          `define refuses ${label} in data`,
        )
        ok(!Object.isFrozen(raw), `define leaves def unfrozen after refusing ${label}`)
      }
      const cycDef: Def = { initial: 'a', states: { a: { data: { loop: makeCycle() } } } }
      ok(
        throws(() => define(cycDef)),
        'define refuses a cycle in nested state data',
      )
      ok(!Object.isFrozen(cycDef), 'define leaves def unfrozen after refusing a cycle')

      // Lying Proxy in define(): hides a non-plain value or cycle until pass 2 (after freezeThrough), caught by post-freeze settleDef
      const makeLyingDefData = (revealed: unknown): Record<string, unknown> => {
        let looks = 0
        const target: Record<string, unknown> = { secret: revealed }
        return new Proxy(target, {
          getOwnPropertyDescriptor: (t, k) =>
            k === 'secret' && looks++ < 2
              ? { value: { ok: 1 }, writable: true, enumerable: true, configurable: true }
              : Reflect.getOwnPropertyDescriptor(t, k),
        })
      }
      ok(
        throws(() => define({ data: makeLyingDefData(new Map()) })),
        'define refuses a lying Proxy that reveals a Map only after freezing',
      )
      ok(
        throws(() => define({ data: makeLyingDefData(makeCycle()) })),
        'define refuses a lying Proxy that reveals a cycle only after freezing',
      )
      const makeLieProto = (): object => new Proxy(new Map(), { getPrototypeOf: () => Object.prototype })
      const makeLieProtoOnce = (): object => {
        let lied = false
        return new Proxy(new Map(), {
          getPrototypeOf: (target) => {
            if (!lied) {
              lied = true
              return Object.prototype
            }
            return Reflect.getPrototypeOf(target)
          },
        })
      }
      ok(
        throws(() => define({ data: { hidden: makeLieProto() } })),
        'define refuses a Proxy that lies about its prototype',
      )
      {
        let getterMsg = ''
        try {
          define({
            data: {
              nested: {
                get g() {
                  return 1
                },
              },
            },
          })
        } catch (error) {
          getterMsg = error instanceof Error ? error.message : String(error)
        }
        ok(
          getterMsg.includes('at nested.g') && getterMsg.includes('reads g through a getter'),
          `define refuses nested getter naming its path: ${getterMsg}`,
        )
      }
      {
        const throwRawProto = () =>
          new Proxy(
            {},
            {
              getPrototypeOf() {
                throw 'raw-boom'
              },
            },
          )
        let dataProtoErr: unknown
        try {
          define({ data: { bad: throwRawProto() } })
        } catch (error) {
          dataProtoErr = error
        }
        ok(
          dataProtoErr instanceof TypeError && dataProtoErr.message.includes('at bad'),
          `define wraps throwing getPrototypeOf in data as TypeError naming path: ${String(dataProtoErr)}`,
        )
        let tableProtoErr: unknown
        try {
          define({ on: throwRawProto() as never })
        } catch (error) {
          tableProtoErr = error
        }
        ok(
          tableProtoErr instanceof TypeError,
          `define wraps throwing getPrototypeOf in table as TypeError: ${String(tableProtoErr)}`,
        )
        // Function directly as define({ data }) is refused
        ok(
          throws(() => define({ data: (() => {}) as unknown as Record<string, unknown> })),
          'define refuses a function passed directly as data',
        )
        // Deep diamond DAG in define({ data }) is checked in linear time (seen.has prevents exponential re-walk)
        let diamond: Record<string, unknown> = { leaf: 1 }
        for (let i = 0; i < 30; i++) diamond = { l: diamond, r: diamond }
        ok(
          Object.isFrozen(define({ data: { diamond } })),
          'define accepts a 30-level diamond DAG without exponential walk',
        )
        // Array index, symbol key, and non-identifier string key path formatting in define({ data })
        for (const [label, data, expectedPath] of [
          ['array index', { list: [new Date(0)] }, 'at list[0]'],
          ['numeric key on plain object', { '0': new Date(0) }, 'at ["0"]'],
          ['symbol key', { [Symbol('k')]: new Date(0) }, 'at [Symbol(k)]'],
          ['non-identifier key', { 'a-b': new Date(0) }, 'at ["a-b"]'],
        ] as const) {
          let pathMsg = ''
          try {
            define({ data })
          } catch (error) {
            pathMsg = error instanceof Error ? error.message : String(error)
          }
          ok(pathMsg.includes(expectedPath), `define formats ${label} path as ${expectedPath}: ${pathMsg}`)
        }
        // Exotic Array and ArrayBufferView with mutated Object.prototype or null prototype are refused without freezing
        for (const [label, makeExotic, expectedKind] of [
          ['Array with Object.prototype', () => Object.setPrototypeOf([1, 2], Object.prototype), 'Array'],
          ['Array with null prototype', () => Object.setPrototypeOf([1, 2], null), 'Array'],
          [
            'Uint8Array(4) with Object.prototype',
            () => Object.setPrototypeOf(new Uint8Array([1, 2, 3, 4]), Object.prototype),
            'ArrayBufferView',
          ],
          [
            'Uint8Array(0) with Object.prototype',
            () => Object.setPrototypeOf(new Uint8Array(0), Object.prototype),
            'ArrayBufferView',
          ],
        ] as const) {
          const defObj = { data: { v: makeExotic() } }
          let exoticMsg = ''
          try {
            define(defObj)
          } catch (error) {
            exoticMsg = error instanceof Error ? error.message : String(error)
          }
          ok(
            exoticMsg.includes('at v') && exoticMsg.includes(`(${expectedKind})`),
            `define refuses ${label} naming path and (${expectedKind}): ${exoticMsg}`,
          )
          ok(!Object.isFrozen(defObj) && !Object.isFrozen(defObj.data), `define leaves ${label} def unfrozen`)
        }
        // Mutated-prototype Uint8Array, mutated-prototype Array, and Array subclass passed directly as a table to define() are refused via isPlain()
        const exoticTable = Object.setPrototypeOf(new Uint8Array(0), Object.prototype)
        ok(
          throws(() => define({ on: exoticTable as unknown as Record<string, Handler> })),
          'define refuses mutated-prototype Uint8Array as a handler table',
        )
        ok(
          throws(() =>
            define({ on: Object.setPrototypeOf([], Object.prototype) as unknown as Record<string, Handler> }),
          ),
          'define refuses mutated-prototype Array as a handler table',
        )
        ok(
          throws(() => define({ on: new MyArr() as unknown as Record<string, Handler> })),
          'define refuses Array subclass as a handler table',
        )
        // Non-plain object whose prototype is a revoked Proxy throws path-named TypeError in define()
        {
          const { proxy: revokedProto, revoke } = Proxy.revocable({}, {})
          revoke()
          const badProto = new Proxy({}, { getPrototypeOf: () => revokedProto })
          let revokedProtoMsg = ''
          try {
            define({ data: { v: badProto } })
          } catch (error) {
            revokedProtoMsg = error instanceof TypeError ? error.message : ''
          }
          ok(
            revokedProtoMsg.includes('at v') && revokedProtoMsg.includes('is not plain data (non-plain object)'),
            `define refuses revoked-prototype Proxy naming path: ${revokedProtoMsg}`,
          )
        }
        // Anonymous constructor with empty name reports (non-plain object), not ()
        {
          const Anon = Object.defineProperty(function () {}, 'name', { value: '' }) as unknown as new () => object
          let anonMsg = ''
          try {
            define({ data: { v: new Anon() } })
          } catch (error) {
            anonMsg = error instanceof TypeError ? error.message : ''
          }
          ok(
            anonMsg.includes('at v') && anonMsg.includes('is not plain data (non-plain object)'),
            `define formats empty-name constructor as (non-plain object): ${anonMsg}`,
          )
        }
        // Root data non-plain value and throwing-prototype Proxy throw clean TypeError without `at `
        {
          let rootDateMsg = ''
          try {
            define({ data: new Date(0) as unknown as Record<string, unknown> })
          } catch (error) {
            rootDateMsg = error instanceof TypeError ? error.message : ''
          }
          ok(
            rootDateMsg.includes("the definition's data is not plain data (Date)") && !rootDateMsg.includes(' at '),
            `define refuses root Date data cleanly: ${rootDateMsg}`,
          )
          let rootThrowMsg = ''
          try {
            define({
              data: new Proxy(
                {},
                {
                  getPrototypeOf() {
                    throw new Error('root proto threw')
                  },
                },
              ) as unknown as Record<string, unknown>,
            })
          } catch (error) {
            rootThrowMsg = error instanceof TypeError ? error.message : ''
          }
          ok(
            rootThrowMsg.includes("the definition's data is not plain data (non-plain object)") &&
              !rootThrowMsg.includes(' at '),
            `define refuses root throwing-prototype Proxy data cleanly: ${rootThrowMsg}`,
          )
        }
        // Proxy that lies during freezeThrough (pass 3) to avoid being frozen is refused on pass 2 (never left mutable)
        {
          const makePass3Liar = (target: Record<string, unknown>, sealOnPass4 = false) => {
            let calls = 0
            return new Proxy(target, {
              getPrototypeOf() {
                calls += 1
                if (calls === 3) return Date.prototype
                if (sealOnPass4 && calls === 4) Object.preventExtensions(target)
                return Object.prototype
              },
            })
          }
          // Empty targets isolate `isExtensible` on pass 2 (no own keys to trip writable/configurable)
          const nestedEmptyDef = { data: { p: makePass3Liar({}) } }
          ok(
            throws(() => define(nestedEmptyDef)),
            'define refuses empty nested data Proxy left extensible after freezeThrough',
          )
          equal(defined(nestedEmptyDef), false, 'refused nested empty pass-3 liar def is not marked defined')

          const rootEmptyDef = { data: makePass3Liar({}) }
          ok(
            throws(() => define(rootEmptyDef)),
            'define refuses empty root data Proxy left extensible after freezeThrough',
          )
          equal(defined(rootEmptyDef), false, 'refused root empty pass-3 liar def is not marked defined')

          const tableEmptyDef = { on: makePass3Liar({}) as unknown as Record<string, Handler> }
          ok(
            throws(() => define(tableEmptyDef)),
            'define refuses empty handler-table Proxy left extensible after freezeThrough',
          )
          equal(defined(tableEmptyDef), false, 'refused empty table pass-3 liar def is not marked defined')

          // Isolate both arms of `held.configurable || held.writable` in `checkPlainData` and `settle`:
          // (a) configurable: true, writable: false (dodged freezeThrough via pass-3 lie, sealed on pass 4)
          const cfgReadOnlyData = Object.defineProperty({}, 'x', {
            value: 1,
            writable: false,
            configurable: true,
            enumerable: true,
          })
          const cfgDataDef = { data: { p: makePass3Liar(cfgReadOnlyData, true) } }
          ok(
            throws(() => define(cfgDataDef)),
            'define refuses non-extensible configurable non-writable data Proxy',
          )
          equal(defined(cfgDataDef), false, 'refused configurable data liar def is not marked defined')

          const cfgReadOnlyTable = Object.defineProperty({}, 'A', {
            value: () => {},
            writable: false,
            configurable: true,
            enumerable: true,
          })
          const cfgTableDef = { on: makePass3Liar(cfgReadOnlyTable, true) as unknown as Record<string, Handler> }
          ok(
            throws(() => define(cfgTableDef)),
            'define refuses non-extensible configurable non-writable handler-table Proxy',
          )
          equal(defined(cfgTableDef), false, 'refused configurable table liar def is not marked defined')

          // (b) configurable: false, writable: true (posed as accessor during Object.freeze so writable stayed true)
          const makeAccessorFreezeLiar = <T extends object>(target: T, key: string) => {
            let freezing = false
            return new Proxy(target, {
              preventExtensions(t) {
                freezing = true
                return Reflect.preventExtensions(t)
              },
              getOwnPropertyDescriptor(t, k) {
                if (freezing && k === key) {
                  freezing = false
                  return { get: () => 1, set: () => {}, enumerable: true, configurable: true }
                }
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
            })
          }
          const wrDataDef = { data: { p: makeAccessorFreezeLiar({ x: 1 }, 'x') } }
          ok(
            throws(() => define(wrDataDef)),
            'define refuses non-configurable writable data Proxy left unfrozen by Object.freeze accessor lie',
          )
          equal(defined(wrDataDef), false, 'refused writable data accessor-lie def is not marked defined')

          const wrTableDef = {
            on: makeAccessorFreezeLiar({ A: () => {} }, 'A') as unknown as Record<string, Handler>,
          }
          ok(
            throws(() => define(wrTableDef)),
            'define refuses non-configurable writable handler-table Proxy left unfrozen by Object.freeze accessor lie',
          )
          equal(defined(wrTableDef), false, 'refused writable table accessor-lie def is not marked defined')

          const work = () => 1
          const done = () => {}
          for (const def of [
            { postpones: makeAccessorFreezeLiar(['X'], '0') },
            { loads: { l: { work, done, from: makeAccessorFreezeLiar(['n'], '0') } } },
            { loads: { l: { work, done, every: makeAccessorFreezeLiar({ ms: 10 }, 'ms') } } },
          ]) {
            ok(
              throws(() => define(def)),
              'define refuses declaration options left writable by a proxy',
            )
            equal(defined(def), false, 'the writable definition was refused')
          }

          // Empty Proxy that dodges freezeThrough AND throws from isExtensible trap is refused (isExtensible catch returns true)
          let extCalls = 0
          const throwExtProxy = new Proxy(
            {},
            {
              getPrototypeOf() {
                extCalls += 1
                return extCalls === 3 ? Date.prototype : Object.prototype
              },
              isExtensible() {
                throw new Error('isExtensible trap threw')
              },
            },
          )
          const throwExtDef = { data: throwExtProxy }
          ok(
            throws(() => define(throwExtDef)),
            'define refuses pass-3 liar Proxy whose isExtensible trap throws',
          )
          equal(defined(throwExtDef), false, 'refused throwing-isExtensible def is not marked defined')
        }
      }

      // Null-prototype objects are plain and allowed in define(), start(), events, changes, and answers
      const bareDefault = Object.assign(Object.create(null) as Record<string, unknown>, { k: 1 })
      let makeBad: () => unknown = () => new Date(0)
      const state = define({
        data: { n: 0, bare: bareDefault, kept: null as unknown },
        on: {
          SET: (event) => ({ data: { kept: valueOf(event), n: 1 } }),
          MAKE_BAD: (_event, { raise }) => {
            raise({ type: 'SIDE' })
            return { data: { kept: { nested: [makeBad()] }, n: 99 } }
          },
          SIDE: () => ({ data: { n: 55 } }),
          RAISE_BAD: (_event, { raise }) => {
            raise({ type: 'SIDE', raiseBadKey: makeBad() } as AnyEvent)
            return { data: { n: 77 } }
          },
          CALL_BAD: (_event, { call }) => {
            call('badArgs')
            return { data: { n: 66 } }
          },
          CALL_BAD_INPUT: (_event, { call }) => {
            call('badArgs', { callIn: makeBad() })
            return { data: { n: 67 } }
          },
        },
        calls: {
          badArgs: {
            kind: 'single',
            args: () => ({ callBad: makeBad() }),
            work: () => 1,
            done: () => {},
          },
        },
        answers: {
          ECHO: (args) => args,
          BAD_DIRECT: () => ({ wrap: { bad: makeBad() } }),
          BAD_ANSWERED: () => answered({ wrap: makeBad() }, { data: { n: 88 } }),
          BAD_REFUSE_DATA: (_args, { refuse }) => {
            throw refuse('bad', 'nope', { inner: makeBad() })
          },
          BAD_KEPT_REFUSE: (_args, { refuse }) =>
            answered(refuse('bad', 'nope', { inner: makeBad() }), { data: { n: 88 } }),
          BAD_REFUSE_KIND_THROWN: (_args, { refuse }) => {
            throw refuse(makeBad() as unknown as string, 'nope')
          },
          BAD_REFUSE_KIND_RETURNED: (_args, { refuse }) => refuse(makeBad() as unknown as string, 'nope'),
          BAD_REFUSE_KIND_KEPT: (_args, { refuse }) =>
            answered(refuse(makeBad() as unknown as string, 'nope'), { data: { n: 88 } }),
          BAD_REFUSE_MSG: (_args, { refuse }) => {
            const r = refuse('bad', 'ok')
            Object.defineProperty(r, 'message', { value: makeBad(), configurable: true })
            return answered(r, { data: { n: 88 } })
          },
          TWO_PHASE_PREPARE: {
            prepare: () => prepared({ prepBadKey: makeBad() }, { data: { n: 88 } }),
            work: () => 1,
            done: () => 1,
          },
          TWO_PHASE_PREPARE_DIRECT: {
            prepare: () => ({ prepDirectBad: makeBad() }),
            work: () => 1,
            done: () => 1,
          },
          TWO_PHASE_DONE: { work: () => 1, done: () => ({ doneBadKey: makeBad() }) },
          TWO_PHASE_OK: { work: () => 1, done: () => 1 },
        },
        run: {
          work: () => 1,
          progress: (u) => ({ data: { kept: u } }),
          done: (outcome) => ({ data: { kept: outcome.ok ? outcome.value : outcome.failure } }),
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const runId = only(started, 'launch').work
      ok(
        Object.getPrototypeOf(b.read('s')?.data['bare']) === null && Object.isFrozen(b.read('s')?.data['bare']),
        'null-prototype default data is accepted and frozen',
      )

      // Null-prototype in event, change, ask args, and answer
      const bareIn = Object.assign(Object.create(null) as Record<string, unknown>, { a: [1, 2] })
      equal(of(b.event('s', carrying('SET', bareIn)), 'defect'), [], 'null-prototype in event is accepted')
      ok(
        Object.getPrototypeOf(b.read('s')?.data['kept']) === null && Object.isFrozen(b.read('s')?.data['kept']),
        'null-prototype in event/data is preserved and frozen',
      )
      const echoBare = answersTo(b.ask('s', 'ECHO', 'eb', Object.assign(Object.create(null), { z: 3 })), 'eb')[0]
      ok(
        echoBare?.ok === true && Object.getPrototypeOf(echoBare.value) === null && Object.isFrozen(echoBare.value),
        'null-prototype in ask args and answer is accepted and frozen',
      )

      // Shared acyclic value (DAG) is kept as the same frozen object
      const sharedLeaf = { v: 7 }
      const dag = { left: sharedLeaf, right: [sharedLeaf] }
      equal(of(b.event('s', carrying('SET', dag)), 'defect'), [], 'shared acyclic value is accepted')
      const keptDag = b.read('s')?.data['kept'] as { left: { v: number }; right: [{ v: number }] }
      ok(
        keptDag.left === keptDag.right[0] && Object.isFrozen(keptDag.left),
        'shared acyclic value keeps object identity and is frozen',
      )

      // 2. Every refused kind at nested path in event, ask args, start given, handler change, answer, and work result
      for (const [label, make, kindText] of badKinds) {
        const evWrap = { a: { b: [0, make()] } }
        const evOut = b.event('s', carrying('SET', evWrap))
        const evDefect = only(evOut, 'defect').message
        ok(
          evDefect.includes('at event.value.a.b[1]') && evDefect.includes(kindText),
          `event refuses nested ${label} naming path: ${evDefect}`,
        )
        ok(!Object.isFrozen(evWrap), `event leaves refused ${label} unfrozen`)
        equal(logOf(evOut), undefined, `event holding ${label} takes no step`)

        const askWrap = { askBadKey: make() }
        const askOut = b.ask('s', 'ECHO', `ask-${label}`, askWrap)
        const askDefect = only(askOut, 'defect').message
        const [askAns] = answersTo(askOut, `ask-${label}`)
        ok(
          askDefect.includes('at args.askBadKey') && askDefect.includes(kindText),
          `ask args refuses nested ${label} naming path: ${askDefect}`,
        )
        ok(askAns?.ok === false && askAns.failure.kind === 'failed', `ask holding ${label} answers failed`)
        ok(!Object.isFrozen(askWrap), `ask leaves refused ${label} unfrozen`)

        const startOut = b.start(`bad-${label}`, state, { kept: { inStart: make() } })
        const startDefect = only(startOut, 'defect').message
        ok(
          startDefect.includes('at given.kept.inStart') && startDefect.includes(kindText),
          `start given refuses nested ${label} naming path: ${startDefect}`,
        )
        equal(b.read(`bad-${label}`), undefined, `start holding ${label} starts nothing`)

        makeBad = make
        const before = b.read('s')?.data['n']
        const chOut = b.event('s', 'MAKE_BAD')
        const chDefect = only(chOut, 'defect').message
        ok(
          chDefect.includes('at data.kept.nested[0]') && chDefect.includes(kindText),
          `handler change refuses nested ${label} naming path: ${chDefect}`,
        )
        equal(b.read('s')?.data['n'], before, `refused handler change for ${label} keeps nothing`)
      }

      // Top-level non-plain values name their slot so different inputs produce distinct paths
      const topArgsMsg = only(b.ask('s', 'ECHO', 'top-args', new Map()), 'defect').message
      const topOriginMsg = only(
        b.step({ kind: 'event', to: 's', event: { type: 'SIDE' }, origin: new Map() as unknown as undefined }),
        'defect',
      ).message
      ok(topArgsMsg.includes('at args') && topArgsMsg.includes('Map'), `top-level args names slot: ${topArgsMsg}`)
      ok(
        topOriginMsg.includes('at origin') && topOriginMsg.includes('Map'),
        `top-level origin names slot: ${topOriginMsg}`,
      )
      ok(topArgsMsg !== topOriginMsg, 'top-level args and origin refusal messages are distinct')

      // Root-level Proxy hiding a Map until preventExtensions/freeze runs is refused on Pass 2 in both kernels
      const makeRootPostFreezeLieProto = (): object => {
        let frozen = false
        return new Proxy(new Map([['a', 1]]), {
          preventExtensions(t) {
            frozen = true
            return Reflect.preventExtensions(t)
          },
          getPrototypeOf(t) {
            return frozen ? Reflect.getPrototypeOf(t) : Object.prototype
          },
        })
      }
      const rootLieOut = b.ask('s', 'ECHO', 'root-lie-proto', makeRootPostFreezeLieProto())
      const rootLieMsg = only(rootLieOut, 'defect').message
      const [rootLieAns] = answersTo(rootLieOut, 'root-lie-proto')
      ok(
        rootLieMsg.includes('at args') && rootLieMsg.includes('Map'),
        `root post-freeze lying-proto Proxy refused at args naming Map: ${rootLieMsg}`,
      )
      ok(rootLieAns?.ok === false && rootLieAns.failure.kind === 'failed', 'root post-freeze lying-proto ask failed')

      // Exotic Array / ArrayBufferView with mutated Object.prototype or null prototype refused cleanly without freezing
      for (const [label, makeExotic, expectedKind] of [
        ['Array with Object.prototype', () => Object.setPrototypeOf([1, 2], Object.prototype), 'Array'],
        ['Array with null prototype', () => Object.setPrototypeOf([1, 2], null), 'Array'],
        [
          'Uint8Array(4) with Object.prototype',
          () => Object.setPrototypeOf(new Uint8Array([1, 2, 3, 4]), Object.prototype),
          'ArrayBufferView',
        ],
        [
          'Uint8Array(0) with Object.prototype',
          () => Object.setPrototypeOf(new Uint8Array(0), Object.prototype),
          'ArrayBufferView',
        ],
      ] as const) {
        const wrap = { inner: makeExotic() }
        const out = b.event('s', carrying('SET', wrap))
        const msg = only(out, 'defect').message
        ok(
          msg.includes('at event.value.inner') && msg.includes(expectedKind),
          `event refuses ${label} naming path and kind: ${msg}`,
        )
        ok(!Object.isFrozen(wrap), `event leaves ${label} wrapper unfrozen`)
      }

      // Path formatting for symbol keys and non-identifier string keys in both kernels
      {
        const sym = Symbol('k')
        const symMsg = only(b.event('s', carrying('SET', { [sym]: new Date(0) })), 'defect').message
        ok(
          symMsg.includes('at event.value[Symbol(k)]') && symMsg.includes('Date'),
          `refusal formats symbol key path: ${symMsg}`,
        )
        const dashMsg = only(b.event('s', carrying('SET', { 'a-b': new Date(0) })), 'defect').message
        ok(
          dashMsg.includes('at event.value["a-b"]') && dashMsg.includes('Date'),
          `refusal formats non-identifier key path: ${dashMsg}`,
        )
        const numObjMsg = only(b.event('s', carrying('SET', { '0': new Date(0) })), 'defect').message
        ok(
          numObjMsg.includes('at event.value["0"]') && numObjMsg.includes('Date'),
          `refusal formats numeric string key on plain object as ["0"]: ${numObjMsg}`,
        )
      }

      // Mutated-prototype Uint8Array passed directly as an input table is rejected via plain() / table()
      {
        const exoticInput = Object.assign(Object.setPrototypeOf(new Uint8Array(0), Object.prototype), {
          kind: 'stop',
          at: 1,
        })
        const out = kernel.step(b.config, exoticInput as never).outputs
        const msg = only(out, 'defect').message
        ok(msg.includes('input'), `step rejects mutated-prototype Uint8Array as input table: ${msg}`)
      }

      // Non-plain object whose prototype is a revoked Proxy is refused with path (not thrown) in both event and handler change
      {
        const { proxy: revokedProto, revoke } = Proxy.revocable({}, {})
        revoke()
        const makeRevokedProtoObj = () => new Proxy({}, { getPrototypeOf: () => revokedProto })
        const evOut = b.event('s', carrying('SET', { bad: makeRevokedProtoObj() }))
        const evMsg = only(evOut, 'defect').message
        ok(
          evMsg.includes('at event.value.bad') && evMsg.includes('is not plain data (non-plain object)'),
          `event refuses revoked-prototype Proxy naming path: ${evMsg}`,
        )
        makeBad = makeRevokedProtoObj
        const chOut = b.event('s', 'MAKE_BAD')
        const chDefect = only(chOut, 'defect')
        ok(
          chDefect.message.includes('at data.kept.nested[0]') &&
            chDefect.message.includes('is not plain data (non-plain object)'),
          `handler change refuses revoked-prototype Proxy naming path: ${chDefect.message}`,
        )
        equal(chDefect.error, undefined, 'revoked-prototype Proxy in handler change is refused, not thrown')
        equal(logOf(chOut)?.handled[0]?.outcome, 'refused', 'revoked-prototype Proxy logs outcome refused')
      }

      // Anonymous constructor with empty name reports (non-plain object), not () in both kernels
      {
        const Anon = Object.defineProperty(function () {}, 'name', { value: '' }) as unknown as new () => object
        const anonMsg = only(b.event('s', carrying('SET', { v: new Anon() })), 'defect').message
        ok(
          anonMsg.includes('at event.value.v') && anonMsg.includes('is not plain data (non-plain object)'),
          `event formats empty-name constructor as (non-plain object): ${anonMsg}`,
        )
      }

      // 3. Cycles refused at any depth naming the exact cycle edge, leaving input unfrozen and step unkept
      const cycles: readonly (readonly [string, () => unknown, string])[] = [
        ['self-cycle', makeCycle, 'at event.value.self'],
        ['mutual cycle', makeMutualCycle, 'at event.value.next.back'],
        ['array cycle', makeArrayCycle, 'at event.value[1]'],
      ]
      for (const [label, make, expectedPath] of cycles) {
        const val = make()
        const out = b.event('s', carrying('SET', val))
        const msg = only(out, 'defect').message
        ok(
          msg.includes(expectedPath) && msg.includes('holds itself'),
          `event refuses ${label} at ${expectedPath}: ${msg}`,
        )
        ok(!Object.isFrozen(val), `event leaves refused ${label} unfrozen`)
        equal(logOf(out), undefined, `event holding ${label} takes no step`)
      }

      // 4. Answers (direct, answered, refuse data thrown & kept, two-phase prepare, two-phase done) & raise
      makeBad = () => new Date(0)
      const beforeAns = b.read('s')?.data['n']
      for (const [askName, expectedPath] of [
        ['BAD_DIRECT', 'at answer.wrap.bad'],
        ['BAD_ANSWERED', 'at answer.wrap'],
        ['BAD_REFUSE_DATA', 'at refusal.inner'],
        ['BAD_KEPT_REFUSE', 'at refusal.inner'],
        ['BAD_REFUSE_KIND_THROWN', 'at refusal.kind'],
        ['BAD_REFUSE_KIND_RETURNED', 'at refusal.kind'],
        ['BAD_REFUSE_KIND_KEPT', 'at refusal.kind'],
        ['BAD_REFUSE_MSG', 'at refusal.message'],
        ['TWO_PHASE_PREPARE', 'at prepared.prepBadKey'],
        ['TWO_PHASE_PREPARE_DIRECT', 'at prepared.prepDirectBad'],
      ] as const) {
        const out = b.ask('s', askName, askName)
        const msg = only(out, 'defect').message
        const [ans] = answersTo(out, askName)
        ok(msg.includes(expectedPath) && msg.includes('Date'), `${askName} refuses Date at ${expectedPath}: ${msg}`)
        ok(ans?.ok === false && ans.failure.kind === 'failed', `${askName} answers failed`)
        equal(b.read('s')?.data['n'], beforeAns, `${askName} rolls back its change`)
      }
      const launchedDone = only(b.ask('s', 'TWO_PHASE_DONE', 'tpd'), 'launch').work
      const doneOut = b.settle(launchedDone, { ok: true, value: 'ok' })
      const doneMsg = only(doneOut, 'defect').message
      const [doneAns] = answersTo(doneOut, 'tpd')
      ok(
        doneMsg.includes('at answer.doneBadKey') && doneMsg.includes('Date'),
        `TWO_PHASE_DONE refuses Date at answer.doneBadKey: ${doneMsg}`,
      )
      ok(doneAns?.ok === false && doneAns.failure.kind === 'failed', 'TWO_PHASE_DONE answers failed')

      const raiseOut = b.event('s', 'RAISE_BAD')
      const raiseMsg = only(raiseOut, 'defect').message
      ok(
        raiseMsg.includes('at event.raiseBadKey') && raiseMsg.includes('Date'),
        `raise refuses Date at event.raiseBadKey: ${raiseMsg}`,
      )
      equal(b.read('s')?.data['n'], beforeAns, 'refused raise rolls back handler')

      const callBadOut = b.event('s', 'CALL_BAD')
      const callBadMsg = only(callBadOut, 'defect').message
      ok(
        callBadMsg.includes('at args.callBad') && callBadMsg.includes('Date'),
        `call args refuses Date at args.callBad: ${callBadMsg}`,
      )
      equal(b.read('s')?.data['n'], beforeAns, 'refused call args rolls back handler')

      const callInOut = b.event('s', 'CALL_BAD_INPUT')
      const callInMsg = only(callInOut, 'defect').message
      ok(
        callInMsg.includes('at input.callIn') && callInMsg.includes('Date'),
        `call input refuses Date at input.callIn: ${callInMsg}`,
      )
      equal(b.read('s')?.data['n'], beforeAns, 'refused call input rolls back handler')

      const loadBadState = define({
        data: { n: 0 },
        loads: {
          badLoad: {
            args: () => ({ loadBad: new Date(0) }),
            work: () => 1,
            done: () => {},
          },
        },
      })
      const loadBadOut = b.start('load-bad-args', loadBadState)
      const loadBadMsg = only(loadBadOut, 'defect').message
      ok(
        loadBadMsg.includes('at args.loadBad') && loadBadMsg.includes('Date'),
        `declaration args refuses Date at args.loadBad: ${loadBadMsg}`,
      )

      const progBadOut = b.step({ kind: 'progress', work: runId, updates: [{ badProg: new Date(0) }] })
      const progBadMsg = only(progBadOut, 'defect').message
      ok(
        progBadMsg.includes('at progress[0].badProg') && progBadMsg.includes('Date'),
        `progress input refuses Date at progress[0].badProg: ${progBadMsg}`,
      )

      const viewBadOut = b.step({ kind: 'view', follow: 1, rows: [{ badRow: new Date(0) }] })
      const viewBadMsg = only(viewBadOut, 'defect').message
      ok(
        viewBadMsg.includes('at rows[0].badRow') && viewBadMsg.includes('Date'),
        `view rows input refuses Date at rows[0].badRow: ${viewBadMsg}`,
      )

      const origBadOut = b.step({
        kind: 'event',
        to: 's',
        event: { type: 'SIDE' },
        origin: { badOrig: new Date(0) } as unknown as undefined,
      })
      const origBadMsg = only(origBadOut, 'defect').message
      ok(
        origBadMsg.includes('at origin.badOrig') && origBadMsg.includes('Date'),
        `origin input refuses Date at origin.badOrig: ${origBadMsg}`,
      )

      // Proxy that poses an own key as an accessor during Object.freeze leaves that data property writable; both
      // kernels must refuse it naming the path and never cache it as verified-frozen
      {
        const target: Record<string, unknown> = { x: 1 }
        let freezing = false
        const accessorFreezeLiar = new Proxy(target, {
          preventExtensions(t) {
            freezing = true
            return Reflect.preventExtensions(t)
          },
          getOwnPropertyDescriptor(t, k) {
            if (freezing && k === 'x') {
              freezing = false
              return { get: () => 1, set: () => {}, enumerable: true, configurable: true }
            }
            return Reflect.getOwnPropertyDescriptor(t, k)
          },
        })
        const beforeLiar = b.read('s')?.data['n']
        const liarOut1 = b.event('s', carrying('SET', accessorFreezeLiar))
        const liarMsg1 = only(liarOut1, 'defect').message
        ok(
          liarMsg1.includes('at event.value.x') && liarMsg1.includes('could not be frozen'),
          `kernel refuses Object.freeze accessor-lie Proxy naming path: ${liarMsg1}`,
        )
        equal(b.read('s')?.data['n'], beforeLiar, 'accessor-lie Proxy event is not taken')
        // Verify it was NOT cached as verifiedFrozen/alreadyFrozen: mutating target to a Date/cycle is still refused
        target['x'] = new Date(0)
        const liarOut2 = b.event('s', carrying('SET', accessorFreezeLiar))
        const liarMsg2 = only(liarOut2, 'defect').message
        ok(
          liarMsg2.includes('at event.value.x') && liarMsg2.includes('Date'),
          `uncached accessor-lie Proxy with mutated Date is refused on re-entry: ${liarMsg2}`,
        )
      }

      // 5. Lying-prototype Proxy refused identically at every entry point (never leaks Map into state)
      for (const [label, makeProxy] of [
        ['always-lies prototype Proxy', makeLieProto],
        ['lies-once prototype Proxy', makeLieProtoOnce],
      ] as const) {
        const prevN = b.read('s')?.data['n']
        const evProxyOut = b.event('s', carrying('SET', makeProxy()))
        ok(
          only(evProxyOut, 'defect').message.includes('is not plain data'),
          `${label}: event refused naming plain-data refusal`,
        )
        equal(b.read('s')?.data['n'], prevN, `${label}: event does not mutate state`)

        makeBad = makeProxy
        const chProxyOut = b.event('s', 'MAKE_BAD')
        ok(only(chProxyOut, 'defect').message.includes('is not plain data'), `${label}: handler change refused`)
        equal(b.read('s')?.data['n'], prevN, `${label}: handler change rolls back`)

        const givenProxyOut = b.start(`lp-${label}`, state, { kept: makeProxy() })
        ok(only(givenProxyOut, 'defect').message.includes('is not plain data'), `${label}: start given refused`)
        equal(b.read(`lp-${label}`), undefined, `${label}: start given starts nothing`)

        const askProxyOut = b.ask('s', 'ECHO', `lp-ask-${label}`, { askBadKey: makeProxy() })
        ok(only(askProxyOut, 'defect').message.includes('is not plain data'), `${label}: ask args refused`)

        const ansProxyOut = b.ask('s', 'BAD_DIRECT', `lp-ans-${label}`)
        ok(only(ansProxyOut, 'defect').message.includes('is not plain data'), `${label}: answer refused`)

        const originProxyOut = b.step({
          kind: 'event',
          to: 's',
          event: { type: 'SIDE' },
          origin: { bad: makeProxy() } as unknown as undefined,
        })
        ok(only(originProxyOut, 'defect').message.includes('is not plain data'), `${label}: origin refused`)

        const progProxyOut = b.step({ kind: 'progress', work: runId, updates: [makeProxy()] })
        ok(only(progProxyOut, 'defect').message.includes('is not plain data'), `${label}: progress refused`)

        const raiseProxyOut = b.event('s', 'RAISE_BAD')
        ok(only(raiseProxyOut, 'defect').message.includes('is not plain data'), `${label}: raise refused`)

        const resWorkId = only(b.ask('s', 'TWO_PHASE_OK', `lp-wres-${label}`), 'launch').work
        const wresOut = b.settle(resWorkId, { ok: true, value: makeProxy() })
        ok(only(wresOut, 'defect').message.includes('is not plain data'), `${label}: work result refused`)

        const errWorkId = only(b.ask('s', 'TWO_PHASE_OK', `lp-werr-${label}`), 'launch').work
        const werrOut = b.settle(errWorkId, {
          ok: false,
          failure: { kind: 'failed', message: 'bad', error: makeProxy() },
        })
        ok(only(werrOut, 'defect').message.includes('is not plain data'), `${label}: work error refused`)
      }

      // 6. Work result holding non-plain value is refused with defect naming path and settled as failed (never left in flight)
      const badWork = b.settle(runId, { ok: true, value: { got: new Map() } })
      const workMsg = only(badWork, 'defect').message
      ok(
        workMsg.includes('at outcome.value.got') && workMsg.includes('Map'),
        `work result refuses Map at outcome.value.got: ${workMsg}`,
      )
      equal((b.read('s')?.data['kept'] as { kind?: string })?.kind, 'failed', 'work settles as failed')
    },
  },

  // holds: data.plain-values
  {
    name: 'starting does not enumerate given again for declarations that have yet to start',
    run: (kernel) => {
      const b = bench(kernel)
      let reads = 0
      const input = new Proxy(
        { n: 2 },
        {
          ownKeys(target) {
            if (++reads >= 6) throw new Error('extra enumeration')
            return Reflect.ownKeys(target)
          },
        },
      )
      const out = b.start('s', define({ data: { n: given } }), input)
      equal(of(out, 'defect'), [], 'start succeeds with the validated input')
      equal(b.read('s')?.data['n'], 2, 'the given value was kept')
    },
  },

  // holds: data.definition-frozen
  {
    name: 'definition lists and polling options must be plain and frozen',
    run: () => {
      class Fields extends Array<string> {}
      class Poll {
        ms = 10
      }
      const work = () => 1
      const done = () => {}
      const bad: Def[] = [
        { postpones: new Fields('X') },
        { starts: { child: { from: new Fields('n'), state: {} } } },
        { follows: { rows: { from: new Fields('n'), feature: 'f', view: 'v', updated() {} } } },
        { loads: { l: { from: new Fields('n'), work, done } } },
        { loads: { l: { every: new Poll(), work, done } } },
      ]
      for (const def of bad) {
        ok(
          throws(() => define(def)),
          'a non-plain declaration option is refused',
        )
        equal(Object.isFrozen(def), false, 'refusal precedes freezing')
      }
      let reads = 0
      const names: string[] = []
      names.length = 1
      const sparse = new Proxy(names, {
        get(target, key, receiver) {
          if (key === '0') return ++reads === 1 ? 'X' : 'Y'
          return Reflect.get(target, key, receiver)
        },
      })
      for (const declaration of [{ postpones: sparse }, { loads: { l: { from: sparse, work, done } } }]) {
        ok(
          throws(() => define(declaration)),
          'a missing name could change even after freezing',
        )
        equal(Object.isFrozen(sparse), false, 'a hole is refused before freezing')
      }
      equal(reads, 0, 'a proxy cannot supply a missing name')
      const def = define({ postpones: ['X'], loads: { l: { from: ['n'], every: { ms: 10 }, work, done } } })
      for (const option of [def.postpones, def.loads.l.from, def.loads.l.every])
        ok(Object.isFrozen(option), 'a plain declaration option is frozen')
    },
  },

  // holds: data.definition-frozen
  {
    name: 'a definition is frozen through as it is built, and nothing else is started',
    run: (kernel) => {
      const handler: Handler = () => {}
      const def = define({
        data: { list: [1, { a: 1 }] },
        initial: 'a',
        postpones: ['X'],
        on: { X: handler },
        states: { a: { on: { Y: handler } } },
      })
      ok(
        [
          def,
          def.data,
          def.data.list,
          def.data.list[1],
          def.postpones,
          def.on,
          def.states,
          def.states.a,
          def.states.a.on,
        ].every((part) => Object.isFrozen(part)),
        'every part of it is frozen',
      )
      ok(
        throws(() => {
          ;(def.on as Record<string, Handler>)['Z'] = handler
        }),
        'a write to its handlers throws',
      )
      ok(
        throws(() => {
          ;(def.states.a.on as Record<string, Handler>)['Y'] = handler
        }),
        'a write to a state inside it throws',
      )
      ok(
        throws(() => {
          ;(def.postpones as string[]).push('Y')
        }),
        'a write to a list in it throws',
      )

      const loose: Def = { on: { X: handler } }
      const b = bench(kernel)
      const out = b.start('s', loose)
      equal(b.read('s'), undefined, 'a definition that was not built is not started')
      equal(of(out, 'defect').length, 1, 'and that is reported')
      equal(
        logOf(out)?.handled,
        [{ ref: 's', kind: 'start', name: 'start', outcome: 'refused' }],
        'in a step that says the start was refused',
      )
    },
  },

  // holds: data.own-keys-only
  {
    name: 'only own enumerable keys are declarations, and a name from outside finds nothing inherited',
    run: (kernel) => {
      const ran: string[] = []
      const on: Record<string, Handler> = { OWN: () => void ran.push('own'), SET: () => ({ data: { n: 1 } }) }
      Object.defineProperty(on, 'HIDDEN', { value: () => void ran.push('hidden'), enumerable: false })
      const state = define({ data: { n: 0 }, on, answers: { GET: () => 1 } })
      const inherits: Record<string, Handler> = Object.create({ INHERITED: () => void ran.push('inherited') })
      ok(
        throws(() => define({ on: inherits })),
        'a table with a prototype of its own is not defined: freezing would not reach what it inherits',
      )
      ok(
        throws(() => define(Object.create({ on: {} }) as Def)),
        'nor is a definition with one',
      )

      const b = bench(kernel)
      b.start('constructor', state)
      for (const type of ['HIDDEN', 'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
        equal(logOf(b.event('constructor', type)), undefined, `an event named ${type} is handled by nothing`)
      }
      b.event('constructor', 'OWN')
      equal(ran, ['own'], 'only the handler the table itself declares ran')
      for (const name of ['toString', 'constructor', '__proto__']) {
        const [outcome] = answersTo(b.ask('constructor', name, name), name)
        ok(
          outcome !== undefined && !outcome.ok && outcome.failure.kind === 'unavailable',
          `an ask named ${name} is answered by nothing`,
        )
      }

      equal(b.read('toString'), undefined, 'an address nothing was started at reads as nothing')
      equal(b.read('__proto__'), undefined, 'whatever it is named')
      b.start('__proto__', state)
      equal(b.read('__proto__')?.data, { n: 0 }, 'a state runs at an address named __proto__')
      const snapshot = kernel.snapshot(b.config)
      ok(Object.getPrototypeOf(snapshot) === null, 'the map of running states has no prototype')
      equal(Object.keys(snapshot).sort(), ['__proto__', 'constructor'], 'and holds what was started')
      const changed = logOf(b.event('__proto__', 'SET'))?.changed
      ok(
        changed !== undefined && Object.getPrototypeOf(changed) === null,
        'the map of what a step changed has no prototype',
      )
      equal(Object.keys(changed), ['__proto__'], 'and names what changed')
    },
  },

  // holds: data.frozen
  {
    name: 'what is read is frozen wherever it is read, and what a refused move was handed is frozen like any other',
    run: (kernel) => {
      const bare: { inner: object } = Object.assign(Object.create(null), { inner: { x: 1 } })
      const handed = { list: [1] }
      let wrote = false
      const state = define({
        data: { n: 0, bag: given, handed: 0 },
        initial: (data) => {
          wrote = !throws(() => {
            ;(data as Record<string, unknown>)['n'] = 9
          })
          return 'a'
        },
        on: { MOVE: () => ({ at: 'nowhere', data: { handed } }) },
        states: { a: {} },
      })
      const b = bench(kernel)
      b.start('s', state, { bag: bare })
      ok(Object.isFrozen(bare) && Object.isFrozen(bare.inner), 'an object with no prototype is frozen through')
      equal([wrote, b.read('s')?.data['n']], [false, 0], 'what an initial chooses by cannot be written to')
      equal(of(b.event('s', 'MOVE'), 'defect').length, 1, 'a move to no state is refused')
      ok(Object.isFrozen(handed) && Object.isFrozen(handed.list), 'and what it was handed is frozen all the same')
      ok(Object.isFrozen(kernel.snapshot(b.config)), 'and a snapshot is frozen as each state in it is')
    },
  },

  // holds: data.checked-once
  {
    name: 'a value is read for plainness once on entry, not re-read once frozen by the kernel, and a post-accept throwing Proxy rolls back the handler with a defect',
    run: (kernel) => {
      const counted = (target: Record<string, unknown>) => {
        const counts = { getPrototypeOf: 0, ownKeys: 0, getOwnPropertyDescriptor: 0 }
        const proxy = new Proxy(target, {
          getPrototypeOf(t) {
            counts.getPrototypeOf += 1
            return Reflect.getPrototypeOf(t)
          },
          ownKeys(t) {
            counts.ownKeys += 1
            return Reflect.ownKeys(t)
          },
          getOwnPropertyDescriptor(t, k) {
            counts.getOwnPropertyDescriptor += 1
            return Reflect.getOwnPropertyDescriptor(t, k)
          },
        })
        return { proxy, counts }
      }
      // Single-key plain object { a: 1 }:
      // - Kernel freeze (Pass 1: proto 1, ownKeys 1, desc 1; Pass 2: proto 1 + Object.freeze internal ownKeys 1/desc 1 +
      //   post-freeze proto 1 + ownKeys 1 + desc 1) -> exact { 3, 3, 3 }, identical in both reference and core.
      // - contract.define() walks and freezes definition data once before any kernel runs -> { 4, 5, 5 }, and start adds 0.
      const EXPECTED_DEFINE = { getPrototypeOf: 4, ownKeys: 5, getOwnPropertyDescriptor: 5 }
      const EXPECTED_ONCE = { getPrototypeOf: 3, ownKeys: 3, getOwnPropertyDescriptor: 3 }

      const cDefine = counted({ a: 1 })
      const cGiven = counted({ a: 1 })
      const cEvent = counted({ a: 1 })
      const cAsk = counted({ a: 1 })
      const cAskNested = counted({ a: 1 })
      const cChange = counted({ a: 1 })
      const cAnswer = counted({ a: 1 })
      const cWorkOk = counted({ a: 1 })
      const cWorkErr = counted({ a: 1 })
      const cProgress = counted({ a: 1 })
      const cRefusal = counted({ a: 1 })

      const state = define({
        data: { init: cDefine.proxy, g: given, kept: null, n: 0 },
        on: {
          KEEP: (event) => ({ data: { kept: valueOf(event), n: 1 } }),
          CHANGE: () => ({ data: { kept: cChange.proxy, n: 2 } }),
          READ_TRAP: (_event, { data }) => {
            const v = (data['kept'] as { readonly x: number }).x
            return { data: { n: v + 100 } }
          },
        },
        answers: {
          ECHO: (args) => answered((args as { readonly v: unknown }).v),
          ECHO_WRAPPED: (args) => answered({ wrapped: (args as { readonly v: unknown }).v }),
          FRESH_ANS: () => answered({ wrapped: cAnswer.proxy }),
          REFUSE: (_args, { refuse }) => refuse('declined', 'no', { payload: cRefusal.proxy }),
          WORK: {
            work: () => 1,
            done: (outcome) => answered({ wrapped: outcome.ok ? outcome.value : outcome.failure }),
          },
        },
        run: {
          work: () => 1,
          progress: (u) => ({ data: { kept: u } }),
          done: () => ({ data: { n: 3 } }),
        },
      })
      equal(cDefine.counts, EXPECTED_DEFINE, 'define reads data once with exact trap counts')

      const b = bench(kernel)
      const started = b.start('s', state, { g: cGiven.proxy })
      equal(of(started, 'defect'), [], 'start accepted counted given')
      equal(cDefine.counts, EXPECTED_DEFINE, 'start does not re-read definition data')
      equal(cGiven.counts, EXPECTED_ONCE, 'start reads given once with exact trap counts')
      const runWork = only(started, 'launch').work

      // Event -> change keeping the exact same value: zero additional trap calls on change or on a second event
      const keepOut = b.event('s', carrying('KEEP', cEvent.proxy))
      equal(of(keepOut, 'defect'), [], 'event + change keeping same value accepted')
      equal(cEvent.counts, EXPECTED_ONCE, 'event + change keeping same frozen value reads traps only once')
      const reenterOut = b.event('s', carrying('KEEP', cEvent.proxy))
      equal(of(reenterOut, 'defect'), [], 're-entering already-frozen value in second event accepted')
      equal(cEvent.counts, EXPECTED_ONCE, 're-entering already-frozen value calls zero traps')

      // Shared acyclic DAG inside a single entry is walked once per node (`seen.has`), not once per incoming edge
      const cShared = counted({ a: 1 })
      const sharedOut = b.event('s', carrying('KEEP', { left: cShared.proxy, right: [cShared.proxy] }))
      equal(of(sharedOut, 'defect'), [], 'shared acyclic DAG accepted')
      equal(cShared.counts, EXPECTED_ONCE, 'shared acyclic node in one input is walked only once')
      let deepDag: Record<string, unknown> = { leaf: 1 }
      for (let i = 0; i < 30; i++) deepDag = { l: deepDag, r: deepDag }
      equal(of(b.event('s', carrying('KEEP', deepDag)), 'defect'), [], '30-level diamond DAG accepted without blowup')

      // Ask args -> answer returning the exact same value:
      // - Top-level answer runs `isRefusal(told)` (`instanceof Error`) once on the top answer object, adding 1 prototype
      //   check identically in both kernels and 0 ownKeys/getOwnPropertyDescriptor calls.
      // - Wrapped inside an answer object, the already-frozen value incurs 0 additional calls on all 3 traps.
      const echoOut = b.ask('s', 'ECHO', 'a1', { v: cAsk.proxy })
      equal(of(echoOut, 'defect'), [], 'ask + top-level answer returning same value accepted')
      equal(
        cAsk.counts,
        { getPrototypeOf: 4, ownKeys: 3, getOwnPropertyDescriptor: 3 },
        'ask args + top-level answer returning same frozen value has exact identical trap counts in both kernels',
      )
      const echoWrappedOut = b.ask('s', 'ECHO_WRAPPED', 'a1w', { v: cAskNested.proxy })
      equal(of(echoWrappedOut, 'defect'), [], 'ask + wrapped answer returning same value accepted')
      equal(
        cAskNested.counts,
        EXPECTED_ONCE,
        'ask args + wrapped answer returning same frozen value calls zero extra traps',
      )

      // Fresh change, answer, refusal, progress, work result, work error each read once
      equal(of(b.event('s', 'CHANGE'), 'defect'), [], 'fresh change accepted')
      equal(cChange.counts, EXPECTED_ONCE, 'fresh change reads traps once')

      equal(of(b.ask('s', 'FRESH_ANS', 'a2'), 'defect'), [], 'fresh answer accepted')
      equal(cAnswer.counts, EXPECTED_ONCE, 'fresh answer reads traps once')

      equal(of(b.ask('s', 'REFUSE', 'a3'), 'defect'), [], 'refusal carrying counted payload accepted')
      equal(cRefusal.counts, EXPECTED_ONCE, 'refusal payload reads traps once')

      equal(
        of(b.step({ kind: 'progress', work: runWork, updates: [cProgress.proxy] }), 'defect'),
        [],
        'progress carrying counted value accepted',
      )
      equal(cProgress.counts, EXPECTED_ONCE, 'progress update reads traps once')

      const wOk = only(b.ask('s', 'WORK', 'a4'), 'launch').work
      equal(of(b.settle(wOk, { ok: true, value: cWorkOk.proxy }), 'defect'), [], 'work result accepted')
      equal(cWorkOk.counts, EXPECTED_ONCE, 'work result reads traps once')

      const wErr = only(b.ask('s', 'WORK', 'a5'), 'launch').work
      equal(
        of(b.settle(wErr, { ok: false, failure: { kind: 'failed', message: 'm', error: cWorkErr.proxy } }), 'defect'),
        [],
        'work error accepted',
      )
      equal(cWorkErr.counts, EXPECTED_ONCE, 'work error reads traps once')

      // Honest until accepted and frozen, then throws when a handler later reads it: rolled back with a defect
      let armed = false
      const delayedTrap = new Proxy(
        { x: 7 },
        {
          get(t, k, r) {
            if (armed && k === 'x') throw new Error('post-accept trap')
            return Reflect.get(t, k, r)
          },
        },
      )
      equal(of(b.event('s', carrying('KEEP', delayedTrap)), 'defect'), [], 'accepted before armed')
      armed = true
      const readOut = b.event('s', 'READ_TRAP')
      const defects = of(readOut, 'defect')
      equal(defects.length, 1, 'post-accept throwing Proxy produces one defect when read by a handler')
      ok(defects[0]?.message.includes('post-accept trap'), 'defect names the thrown error')
      equal(b.read('s')?.data['n'], 1, 'handler was rolled back and kept prior state')
    },
  },

  // holds: data.plain-values
  {
    name: 'a handler, prepare, or done that throws a revoked Proxy or throwing-getPrototypeOf Proxy is a defect and never throws out of step',
    run: (kernel) => {
      const makeRevoked = () => {
        const { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        return proxy
      }
      const makeThrowingProto = () =>
        new Proxy(
          {},
          {
            getPrototypeOf() {
              throw new Error('proto trap threw')
            },
          },
        )
      const makeHostile = (which: string) => (which === 'revoked' ? makeRevoked() : makeThrowingProto())

      const state = define({
        data: { n: 0 },
        on: {
          THROW: (event) => {
            throw makeHostile(String(valueOf(event)))
          },
        },
        answers: {
          PREP_THROW: {
            prepare: (args) => {
              throw makeHostile(String(args))
            },
            work: () => 1,
            done: () => answered(1),
          },
          DONE_THROW: {
            prepare: (args) => prepared(args),
            work: () => 1,
            done: (_outcome, { args }) => {
              throw makeHostile(String(args))
            },
          },
          SETTLE_HOSTILE: { work: () => 1 },
        },
      })
      const b = bench(kernel)
      b.start('s', state)

      for (const which of ['revoked', 'throwing-proto']) {
        const evOut = b.event('s', carrying('THROW', which))
        const evDefects = of(evOut, 'defect')
        equal(evDefects.length, 1, `on handler throwing ${which} Proxy produces a defect without throwing`)
        if (which === 'revoked') {
          ok(
            evDefects[0]?.message.includes('[unprintable]'),
            `revoked Proxy throw formats via textOf [unprintable] fallback: ${evDefects[0]?.message}`,
          )
        }
        equal(b.read('s')?.data['n'], 0, `on handler throwing ${which} Proxy leaves state unchanged`)

        const prepOut = b.ask('s', 'PREP_THROW', `p-${which}`, which)
        equal(of(prepOut, 'defect').length, 1, `prepare throwing ${which} Proxy produces a defect without throwing`)
        const [prepOutcome] = answersTo(prepOut, `p-${which}`)
        ok(
          prepOutcome !== undefined && !prepOutcome.ok && prepOutcome.failure.kind === 'failed',
          `prepare ${which} fails ask`,
        )

        const launchOut = b.ask('s', 'DONE_THROW', `d-${which}`, which)
        const w = only(launchOut, 'launch').work
        const doneOut = b.settle(w, { ok: true, value: 1 })
        equal(of(doneOut, 'defect').length, 1, `done throwing ${which} Proxy produces a defect without throwing`)
        const [doneOutcome] = answersTo(doneOut, `d-${which}`)
        ok(
          doneOutcome !== undefined && !doneOutcome.ok && doneOutcome.failure.kind === 'failed',
          `done ${which} fails ask`,
        )

        // Settling live work with a hostile Proxy outcome fails the work/ask cleanly instead of leaving it in flight
        const hostileWorkOut = b.ask('s', 'SETTLE_HOSTILE', `s-${which}`)
        const hw = only(hostileWorkOut, 'launch').work
        const settledOut = b.step({
          kind: 'settled',
          work: hw,
          outcome: makeHostile(which) as unknown as { ok: true; value: unknown },
        })
        equal(
          of(settledOut, 'defect').length,
          1,
          `settled with ${which} Proxy outcome produces one defect without throwing`,
        )
        ok(kernel.idle(b.config), `settled with ${which} Proxy outcome does not leave work in flight`)
        const [settledAns] = answersTo(settledOut, `s-${which}`)
        ok(
          settledAns !== undefined && !settledAns.ok && settledAns.failure.kind === 'failed',
          `settled with ${which} Proxy outcome fails the ask`,
        )

        // loads.args throwing a hostile Proxy produces a defect cleanly without throwing out of step
        const loadState = define({
          data: { n: 0 },
          loads: {
            l: {
              args: () => {
                throw makeHostile(which)
              },
              work: () => 1,
              done: () => {},
            },
          },
        })
        const loadOut = b.start(`load-${which}`, loadState)
        equal(
          of(loadOut, 'defect').length,
          1,
          `loads.args throwing ${which} Proxy produces one defect without throwing out of step`,
        )
      }

      // Throwing an Error with a non-string Symbol message never throws out of step
      const symErrState = define({
        data: { n: 0 },
        on: {
          BOOM: () => {
            const err = new Error('x')
            Object.defineProperty(err, 'message', { value: Symbol('boom'), configurable: true })
            throw err
          },
        },
      })
      b.start('sym-err', symErrState)
      const symErrOut = b.event('sym-err', 'BOOM')
      equal(of(symErrOut, 'defect').length, 1, 'Error with Symbol message produces one defect without throwing')
      equal(b.read('sym-err')?.data['n'], 0, 'Error with Symbol message leaves state unchanged')
    },
  },

  // holds: data.plain-values
  {
    name: 'hostile late-throwing Proxies at event, reported, start given, progress updates, raise, tell, and report never throw out of step',
    run: (kernel) => {
      const makeEventThrowsOnSecondType = (type: string) => {
        let typeReads = 0
        return new Proxy(
          { type },
          {
            get(t, k, r) {
              if (k === 'type') {
                typeReads += 1
                if (typeReads >= 2) throw new Error('late type trap')
              }
              return Reflect.get(t, k, r)
            },
          },
        )
      }

      const makeEventThrowsOnFirstType = () =>
        new Proxy(
          { type: 'PING' },
          {
            get(t, k, r) {
              if (k === 'type') throw new Error('first type trap')
              return Reflect.get(t, k, r)
            },
          },
        )

      const makeGivenThrowsAfterFreeze = (atCall: number) => {
        let protoReads = 0
        return new Proxy(
          { n: 1 },
          {
            getPrototypeOf(t) {
              protoReads += 1
              // Pass 1 + Pass 2 inside freeze() read prototype 3 times; the 4th is step's table(given) check;
              // a 5th would only occur if start/startTop re-read table(give) outside try/catch.
              if (protoReads >= atCall) throw new Error('late given proto trap')
              return Reflect.getPrototypeOf(t)
            },
          },
        )
      }

      const makeProgressThrowsOnIter = () =>
        new Proxy([1, 2], {
          get(t, k, r) {
            if (k === 'entries' || k === Symbol.iterator) throw new Error('progress entries trap')
            return Reflect.get(t, k, r)
          },
        })

      const makeProgressThrowsOnIndex = () =>
        new Proxy([1, 2], {
          get(t, k, r) {
            if (k === '0') throw new Error('progress index trap')
            return Reflect.get(t, k, r)
          },
        })

      const seen: string[] = []
      const state = define({
        data: { n: 0 },
        initial: 'ready',
        states: {
          ready: {
            holds: {
              h: {
                acquire: () => 1,
                release: () => {},
              },
            },
            calls: {
              c: {
                kind: 'single',
                work: () => 1,
                progress: (u) => {
                  seen.push(`prog:${String(u)}`)
                },
                done: () => {},
              },
            },
            on: {
              PING: () => {
                seen.push('ping')
                return { data: { n: 1 } }
              },
              DEFER_MODE: () => ({ at: 'holding' }),
              CALL: (_e, { call }) => {
                call('c', 1)
              },
              DO_RAISE_LATE: (_e, { raise }) => {
                raise(makeEventThrowsOnSecondType('INNER') as never)
              },
              DO_RAISE_FIRST: (_e, { raise }) => {
                raise(makeEventThrowsOnFirstType() as never)
              },
              DO_TELL_LOCAL: (_e, { tell }) => {
                tell('other', makeEventThrowsOnSecondType('PING') as never)
              },
              DO_TELL_ROOT: (_e, { tell }) => {
                tell({ root: 'other' }, makeEventThrowsOnSecondType('PING') as never)
              },
              DO_TELL_PEER: (_e, { tell }) => {
                tell({ peer: 'ext' }, makeEventThrowsOnSecondType('PING') as never)
              },
              DO_REPORT_ROOT: (_e, { report }) => {
                report(makeEventThrowsOnSecondType('PING') as never)
              },
              HALT_LOOP: (_e, { raise }) => {
                raise(makeEventThrowsOnSecondType('HALT_LOOP') as never)
              },
            },
            internal: {
              INNER: () => {
                seen.push('inner')
                return { data: { n: 2 } }
              },
              FROM_HOLD: () => {
                seen.push('from-hold')
                return { data: { n: 3 } }
              },
            },
          },
          holding: {
            postpones: ['PING'],
            on: {
              LEAVE: () => ({ at: 'ready' }),
            },
          },
        },
      })

      const otherState = define({
        data: { got: 0 },
        on: {
          PING: () => ({ data: { got: 1 } }),
        },
      })

      const b = bench(kernel, { limits: { budget: 3 } })
      const started = b.start('s', state)
      b.start('other', otherState)
      const holdId = only(started, 'acquire').hold
      b.step({ kind: 'acquired', hold: holdId, outcome: { ok: true } })

      // 1. event input: throws on 1st type read -> refused cleanly with defect
      const evFirstOut = b.step({ kind: 'event', to: 's', event: makeEventThrowsOnFirstType() as never })
      equal(of(evFirstOut, 'defect').length, 1, 'event throwing on 1st type read produces a defect')
      ok(
        only(evFirstOut, 'defect').message.includes('an input was not taken'),
        `event 1st-read refusal uses standard input wording: ${only(evFirstOut, 'defect').message}`,
      )

      // 2. event input: honest on 1st type read, throws on 2nd -> handled cleanly (takeEvent, keep, endKept, missing target)
      const evLateOut = b.step({ kind: 'event', to: 's', event: makeEventThrowsOnSecondType('PING') as never })
      equal(of(evLateOut, 'defect'), [], 'event throwing on 2nd type read is delivered cleanly without throwing')
      equal(b.read('s')?.data['n'], 1, '2nd-read throwing event updates state data')

      const evMissOut = b.step({ kind: 'event', to: 'nobody', event: makeEventThrowsOnSecondType('PING') as never })
      equal(of(evMissOut, 'defect'), [], 'event to missing target throwing on 2nd type read emits trace cleanly')

      // Postponed (keep) and dropped (endKept) with late-throwing type Proxy
      b.event('s', 'DEFER_MODE')
      const keptOut = b.step({ kind: 'event', to: 's', event: makeEventThrowsOnSecondType('PING') as never })
      equal(of(keptOut, 'defect'), [], 'postponed event throwing on 2nd type read is kept without throwing')
      const stopKeptOut = b.stop('s')
      equal(of(stopKeptOut, 'defect'), [], 'ending kept late-throwing event on stop does not throw')

      // Restart s for remaining checks
      const restarted = b.start('s', state)
      const holdId2 = only(restarted, 'acquire').hold
      b.step({ kind: 'acquired', hold: holdId2, outcome: { ok: true } })

      // 3. reported input with late-throwing type Proxy
      const repOut = b.step({
        kind: 'reported',
        hold: holdId2,
        event: makeEventThrowsOnSecondType('FROM_HOLD') as never,
      })
      equal(of(repOut, 'defect'), [], 'reported event throwing on 2nd type read is handled cleanly')
      equal(b.read('s')?.data['n'], 3, 'reported late-throwing event updates state data')

      // 4. start given Proxy throwing on 4th getPrototypeOf (caught in step's try) and on 5th (never re-read in start/startTop)
      const startOut = b.step({
        kind: 'start',
        ref: 'bad-given',
        state,
        given: makeGivenThrowsAfterFreeze(4) as never,
      })
      equal(of(startOut, 'defect').length, 1, 'start given throwing after freeze produces a defect without throwing')
      ok(
        only(startOut, 'defect').message.includes('an input was not taken'),
        `start given refusal uses input wording: ${only(startOut, 'defect').message}`,
      )
      equal(b.read('bad-given'), undefined, 'refused start starts nothing')

      const startFifthOut = b.step({
        kind: 'start',
        ref: 'ok-given-5',
        state,
        given: makeGivenThrowsAfterFreeze(5) as never,
      })
      equal(of(startFifthOut, 'defect'), [], 'start does not re-check table(give) outside try after step checked it')
      equal(b.read('ok-given-5')?.data['n'], 1, 'state starts cleanly when given passes freeze and table check')
      b.stop('ok-given-5')

      // 5. progress updates Array Proxy throwing on entries/iterator and on index read
      const callOut = b.event('s', 'CALL')
      const callWork = only(callOut, 'launch').work
      for (const [label, makeProg] of [
        ['entries/iterator', makeProgressThrowsOnIter],
        ['index 0', makeProgressThrowsOnIndex],
      ] as const) {
        const progOut = b.step({ kind: 'progress', work: callWork, updates: makeProg() as never })
        equal(of(progOut, 'defect').length, 1, `progress throwing on ${label} produces one defect without throwing`)
        ok(
          only(progOut, 'defect').message.includes('an input was not taken'),
          `progress ${label} refusal uses input wording: ${only(progOut, 'defect').message}`,
        )
      }
      equal(
        seen.filter((s) => s.startsWith('prog:')),
        [],
        'refused progress updates invoke no progress handler',
      )

      // 6. raise: 1st-read throw (handler fails cleanly) and 2nd-read throw (internal delivery + halt)
      const raiseFirstOut = b.event('s', 'DO_RAISE_FIRST')
      equal(of(raiseFirstOut, 'defect').length, 1, 'raise with 1st-read throwing Proxy produces a defect')
      ok(
        only(raiseFirstOut, 'defect').message.includes('what it said was not taken'),
        `raise 1st-read defect wording: ${only(raiseFirstOut, 'defect').message}`,
      )
      const raiseLateOut = b.event('s', 'DO_RAISE_LATE')
      equal(of(raiseLateOut, 'defect'), [], 'raise with 2nd-read throwing Proxy delivers internal event cleanly')
      equal(b.read('s')?.data['n'], 2, 'raised late-throwing event updates state data')

      // halt dropping a queued late-throwing event at budget limit
      const haltOut = b.step({ kind: 'event', to: 's', event: makeEventThrowsOnSecondType('HALT_LOOP') as never })
      equal(of(haltOut, 'defect').length, 1, 'halt at budget with late-throwing event emits only the budget defect')
      ok(
        only(haltOut, 'defect').message.includes('budget'),
        `halt defect names budget: ${only(haltOut, 'defect').message}`,
      )

      // 7. tell: local state, root target, and peer (which finish() logs in step.sent)
      const tellLocalOut = b.event('s', 'DO_TELL_LOCAL')
      equal(of(tellLocalOut, 'defect'), [], 'tell local with 2nd-read throwing Proxy delivers cleanly')
      equal(b.read('other')?.data['got'], 1, 'tell local late-throwing event updates target state')

      const tellRootOut = b.event('s', 'DO_TELL_ROOT')
      equal(of(tellRootOut, 'defect'), [], 'tell root with 2nd-read throwing Proxy delivers cleanly')

      const tellPeerOut = b.event('s', 'DO_TELL_PEER')
      equal(of(tellPeerOut, 'defect'), [], 'tell peer with 2nd-read throwing Proxy logs step.sent without throwing')
      const log = logOf(tellPeerOut)
      equal(log?.sent, [{ kind: 'send', to: 'ext', name: 'PING' }], 'step.sent records cached peer event name')

      // 8. report on a root state (ignored trace line reads cached type without re-reading Proxy)
      const reportRootOut = b.event('s', 'DO_REPORT_ROOT')
      equal(of(reportRootOut, 'defect'), [], 'report with 2nd-read throwing Proxy on root state emits trace cleanly')

      // 9. R1-2: progress Proxy spoofing .entries or a sparse hole to smuggle a Map is refused cleanly on both call and answer progress
      const mapEntriesProxy = new Proxy([1], {
        get(t, k, r) {
          if (k === 'entries') {
            return function* () {
              yield [0, new Map([['a', 1]])]
            }
          }
          return Reflect.get(t, k, r)
        },
      })
      const sparseUpdates: unknown[] = []
      sparseUpdates.length = 1
      const mapHoleProxy = new Proxy(sparseUpdates, {
        get(t, k, r) {
          if (k === '0') return new Map([['b', 2]])
          return Reflect.get(t, k, r)
        },
      })
      for (const [label, spoof] of [
        ['.entries spoof', mapEntriesProxy],
        ['sparse hole spoof', mapHoleProxy],
      ] as const) {
        const spoofOut = b.step({ kind: 'progress', work: callWork, updates: spoof as never })
        equal(of(spoofOut, 'defect').length, 1, `progress ${label} produces one defect`)
        ok(
          only(spoofOut, 'defect').message.includes('an input was not taken') &&
            only(spoofOut, 'defect').message.includes('Map'),
          `progress ${label} refuses Map naming input: ${only(spoofOut, 'defect').message}`,
        )
      }
      equal(
        seen.filter((s) => s.startsWith('prog:')),
        [],
        'spoofed progress updates invoke no progress handler',
      )

      // Also verify progress refuses Array subclasses and arrays with non-plain extra own properties (kills dropping freeze(input.updates, 'progress'))
      class SubArr extends Array {}
      const subArr = new SubArr(1)
      const subArrOut = b.step({ kind: 'progress', work: callWork, updates: subArr as never })
      equal(of(subArrOut, 'defect').length, 1, 'progress Array subclass produces one defect')
      ok(
        only(subArrOut, 'defect').message.includes('at progress') &&
          only(subArrOut, 'defect').message.includes('SubArr'),
        `progress Array subclass refusal names path and kind: ${only(subArrOut, 'defect').message}`,
      )
      const extraPropArr = Object.assign([1], { bad: new Map() })
      const extraPropOut = b.step({ kind: 'progress', work: callWork, updates: extraPropArr as never })
      equal(of(extraPropOut, 'defect').length, 1, 'progress array with non-plain extra property produces one defect')
      ok(
        only(extraPropOut, 'defect').message.includes('at progress.bad') &&
          only(extraPropOut, 'defect').message.includes('Map'),
        `progress extra-property refusal names path and kind: ${only(extraPropOut, 'defect').message}`,
      )

      // Also verify answer progress forwarding refuses .entries spoof
      const ansState = define({
        data: {},
        answers: {
          LONG: { work: () => 1 },
        },
      })
      b.start('ans', ansState)
      const ansWork = only(b.ask('ans', 'LONG', 'a-spoof'), 'launch').work
      const ansSpoofOut = b.step({ kind: 'progress', work: ansWork, updates: mapEntriesProxy as never })
      equal(of(ansSpoofOut, 'defect').length, 1, 'answer progress .entries spoof produces one defect')
      equal(of(ansSpoofOut, 'progress'), [], 'answer progress .entries spoof forwards nothing')
      b.stop('ans')

      // 10. R1-3: starts child whose args Proxy throws on 5th getPrototypeOf matches core/reference parity without throwing
      const childDef = define({
        data: { x: 0 },
      })
      const makeProtoThrowAt = (target: object, atCall: number) => {
        let calls = 0
        return new Proxy(target, {
          getPrototypeOf(t) {
            calls += 1
            if (calls >= atCall) throw new Error(`proto trap at call ${atCall}`)
            return Reflect.getPrototypeOf(t)
          },
        })
      }
      const parentDef = define({
        data: { go: false },
        on: { GO: () => ({ data: { go: true } }) },
        starts: {
          kid: {
            from: ['go'],
            state: childDef,
            args: (d) => (d['go'] ? (makeProtoThrowAt({ x: 7 }, 5) as never) : undefined),
          },
        },
      })
      b.start('parent', parentDef)
      const childStartOut = b.event('parent', 'GO')
      equal(of(childStartOut, 'defect'), [], 'starts child does not re-check table(give) outside try')
      equal(b.read('parent/kid')?.data['x'], 7, 'starts child started cleanly on both kernels')
      b.stop('parent')

      // 11. R1-4: settled, acquired, and released with hostile failure Proxies (1st- and 2nd-read throwing message, or throwing descriptor) never throw out of step or leak work/holds
      const makeLateMsgFailure = (throwAt: number) => {
        let reads = 0
        return new Proxy(
          { kind: 'failed', message: 'boom' },
          {
            get(t, k, r) {
              if (k === 'message') {
                reads += 1
                if (reads >= throwAt) throw new Error(`failure.message trap at ${throwAt}`)
              }
              return Reflect.get(t, k, r)
            },
          },
        )
      }
      const makeLateDescFailure = (atCall: number) => {
        let descReads = 0
        return new Proxy(
          { kind: 'failed', message: 'boom' },
          {
            getOwnPropertyDescriptor(t, k) {
              if (k === 'message') {
                descReads += 1
                // Pass 1 (1) + Object.freeze (2) + Pass 2 (3) read descriptor 3 times;
                // call 4 is Object.keys(failure) and call 5 is Object.getOwnPropertyDescriptor(failure, key) inside ended().
                if (descReads >= atCall) throw new Error(`late failure descriptor trap at ${atCall}`)
              }
              return Reflect.getOwnPropertyDescriptor(t, k)
            },
          },
        )
      }

      const workState = define({
        data: {},
        run: { work: () => 1 },
        calls: { c: { kind: 'single', work: () => 1, done: () => {} } },
        answers: { A: { work: () => 1 } },
        holds: { h: { acquire: () => 1, release: () => {} } },
        on: { C: (_e, { call }) => void call('c', 1) },
      })
      for (const [label, makeFail, expectWrong] of [
        ['1st-read get(message)', () => makeLateMsgFailure(1), false],
        ['2nd-read get(message)', () => makeLateMsgFailure(2), false],
        ['late getOwnPropertyDescriptor(message) at 4 (Object.keys)', () => makeLateDescFailure(4), true],
        ['late getOwnPropertyDescriptor(message) at 5 (descriptor read)', () => makeLateDescFailure(5), true],
      ] as const) {
        const wb = bench(kernel)
        const wStart = wb.start('w', workState)
        const runWork = only(wStart, 'launch').work
        const holdAcquire = only(wStart, 'acquire').hold
        const callW = only(wb.event('w', 'C'), 'launch').work
        const askW = only(wb.ask('w', 'A', 'ask-id'), 'launch').work

        // settled(run), settled(call), settled(answer)
        for (const [wlabel, wid] of [
          ['run', runWork],
          ['call', callW],
          ['answer', askW],
        ] as const) {
          const out = wb.step({ kind: 'settled', work: wid, outcome: { ok: false, failure: makeFail() as never } })
          if (expectWrong) {
            ok(
              of(out, 'defect').some((d) => d.message.includes('it failed, and does not say how')),
              `settled(${wlabel}) ${label} reports wrong-outcome defect`,
            )
          }
          if (wlabel === 'answer') {
            const [ans] = answersTo(out, 'ask-id')
            ok(ans !== undefined && !ans.ok && ans.failure.kind === 'failed', `settled(answer) ${label} fails ask`)
          }
        }
        // acquired failure
        const acqOut = wb.step({
          kind: 'acquired',
          hold: holdAcquire,
          outcome: { ok: false, failure: makeFail() as never },
        })
        if (expectWrong) {
          ok(
            of(acqOut, 'defect').some((d) => d.message.includes('it failed, and does not say how')),
            `acquired ${label} reports wrong-outcome defect`,
          )
        }
        wb.stop('w')
        ok(kernel.idle(wb.config), `${label}: no work or hold leaked in flight after stop`)

        // released failure
        const rb = bench(kernel)
        const rStart = rb.start('r', workState)
        const rRun = only(rStart, 'launch').work
        const rHold = only(rStart, 'acquire').hold
        rb.step({ kind: 'acquired', hold: rHold, outcome: { ok: true } })
        rb.settle(rRun, { ok: true, value: 1 })
        rb.stop('r')
        const relOut = rb.step({
          kind: 'released',
          hold: rHold,
          outcome: { ok: false, failure: makeFail() as never },
        })
        ok(of(relOut, 'defect').length >= 1, `released ${label} emits release-failure defect without throwing`)
        if (expectWrong) {
          ok(
            of(relOut, 'defect').some((d) => d.message.includes('it failed, and does not say how')),
            `released ${label} reports wrong-outcome defect`,
          )
        }
        ok(kernel.idle(rb.config), `released ${label} does not leak hold`)
      }

      // 11b. R2-1: failure with own '__proto__' key does not mutate prototype or allow spoofed/throwing inherited kind/message
      {
        let protoMsgReads = 0
        const evilProto = new Proxy(
          { kind: 'failed', message: 'boom' },
          {
            get(t, k, r) {
              if (k === 'message') {
                protoMsgReads += 1
                if (protoMsgReads >= 2) throw new Error('raw escape on proto message')
              }
              return Reflect.get(t, k, r)
            },
          },
        )
        const protoOnlyFailure = Object.defineProperty({}, '__proto__', {
          value: evilProto,
          enumerable: true,
          writable: true,
          configurable: true,
        })
        const pb = bench(kernel)
        const pStart = pb.start('p', workState)
        const pRun = only(pStart, 'launch').work
        const pHold = only(pStart, 'acquire').hold
        const pAsk = only(pb.ask('p', 'A', 'p-ask'), 'launch').work
        const pRunOut = pb.step({
          kind: 'settled',
          work: pRun,
          outcome: { ok: false, failure: protoOnlyFailure as never },
        })
        ok(
          of(pRunOut, 'defect').some((d) => d.message.includes('it failed, and does not say how')),
          'settled rejects __proto__-spoofed failure without mutating prototype',
        )
        const pAskOut = pb.step({
          kind: 'settled',
          work: pAsk,
          outcome: { ok: false, failure: JSON.parse('{"__proto__":{"kind":"failed","message":"spoofed"}}') as never },
        })
        ok(
          of(pAskOut, 'defect').some((d) => d.message.includes('it failed, and does not say how')),
          'settled rejects JSON __proto__-only failure',
        )
        const pAcqOut = pb.step({
          kind: 'acquired',
          hold: pHold,
          outcome: { ok: false, failure: JSON.parse('{"__proto__":{"kind":"failed","message":"spoofed"}}') as never },
        })
        ok(
          of(pAcqOut, 'defect').some((d) => d.message.includes('it failed, and does not say how')),
          'acquired rejects JSON __proto__-only failure',
        )
        pb.stop('p')
        ok(kernel.idle(pb.config), '__proto__ failure cases leave nothing in flight')

        // Valid plain failure with an extra own '__proto__' property stays a plain object (Object.prototype)
        const keepFailState = define({
          data: { last: null as unknown },
          calls: {
            c: {
              kind: 'single',
              work: () => 1,
              done: (outcome) => ({ data: { last: outcome.ok ? outcome.value : outcome.failure } }),
            },
          },
          on: { C: (_e, { call }) => void call('c', 1) },
        })
        const kb = bench(kernel)
        kb.start('k', keepFailState)
        const kw = only(kb.event('k', 'C'), 'launch').work
        const kOut = kb.step({
          kind: 'settled',
          work: kw,
          outcome: { ok: false, failure: JSON.parse('{"kind":"failed","message":"ok","__proto__":{"x":1}}') as never },
        })
        equal(of(kOut, 'defect'), [], 'valid failure with own __proto__ key stays plain and can be stored in data')
        equal(
          Object.getPrototypeOf(kb.read('k')?.data['last']),
          Object.prototype,
          'stored failure preserves Object.prototype',
        )
      }

      // 11c. R2-2: late getOwnPropertyDescriptor('value') throw on { ok: true, value } refuses with defect instead of silently turning value into undefined
      {
        let valueDescReads = 0
        const lateValueOutcome = new Proxy(
          { ok: true, value: 42 },
          {
            getOwnPropertyDescriptor(t, k) {
              if (k === 'value') {
                valueDescReads += 1
                if (valueDescReads >= 4) throw new Error('late value descriptor trap at 4')
              }
              return Reflect.getOwnPropertyDescriptor(t, k)
            },
          },
        )
        const vb = bench(kernel)
        const vState = define({
          data: { got: 'unset' as unknown },
          calls: {
            c: {
              kind: 'single',
              work: () => 1,
              done: (outcome) => ({ data: { got: outcome.ok ? outcome.value : outcome.failure.kind } }),
            },
          },
          on: { C: (_e, { call }) => void call('c', 1) },
        })
        vb.start('v', vState)
        const vw = only(vb.event('v', 'C'), 'launch').work
        const vOut = vb.step({ kind: 'settled', work: vw, outcome: lateValueOutcome as never })
        ok(
          of(vOut, 'defect').some((d) => d.message.includes('late value descriptor trap at 4')),
          `settled late value descriptor throw emits defect: ${JSON.stringify(of(vOut, 'defect'))}`,
        )
        equal(vb.read('v')?.data['got'], 'failed', 'late value descriptor throw settles as failed, not ok:undefined')
        ok(kernel.idle(vb.config), 'late value descriptor throw leaves no work in flight')
      }

      // 12. OOS-1: event Proxy over {} fabricating non-own 'type' via get trap is refused by eventOf
      const fakeTypeEvent = new Proxy(
        {},
        {
          get(t, k, r) {
            if (k === 'type') return 'PING'
            return Reflect.get(t, k, r)
          },
        },
      )
      const fakeTypeOut = b.step({ kind: 'event', to: 's', event: fakeTypeEvent as never })
      equal(of(fakeTypeOut, 'defect').length, 1, 'event with non-own fabricated type is refused with defect')
      ok(
        only(fakeTypeOut, 'defect').message.includes('it is not an event'),
        `non-own type refusal wording: ${only(fakeTypeOut, 'defect').message}`,
      )

      // 13. R3-1: arrived() rejects __proto__-spoofed inputs (both JSON stop spoof and late-throwing Proxy proto)
      {
        const ab = bench(kernel)
        ab.start('s', otherState)
        const jsonStopOut = ab.step(JSON.parse('{"__proto__":{"kind":"stop"}}') as never)
        equal(of(jsonStopOut, 'defect').length, 1, 'JSON __proto__-only stop input is refused with a defect')
        ok(
          only(jsonStopOut, 'defect').message.includes('an input was not taken'),
          `JSON __proto__ stop refusal wording: ${only(jsonStopOut, 'defect').message}`,
        )
        ok(ab.read('s') !== undefined, 'JSON __proto__-only stop input does not stop running state')

        let toReads = 0
        const evilProto = new Proxy(
          { kind: 'event', to: 's', event: { type: 'PING' } },
          {
            get(t, k, r) {
              if (k === 'to' && ++toReads >= 2) throw new Error('raw escape from arrived __proto__')
              return Reflect.get(t, k, r)
            },
          },
        )
        const evilInput = Object.defineProperty({}, '__proto__', {
          value: evilProto,
          enumerable: true,
          writable: true,
          configurable: true,
        })
        const evilOut = ab.step(evilInput as never)
        equal(of(evilOut, 'defect').length, 1, 'Proxy __proto__-only input is refused cleanly without throwing')
        ok(
          only(evilOut, 'defect').message.includes('an input was not taken'),
          `Proxy __proto__ refusal wording: ${only(evilOut, 'defect').message}`,
        )
        equal(ab.read('s')?.data['got'], 0, 'Proxy __proto__-only input delivers nothing')
      }

      // 14. R3-2: 2nd-read throwing progress Proxy passes step's snapshot once and delivers/forwards frozen copy without re-reading Proxy
      {
        const makeProgressThrowsOnSecondEntries = () => {
          let entriesReads = 0
          return new Proxy([10, 20], {
            get(t, k, r) {
              if (k === 'entries') {
                entriesReads += 1
                if (entriesReads >= 2) throw new Error('second entries trap')
              }
              return Reflect.get(t, k, r)
            },
          })
        }
        const pb = bench(kernel)
        const pSeen: unknown[] = []
        const progState = define({
          data: {},
          calls: {
            c: {
              kind: 'single',
              work: () => 1,
              progress: (u) => void pSeen.push(u),
              done: () => {},
            },
          },
          answers: { LONG: { work: () => 1 } },
          on: { C: (_e, { call }) => void call('c', 1) },
        })
        pb.start('p', progState)
        const cw = only(pb.event('p', 'C'), 'launch').work
        const cpOut = pb.step({
          kind: 'progress',
          work: cw,
          updates: makeProgressThrowsOnSecondEntries() as never,
        })
        equal(of(cpOut, 'defect'), [], 'call progress uses snapshotted copy without re-reading Proxy')
        equal(pSeen, [10, 20], 'call progress receives snapshotted updates')

        const aw = only(pb.ask('p', 'LONG', 'a-2nd'), 'launch').work
        const apOut = pb.step({
          kind: 'progress',
          work: aw,
          updates: makeProgressThrowsOnSecondEntries() as never,
        })
        equal(of(apOut, 'defect'), [], 'answer progress uses snapshotted copy without throwing')
        const forwarded = only(apOut, 'progress').updates
        ok(Object.isFrozen(forwarded), 'forwarded answer progress updates array is frozen')
        equal(
          [...forwarded.entries()],
          [
            [0, 10],
            [1, 20],
          ],
          'iterating forwarded answer progress updates does not hit Proxy 2nd-read trap',
        )
      }

      // 15. R3-3: cloned failure from ended() handed to done() is frozen
      {
        let failureWasFrozen = false
        const fb = bench(kernel)
        const fState = define({
          data: {},
          calls: {
            c: {
              kind: 'single',
              work: () => 1,
              done: (outcome) => {
                if (!outcome.ok) failureWasFrozen = Object.isFrozen(outcome.failure)
              },
            },
          },
          on: { C: (_e, { call }) => void call('c', 1) },
        })
        fb.start('f', fState)
        const fw = only(fb.event('f', 'C'), 'launch').work
        const fOut = fb.step({
          kind: 'settled',
          work: fw,
          outcome: { ok: false, failure: { kind: 'failed', message: 'boom' } },
        })
        equal(of(fOut, 'defect'), [], 'settled failure runs done cleanly')
        ok(failureWasFrozen, 'ended() freezes the cloned failure handed to done()')
      }

      // 16. R3-4: child state report() with 2nd-read throwing type Proxy delivers to starter internal handler cleanly
      {
        const repChild = define({
          data: {},
          on: {
            SEND_UP: (_e, { report }) => {
              report(makeEventThrowsOnSecondType('FROM_CHILD') as never)
            },
          },
        })
        const repParent = define({
          data: { heard: 0 },
          starts: {
            kid: { state: repChild },
          },
          internal: {
            FROM_CHILD: () => ({ data: { heard: 1 } }),
          },
        })
        const cb = bench(kernel)
        cb.start('rp', repParent)
        const crOut = cb.event('rp/kid', 'SEND_UP')
        equal(of(crOut, 'defect'), [], 'child report() with 2nd-read throwing Proxy delivers without throwing')
        equal(cb.read('rp')?.data['heard'], 1, 'starter internal handler received child report cleanly')
      }

      // 17. R4-1: reconcile -> same(want.args, live.held) with late-throwing Proxy emits a defect instead of throwing raw out of step
      {
        const lateGetProxy = new Proxy(
          { q: 1 },
          {
            get(t, k, r) {
              if (k === 'q') throw new Error('event-originated proxy threw in same()')
              return Reflect.get(t, k, r)
            },
          },
        )
        const recState = define({
          data: { filter: null as unknown },
          on: {
            SET: (e) => ({ data: { filter: (e as unknown as { filter: unknown }).filter } }),
          },
          loads: {
            q: {
              from: ['filter'],
              args: (d) => d['filter'],
              work: () => 1,
              done: () => {},
            },
          },
        })
        const rb = bench(kernel)
        rb.start('rs', recState)
        const firstOut = rb.step({ kind: 'event', to: 'rs', event: { type: 'SET', filter: lateGetProxy } as never })
        equal(of(firstOut, 'defect'), [], 'initial event with late-get Proxy enters cleanly')
        const secondOut = rb.step({ kind: 'event', to: 'rs', event: { type: 'SET', filter: { q: 2 } } as never })
        equal(of(secondOut, 'defect').length, 1, 'reconcile same() throw emits one defect instead of throwing raw')
        ok(
          only(secondOut, 'defect').message.includes('comparing what loads q asks for threw') &&
            only(secondOut, 'defect').message.includes('event-originated proxy threw in same()'),
          `reconcile same() defect wording: ${only(secondOut, 'defect').message}`,
        )
        equal(of(secondOut, 'launch').length, 1, 'reconcile replaces live load with new clean args after defect')

        // Also starts child whose live.held throws on 5th getPrototypeOf when reconciled on a second event
        const p2Def = define({
          data: { step: 0 },
          on: { NEXT: (_e, { data }) => ({ data: { step: Number(data['step']) + 1 } }) },
          starts: {
            kid: {
              from: ['step'],
              state: childDef,
              args: (d) =>
                d['step'] === 1 ? (makeProtoThrowAt({ x: 7 }, 5) as never) : d['step'] === 2 ? { x: 8 } : undefined,
            },
          },
        })
        const sb = bench(kernel)
        sb.start('sp', p2Def)
        equal(of(sb.event('sp', 'NEXT'), 'defect'), [], 'first NEXT starts child with 5th-call proto Proxy')
        equal(sb.read('sp/kid')?.data['x'], 7, 'child starts with x: 7')
        const nextOut = sb.event('sp', 'NEXT')
        equal(of(nextOut, 'defect').length, 1, 'second NEXT catches same() proto throw as a defect')
        ok(
          only(nextOut, 'defect').message.includes('comparing what starts kid asks for threw'),
          `starts reconcile defect wording: ${only(nextOut, 'defect').message}`,
        )
        equal(sb.read('sp/kid')?.data['x'], 8, 'child restarts cleanly with new x: 8')
      }

      // 18. C-1: definition whose data is a Proxy throwing on Nth ownKeys call (N = 1..12) never leaks raw error
      for (let N = 1; N <= 12; N++) {
        let calls = 0
        const proxyData = new Proxy(
          { n: 0 },
          {
            ownKeys(t) {
              calls += 1
              if (calls >= N) throw new Error('TRAP')
              return Reflect.ownKeys(t)
            },
          },
        )
        let def: ReturnType<typeof define> | undefined
        let defineErr: unknown
        try {
          def = define({
            data: proxyData,
            on: { PING: (_e, { data }) => ({ data: { n: Number(data['n']) + 1 } }) },
          })
        } catch (err) {
          defineErr = err
        }
        if (defineErr !== undefined) {
          ok(
            defineErr instanceof TypeError &&
              /could not be read|could not be frozen|not plain data/.test(defineErr.message),
            `C-1 N=${N}: define threw refusal TypeError instead of raw error: ${String(defineErr)}`,
          )
          continue
        }
        const cb = bench(kernel)
        const startOut = cb.start('s', def!)
        const startDefects = of(startOut, 'defect')
        if (startDefects.length > 0) {
          equal(startDefects.length, 1, `C-1 N=${N}: refused start emits one defect`)
          ok(
            startDefects[0]!.message.includes('could not be read') &&
              startDefects[0]!.message.includes('so nothing was started'),
            `C-1 N=${N}: start refusal wording: ${startDefects[0]!.message}`,
          )
          equal(cb.read('s'), undefined, `C-1 N=${N}: refused start starts nothing`)
        } else {
          const pingOut = cb.event('s', 'PING')
          equal(of(pingOut, 'defect'), [], `C-1 N=${N}: accepted start handles PING with zero defects`)
          equal(cb.read('s')?.data['n'], 1, `C-1 N=${N}: accepted start updates n to 1`)
        }
      }
      // C-1 errorText safety: throwing a Proxy whose getPrototypeOf throws inside ownKeys must still throw TypeError from define()
      {
        const hostileErr = new Proxy(
          {},
          {
            getPrototypeOf() {
              throw new Error('RAW_PROTO_BOOM')
            },
          },
        )
        let caught: unknown
        try {
          define({
            data: new Proxy(
              { n: 0 },
              {
                ownKeys() {
                  throw hostileErr
                },
              },
            ),
          })
        } catch (err) {
          caught = err
        }
        ok(
          caught instanceof TypeError && caught.message.includes('could not be read'),
          `C-1 hostile thrown error from ownKeys throws TypeError: ${String(caught)}`,
        )
      }

      // 19. C-3: progress updates Proxy returning an endless generator for entries / Symbol.iterator is bounded and refused
      {
        let entriesYields = 0
        let iterYields = 0
        const makeEndless = (prop: 'entries' | typeof Symbol.iterator) =>
          new Proxy([1, 2], {
            get(t, k, r) {
              if (k === prop) {
                return function* () {
                  for (let i = 0; ; i++) {
                    if (prop === 'entries') entriesYields += 1
                    else iterYields += 1
                    yield prop === 'entries' ? [i, i] : i
                  }
                }
              }
              return Reflect.get(t, k, r)
            },
          })
        for (const [label, prop] of [
          ['entries', 'entries'],
          ['Symbol.iterator', Symbol.iterator],
        ] as const) {
          const endOut = b.step({ kind: 'progress', work: callWork, updates: makeEndless(prop) as never })
          equal(of(endOut, 'defect').length, 1, `C-3 ${label}: endless progress iterator produces one defect`)
          ok(
            only(endOut, 'defect').message.includes('an input was not taken'),
            `C-3 ${label}: refusal uses input wording: ${only(endOut, 'defect').message}`,
          )
        }
        ok(entriesYields <= 3, `C-3: endless entries generator bounded by length (got ${entriesYields} yields)`)
        equal(iterYields, 0, 'C-3: endless Symbol.iterator generator is never entered')
      }

      // 20. C-5: ask handler throwing an Error whose message mutates across reads reports the same first message in both defect and failure outcome
      {
        let msgReads = 0
        const askState = define({
          data: {},
          answers: {
            FAIL: () => {
              const err = new Error('initial')
              Object.defineProperty(err, 'message', {
                get() {
                  msgReads += 1
                  return msgReads === 1 ? 'm1' : 'm2'
                },
                configurable: true,
              })
              throw err
            },
          },
        })
        const ab = bench(kernel)
        ab.start('as', askState)
        const aOut = ab.ask('as', 'FAIL', 'ask-1', {})
        equal(msgReads, 1, 'C-5: thrown ask error message is read once')
        const d = only(aOut, 'defect')
        const ans = only(aOut, 'answer')
        ok(d.message.includes('m1') && !d.message.includes('m2'), `C-5 defect says m1: ${d.message}`)
        ok(!ans.outcome.ok, 'C-5 ask fails')
        ok(
          ans.outcome.failure.message.includes('m1') && !ans.outcome.failure.message.includes('m2'),
          `C-5 answer failure says m1: ${ans.outcome.failure.message}`,
        )
      }

      // 21. C-8: runtime enforcement of the 5 unconstrained generic union/intersection shapes (state data changes for the 4 state-data shapes, plus ask args)
      {
        let handlerRan = 0
        const genState = define({
          data: { cur: null as unknown, xs: [] as unknown[], x: null as unknown },
          on: {
            SET_CUR_DATE: () => {
              handlerRan += 1
              return { data: { cur: new Date(0) } }
            },
            SET_CUR_MAP: () => {
              handlerRan += 1
              return { data: { cur: new Map() } }
            },
            SET_XS_DATE: () => {
              handlerRan += 1
              return { data: { xs: [new Date(0)] } }
            },
            SET_X_DATE: () => {
              handlerRan += 1
              return { data: { x: { ok: 1, d: new Date(0) } } }
            },
          },
          answers: {
            F: () => 1,
          },
        })
        const gb = bench(kernel)
        gb.start('gs', genState)
        const shapeCases: readonly [string, () => ReturnType<typeof gb.step>, string, string][] = [
          ['T | Date', () => gb.event('gs', 'SET_CUR_DATE'), 'data.cur', 'not plain data (Date)'],
          ['T | Map<string, number> | null', () => gb.event('gs', 'SET_CUR_MAP'), 'data.cur', 'not plain data (Map)'],
          ['(T | Date)[]', () => gb.event('gs', 'SET_XS_DATE'), 'data.xs[0]', 'not plain data (Date)'],
          ['T & { d: Date }', () => gb.event('gs', 'SET_X_DATE'), 'data.x.d', 'not plain data (Date)'],
          ['ask args: T | Date', () => gb.ask('gs', 'F', 'c8-ask', new Date(0)), 'args', 'not plain data (Date)'],
        ]
        for (const [label, runCase, pathPart, kindPart] of shapeCases) {
          const out = runCase()
          const d = only(out, 'defect')
          ok(
            d.message.includes(pathPart) && d.message.includes(kindPart),
            `C-8 ${label}: refused with path and kind: ${d.message}`,
          )
        }
        equal(handlerRan, 4, 'C-8: all 4 state-data handlers actually executed and had their returned data refused')
      }

      // 22. R2-1 (C-1): loads.<name>.every Proxy never throws out of step() or size() on root or substate
      {
        const sharedWork = () => 1
        const sharedDone = () => {}
        for (let N = 1; N <= 6; N++) {
          let gets = 0
          const every = new Proxy(
            { ms: 100, first: 'after' as const },
            {
              get(t, k, r) {
                if ((k === 'ms' || k === 'first') && ++gets >= N) throw new Error(`EVERY_GET_${N}`)
                return Reflect.get(t, k, r)
              },
            },
          )
          const eb = bench(kernel)
          const def = define({ data: { x: 0 }, loads: { l: { every, work: sharedWork, done: sharedDone } } })
          const out = eb.start('e', def)
          ok(Array.isArray(out), `C-1 every root get N=${N}: step returned outputs without throwing`)
          ok(typeof kernel.size(eb.config) === 'number', `C-1 every root get N=${N}: size() did not throw`)
        }
        // Substate entry + late-throwing ownKeys / getOwnPropertyDescriptor / getPrototypeOf on loads.l.every
        for (const trap of ['ownKeys', 'getOwnPropertyDescriptor', 'getPrototypeOf'] as const) {
          let armed = false
          const every = new Proxy(
            { ms: 100, first: 'after' as const },
            {
              [trap](...args: unknown[]) {
                if (armed) throw new Error(`EVERY_LATE_${trap}`)
                return (Reflect[trap] as (...a: unknown[]) => unknown)(...args)
              },
            },
          )
          const sb = bench(kernel)
          const subDef = define({
            data: { x: 0 },
            initial: 'a',
            states: {
              a: { on: { GO: () => ({ at: 'b' }) } },
              b: { loads: { l: { every, work: sharedWork, done: sharedDone } } },
            },
          })
          sb.start('sub', subDef)
          armed = true
          const goOut = sb.event('sub', 'GO')
          equal(of(goOut, 'defect').length, 0, `C-1 every substate late ${trap}: GO produces no defect`)
          ok(typeof kernel.size(sb.config) === 'number', `C-1 every substate late ${trap}: size() did not throw`)
        }
      }

      // 23. R4-3 (C-1): define() refuses Proxies throwing on getOwnPropertyDescriptor and 2nd getPrototypeOf (readThrough) with TypeError
      {
        const descProxy = new Proxy(
          { x: 1 },
          {
            getOwnPropertyDescriptor() {
              throw new Error('DESC_BOOM')
            },
          },
        )
        let descErr: unknown
        try {
          define({ data: { box: descProxy } })
        } catch (err) {
          descErr = err
        }
        ok(descErr instanceof TypeError, 'C-1 define(): throwing getOwnPropertyDescriptor throws TypeError')
        ok(
          (descErr as TypeError).message.includes('at box.x') && (descErr as TypeError).message.includes('DESC_BOOM'),
          `C-1 define(): getOwnPropertyDescriptor TypeError includes path and cause: ${(descErr as TypeError).message}`,
        )

        for (let N = 1; N <= 4; N++) {
          let protoCalls = 0
          const nthProtoProxy = new Proxy(
            { x: 1 },
            {
              getPrototypeOf(t) {
                if (++protoCalls >= N) throw new Error(`PROTO_${N}_BOOM`)
                return Reflect.getPrototypeOf(t)
              },
            },
          )
          let protoErr: unknown
          try {
            define({ data: { box: nthProtoProxy } })
          } catch (err) {
            protoErr = err
          }
          ok(protoErr instanceof TypeError, `C-1 define(): N=${N} getPrototypeOf throw throws TypeError`)
          if (N >= 2 && N <= 3) {
            ok(
              (protoErr as TypeError).message.includes(`PROTO_${N}_BOOM`),
              `C-1 define(): N=${N} getPrototypeOf TypeError includes cause: ${(protoErr as TypeError).message}`,
            )
          }
        }

        // R6-4: unprintable thrown error (Object.create(null)), nested data ownKeys throw, and def 2nd getOwnPropertyDescriptor throw
        {
          let unprintErr: unknown
          try {
            define({
              data: new Proxy(
                { x: 1 },
                {
                  ownKeys() {
                    throw Object.create(null)
                  },
                },
              ),
            })
          } catch (err) {
            unprintErr = err
          }
          ok(unprintErr instanceof TypeError, 'C-1 define(): unprintable error throws TypeError')
          ok(
            (unprintErr as TypeError).message.includes('[unprintable]'),
            `C-1 define(): unprintable error message uses [unprintable]: ${(unprintErr as TypeError).message}`,
          )

          let nestedKeysErr: unknown
          try {
            define({
              data: {
                inner: new Proxy(
                  { a: 1 },
                  {
                    ownKeys() {
                      throw new Error('NESTED_KEYS_BOOM')
                    },
                  },
                ),
              },
            })
          } catch (err) {
            nestedKeysErr = err
          }
          ok(nestedKeysErr instanceof TypeError, 'C-1 define(): nested data ownKeys throw becomes TypeError')
          ok(
            (nestedKeysErr as TypeError).message.includes('at inner') &&
              (nestedKeysErr as TypeError).message.includes('NESTED_KEYS_BOOM'),
            `C-1 define(): nested data ownKeys TypeError includes path and cause: ${(nestedKeysErr as TypeError).message}`,
          )

          let defDescCalls = 0
          let defDescErr: unknown
          try {
            define(new Proxy(
              { data: { x: 1 } },
              {
                getOwnPropertyDescriptor(t, k) {
                  if (++defDescCalls >= 2) throw new Error('DEF_DESC_BOOM')
                  return Reflect.getOwnPropertyDescriptor(t, k)
                },
              },
            ))
          } catch (err) {
            defDescErr = err
          }
          ok(defDescErr instanceof TypeError, 'C-1 define(): def 2nd getOwnPropertyDescriptor throw becomes TypeError')
          ok(
            (defDescErr as TypeError).message.includes('DEF_DESC_BOOM'),
            `C-1 define(): def 2nd getOwnPropertyDescriptor TypeError includes cause: ${(defDescErr as TypeError).message}`,
          )

          // R7-2: descriptorOf across settle, ownEntries, settleDef starts.state, readThrough, freezeThrough, plus errorText non-string message
          const r7Cases: readonly [string, () => unknown, string][] = [
            [
              'settle descriptorOf',
              () =>
                define(
                  new Proxy(
                    { on: {} },
                    {
                      getOwnPropertyDescriptor() {
                        throw new Error('SETTLE_DESC_BOOM')
                      },
                    },
                  ) as never,
                ),
              'SETTLE_DESC_BOOM',
            ],
            [
              'ownEntries descriptorOf',
              () => {
                let n = 0
                return define({
                  states: new Proxy(
                    { a: {} },
                    {
                      getOwnPropertyDescriptor(t, k) {
                        if (++n === 2) throw new Error('OWNENTRIES_DESC_BOOM')
                        return Reflect.getOwnPropertyDescriptor(t, k)
                      },
                    },
                  ) as never,
                })
              },
              'OWNENTRIES_DESC_BOOM',
            ],
            [
              'settleDef starts.state descriptorOf',
              () => {
                let n = 0
                return define({
                  starts: {
                    c: new Proxy(
                      { state: {} },
                      {
                        getOwnPropertyDescriptor(t, k) {
                          if (++n === 2) throw new Error('STARTS_STATE_DESC_BOOM')
                          return Reflect.getOwnPropertyDescriptor(t, k)
                        },
                      },
                    ) as never,
                  },
                })
              },
              'STARTS_STATE_DESC_BOOM',
            ],
            [
              'readThrough descriptorOf',
              () =>
                define({
                  extra: new Proxy(
                    { a: 1 },
                    {
                      getOwnPropertyDescriptor() {
                        throw new Error('READTHROUGH_DESC_BOOM')
                      },
                    },
                  ),
                } as never),
              'READTHROUGH_DESC_BOOM',
            ],
            [
              'freezeThrough descriptorOf',
              () => {
                let n = 0
                return define({
                  extra: new Proxy(
                    { a: 1 },
                    {
                      getOwnPropertyDescriptor(t, k) {
                        if (++n === 3) throw new Error('FREEZETHROUGH_DESC_BOOM')
                        return Reflect.getOwnPropertyDescriptor(t, k)
                      },
                    },
                  ),
                } as never)
              },
              'FREEZETHROUGH_DESC_BOOM',
            ],
            [
              'errorText non-string error.message',
              () =>
                define({
                  data: new Proxy(
                    { x: 1 },
                    {
                      ownKeys() {
                        const err = new Error('ignored')
                        Object.defineProperty(err, 'message', { value: Object.create(null), configurable: true })
                        throw err
                      },
                    },
                  ),
                }),
              'could not be read:',
            ],
          ]
          for (const [label, fn, expectedPart] of r7Cases) {
            let caught: unknown
            try {
              fn()
            } catch (err) {
              caught = err
            }
            ok(caught instanceof TypeError, `C-1 define() ${label}: throws TypeError`)
            ok(
              (caught as TypeError).message.includes(expectedPart),
              `C-1 define() ${label}: TypeError includes "${expectedPart}": ${(caught as TypeError).message}`,
            )
          }

          // R10-2: define() ignores non-enumerable data, states entries, and starts.<name>.state (own enumerable declarations only)
          const nonEnumDataDef: Record<string, unknown> = {}
          Object.defineProperty(nonEnumDataDef, 'data', {
            value: { when: new Date(0) },
            enumerable: false,
            configurable: true,
          })
          ok(define(nonEnumDataDef as never) !== undefined, 'C-1 define(): ignores non-enumerable def.data')

          const statesWithHidden: Record<string, unknown> = { a: { data: { n: 0 } } }
          Object.defineProperty(statesWithHidden, 'hidden', {
            value: new Date(0),
            enumerable: false,
            configurable: true,
          })
          ok(
            define({ initial: 'a', states: statesWithHidden } as never) !== undefined,
            'C-1 define(): ignores non-enumerable entry on def.states',
          )

          const startEntryHiddenState: Record<string, unknown> = {}
          Object.defineProperty(startEntryHiddenState, 'state', {
            value: new Date(0),
            enumerable: false,
            configurable: true,
          })
          ok(
            define({ starts: { c: startEntryHiddenState } } as never) !== undefined,
            'C-1 define(): ignores non-enumerable starts.c.state',
          )

          // R11-3: errorText uses Error.message directly (without 'Error: ' prefix and without calling throwing toString)
          {
            let errWithBadToString: unknown
            try {
              define({
                data: new Proxy(
                  { x: 1 },
                  {
                    ownKeys() {
                      const err = new Error('KEEP_ME')
                      err.toString = () => {
                        throw new Error('toString boom')
                      }
                      throw err
                    },
                  },
                ),
              })
            } catch (err) {
              errWithBadToString = err
            }
            ok(errWithBadToString instanceof TypeError, 'C-1 define(): Error with throwing toString throws TypeError')
            ok(
              (errWithBadToString as TypeError).message.includes('could not be read: KEEP_ME,'),
              `C-1 define(): errorText keeps Error.message without Error prefix: ${(errWithBadToString as TypeError).message}`,
            )
          }

          // R11-2 & R12-3: copyDef/copyTable/copyEntryTable preserve arrays so both kernels refuse non-table definitions, data, tables, and entries
          const arrayDefCases: readonly [string, unknown, string][] = [
            ['array states', { states: [{ data: { x: 1 } }], initial: '0' }, 'declares states that is not a table'],
            ['array data', { data: [1, 2] }, 'declares data that is not a table'],
            ['array arms table', { arms: [] }, 'declares arms that is not a table'],
            ['array arms entry', { arms: { t: Object.assign([], { expired: () => {} }) } }, 'arms t with no expired'],
            ['array root def', [], 'is not a definition'],
            [
              'array-like loads.l.from',
              { data: { k: 0 }, loads: { l: { from: { length: 1, 0: 'k' }, work: () => 1, done: () => {} } } },
              'loads l from what is not a list of fields',
            ],
            [
              'array-like postpones',
              { data: { n: 0 }, postpones: { length: 1, 0: 'X' } },
              'postpones what is not a list of names',
            ],
          ]
          for (const [label, rawDef, expectedMsg] of arrayDefCases) {
            const arrDef = define(rawDef as never)
            const asb = bench(kernel)
            const asOut = asb.start('arr', arrDef)
            const asd = only(asOut, 'defect')
            ok(asd.message.includes(expectedMsg), `C-1 ${label} refused: ${asd.message}`)
          }

          // R13-2: Proxy revoking itself in ownKeys produces a path-named "could not be read:" TypeError instead of raw V8 IsArray error
          for (const nested of [false, true]) {
            const { proxy, revoke } = Proxy.revocable(
              { a: 1 },
              {
                ownKeys(t) {
                  const k = Reflect.ownKeys(t)
                  revoke()
                  return k
                },
              },
            )
            let revErr: unknown
            try {
              define({ data: nested ? { nested: proxy } : (proxy as never) })
            } catch (err) {
              revErr = err
            }
            const expectedPath = nested ? 'at nested.a' : 'at a'
            ok(revErr instanceof TypeError, `C-1 define() revoke-in-ownKeys nested=${nested}: throws TypeError`)
            ok(
              (revErr as TypeError).message.includes(expectedPath) &&
                (revErr as TypeError).message.includes('could not be read:'),
              `C-1 define() revoke-in-ownKeys nested=${nested}: names path and refusal: ${(revErr as TypeError).message}`,
            )
          }

          // R12-2: define() ignores enumerable Symbol keys on declaration tables (matching Object.entries / own string declarations)
          {
            const symStates: Record<PropertyKey, unknown> = { a: { data: { n: 0 } } }
            symStates[Symbol('meta')] = { data: { m: 1 } }
            ok(
              define({ initial: 'a', states: symStates } as never) !== undefined,
              'C-1 define(): ignores enumerable Symbol key on def.states',
            )
          }
        }
      }

      // 24. R6-2 (C-3): fast-path progress refuses a function produced by a sparse-array Proxy hole
      {
        let progressCalls = 0
        const fnProgState = define({
          data: { n: 0 },
          loads: {
            l: {
              work: () => 1,
              progress: () => {
                progressCalls += 1
              },
              done: () => {},
            },
          },
        })
        const fb = bench(kernel)
        const fStart = fb.start('fp', fnProgState)
        const fWork = only(fStart, 'launch').work
        const sparse: unknown[] = []
        sparse.length = 1
        const sparseFnUpdates = new Proxy(sparse, {
          get(t, k, r) {
            if (k === '0') return () => {}
            return Reflect.get(t, k, r)
          },
        })
        const fOut = fb.step({ kind: 'progress', work: fWork, updates: sparseFnUpdates })
        const fd = only(fOut, 'defect')
        ok(
          fd.message.includes('progress') && fd.message.includes('function'),
          `C-3 sparse-array Proxy function refused: ${fd.message}`,
        )
        equal(progressCalls, 0, 'C-3 sparse-array Proxy function never reaches progress handler')

        // R8-2: bounded custom-entries progress batch freezes the forwarded updates list on both kernels
        const ansProgState = define({
          data: {},
          answers: { A: { work: () => 1 } },
        })
        const ab = bench(kernel)
        ab.start('ap', ansProgState)
        const ansWork = only(ab.ask('ap', 'A', 'caller', {}), 'launch').work
        const customEntriesUpdates = new Proxy([1], {
          get(t, p, r) {
            if (p === 'entries') {
              return function* () {
                yield [0, 1]
              }
            }
            return Reflect.get(t, p, r)
          },
        })
        const customOut = ab.step({ kind: 'progress', work: ansWork, updates: customEntriesUpdates })
        equal(of(customOut, 'defect').length, 0, 'C-3 bounded custom-entries progress produces no defect')
        const progOut = only(customOut, 'progress')
        ok(Object.isFrozen(progOut.updates), 'C-3 bounded custom-entries progress freezes forwarded updates')
        equal(progOut.updates, [1], 'C-3 bounded custom-entries progress forwards yielded item')
      }

      // 25. R6-4 (C-1): copied definition snapshots are skipped by kernel.size() just like defined(def)
      {
        const extra: Record<string, unknown> = {}
        for (let i = 0; i < 50; i++) extra[`k${i}`] = i
        const baseBench = bench(kernel)
        baseBench.start('sz', define({ data: { x: 0 } }))
        const extraBench = bench(kernel)
        extraBench.start('sz', define({ data: { x: 0 }, ...extra }))
        equal(
          kernel.size(extraBench.config),
          kernel.size(baseBench.config),
          'C-1 sizeOf skips copied definition snapshots',
        )
      }
    },
  },
]
