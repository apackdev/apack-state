// Forwarded answers and the guarantee that no runtime-created function lives in a configuration.
import {
  answered,
  define,
  forwarding as makeForward,
  type Outcome,
  type Output,
  type WorkScope,
} from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

/** What a case's ask gives: nothing here waits for it, and the kernel never reads it. */
const unanswered = undefined as unknown as PromiseLike<Outcome>

/**
 * What the runtime does with a launch: calls its work with its input, here with a scope whose ask is `ask` and whose
 * progress is `progress`.
 */
const call = (
  launch: Extract<Output, { kind: 'launch' }>,
  ask?: WorkScope['ask'],
  progress?: WorkScope['progress'],
): unknown =>
  launch.fn(launch.input, {
    signal: { aborted: false },
    progress: progress ?? (() => {}),
    ask: ask ?? (() => unanswered),
    defect: () => {},
    use: () => unanswered as never,
  })

/** Every function reachable anywhere in a value (walking objects, arrays, maps, sets, and symbols). */
const functionsIn = (root: unknown): Set<Function> => {
  const fns = new Set<Function>()
  const seen = new Set<unknown>()
  const walk = (value: unknown): void => {
    if (typeof value === 'function') {
      fns.add(value)
      return
    }
    if (typeof value !== 'object' || value === null || seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (value instanceof Map) {
      for (const [k, v] of value) {
        walk(k)
        walk(v)
      }
      return
    }
    if (value instanceof Set) {
      for (const item of value) walk(item)
      return
    }
    for (const key of Reflect.ownKeys(value)) walk((value as Record<PropertyKey, unknown>)[key])
  }
  walk(root)
  return fns
}

/** Finds an in-flight work entry inside `config` by its work id without assuming container layout. */
const workEntryIn = (
  root: unknown,
  workId: number,
): { readonly input: unknown; readonly forward: unknown } | undefined => {
  const seen = new Set<unknown>()
  const walk = (value: unknown): { readonly input: unknown; readonly forward: unknown } | undefined => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return undefined
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) {
        const hit = walk(item)
        if (hit !== undefined) return hit
      }
      return undefined
    }
    if (value instanceof Map) {
      for (const item of value.values()) {
        const hit = walk(item)
        if (hit !== undefined) return hit
      }
      return undefined
    }
    if (value instanceof Set) {
      for (const item of value) {
        const hit = walk(item)
        if (hit !== undefined) return hit
      }
      return undefined
    }
    const rec = value as Record<PropertyKey, unknown>
    if (
      Object.prototype.hasOwnProperty.call(rec, 'id') &&
      rec['id'] === workId &&
      Object.prototype.hasOwnProperty.call(rec, 'flying') &&
      Object.prototype.hasOwnProperty.call(rec, 'input') &&
      Object.prototype.hasOwnProperty.call(rec, 'forward')
    ) {
      return { input: rec['input'], forward: rec['forward'] }
    }
    for (const key of Reflect.ownKeys(value)) {
      const hit = walk(rec[key])
      if (hit !== undefined) return hit
    }
    return undefined
  }
  return walk(root)
}

export const forwarding: readonly Case[] = [
  // holds: answer.forward
  {
    name: 'an answer forwarded asks the same of another and answers with its outcome, refusals and their kinds kept',
    run: (kernel) => {
      const state = define({
        data: { n: 0 },
        initial: 'on',
        states: {
          on: {
            answers: {
              GET: (_args, { forward }) => forward('other'),
              PEER: (_args, { forward }) => forward({ peer: 'far' }),
              WRONG: (_args, { forward }) => forward(5 as never),
              MOVES: (_args, { forward }) => answered(forward('other'), { data: { n: 7 } }),
              LEAVES: (_args, { forward }) => answered(forward('other'), { at: 'off' }),
              TWO: { prepare: (_args, { forward }) => forward('other'), work: () => 0, done: () => 'never' },
              DONE: { work: () => 'first', done: (_outcome, { forward }) => forward('other') },
            },
          },
          off: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const out = b.ask('s', 'GET', 'a', { id: 1 })
      const launch = only(out, 'launch')
      const asked: unknown[] = []
      call(launch, (to, name, args) => {
        asked.push(to, name, args)
        return unanswered
      })
      equal(asked, ['other', 'GET', { id: 1 }], 'its work asks the same name with the same args')
      equal(launch.input, { to: 'other', ask: 'GET', args: { id: 1 } }, 'its launch input is plain forward data')
      equal(Object.isFrozen(launch.input), true, 'the forward target itself is frozen')
      equal(Reflect.ownKeys(launch.input as object), ['to', 'ask', 'args'], 'forward target holds only to, ask, args')
      equal(
        answersTo(b.settle(launch.work, { ok: true, value: { ok: true, value: 7 } }), 'a'),
        [{ ok: true, value: 7 }],
        'and its answer is the other’s',
      )

      const peer = only(b.ask('s', 'PEER', 'b', 2), 'launch')
      const told: unknown[] = []
      call(peer, (to) => (told.push(to), unanswered))
      equal(told, [{ peer: 'far' }], 'a peer is asked as one')
      equal(Object.isFrozen(peer.input), true, 'peer forward target is frozen')
      equal(Object.isFrozen((peer.input as { to: unknown }).to), true, 'whom it asks is frozen, as what it tells is')
      equal(
        answersTo(
          b.settle(peer.work, {
            ok: true,
            value: { ok: false, failure: { kind: 'busy', message: 'later', retry: 3 } },
          }),
          'b',
        ),
        [{ ok: false, failure: { kind: 'busy', message: 'later', retry: 3 } }],
        'a refusal is this one’s, of the kind it was refused as, with what it carries',
      )

      // Work failure of the forward itself settles failed
      const failLaunch = only(b.ask('s', 'GET', 'f', 1), 'launch')
      equal(
        answersTo(b.settle(failLaunch.work, { ok: false, failure: { kind: 'failed', message: 'broke' } }), 'f'),
        [{ ok: false, failure: { kind: 'failed', message: 'broke' } }],
        'a forward whose work fails ends the ask failed',
      )

      const wrong = b.ask('s', 'WRONG', 'c', undefined)
      equal(
        [answersTo(wrong, 'c')[0]?.ok, of(wrong, 'launch').length, logOf(wrong)?.handled[0]?.outcome],
        [false, 0, 'threw'],
        'what is neither an address, a peer nor a root is refused',
      )

      // Forward paired with a data change makes the change and launches the forward
      const moves = b.ask('s', 'MOVES', 'm', 'arg')
      const moveLaunch = only(moves, 'launch')
      equal(b.read('s')?.data['n'], 7, 'beside a change, the change is made and the forward launched')
      equal(
        answersTo(b.settle(moveLaunch.work, { ok: true, value: { ok: true, value: 'ok' } }), 'm'),
        [{ ok: true, value: 'ok' }],
        'and settling answers the asker',
      )

      // Forward paired with a move that leaves the answering state is refused
      const leaves = b.ask('s', 'LEAVES', 'l', undefined)
      equal(
        [answersTo(leaves, 'l')[0]?.ok, of(leaves, 'launch').length, b.read('s')?.at],
        [false, 0, 'on'],
        'and a change beside a forward that leaves the answering state is refused',
      )

      // A prepare may return forward(...) in place of its work
      const twoLaunch = only(b.ask('s', 'TWO', 'two', 'p'), 'launch')
      equal(twoLaunch.input, { to: 'other', ask: 'TWO', args: 'p' }, 'a prepare may forward in place of its work')
      equal(
        answersTo(b.settle(twoLaunch.work, { ok: true, value: { ok: true, value: 'from-other' } }), 'two'),
        [{ ok: true, value: 'from-other' }],
        'and its done never runs',
      )

      // A done may return forward(...)
      const doneFirst = only(b.ask('s', 'DONE', 'done', 'd'), 'launch')
      const afterFirst = b.settle(doneFirst.work, { ok: true, value: 'first' })
      equal(answersTo(afterFirst, 'done'), [], 'nothing is answered while the forwarded ask is in flight')
      const doneSecond = only(afterFirst, 'launch')
      equal(doneSecond.input, { to: 'other', ask: 'DONE', args: 'd' }, 'a done may forward with the ask’s args')
      equal(
        answersTo(b.settle(doneSecond.work, { ok: true, value: { ok: true, value: 'chained' } }), 'done'),
        [{ ok: true, value: 'chained' }],
        'and its answer is the forwarded outcome',
      )

      // Stopping the state abandons an in-flight forward
      const liveForward = only(b.ask('s', 'GET', 'ab', 1), 'launch')
      const stopped = b.stop('s')
      equal(of(stopped, 'abort'), [{ kind: 'abort', id: liveForward.work }], 'stopping aborts an in-flight forward')
      equal(
        [
          answersTo(stopped, 'ab')[0]?.ok,
          (answersTo(stopped, 'ab')[0] as { failure?: { kind: string } })?.failure?.kind,
        ],
        [false, 'abandoned'],
        'leaving the state ends a forwarded ask abandoned',
      )

      // Direct contract `forwarding(...)` and forged objects are validated and frozen through before launching
      let getterRan = 0
      const mutableArgs = { x: 1 }
      class PeerBox {
        peer = 'far'
      }
      const FWD_SYM = Symbol.for('@apackdev/state/forwarded')
      const THEN = ['th', 'en'].join('')
      const makeThenableFwd = (): unknown => ({ [FWD_SYM]: true, to: 'other', ask: 'GET', args: 1, [THEN]: () => {} })
      const rawForward = define({
        data: { n: 0 },
        answers: {
          FN: () => makeForward('other', 'FN', () => 42),
          BESIDE_FN: () =>
            answered(
              makeForward('other', 'BESIDE_FN', () => 99),
              { data: { n: 9 } },
            ),
          MAP: () => makeForward('other', 'MAP', new Map([['a', 1]])),
          BAD_TO: () => makeForward(123 as never, 'GET', { x: 1 }),
          BAD_ASK: () => makeForward('other', 456 as never, { x: 1 }),
          GETTER: () => ({
            [FWD_SYM]: true,
            get to() {
              getterRan++
              return 'other'
            },
            ask: 'GET',
            args: {},
          }),
          TO_GETTER_PEER: () =>
            makeForward(
              {
                get peer() {
                  getterRan++
                  return 'far'
                },
              } as never,
              'GET',
              1,
            ),
          TO_GETTER_ROOT: () =>
            makeForward(
              {
                get root() {
                  getterRan++
                  return 'r'
                },
              } as never,
              'GET',
              1,
            ),
          TO_CLASS: () => makeForward(new PeerBox() as never, 'GET', 1),
          TO_MAP: () => makeForward(Object.assign(new Map(), { peer: 'far' }) as never, 'GET', 1),
          TO_FN: () => makeForward({ peer: 'far', fn: () => {} } as never, 'GET', 1),
          EXTRA_FN: () => ({ [FWD_SYM]: true, to: 'other', ask: 'GET', args: 1, fn: () => 99 }),
          EXTRA_GETTER: () => ({
            [FWD_SYM]: true,
            to: 'other',
            ask: 'GET',
            args: 1,
            get evil() {
              getterRan++
              return 99
            },
          }),
          THENABLE_BARE: () => makeThenableFwd(),
          THENABLE_PREP: { prepare: () => makeThenableFwd(), work: () => 0, done: () => 0 },
          THENABLE_ANSWERED: () => answered(makeThenableFwd(), { data: { n: 9 } }),
          NON_PLAIN: () =>
            Object.assign(new Map(), {
              [FWD_SYM]: true,
              to: 'other',
              ask: 'GET',
              args: {},
            }),
          INHERITED: () => Object.create(makeForward('other', 'GET', {})),
          MISSING_ARGS: () => ({ [FWD_SYM]: true, to: 'other', ask: 'GET' }),
          EXTRA_PLAIN: () => ({
            [FWD_SYM]: true,
            to: { peer: 'far', extra: 1 },
            ask: 'GET',
            args: 1,
            junk: 42,
          }),
          MUTABLE: () => makeForward('other', 'GET', mutableArgs),
        },
      })
      const declaredRaw = functionsIn(rawForward)
      b.start('raw', rawForward)
      const badCases = [
        'FN',
        'BESIDE_FN',
        'MAP',
        'BAD_TO',
        'BAD_ASK',
        'GETTER',
        'TO_GETTER_PEER',
        'TO_GETTER_ROOT',
        'TO_CLASS',
        'TO_MAP',
        'TO_FN',
        'EXTRA_FN',
        'EXTRA_GETTER',
        'THENABLE_BARE',
        'THENABLE_PREP',
        'THENABLE_ANSWERED',
        'NON_PLAIN',
        'INHERITED',
        'MISSING_ARGS',
      ] as const
      for (const bad of badCases) {
        const out = b.ask('raw', bad, bad, undefined)
        equal(
          [answersTo(out, bad)[0]?.ok, of(out, 'launch').length, of(out, 'defect').length],
          [false, 0, 1],
          `${bad}: invalid, thenable, or non-plain Forwarded is refused with a defect and launches nothing`,
        )
        if (bad.startsWith('THENABLE_')) {
          equal(
            of(out, 'defect')[0]?.message.includes('synchronous'),
            true,
            `${bad}: thenable Forwarded is refused as asynchronous before forward validation`,
          )
        }
      }
      equal(getterRan, 0, 'getter on forged Forwarded is never invoked')
      equal(b.read('raw')?.data['n'], 0, 'BESIDE_FN rolls back its data change when forward validation fails')
      equal(
        [...functionsIn(b.config)].filter((fn) => !declaredRaw.has(fn)).length,
        0,
        'no runtime function enters config from a refused Forwarded',
      )
      const extraLaunch = only(b.ask('raw', 'EXTRA_PLAIN', 'extra', undefined), 'launch')
      equal(Object.isFrozen(extraLaunch.input), true, 'normalized Forwarded target is frozen')
      equal(
        Reflect.ownKeys(extraLaunch.input as object),
        ['to', 'ask', 'args'],
        'forwardTarget strips the Forwarded brand symbol and extra keys from launch.input',
      )
      equal(
        Reflect.ownKeys((extraLaunch.input as { to: object }).to),
        ['peer'],
        'forwardTarget strips extra fields from a peer target',
      )
      const extraEntry = workEntryIn(b.config, extraLaunch.work)
      ok(extraEntry !== undefined, 'WorkEntry for EXTRA_PLAIN exists in config')
      if (extraEntry !== undefined) {
        equal(Object.isFrozen(extraEntry.forward), true, 'WorkEntry.forward is frozen')
        equal(
          Reflect.ownKeys(extraEntry.forward as object),
          ['to', 'ask', 'args'],
          'WorkEntry.forward holds only normalized to, ask, args',
        )
        equal(
          Reflect.ownKeys((extraEntry.forward as { to: object }).to),
          ['peer'],
          'WorkEntry.forward.to holds only the normalized peer key',
        )
      }
      const mutLaunch = only(b.ask('raw', 'MUTABLE', 'mut', undefined), 'launch')
      equal(Object.isFrozen(mutLaunch.input), true, 'valid Forwarded launches with a frozen target wrapper')
      ok(!Object.isFrozen(mutableArgs), 'the source of forwarded arguments stays writable')
      mutableArgs.x++
      ok(Object.isFrozen((mutLaunch.input as { args: object }).args), 'forwarded arguments are frozen through')
      equal(mutLaunch.input, { to: 'other', ask: 'GET', args: { x: 1 } }, 'valid Forwarded launches with frozen target')
    },
  },

  // holds: answer.forward-progress
  {
    name: 'what is reported to an ask that was forwarded is reported to whoever asked it, in order',
    run: (kernel) => {
      const state = define({
        answers: {
          GET: (_args, { forward }) => forward('other'),
          PEER: (_args, { forward }) => forward({ peer: 'far' }),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const [name, asker] of [
        ['GET', 'a'],
        ['PEER', 'b'],
      ] as const) {
        const launch = only(b.ask('s', name, asker, 1), 'launch')
        const reported: unknown[] = []
        let other: ((updates: readonly unknown[]) => void) | undefined
        call(
          launch,
          (_to, _name, _args, progress) => {
            other = progress
            return unanswered
          },
          (update) => void reported.push(update),
        )
        other?.(['a quarter', 'half'])
        other?.(['most'])
        equal(reported, ['a quarter', 'half', 'most'], `${name}: its work reports what the other reports, in order`)
        for (const update of reported) b.step({ kind: 'progress', work: launch.work, updates: [update] })
        equal(
          of(b.all, 'progress').filter((output) => output.to === asker),
          reported.map((update) => ({ kind: 'progress', to: asker, updates: [update] })),
          `${name}: and each reaches whoever asked this one`,
        )
      }
    },
  },

  // holds: step.no-runtime-functions
  {
    name: 'after a varied run, every function reachable from a configuration is a definition’s own, and work entries keep their plain input',
    run: (kernel) => {
      const kid = define({
        data: { n: 0 },
        answers: { FWD: () => 'from-kid' },
      })
      const state = define({
        data: { v: 1 },
        initial: 'active',
        arms: { t: { after: 10, expired: () => {} } },
        calls: { c: { kind: 'single', args: (input) => ({ wrapped: input }), work: () => 1, done: () => {} } },
        holds: { h: { args: (d) => ({ v: d['v'] }), acquire: () => {}, release: () => {} } },
        follows: { f: { feature: 'feat', view: 'v', args: (d) => ({ v: d['v'] }), updated: () => {} } },
        loads: { l: { args: (d) => ({ load: d['v'] }), work: () => 2, done: () => {} } },
        run: { args: (d) => ({ run: d['v'] }), work: () => 3, done: () => {} },
        starts: { kid: { state: kid } },
        on: {
          ARM: (_e, { arm }) => arm('t'),
          CALL: (_e, { call }) => call('c', 'payload'),
          HOLD_ON: () => ({ at: 'waiting' }),
          BACK: () => ({ at: 'active' }),
        },
        states: {
          active: {
            write: { args: (d) => ({ write: d['v'] }), work: () => 4, done: () => {} },
            answers: {
              DIRECT: { work: () => 'd', done: () => 'done' },
              NO_DONE: { work: () => 'nd' },
              PREPPED: { prepare: (args, { data }) => ({ args, v: data['v'] }), work: () => 'p', done: () => 'pd' },
              FWD: (_args, { forward }) => forward('s/kid'),
            },
          },
          waiting: {
            postpones: ['CALL'],
          },
        },
      })
      const declared = new Set<Function>([...functionsIn(state), ...functionsIn(kid)])
      const checkConfig = (label: string, config: unknown): void => {
        const live = functionsIn(config)
        const extra = [...live].filter((fn) => !declared.has(fn))
        equal(extra.length, 0, `${label}: configuration must hold no function made at run time`)
      }

      const checkWorkEntry = (
        label: string,
        launch: Extract<Output, { kind: 'launch' }>,
        expectedForward: unknown,
      ): void => {
        const entry = workEntryIn(b.config, launch.work)
        ok(entry !== undefined, `${label}: in-flight work entry exists in configuration`)
        equal(entry?.input, launch.input, `${label}: configuration work entry keeps the launch input`)
        equal(Object.isFrozen(launch.input), true, `${label}: launch input is frozen`)
        equal(Object.isFrozen(entry?.input), true, `${label}: configuration work entry input is frozen`)
        equal(entry?.forward, expectedForward, `${label}: configuration work entry keeps exact forward data`)
      }

      const b = bench(kernel)
      checkConfig('empty', b.config)
      const started = b.start('s', state)
      checkConfig('after start', b.config)
      // Verify launch inputs and in-config WorkEntry.input for run, load, write
      const startLaunches = of(started, 'launch')
      const startInputs = startLaunches.map((l) => l.input)
      ok(
        startInputs.some((i) => JSON.stringify(i) === JSON.stringify({ run: 1 })),
        'run launch carries its input',
      )
      ok(
        startInputs.some((i) => JSON.stringify(i) === JSON.stringify({ load: 1 })),
        'load launch carries its input',
      )
      ok(
        startInputs.some((i) => JSON.stringify(i) === JSON.stringify({ write: 1 })),
        'write launch carries its input',
      )
      for (const launch of startLaunches) checkWorkEntry(`start launch ${launch.work}`, launch, undefined)

      b.event('s', 'ARM')
      checkConfig('after arm', b.config)
      const callLaunch = only(b.event('s', 'CALL'), 'launch')
      equal(callLaunch.input, { wrapped: 'payload' }, 'call launch carries its input')
      checkWorkEntry('call', callLaunch, undefined)
      checkConfig('after call', b.config)

      const direct = only(b.ask('s', 'DIRECT', 'a1', { x: 1 }), 'launch')
      equal(direct.input, { x: 1 }, 'direct answer launch carries ask args')
      checkWorkEntry('DIRECT', direct, undefined)
      checkConfig('after direct ask', b.config)

      const noDone = only(b.ask('s', 'NO_DONE', 'a2', { x: 2 }), 'launch')
      equal(noDone.input, { x: 2 }, 'no-done answer launch carries ask args')
      checkWorkEntry('NO_DONE', noDone, undefined)
      checkConfig('after no-done ask', b.config)

      const prepped = only(b.ask('s', 'PREPPED', 'a3', { x: 3 }), 'launch')
      equal(prepped.input, { args: { x: 3 }, v: 1 }, 'prepared answer launch carries prepare output')
      checkWorkEntry('PREPPED', prepped, undefined)
      checkConfig('after prepared ask', b.config)

      const fwd = only(b.ask('s', 'FWD', 'a4', { x: 4 }), 'launch')
      equal(fwd.input, { to: 's/kid', ask: 'FWD', args: { x: 4 } }, 'forward launch carries plain { to, ask, args }')
      checkWorkEntry('FWD', fwd, { to: 's/kid', ask: 'FWD', args: { x: 4 } })
      checkConfig('after forward ask', b.config)

      // Settle in-flight answer work and verify config stays function-free
      b.settle(direct.work, { ok: true, value: 'd' })
      b.settle(noDone.work, { ok: true, value: 'nd' })
      b.settle(prepped.work, { ok: true, value: 'p' })
      b.settle(fwd.work, { ok: true, value: { ok: true, value: 'from-kid' } })
      checkConfig('after settling asks', b.config)

      // Postpone an event and transition
      b.event('s', 'HOLD_ON')
      b.event('s', 'CALL')
      checkConfig('with postponed event', b.config)
      b.event('s', 'BACK')
      checkConfig('after move back', b.config)

      // Drain and stop
      b.step({ kind: 'drain', owner: 's' })
      checkConfig('during drain', b.config)
      b.stop('s')
      checkConfig('after stop', b.config)

      const THEN = ['th', 'en'].join('')
      for (const args of [async () => ({}), () => Object.create({ [THEN]() {} }) as unknown]) {
        const out = bench(kernel).start(
          'async',
          define({
            run: { args, work: () => 1, done: () => {} },
            starts: { child: { args, state: define({}) } },
          }),
        )
        const defects = of(out, 'defect')
        equal(defects.length, 2, 'neither run nor child accepts asynchronous args')
        for (const d of defects) equal(d.message.includes('args') && d.message.includes('synchronous'), true, d.message)
      }
      const ordinary = bench(kernel).start(
        'ordinary',
        define({
          run: { args: () => ({ [THEN]: 'later' }), work: () => 1, done: () => {} },
        }),
      )
      equal(of(ordinary, 'launch').length, 1, 'an ordinary then field is data')

      // run.args, write.args, and hold.args refuse closures, non-plain values, cycles, getters, and thenables
      let argsGetterRan = 0
      const badArgs: ReadonlyArray<readonly [string, (d: Record<string, unknown>) => unknown]> = [
        ['closure', (d) => ({ fn: () => d['v'] })],
        ['map', () => ({ m: new Map([['a', 1]]) })],
        [
          'cycle',
          () => {
            const c: Record<string, unknown> = {}
            c['self'] = c
            return c
          },
        ],
        [
          'getter',
          () => ({
            get x() {
              argsGetterRan++
              return 1
            },
          }),
        ],
        ['thenable', () => ({ [THEN]: () => {} })],
      ]
      for (const [label, makeArgs] of badArgs) {
        const badDef = define({
          data: { v: 1 },
          holds: { h: { args: makeArgs, acquire: () => {}, release: () => {} } },
          run: { args: makeArgs, work: () => 1, done: () => {} },
          write: { args: makeArgs, work: () => 2, done: () => {} },
        })
        const declaredBad = functionsIn(badDef)
        const b2 = bench(kernel)
        const out = b2.start('bad', badDef)
        const defects = of(out, 'defect')
        equal(
          [of(out, 'launch').length, of(out, 'acquire').length, defects.length],
          [0, 0, 3],
          `${label}: run.args, write.args, and hold.args refuse non-plain/thenable input without launching or acquiring`,
        )
        for (const d of defects) {
          equal(d.error, undefined, `${label}: kernel refusal defect does not expose internal Refused error`)
          if (label === 'thenable') {
            equal(d.message.includes('synchronous'), true, 'thenable args is refused as synchronous')
          }
        }
        equal(
          [...functionsIn(b2.config)].filter((fn) => !declaredBad.has(fn)).length,
          0,
          `${label}: no runtime function enters configuration from refused run/write/hold args`,
        )
      }
      equal(argsGetterRan, 0, 'getters in run.args, write.args, and hold.args are never invoked')
    },
  },
]
