// A definition that says what it can reach, on the reference: every name a handler tells, every name its work asks
// and every feature it follows is the name `resolve` gives, wherever in the definition the handler is.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok, throws } from 'node:assert'
import { test } from 'node:test'
import { bench, logOf, of, only } from '../../conformance/bench.ts'
import { answered, state, defineNet, peersOf } from '../../door/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

const kernels = [
  ['the reference', reference],
  ['core', core],
]
const OK = { ok: true }

for (const [name, kernel] of kernels) {
  test(`${name}: a handler of every kind tells, asks and follows by the name it was resolved to`, () => {
    const resolved = []
    const define = defineNet({ resolve: (bare) => (resolved.push(bare), `pack/${bare}`) }).state()
    /** What every handler does: tells a state by its bare name where it is, and a peer the same. */
    const says = (where) => (scope) => {
      scope.tell('log', { type: 'FROM', where })
      scope.tell({ peer: 'window' }, { type: 'FROM', where })
    }
    const at =
      (where, place) =>
      (...given) =>
        void says(where)(given[place])
    const asked = []
    const work = async (_input, { ask }) => void asked.push(await ask('log', 'COUNT', undefined))
    const kid = state()({ data: { told: 0 }, on: { ANY: (_e, { data }) => ({ data: { told: data.told + 1 } }) } })
    const all = define({
      data: { n: 0 },
      entered: at('entered', 0),
      on: {
        GO: at('on', 1),
        RAISE: (_event, { raise }) => raise({ type: 'INNER' }),
        ARM: (_event, { arm }) => arm('t'),
        KID: (_event, { tell, child }) => tell(child('kid'), { type: 'ANY' }),
        IN: () => ({ at: 'in' }),
      },
      internal: { INNER: at('internal', 1) },
      answers: (answer) => ({
        NOW: (_args, scope) => (says('answer')(scope), 'now'),
        SLOW: answer({
          prepare: (_args, scope) => (says('prepare')(scope), 1),
          work,
          done: at('answer done', 1),
        }),
      }),
      arms: { t: { after: 1, expired: at('expired', 0) } },
      holds: (hold) => ({
        h: hold({ acquire: () => 1, release: () => {}, acquired: at('acquired', 0) }),
        bad: hold({ acquire: () => 1, release: () => {}, failed: at('failed', 1) }),
      }),
      run: (run) => run({ work, progress: at('run progress', 1), done: at('run done', 1) }),
      follows: (follow) => ({ rows: follow({ feature: 'notes', view: 'all', updated: at('updated', 1) }) }),
      loads: (load) => ({ page: load({ work, progress: at('load progress', 1), done: at('load done', 1) }) }),
      starts: (start) => ({ kid: start({ state: kid }) }),
      initial: 'out',
      states: {
        out: {},
        in: { entered: at('inner entered', 0), write: (write) => write({ work, done: at('write done', 1) }) },
      },
    })
    const log = state()({
      data: { from: [] },
      on: { FROM: (event, { data }) => ({ data: { from: [...data.from, event.where] } }) },
      answers: { COUNT: (_args, { data }) => data.from.length },
    })

    const b = bench(kernel)
    b.start('pack/log', log)
    const started = b.start('pack/all', all)
    equal(only(started, 'follow').feature, 'pack/notes', 'the feature it follows is the one it resolved to')
    const [run, page] = of(started, 'launch')
    const [held, bad] = of(started, 'acquire').map((acquire) => acquire.hold)
    b.event('pack/all', 'GO')
    b.event('pack/all', 'RAISE')
    b.step({ kind: 'expired', timer: only(b.event('pack/all', 'ARM'), 'timer').timer })
    b.ask('pack/all', 'NOW', 'me')
    const slow = only(b.ask('pack/all', 'SLOW', 'you'), 'launch')
    b.settle(slow.work)
    b.step({ kind: 'acquired', hold: held, outcome: OK })
    b.step({ kind: 'acquired', hold: bad, outcome: { ok: false, failure: { kind: 'failed', message: 'no' } } })
    for (const launch of [run, page]) {
      b.step({ kind: 'progress', work: launch.work, updates: [1] })
      b.settle(launch.work)
    }
    b.step({ kind: 'view', follow: only(started, 'follow').follow, rows: [] })
    b.settle(only(b.event('pack/all', 'IN'), 'launch').work)
    b.event('pack/all', 'KID')

    const every = [
      'entered',
      'on',
      'internal',
      'expired',
      'answer',
      'prepare',
      'answer done',
      'acquired',
      'failed',
      'run progress',
      'run done',
      'load progress',
      'load done',
      'updated',
      'inner entered',
      'write done',
    ]
    equal(b.read('pack/log')?.data.from, every, 'each told the state the name resolves to, from where it is')
    equal(
      of(b.all, 'send').map((send) => [send.peer, send.event.where]),
      every.map((where) => ['pack/window', where]),
      'and the peer the name resolves to',
    )
    equal(b.read('pack/all/kid')?.data.told, 1, 'an address `child` gave is told as it is')
    equal(new Set(resolved), new Set(['log', 'window', 'notes']), 'and is not handed to resolve')

    // What work asks is asked of the name it resolves to
    const asks = []
    const scope = { signal: { aborted: false }, progress: () => {}, ask: async (to, ask) => (asks.push([to, ask]), OK) }
    return Promise.all([run, page, slow].map((launch) => launch.fn(launch.input, scope))).then(() => {
      equal(
        asks,
        Array(3).fill([{ root: 'pack/log' }, 'COUNT']),
        'by its own work, a read’s and an answer’s, as a root',
      )
      equal(asked, [OK, OK, OK], 'and is given how the ask ended')
    })
  })

  test(`${name}: a scope handed on by a spread has every member, in a handler and in work`, async () => {
    const define = defineNet({ resolve: (bare) => `pack/${bare}` }).state()
    const helper = (scope) => scope.tell({ peer: 'window' }, { type: 'FROM', n: scope.data.n })
    const seen = []
    const spread = define({
      data: { n: 1 },
      on: { GO: (_event, scope) => helper({ ...scope, extra: 1 }) },
      // Work with no `done`, which asks
      run: (run) =>
        run({
          work: async (_input, scope) => {
            const all = { ...scope }
            seen.push(typeof all.signal, typeof all.progress)
            await all.ask('log', 'X', undefined)
          },
        }),
    })
    const b = bench(kernel)
    const launch = only(b.start('pack/s', spread), 'launch')
    equal(only(b.event('pack/s', 'GO'), 'send'), { kind: 'send', peer: 'pack/window', event: { type: 'FROM', n: 1 } })
    const asks = []
    await launch.fn(launch.input, { signal: {}, progress: () => {}, ask: async (to) => void asks.push(to) })
    equal(
      [seen, asks],
      [['object', 'function'], [{ root: 'pack/log' }]],
      'work is handed all it was given, and asks by the name, as a root',
    )
  })

  test(`${name}: a name that resolve refuses fails its handler, though the handler caught it`, () => {
    const refusing = (bare) => {
      if (bare === 'nobody' || bare === 'nothing') throw new Error(`no feature ${bare}`)
      return `pack/${bare}`
    }
    const state = defineNet({ resolve: refusing }).state()({
      data: { n: 0 },
      on: {
        GO: (event, { tell, data }) => {
          try {
            // A peer that is text is resolved, whatever else of what was told cannot be read
            if (event.peer === 'trapped')
              tell(
                {
                  peer: 'nobody',
                  get started() {
                    throw new Error('unread')
                  },
                },
                { type: 'X' },
              )
            else if (event.peer) tell({ peer: 'nobody' }, { type: 'X' })
            else tell('nobody', { type: 'X' })
          } catch {
            // Caught, and it has failed all the same
          }
          try {
            tell('nothing', { type: 'X' })
          } catch {
            // A second, which is not the one the handler is failed by
          }
          tell({ peer: 'window' }, { type: 'X' })
          return { data: { n: data.n + 1 } }
        },
        FINE: (_event, { data }) => ({ data: { n: data.n + 1 } }),
      },
    })
    const b = bench(kernel)
    b.start('pack/s', state)
    for (const peer of [false, true, 'trapped']) {
      const refused = b.event('pack/s', { type: 'GO', peer })
      equal(
        [logOf(refused)?.handled.map((handled) => handled.outcome), of(refused, 'send'), b.read('pack/s')?.data.n],
        [['threw'], [], 0],
        'the handler has failed, and nothing it did is kept',
      )
      const defects = of(refused, 'defect').map((defect) => defect.message)
      equal(defects.length, 1, 'with one defect')
      equal(
        [defects[0].includes('no feature nobody'), defects[0].includes('no feature nothing')],
        [true, false],
        'which says what resolve said of the first name it refused',
      )
    }
    b.event('pack/s', 'FINE')
    equal(b.read('pack/s')?.data.n, 1, 'and the handler after it is not failed by it')
  })

  test(`${name}: an address child gave is told as it is by whoever holds it, and text is a name wherever it points`, () => {
    const resolved = []
    const define = defineNet({ resolve: (bare) => (resolved.push(bare), `pack/${bare}`) }).state()
    const counts = { data: { told: 0 }, on: { ANY: (_e, { data }) => ({ data: { told: data.told + 1 } }) } }
    const kid = state()(counts)
    // A sibling that is handed an address in an event, and tells it
    const hands = define({ data: {}, on: { SIB: (event, { tell }) => tell(event.to, { type: 'ANY' }) } })
    const gave = []
    const keeper = define({
      data: { kid: null, keys: ['a/b'] },
      starts: (start) => ({
        kid: start({ state: kid }),
        each: start({ each: 'keys', state: kid }),
        hands: start({ state: hands }),
      }),
      on: {
        KEEP: (_event, { child }) => {
          gave.push(Object.isFrozen(child('kid')))
          return { data: { kid: [child('kid'), child('each', 'a/b')] } }
        },
        TELL: (_event, { tell, data }) => data.kid.forEach((address) => tell(address, { type: 'ANY' })),
        HAND: (_event, { tell, child }) => tell(child('hands'), { type: 'SIB', to: child('kid') }),
        // Text is a name, though it is spelled as the address of a state this one started
        TEXT: (_event, { tell }) => tell('pack/p/kid', { type: 'ANY' }),
        PEER: (_event, { tell }) => tell({ peer: 'pack/p/x' }, { type: 'ANY' }),
      },
    })
    const b = bench(kernel)
    b.start('pack/p', keeper)
    b.start('pack/pack/p/kid', kid)
    b.event('pack/p', 'KEEP')
    const [first, second] = b.read('pack/p')?.data.kid ?? []
    equal(
      [first, second, gave],
      [{ started: 'pack/p/kid' }, { started: 'pack/p/each/a%2Fb' }, [true]],
      'what child gives says the address, and is no text',
    )
    b.event('pack/p', 'TELL')
    b.event('pack/p', 'TELL')
    equal(
      [b.read('pack/p/kid')?.data.told, b.read('pack/p/each/a%2Fb')?.data.told, resolved],
      [2, 2, []],
      'each is told, in a handler that did not ask for it, and resolve is handed neither',
    )
    b.event('pack/p', 'HAND')
    equal(
      [b.read('pack/p/kid')?.data.told, resolved],
      [3, []],
      'a state handed the address of one it did not start tells it as it is',
    )
    b.event('pack/p', 'TEXT')
    equal(
      [b.read('pack/pack/p/kid')?.data.told, b.read('pack/p/kid')?.data.told, resolved],
      [1, 3, ['pack/p/kid']],
      'and text is resolved, and tells the state its name resolves to',
    )
    equal(only(b.event('pack/p', 'PEER'), 'send').peer, 'pack/pack/p/x', 'as a peer written the same way is')
  })

  test(`${name}: work asks a peer by its name resolved, and a state its own started by the address it was handed`, async () => {
    const resolved = []
    const define = defineNet({
      resolve: (bare) => {
        if (bare === 'nobody') throw new Error('no feature nobody')
        resolved.push(bare)
        return `pack/${bare}`
      },
    }).state()
    const asked = []
    const scope = {
      signal: {},
      progress: () => {},
      ask: async (to, name, args) => (asked.push([to, name, args]), 'ended'),
    }
    const run = (targets) => {
      const def = define({
        data: {},
        run: (run) => run({ work: (_input, { ask }) => targets.map((to) => ask(to, 'GET', 1)) }),
      })
      const launch = only(bench(kernel).start('pack/s', def), 'launch')
      return launch.fn(launch.input, scope)
    }
    const kid = Object.freeze({ started: 'pack/s/kid' })
    const trapped = {
      peer: 'far',
      get started() {
        throw new Error('unread')
      },
    }
    const odd = [{ peer: 5 }, { started: 5 }, {}, null, 7]
    equal(await Promise.all(run(['notes', { peer: 'far' }, kid, trapped, ...odd])), Array(9).fill('ended'))
    equal(
      asked.map(([to]) => to),
      [{ root: 'pack/notes' }, { peer: 'pack/far' }, 'pack/s/kid', { peer: 'pack/far' }, ...odd],
      'a name, as a root, and a peer’s name are resolved, an address is asked as it is, and the rest is handed on to be refused',
    )
    equal(resolved, ['notes', 'far', 'far'], 'resolve is handed the names, and no address')
    equal(asked[1].slice(1), ['GET', 1], 'with the ask and its arguments as they were')
    let failed
    try {
      run([{ peer: 'nobody' }])
    } catch (error) {
      failed = error.message
    }
    equal(failed, 'no feature nobody', 'and a peer’s name that resolve refuses fails the work')
  })

  test(`${name}: what work asks is resolved whatever the name, and a name resolve refuses fails the work`, async () => {
    const refusing = (bare) => {
      if (bare === 'Bad Name' || bare === 'worse') throw new Error(`"${bare}" is not a ref`)
      return `pack/${bare}`
    }
    const define = defineNet({ resolve: refusing }).state()
    const went = []
    /** Work that asks each name in turn, catches what an ask throws, and goes on. */
    const asking = (names, how) =>
      define({
        data: {},
        run: (run) =>
          run({
            work: (_input, { ask }) => {
              const each = names.map((to) => {
                try {
                  return ask(to, 'X', undefined)
                } catch (error) {
                  went.push(`caught ${error.message}`)
                  return 'refused'
                }
              })
              return how(each)
            },
          }),
      })
    const asks = []
    const scope = { signal: {}, progress: () => {}, ask: async (to) => (asks.push(to), OK) }
    const run = (def) => {
      const launch = only(bench(kernel).start('pack/s', def), 'launch')
      return launch.fn(launch.input, scope)
    }
    const all = (each) => Promise.all(each)
    equal(await run(asking(['other/log'], all)), [OK], 'work whose names resolve gives what it gave')
    equal(asks, [{ root: 'pack/other/log' }], 'having asked a name with a `/` resolved as any is, as a root')
    equal(run(asking([], () => 7)), 7, 'and work that gives a value at once gives it at once')

    /** How work ended: what it gave, or what it failed with, thrown as it was called or once it had settled. */
    const ending = async (def) => {
      try {
        return await run(def)
      } catch (error) {
        return `failed: ${error.message}`
      }
    }
    equal(
      await ending(asking(['log', 'Bad Name', 'worse', 'log'], all)),
      'failed: "Bad Name" is not a ref',
      'work that caught a refused name has failed, with the first refused',
    )
    equal(went, ['caught "Bad Name" is not a ref', 'caught "worse" is not a ref'], 'each ask of one threw')
    equal(asks, [{ root: 'pack/other/log' }, { root: 'pack/log' }, { root: 'pack/log' }], 'and nobody was asked it')
    // Work that asks the name only once it has awaited something has failed when it settles
    const hooked = define({
      data: {},
      run: (run) =>
        run({
          work: async (_input, { ask }) => {
            await ask('log', 'X', undefined)
            try {
              await ask('worse', 'X', undefined)
            } catch {
              // Caught, once it had awaited
            }
            return 'went on'
          },
        }),
    })
    equal(await ending(hooked), 'failed: "worse" is not a ref', 'and so has work that asked it after it had awaited')
    // Work that asks it before it yields rejects, and its rejection is the one thing to hear
    const unheard = []
    const hears = (error) => void unheard.push(error.message)
    process.on('unhandledRejection', hears)
    const first = define({
      data: {},
      run: (run) => run({ work: async (_input, { ask }) => (await ask('Bad Name', 'X', undefined), 1) }),
    })
    const launch = only(bench(kernel).start('pack/s', first), 'launch')
    const settled = launch.fn(launch.input, scope)
    equal(typeof settled?.then, 'function', 'work that gives a promise gives one, whatever it asked')
    equal(await ending(first), 'failed: "Bad Name" is not a ref', 'as has work that asked it before it awaited')
    await settled.catch(() => {})
    await new Promise((resolve) => setImmediate(resolve))
    process.off('unhandledRejection', hears)
    equal(unheard, [], 'and nothing it rejected with is left unheard')
    equal(await ending(asking(['worse'], () => 7)), 'failed: "worse" is not a ref', 'and work that gives a value')
    equal(await run(asking(['log'], all)), [OK], 'and work launched after it is not failed by it')
  })

  test(`${name}: what is neither a name, a peer nor an address is refused as it is by a state with no net`, () => {
    const resolved = []
    const throwing = () => Object.defineProperty({}, 'peer', { get: () => ok(false, 'its peer cannot be read') })
    const none = [
      undefined,
      null,
      5,
      true,
      {},
      [],
      { peer: 5 },
      { started: 5 },
      { peer: undefined },
      { started: { peer: 'far' } },
      { started: 'pack/kid', peer: 5 },
      throwing(),
    ]
    const telling = (make) =>
      make({
        data: { n: 0 },
        on: {
          GO: (event, { tell, data }) => {
            try {
              tell(none[event.at], { type: 'X' })
            } catch {
              // Caught, and it has failed all the same
            }
            return { data: { n: data.n + 1 } }
          },
        },
      })
    const ends = (def) => {
      const b = bench(kernel)
      b.start('pack/s', def)
      return none.map((_to, at) => {
        const out = b.event('pack/s', { type: 'GO', at })
        return [logOf(out)?.handled.map((handled) => handled.outcome), of(out, 'defect').length, of(out, 'send')]
      })
    }
    const plain = ends(telling(state()))
    equal(
      ends(telling(defineNet({ resolve: (bare) => (resolved.push(bare), `pack/${bare}`) }).state())),
      plain,
      'each ends as it does there',
    )
    equal(
      [plain.every(([outcomes, defects]) => outcomes[0] === 'threw' && defects === 1), resolved],
      [true, []],
      'which is as a handler that has failed, and nothing of it is handed to resolve',
    )
  })

  test(`${name}: a feature that is no text is refused as it is by a state with no net`, () => {
    const follows = (make) =>
      make({ follows: (follow) => ({ r: follow({ feature: 7, view: 'all', updated: () => {} }) }) })
    const started = (def) => of(bench(kernel).start('pack/s', def), 'defect').map((defect) => defect.message)
    let plain
    let named
    try {
      plain = started(follows(state()))
    } catch (error) {
      plain = error.message
    }
    try {
      named = started(follows(defineNet({ resolve: (bare) => `pack/${bare}` }).state()))
    } catch (error) {
      named = error.message
    }
    equal(named, plain, 'what it is told is what the other is told')
    throws(() => equal(plain, []), 'and it is told something')
  })

  test(`${name}: two-phase answers, what an answer forwards to and what runs at exit resolve names as a handler does`, async () => {
    const resolved = []
    const define = defineNet({ resolve: (bare) => (resolved.push(bare), `pack/${bare}`), peers: { far: true } }).state()
    const asked = []
    const scope = { signal: {}, progress: () => {}, ask: async (to) => (asked.push(to), { ok: true, value: 3 }) }
    const kid = state()({ data: { n: 7 } })
    const read = []
    const def = define({
      initial: 'a',
      starts: (start) => ({ kid: start({ state: kid }) }),
      answers: (answer) => ({
        WORK: answer({
          work: (_input, { ask }) => ask('notes', 'GET', 1),
          done: (_outcome, { tell, forward }) => {
            tell({ peer: 'window' }, { type: 'GOT' })
            return forward({ peer: 'far' })
          },
        }),
        FORWARD: (_args, { forward }) => forward('notes'),
        PEER: (_args, { forward }) => forward('far'),
        KID: (_args, { forward, child }) => forward(child('kid')),
        FAILS: answer({
          work: () => {
            throw new Error('no')
          },
          done: (_outcome, { tell, forward }) => {
            tell({ peer: 'window' }, { type: 'FAILED' })
            return forward('notes')
          },
        }),
        BESIDE: (_args, { forward }) => answered(forward('notes')),
        TWO: answer({ work: () => 1, done: (_out, { forward }) => forward('notes') }),
      }),
      on: { READ: (_event, scope) => void read.push(scope.read(scope.child('kid'))?.data) },
      states: {
        a: {
          exit: ({ tell }) => tell({ peer: 'window' }, { type: 'BYE' }),
          on: { LEAVE: () => ({ at: 'b' }) },
        },
        b: {
          exit: ({ tell }) => tell({ peer: 'window' }, { type: 'LEFT' }),
          on: { BACK: () => ({ at: 'a' }) },
        },
      },
    })
    const b = bench(kernel)
    b.start('pack/s', def)
    const run = async (out) => {
      const launch = only(out, 'launch')
      return [launch.work, await launch.fn(launch.input, scope)]
    }

    const [first, value] = await run(b.ask('pack/s', 'WORK', 'me'))
    equal([asked, value], [[{ root: 'pack/notes' }], { ok: true, value: 3 }], 'two-phase work asks the name resolved')
    const then = b.settle(first, { ok: true, value: 3 })
    equal(only(then, 'send').peer, 'pack/window', 'and done tells the name resolved')
    await run(then)
    equal(asked.at(-1), { peer: 'pack/far' }, 'as does what done forwards to')

    asked.length = 0
    resolved.length = 0
    const [forwarded] = await run(b.ask('pack/s', 'FORWARD', 'me'))
    equal(
      [asked, resolved],
      [[{ root: 'pack/notes' }], ['notes']],
      'a forward asks the name resolved, as a root, and resolves it once',
    )
    equal(only(b.settle(forwarded, { ok: true, value: { ok: true, value: 3 } }), 'answer').outcome, {
      ok: true,
      value: 3,
    })
    asked.length = 0
    resolved.length = 0
    await run(b.ask('pack/s', 'KID', 'me'))
    equal([asked, resolved], [['pack/s/kid'], []], 'and one to a state its own started asks that address')
    asked.length = 0
    resolved.length = 0
    await run(b.ask('pack/s', 'PEER', 'me'))
    equal([asked, resolved], [[{ peer: 'pack/far' }], ['far']], 'and one to a peer by its name asks that peer')

    b.event('pack/s', 'READ')
    equal(read, [{ n: 7 }], 'a read of what child gave reads that state')
    equal(only(b.event('pack/s', 'LEAVE'), 'send').peer, 'pack/window', 'and an exit tells the name resolved')
    equal(only(b.event('pack/s', 'BACK'), 'send').peer, 'pack/window', 'each time')

    asked.length = 0
    const failing = only(b.ask('pack/s', 'FAILS', 'me'), 'launch').work
    const failed = b.settle(failing, { ok: false, failure: { kind: 'failed', message: 'no' } })
    equal(only(failed, 'send').peer, 'pack/window', 'done on failed work tells the name resolved')
    await run(failed)
    equal(asked, [{ root: 'pack/notes' }], 'and what it forwards to asks it')

    asked.length = 0
    await run(b.ask('pack/s', 'BESIDE', 'me'))
    equal(asked, [{ root: 'pack/notes' }], 'a forward beside answered(...) asks the name resolved')

    asked.length = 0
    const two = only(b.ask('pack/s', 'TWO', 'me'), 'launch').work
    await run(b.settle(two, { ok: true, value: 1 }))
    equal(asked, [{ root: 'pack/notes' }], 'as does what a two-phase answer’s done forwards')
  })

  test(`${name}: a name is resolved once, whatever the state declares`, async () => {
    // A state may declare calls, timers for each key, both or neither, and each changes how the door hands its
    // handlers to a kernel
    const declares = {
      neither: {},
      calls: { calls: ({ single }) => ({ go: single({ work: () => 1 }) }) },
      'timers for each key': { arms: ({ each }) => ({ t: each({ after: 1 }) }) },
      both: {
        calls: ({ single }) => ({ go: single({ work: () => 1 }) }),
        arms: ({ each }) => ({ t: each({ after: 1 }) }),
      },
    }
    for (const [declared, more] of Object.entries(declares)) {
      const resolved = []
      const define = defineNet({
        resolve: (bare) => (resolved.push(bare), `pack/${bare}`),
        peers: { svc: true },
      }).state()
      const asked = []
      const scope = { signal: {}, progress: () => {}, ask: async (to) => (asked.push(to), { ok: true, value: 3 }) }
      const asks = async ({ ask }) => [await ask('svc', 'GET'), await ask({ peer: 'svc' }, 'GET')]
      const def = define({
        data: {},
        ...more,
        on: {
          TELL: (_event, { tell }) => (tell('svc', { type: 'BY_NAME' }), tell({ peer: 'svc' }, { type: 'AS_PEER' })),
        },
        answers: (answer) => ({
          BY_NAME: (_args, { forward }) => forward('svc'),
          AS_PEER: (_args, { forward }) => forward({ peer: 'svc' }),
          ROOT: (_args, { forward }) => forward('log'),
          DONE_FWD: answer({
            work: () => 1,
            done: (_outcome, { forward }) => forward('svc'),
          }),
          WORK: answer({ work: (_input, given) => asks(given), done: (outcome) => outcome }),
        }),
      })
      const b = bench(kernel)
      b.start('pack/s', def)
      /** What the work a step launches asks, and the names resolved from the step on. */
      const asking = async (stepped) => {
        asked.length = 0
        resolved.length = 0
        const launch = only(stepped(), 'launch')
        await launch.fn(launch.input, scope)
        return [[...asked], [...resolved]]
      }
      const peer = { peer: 'pack/svc' }
      equal(
        await asking(() => b.ask('pack/s', 'BY_NAME', 'me')),
        [[peer], ['svc']],
        `${declared}: a forward to a peer by its name asks that peer at the name resolved, resolved once`,
      )
      equal(
        await asking(() => b.ask('pack/s', 'AS_PEER', 'me')),
        [[peer], ['svc']],
        `${declared}: and one to it as { peer }`,
      )
      equal(
        await asking(() => b.ask('pack/s', 'ROOT', 'me')),
        [[{ root: 'pack/log' }], ['log']],
        `${declared}: and one to a state of the net asks it as a root`,
      )
      const doneFwd = only(b.ask('pack/s', 'DONE_FWD', 'me'), 'launch').work
      equal(
        await asking(() => b.settle(doneFwd, { ok: true, value: 1 })),
        [[peer], ['svc']],
        `${declared}: as does a forward returned from done`,
      )
      equal(
        await asking(() => b.ask('pack/s', 'WORK', 'me')),
        [
          [peer, peer],
          ['svc', 'svc'],
        ],
        `${declared}: work asks the peer by its name and as { peer }, each at the name resolved once`,
      )
      resolved.length = 0
      equal(
        of(b.event('pack/s', 'TELL'), 'send').map((sent) => [sent.peer, sent.event.type]),
        [
          ['pack/svc', 'BY_NAME'],
          ['pack/svc', 'AS_PEER'],
        ],
        `${declared}: and a tell to the peer by its name and as { peer } tells it at the name resolved`,
      )
      equal(resolved, ['svc', 'svc'], `${declared}: each told once`)
    }
  })

  test(`${name}: a definition given no resolve tells the names it wrote`, () => {
    const kid = state()({ data: { told: 0 }, on: { ANY: (_e, { data }) => ({ data: { told: data.told + 1 } }) } })
    const gave = []
    const plain = defineNet().state()({
      starts: (start) => ({ kid: start({ state: kid }) }),
      on: {
        GO: (_event, { tell }) => tell({ peer: 'window' }, { type: 'HI' }),
        KID: (_event, { tell, child }) => (gave.push(child('kid')), tell(child('kid'), { type: 'ANY' })),
      },
    })
    const b = bench(kernel)
    b.start('s', plain)
    equal(only(b.event('s', 'GO'), 'send').peer, 'window', 'as it wrote it')
    b.event('s', 'KID')
    equal(b.read('s/kid')?.data.told, 1, 'and a state it started by the address child gave')
    equal(gave, [{ started: 's/kid' }], 'which is the value a net’s types say it is')
  })

  test(`${name}: a definition with no net is given what child gives as one in a net is, and reaches the child by it`, async () => {
    const kid = state()({
      data: { told: 0 },
      on: { ANY: (_e, { data }) => ({ data: { told: data.told + 1 } }) },
      answers: { GET: () => 1 },
    })
    const gave = []
    const read = []
    const asked = []
    const plain = state()({
      data: { keys: ['a/b'] },
      starts: (start) => ({ kid: start({ state: kid }), each: start({ each: 'keys', state: kid }) }),
      calls: ({ single }) => ({
        get: single({ work: (_input, { ask }) => ask(gave[0], 'GET', {}), done: () => undefined }),
      }),
      on: {
        GIVE: (_event, { child }) => void gave.push(child('kid'), child('each', 'a/b')),
        TELL: (_event, { tell }) => gave.forEach((address) => tell(address, { type: 'ANY' })),
        READ: (_event, { read: reading }) => void read.push(...gave.map((address) => reading(address)?.data.told)),
        ASK: (_event, { call }) => call('get'),
        // The text it holds is the address it spells, as any text is with no net
        TEXT: (_event, { tell }) => tell(gave[0].started, { type: 'ANY' }),
      },
      answers: { FORWARD: (_args, { forward, child }) => forward(child('kid')) },
    })
    const b = bench(kernel)
    b.start('s', plain)
    b.event('s', 'GIVE')
    equal(
      [gave, gave.every((address) => Object.isFrozen(address))],
      [[{ started: 's/kid' }, { started: 's/each/a%2Fb' }], true],
      'what child gives says the address, frozen, and is no text',
    )
    b.event('s', 'TELL')
    b.event('s', 'TEXT')
    b.event('s', 'READ')
    equal(read, [2, 1], 'each is told and read by it, and the text it holds tells the same state')
    const work = only(b.event('s', 'ASK'), 'launch')
    await work.fn(work.input, { signal: {}, progress: () => {}, ask: async (to) => (asked.push(to), OK) })
    const forward = only(b.ask('s', 'FORWARD', 'me'), 'launch')
    await forward.fn(forward.input, { signal: {}, progress: () => {}, ask: async (to) => (asked.push(to), OK) })
    equal(asked, ['s/kid', 's/kid'], 'and work asks it, and a forward to it asks it, by its address')
  })

  test(`${name}: defineNet shares peers and resolve across net.define and net.state`, () => {
    const net = defineNet({ peers: { git: true } })
    ok(Object.isFrozen(net), 'defineNet returns a frozen net')
    ok(Object.isFrozen(net.peers), 'defineNet freezes its peer list')
    equal(net.peers, ['git'])
    equal(net.resolve('editor'), 'editor')
    const s1 = net.define('editor')()({
      data: { n: 0 },
      on: { GO: (_e, { tell }) => void tell('git', { type: 'SYNC' }) },
    })
    const s2 = net.state()({
      data: { n: 0 },
      on: { GO: (_e, { tell }) => void tell('editor', { type: 'PING' }) },
    })
    equal(peersOf(s1), ['git'])
    equal(peersOf(s2), ['git'])
    const b = bench(kernel)
    b.start('editor', s1)
    equal(only(b.event('editor', 'GO'), 'send').peer, 'git')

    const packNet = defineNet({ peers: { git: true }, resolve: (bare) => `pack/${bare}` })
    equal(packNet.peers, ['pack/git'])
    equal(packNet.resolve('editor'), 'pack/editor')
    const p1 = packNet.define('editor')()({
      data: { n: 0 },
      on: {
        GO: (_e, { tell }) => void tell('git', { type: 'SYNC' }),
        PING: (_e, { data }) => ({ data: { n: data.n + 1 } }),
      },
    })
    const p2 = packNet.state()({
      data: { n: 0 },
      on: { GO: (_e, { tell }) => void tell('editor', { type: 'PING' }) },
    })
    equal(peersOf(p1), ['pack/git'])
    equal(peersOf(p2), ['pack/git'])
    const pb = bench(kernel)
    pb.start('pack/editor', p1)
    equal(only(pb.event('pack/editor', 'GO'), 'send').peer, 'pack/git')
    pb.start('pack/helper', p2)
    pb.event('pack/helper', 'GO')
    equal(pb.read('pack/editor').data.n, 1, 'net.state resolves bare system names with the shared resolve')
  })
}
