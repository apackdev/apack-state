// What a state holds outside the kernel: acquired after it is entered, released when it is left, and waited for.
import { define, type AnyEvent, type Data, type Output } from '../contract/index.ts'
import { bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const OK = { ok: true } as const

export const held: readonly Case[] = [
  // holds: held.follows-fields
  {
    name: 'a changing hold selects the final tuple once even on a halted step, and can recover after an invalid tuple',
    run: (kernel) => {
      const selected: unknown[] = []
      const b = bench(kernel, { limits: { budget: 2 } })
      const first = b.start(
        's',
        define({
          data: { key: 'A', ignored: 0 },
          holds: {
            item: {
              from: ['key'],
              args: (d) => {
                selected.push(d['key'])
                return d['key'] === '!' ? d['ignored'] : { name: String(d['key']).toUpperCase() }
              },
              acquire() {},
              update() {},
              release() {},
            },
          },
          on: {
            SET: (e) => ({ data: { key: (e as AnyEvent & { key: string }).key } }),
            OTHER: () => ({ data: { ignored: 2 } }),
            STAGE: (_, { raise }) => {
              raise({ type: 'NEXT' })
              return { data: { key: 'interim' } }
            },
          },
          internal: {
            NEXT: (_, { raise }) => {
              raise({ type: 'NEXT' })
              return { data: { key: 'B' } }
            },
          },
        }),
      )
      const hold = only(first, 'acquire').hold
      b.step({ kind: 'acquired', hold, outcome: OK })
      b.event('s', 'OTHER')
      const set = (key: string) => b.event('s', { type: 'SET', key } as AnyEvent)
      equal(of(set('a'), 'update'), [], 'structurally equal')
      const halted = b.event('s', 'STAGE')
      const { operation, input } = only(halted, 'update')
      equal(
        [input, only(halted, 'availability').revision, selected],
        [{ name: 'B' }, 2, ['A', 'a', 'B']],
        'no intermediate input',
      )
      only(halted, 'defect')
      b.step({ kind: 'updated', hold, operation, outcome: OK })
      const invalid = set('!')
      only(invalid, 'defect')
      equal(only(invalid, 'availability').status, 'failed', 'an undeclared read revokes readiness')
      equal(of(set('!'), 'defect'), [], 'no retry of an unchanged failure')
      const back = only(set('B'), 'availability')
      equal([back.revision, back.status], [4, 'ready'], 'the same healthy handle can serve a fresh revision')
    },
  },
  // holds: held.serial-updates
  {
    name: 'only an update skipped before entry can keep the original applied selection',
    run: (kernel) => {
      for (const skipped of [true, false]) {
        const b = bench(kernel)
        const state = define({
          data: { k: 'A' },
          holds: { h: { from: ['k'], args: (d) => d['k'], acquire() {}, update() {}, release() {} } },
          on: { B: () => ({ data: { k: 'B' } }), A: () => ({ data: { k: 'A' } }) },
        })
        const hold = only(b.start('s', state), 'acquire').hold
        b.step({ kind: 'acquired', hold, outcome: OK })
        const op = only(b.event('s', 'B'), 'update').operation
        equal(only(b.event('s', 'A'), 'availability').supersede, op, 'cancel B')
        const late = {
          kind: 'updated',
          hold,
          operation: op,
          outcome: OK,
          ...(skipped ? { skipped: true as const } : {}),
        } as const
        const landed = b.step(late)
        equal(
          of(landed, 'update').map((call) => call.input),
          skipped ? [] : ['A'],
          'restore even if the adapter fulfilled',
        )
        equal(of(b.step(late), 'update'), [], 'settle once')
        const stop = b.stop('s')
        const ready = skipped
          ? stop
          : b.step({ kind: 'updated', hold, operation: only(landed, 'update').operation, outcome: OK })
        only(ready, 'release')
        only(b.step({ kind: 'released', hold, outcome: OK }), 'stopped')
      }
    },
  },
  // holds: held.confirmed-handoff
  {
    name: 'a failed or malformed release blocks all later targets, even the original selection',
    run: (kernel) => {
      for (const outcome of [OK, {}, { ok: false, failure: { kind: 'failed', message: 'busy' } }]) {
        const b = bench(kernel)
        const hold = only(
          b.start(
            's',
            define({
              data: { k: 'A' },
              holds: { h: { from: ['k'], args: (d) => d['k'], acquire() {}, release() {} } },
              on: { B: () => ({ data: { k: 'B' } }), A: () => ({ data: { k: 'A' } }) },
            }),
          ),
          'acquire',
        ).hold
        b.step({ kind: 'acquired', hold, outcome: OK })
        only(b.event('s', 'B'), 'release')
        equal(of(b.event('s', 'A'), 'acquire'), [], 'retirement is irreversible')
        const next = b.step({ kind: 'released', hold, outcome: outcome as typeof OK })
        if (outcome === OK) {
          const fresh = only(next, 'acquire')
          ok(fresh.hold !== hold && fresh.input === 'A', 'reacquire A')
        } else {
          only(next, 'defect')
          equal(of(next, 'acquire'), [], 'no handoff')
          equal(of(b.event('s', 'B'), 'acquire'), [], 'no recovery by changing arguments')
          only(b.stop('s'), 'stopped')
        }
      }
    },
  },
  // holds: held.operation-owner
  {
    name: 'a quarantined acquire returns any handle once without publishing a successful acquisition',
    run: (kernel) => {
      const told: string[] = []
      const state = define({
        holds: {
          h: {
            acquire: () => undefined,
            release: () => {},
            acquired: () => void told.push('acquired'),
            failed: () => void told.push('failed'),
          },
        },
      })
      for (const ok of [true, false]) {
        const b = bench(kernel)
        const hold = only(b.start('s', state), 'acquire').hold
        const outcome = ok ? OK : ({ ok: false, failure: { kind: 'failed', message: 'skipped' } } as const)
        const input = { kind: 'acquired', hold, outcome, retire: true } as const
        equal(of(b.step(input), 'release').length, ok ? 1 : 0, 'release depends on the actual result')
        equal(of(b.step(input), 'release'), [], 'late repeat is ignored')
        const stopped = b.stop('s')
        equal(of(stopped, 'release'), [], 'exit cannot repeat the release')
        equal(of(stopped, 'stopped').length, ok ? 0 : 1, 'a stop waits for exactly one obligation')
        if (ok) only(b.step({ kind: 'released', hold, outcome: OK }), 'stopped')
        equal(told, [], 'no adapter handler on a port fault or a skip')
      }
    },
  },
  // holds: held.declared
  // holds: step.withdraws-what-it-ends
  {
    name: 'what a state its own step enters and leaves holds is not acquired, and what one entered before is aborted',
    run: (kernel) => {
      const told: string[] = []
      const state = define({
        initial: 'a',
        on: { OPEN: () => ({ at: 'open' }), PASS: (_event, { raise }) => (raise({ type: 'SHUT' }), { at: 'open' }) },
        states: {
          a: {},
          open: {
            holds: {
              first: { acquire: () => {}, release: () => {}, acquired: () => void told.push('first') },
              second: { acquire: () => {}, release: () => {}, failed: () => void told.push('second') },
            },
            internal: { SHUT: () => ({ at: 'a' }) },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const before = kernel.size(b.config)
      const passed = b.event('s', 'PASS')
      equal(
        [of(passed, 'acquire'), of(passed, 'abort'), of(passed, 'release'), b.read('s')?.at],
        [[], [], [], 'a'],
        'a state entered and left in one step acquires nothing, and has nothing to abort or release',
      )
      ok(kernel.idle(b.config) && kernel.size(b.config) === before, 'and nothing is owed or kept for it')
      const acquiring = of(b.event('s', 'OPEN'), 'acquire').map((acquire) => acquire.hold)
      equal(
        of(b.event('s', 'PASS'), 'abort').map((abort) => abort.id),
        acquiring,
        'what a state entered before is still acquiring is aborted',
      )
      equal(told, [], 'and none of them is told anything')

      // A step that takes back what a step before set, and begins and keeps more, beside what it withdraws
      const mixed = define({
        initial: 'a',
        arms: { kept: { after: 5, expired: () => {} }, gone: { after: 1, expired: () => {} } },
        on: { ARM: (_event, { arm }) => arm('kept') },
        internal: { DROP: (_event, { arm, disarm }) => (disarm('kept'), arm('gone'), disarm('gone')) },
        states: {
          a: { on: { OPEN: () => ({ at: 'open' }) } },
          open: {
            holds: { h: { acquire: () => {}, release: () => {} } },
            setup: ({ raise }) => raise({ type: 'DROP' }),
          },
        },
      })
      const m = bench(kernel)
      m.start('m', mixed)
      const set = only(m.event('m', 'ARM'), 'timer').timer
      const opened = m.event('m', 'OPEN')
      equal(
        [of(opened, 'acquire').length, of(opened, 'untimer').map((untimer) => untimer.timer), of(opened, 'timer')],
        [1, [set], []],
        'what it keeps is acquired, what a step before set is taken back, and only what it withdrew is not sent',
      )

      const p = bench(kernel)
      p.start('s', state)
      p.event('s', 'PASS')
      equal(of(p.stop('s'), 'stopped').length, 1, 'and a stop waits for none of what was withdrawn')
    },
  },

  // holds: held.released-in-order
  {
    name: 'leaving a state aborts what it was still acquiring, as declared, then releases what it holds, as it came to',
    run: (kernel) => {
      const one = { acquire: () => {}, release: () => {} }
      const state = define({
        initial: 'open',
        states: {
          open: { holds: { a: one, b: one, c: one, d: one, e: one }, on: { CLOSE: () => ({ at: 'closed' }) } },
          closed: {},
        },
      })
      const b = bench(kernel)
      const [a, second, c, d, e] = of(b.start('s', state), 'acquire').map((acquire) => acquire.hold)
      for (const hold of [d, second, e]) b.step({ kind: 'acquired', hold: hold as number, outcome: { ok: true } })
      const left = b.event('s', 'CLOSE')
      equal(
        left
          .filter((output) => output.kind === 'abort' || output.kind === 'release')
          .map((output) => {
            if (output.kind === 'abort') return ['abort', output.id]
            return output.kind === 'release' ? ['release', output.hold] : []
          }),
        [
          ['abort', a],
          ['abort', c],
          ['release', d],
          ['release', second],
          ['release', e],
        ],
        'the two still being acquired, in the order declared, then the three held, in the order they came to be',
      )
    },
  },

  // holds: held.released-in-order
  {
    name: 'what is given back as a state is left says what is given back just before it, on that exit and no other',
    run: (kernel) => {
      const no = { ok: false, failure: { kind: 'failed', message: 'stuck' } } as const
      const one = { acquire: () => {}, release: () => {} }
      const moving = { ...one, from: ['key'], args: (data: Data) => data['key'] }
      const inner = {
        slow: one,
        slowly: moving,
        odd: { ...one, private: true as const },
        one,
        updated: { ...moving, update: () => {} },
        stuck: moving,
        moved: moving,
        last: one,
      }
      const state = define({
        data: { key: 'A' },
        on: { SET: () => ({ data: { key: 'B' } }) },
        holds: { outer: one },
        initial: 'in',
        states: { in: { holds: inner } },
      })
      const b = bench(kernel)
      const ids = (outputs: readonly Output[]) => of(outputs, 'acquire').map(({ hold }) => hold)
      const [outer, slow, slowly, odd, first, updated, stuck, moved, last] = ids(b.start('s', state)) as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ]
      const [other, another] = ids(b.start('t', define({ holds: { one, two: one } }))) as [number, number]
      const obtained = (hold: number, more = {}) =>
        of(b.step({ kind: 'acquired', hold: hold, outcome: OK, ...more }), 'release')
      for (const hold of [outer, first, updated, stuck, moved]) obtained(hold)
      equal(
        obtained(odd, { retire: true }).map(({ hold, after }) => [hold, after]),
        [[odd, undefined]],
        'one that was not confirmed is given back at once',
      )
      for (const hold of [last, other, another]) obtained(hold)
      const changed = b.event('s', 'SET')
      equal(
        of(changed, 'release').map(({ hold, after }) => [hold, after]),
        [
          [stuck, undefined],
          [moved, undefined],
        ],
        'and what a change lets go of is on no exit',
      )
      b.step({ kind: 'released', hold: stuck, outcome: no })
      equal(
        b
          .stop()
          .flatMap((output) =>
            output.kind === 'release' || output.kind === 'availability' ? [[output.hold, output.after]] : [],
          ),
        [
          [other, undefined],
          [another, other],
          [slowly, undefined],
          [first, undefined],
          [updated, first],
          [stuck, undefined],
          [moved, updated],
          [last, moved],
          [outer, last],
        ],
        'each in the order it came to be held, innermost first, and after nothing that is not there',
      )
      const { operation } = only(changed, 'update')
      equal(
        of(b.step({ kind: 'updated', hold: updated, operation, outcome: OK }), 'release').map(({ hold }) => hold),
        [updated, last, outer],
        'and what waits for an update is given back in that order too',
      )
      equal(
        obtained(slow).map(({ hold, after }) => [hold, after]),
        [[slow, undefined]],
        'and what was still being acquired as it lands',
      )
    },
  },

  // holds: held.declared
  {
    name: 'what a state holds is acquired by an output of the step that enters it, and released when it is left',
    run: (kernel) => {
      const told: string[] = []
      const acquire = (): void => {}
      const release = (): void => {}
      const state = define({
        data: { dir: '/x' },
        initial: 'closed',
        states: {
          closed: { on: { OPEN: () => ({ at: 'open' }) } },
          open: {
            on: { CLOSE: () => ({ at: 'closed' }) },
            holds: {
              watcher: {
                args: (data) => ({ dir: data['dir'] }),
                acquire,
                release,
                acquired: () => void told.push('acquired'),
                failed: (failure) => {
                  told.push(failure.message)
                  return { at: 'closed' }
                },
              },
            },
          },
        },
      })
      const b = bench(kernel)
      equal(of(b.start('s', state), 'acquire'), [], 'nothing is acquired before its state is entered')

      const acquiring = only(b.event('s', 'OPEN'), 'acquire')
      ok(acquiring.fn === acquire, 'entering the state gives an output that names what to acquire with')
      ok(acquiring.release === release, 'and what to give it back with, should no step ever ask')
      equal(acquiring.input, { dir: '/x' }, 'and what its args make of the data')
      equal(told, [], 'and the state is not told it is held yet')

      const acquired = b.step({ kind: 'acquired', hold: acquiring.hold, outcome: OK })
      equal(told, ['acquired'], 'once it is acquired the state is told')
      equal(logOf(acquired)?.handled, [{ ref: 's', kind: 'acquired', name: 'watcher', outcome: 'ok' }], 'in a step')

      const releasing = only(b.event('s', 'CLOSE'), 'release')
      equal(releasing.hold, acquiring.hold, 'leaving the state releases what it held')
      ok(releasing.fn === release, 'with the release it declares')

      const second = only(b.event('s', 'OPEN'), 'acquire').hold
      b.step({
        kind: 'acquired',
        hold: second,
        outcome: { ok: false, failure: { kind: 'failed', message: 'no such dir' } },
      })
      equal(told, ['acquired', 'no such dir'], 'an acquire that fails is told to the state')
      equal(b.read('s')?.at, 'closed', 'which may move')
      equal(
        of(b.all, 'release').map((output) => output.hold),
        [acquiring.hold],
        'and nothing that was not acquired is released',
      )
    },
  },

  // holds: held.release-is-awaited
  {
    name: 'a release is waited for by whatever waits for its state to be gone',
    run: (kernel) => {
      const state = define({ holds: { thing: { acquire: () => {}, release: () => {} } } })
      const b = bench(kernel)

      const first = only(b.start('s', state), 'acquire').hold
      ok(!kernel.idle(b.config), 'the system is not idle while it acquires')
      b.step({ kind: 'acquired', hold: first, outcome: OK })
      ok(kernel.idle(b.config), 'and is once it holds')
      const stopping = b.stop('s')
      equal(only(stopping, 'release').hold, first, 'a stop releases what is held')
      equal(of(stopping, 'stopped'), [], 'and has not finished')
      ok(!kernel.idle(b.config), 'nor is the system idle')
      equal(
        of(b.step({ kind: 'released', hold: first, outcome: OK }), 'stopped').length,
        1,
        'until the release has ended',
      )
      ok(kernel.idle(b.config), 'when it is')

      // Left while it is being acquired: what comes of the acquire is released, and that is waited for too
      const second = only(b.start('s', state), 'acquire').hold
      const early = b.stop('s')
      equal(of(early, 'abort'), [{ kind: 'abort', id: second }], 'a state left while it acquires aborts the acquire')
      equal([of(early, 'release'), of(early, 'stopped')], [[], []], 'releases nothing yet and has not finished')
      const late = b.step({ kind: 'acquired', hold: second, outcome: OK })
      equal(only(late, 'release').hold, second, 'what the acquire then gives is released')
      equal(of(late, 'stopped'), [], 'and the stop still waits')
      equal(of(b.step({ kind: 'released', hold: second, outcome: OK }), 'stopped').length, 1, 'for that release')

      const third = only(b.start('s', state), 'acquire').hold
      b.stop('s')
      const failed = b.step({
        kind: 'acquired',
        hold: third,
        outcome: { ok: false, failure: { kind: 'failed', message: 'no' } },
      })
      equal(
        [of(failed, 'release').length, of(failed, 'stopped').length],
        [0, 1],
        'an acquire that fails after its state has gone releases nothing, and the stop finishes',
      )
    },
  },

  // holds: held.reports-while-held
  {
    name: 'what is held reports events to its state while it is acquired or held, and none after the state is left',
    run: (kernel) => {
      const took: string[] = []
      const state = define({
        initial: 'open',
        states: {
          open: {
            holds: { watcher: { acquire: () => {}, release: () => {} } },
            internal: { CHANGED: () => void took.push('inside') },
            on: { CHANGED: () => void took.push('outside'), CLOSE: () => ({ at: 'closed' }) },
          },
          closed: { internal: { CHANGED: () => void took.push('closed') } },
        },
      })
      const b = bench(kernel)
      const hold = only(b.start('s', state), 'acquire').hold
      const report = (): ReturnType<typeof b.step> => b.step({ kind: 'reported', hold, event: { type: 'CHANGED' } })

      equal(
        logOf(report())?.handled,
        [{ ref: 's', kind: 'event', name: 'CHANGED', outcome: 'ok' }],
        'an event reported while it is being acquired is handled, in a step',
      )
      b.step({ kind: 'acquired', hold, outcome: OK })
      report()
      equal(took, ['inside', 'inside'], 'and while it is held, each as an event the state raised')
      equal(logOf(b.step({ kind: 'reported', hold: 9999, event: { type: 'CHANGED' } })), undefined, 'none for no hold')

      b.event('s', 'CLOSE')
      equal(logOf(report()), undefined, 'one reported after its state was left takes no step')
      b.step({ kind: 'released', hold, outcome: OK })
      equal(logOf(report()), undefined, 'nor one after it is released')
      equal(took, ['inside', 'inside'], 'and no handler runs')

      const kept: unknown[] = []
      let frozen = false
      const internal = {
        FS: (event: AnyEvent): void => {
          frozen = Object.isFrozen(event)
          kept.push((event as AnyEvent & { path: string }).path)
        },
      }
      const holds = { watcher: { acquire: () => {}, release: () => {} } }
      const busy = define({
        initial: 'busy',
        internal,
        states: { busy: { postpones: ['FS'], holds, on: { DONE: () => ({ at: 'idle' }) } }, idle: {} },
      })
      const flips = define({
        internal,
        holds,
        initial: 'on',
        states: { on: { postpones: ['FS'], on: { FLIP: () => ({ at: 'off' }) } }, off: {} },
      })
      const k = bench(kernel)
      const watcher = only(k.start('k', busy), 'acquire').hold
      const fs = (path: string): ReturnType<typeof k.step> =>
        k.step({ kind: 'reported', hold: watcher, event: { type: 'FS', path } as AnyEvent })
      k.step({ kind: 'acquired', hold: watcher, outcome: OK })
      fs('a.ts')
      const left = k.event('k', 'DONE')
      equal(of(left, 'release').length, 1, 'a report that was kept, whose state is then left')
      equal(kept, [], 'is not handled after it')
      ok(
        of(left, 'trace').some((trace) => trace.about === 'dropped'),
        'and is dropped, with a trace',
      )

      const l = bench(kernel)
      const second = only(l.start('l', flips), 'acquire').hold
      l.step({ kind: 'reported', hold: second, event: { type: 'FS', path: 'b.ts' } as AnyEvent })
      l.event('l', 'FLIP')
      equal([kept, frozen], [['b.ts'], true], 'one kept while its state stays is handled when the path moves, frozen')
    },
  },

  // holds: held.declared
  // holds: data.plain-values
  {
    name: 'all argument declarations refuse a then getter without invoking it',
    run: (kernel) => {
      let reads = 0
      const args = (): object => {
        const input = { n: 1 }
        // oxlint-disable-next-line unicorn/no-thenable -- simulate a getter that deletes itself when read
        return Object.defineProperty(input, 'then', {
          configurable: true,
          get() {
            reads++
            Reflect.deleteProperty(input, 'then')
            return undefined
          },
        })
      }
      const state = define({
        holds: { listener: { args, acquire: () => {}, release: () => {} } },
        write: { args, work: () => {}, done: () => {} },
        run: { args, work: () => {} },
        starts: { child: { args, state: define({ data: { n: 0 } }) } },
        follows: { rows: { args, feature: 'notes', view: 'all', updated: () => {} } },
        loads: { page: { args, work: () => {}, done: () => {} } },
        calls: { save: { kind: 'single', args, work: () => {} } },
        on: { GO: (_, { call }) => call('save') },
      })
      const b = bench(kernel)
      const outputs = [...b.start('s', state), ...b.event('s', 'GO')]
      equal(reads, 0, 'a getter cannot remove itself before the plain data check')
      equal(of(outputs, 'acquire'), [], 'the hold was not acquired')
      equal(of(outputs, 'launch'), [], 'no work was launched')
      equal(of(outputs, 'follow'), [], 'no view was followed')
      equal(b.read('s/child'), undefined, 'no child was started')
      equal(of(outputs, 'defect').length, 7, 'each declaration reports its own invalid argument')
      ok(kernel.idle(b.config), 'nothing remains in flight')
    },
  },

  // holds: held.declared
  {
    name: 'a hold whose args throws or gives a non-plain value, cycle, or thenable is a defect and is not acquired',
    run: (kernel) => {
      class Connection {
        readonly id = 1
      }
      const acquire = (): void => {}
      const release = (): void => {}
      const makeThenable = (): Record<string, unknown> => {
        const box: Record<string, unknown> = {}
        // oxlint-disable-next-line unicorn/no-thenable
        box['then'] = () => {}
        return box
      }
      const makeFnThenable = (): (() => void) & Record<string, unknown> => {
        const fn = Object.assign(() => {}, {} as Record<string, unknown>)
        // oxlint-disable-next-line unicorn/no-thenable
        fn['then'] = () => {}
        return fn
      }
      const makeCycle = (): Record<string, unknown> => {
        const box: Record<string, unknown> = {}
        box['self'] = box
        return box
      }
      const bad = define({
        data: { n: 1 },
        holds: {
          nonPlainMap: { args: () => new Map([['a', 1]]), acquire, release },
          nonPlainClass: { args: () => new Connection(), acquire, release },
          cyclic: { args: () => makeCycle(), acquire, release },
          objThenable: { args: () => makeThenable(), acquire, release },
          fnThenable: { args: () => makeFnThenable(), acquire, release },
          throws: {
            args: () => {
              throw new Error('args boom')
            },
            acquire,
            release,
          },
        },
      })
      const b = bench(kernel)
      const started = b.start('s', bad)
      equal(of(started, 'acquire'), [], 'none of the refused holds is acquired')
      ok(kernel.idle(b.config), 'and nothing is left acquiring')
      const defects = of(started, 'defect')
      equal(defects.length, 6, 'each refused hold reports one defect')
      ok(
        defects.some((d) => d.message.includes('hold nonPlainMap') && d.message.includes('not plain data (Map)')),
        'non-plain Map is named in the defect',
      )
      ok(
        defects.some(
          (d) => d.message.includes('hold nonPlainClass') && d.message.includes('not plain data (Connection)'),
        ),
        'non-plain class instance is named in the defect',
      )
      ok(
        defects.some((d) => d.message.includes('hold cyclic') && d.message.includes('holds itself')),
        'cycle is named in the defect',
      )
      ok(
        defects.some(
          (d) =>
            d.message.includes('hold objThenable') &&
            d.message.includes('is synchronous, and gives what could be awaited'),
        ),
        'object thenable is refused as synchronous',
      )
      ok(
        defects.some(
          (d) =>
            d.message.includes('hold fnThenable') &&
            d.message.includes('is synchronous, and gives what could be awaited'),
        ),
        'function thenable is refused as synchronous',
      )
      ok(
        defects.some(
          (d) => d.message.includes('hold throws') && d.message.includes('args boom') && d.error instanceof Error,
        ),
        'a thrown error attaches error to the defect',
      )

      // A refused hold does not prevent a valid sibling hold on the same state from acquiring
      const mixed = define({
        data: { dir: '/ok' },
        holds: {
          bad: { args: () => new Date(0), acquire, release },
          good: { args: (data) => ({ dir: data['dir'] }), acquire, release },
        },
      })
      const m = bench(kernel)
      const mixedOut = m.start('m', mixed)
      equal(of(mixedOut, 'defect').length, 1, 'only the bad hold reports a defect')
      equal(only(mixedOut, 'acquire').input, { dir: '/ok' }, 'and the valid sibling hold still acquires')
    },
  },
]
