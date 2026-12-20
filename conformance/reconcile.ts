// What a state declares under `starts`, `follows` and `loads` follows from its data: asked when the state is
// entered and when a field it is asked from is set to another value, begun and ended by the kernel.
import { define, given, type AnyEvent, type Data, type Def, type Follows, type Output } from '../contract/index.ts'
import { bench, logOf, of, only, type Bench, type Case } from './bench.ts'
import { equal, ok, throws } from './expect.ts'

const work = (): void => {}
const DONE = { ok: true, value: 'rows' } as const

/** The field of an event's payload. */
const said = (event: AnyEvent, field: string): unknown => (event as unknown as Data)[field]
const set = (field: string) => (event: AnyEvent) => ({ data: { [field]: said(event, field) } })
const keysOf = (data: Data): string[] => data['keys'] as string[]
const running = (b: Bench): string[] => Object.keys(b.kernel.snapshot(b.config)).sort()
const launchOf = (outputs: readonly Output[], ref: string): number =>
  (of(outputs, 'launch').find((launch) => launch.ref === ref) as { work: number }).work
const handledOf = (outputs: readonly Output[]): string[] =>
  (logOf(outputs)?.handled ?? []).map((handled) => `${handled.kind} ${handled.ref} ${handled.name} ${handled.outcome}`)

/** A state started once for each key, which counts what it is told and has work standing. */
const kid: Def = {
  data: { id: given, n: 0 },
  run: { work },
  on: { BUMP: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) },
}

export const reconcile: readonly Case[] = [
  // holds: reconcile.follows-data
  {
    name: 'each captures a dense list once before asking for any child arguments',
    run: (kernel) => {
      const check = (keys: string[], expected: string[]) => {
        const asked: string[] = []
        const b = bench(kernel)
        const out = b.start(
          'p',
          define({
            starts: {
              kid: {
                each: () => keys,
                args: (_data, key) => {
                  asked.push(key!)
                  return {}
                },
                state: define({}),
              },
            },
          }),
        )
        equal(asked, expected, 'all keys are validated before args')
        equal(running(b), ['p', ...expected.map((key) => 'p/kid/' + key)], 'only validated keys can start')
        equal(of(out, 'defect').length, expected.length ? 0 : 1, 'malformed keys report one defect')
      }
      let reads = 0
      check(
        new Proxy(['x'], {
          get(target, prop) {
            if (prop === '0') return ++reads === 1 ? 'x' : 42
            if (prop === 'forEach' || prop === 'some' || prop === 'flatMap' || prop === Symbol.iterator)
              throw new Error('borrowed an array method')
            return Reflect.get(target, prop)
          },
        }),
        ['x'],
      )
      equal(reads, 0, 'no array entry is read through a get trap')
      check(Object.assign(['x'], { flatMap: undefined }) as unknown as string[], ['x'])
      check(['x', 'x'], [])
      const sparse = ['x']
      sparse.length = 2
      check(sparse, [])
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'the states a state starts are the ones its data asks for: started with it, and as its data changes',
    run: (kernel) => {
      const parent = define({
        data: { keys: ['a', 'b'] },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: kid } },
        on: { SET: set('keys') },
      })
      const b = bench(kernel)
      const started = b.start('s', parent)
      equal(running(b), ['s', 's/kid/a', 's/kid/b'], 'each key is a state at an address under its starter’s')
      equal(
        [b.read('s/kid/a')?.data, b.read('s/kid/b')?.data],
        [
          { id: 'a', n: 0 },
          { id: 'b', n: 0 },
        ],
        'given what args made for its key',
      )
      equal(
        handledOf(started),
        ['start s start ok', 'start s/kid/a start ok', 'start s/kid/b start ok'],
        'in the step that started the state, each a start of its own',
      )
      equal(only(started, 'publish').changed, ['s', 's/kid/a', 's/kid/b'], 'and readers are shown all of them')

      b.event('s/kid/b', 'BUMP')
      const changed = b.event('s', { type: 'SET', keys: ['b', 'c'] } as AnyEvent)
      equal(running(b), ['s', 's/kid/b', 's/kid/c'], 'a key that is gone is stopped and a new one started')
      equal(b.read('s/kid/b')?.data, { id: 'b', n: 1 }, 'and one asked for still goes on as it is')
      equal(
        handledOf(changed),
        ['event s SET ok', 'start s/kid/c start ok', 'stop s/kid/a stop ok'],
        'what is new is started before what is gone is stopped',
      )
      equal(
        [of(changed, 'abort').map((abort) => abort.id), of(changed, 'launch').length, of(changed, 'ended')],
        [[launchOf(started, 's/kid/a')], 1, []],
        'the work of the one stopped is aborted, and its stop waits for it',
      )
      equal(
        of(b.settle(launchOf(started, 's/kid/a')), 'ended'),
        [{ kind: 'ended', ref: 's/kid/a', gaveUp: [] }],
        'and says it has finished once that has settled',
      )

      const same = b.event('s', { type: 'SET', keys: ['b', 'c'] } as AnyEvent)
      equal(handledOf(same), ['event s SET ok'], 'the same keys in another list start and stop nothing')
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a state is given again what its args make of other data: stopped, and started anew',
    run: (kernel) => {
      const parent = define({
        data: { id: 'x', other: 0 },
        starts: { kid: { from: ['id'], args: (data) => ({ id: data['id'] }), state: kid } },
        on: { SET: set('id'), OTHER: set('other') },
      })
      const b = bench(kernel)
      const started = b.start('s', parent)
      equal(running(b), ['s', 's/kid'], 'without each there is one, at the name it is declared under')
      b.event('s/kid', 'BUMP')
      equal(handledOf(b.event('s', { type: 'OTHER', other: 1 } as AnyEvent)), ['event s OTHER ok'], 'a field aside')
      const changed = b.event('s', { type: 'SET', id: 'y' } as AnyEvent)
      equal(
        handledOf(changed),
        ['event s SET ok', 'stop s/kid stop ok', 'start s/kid start ok'],
        'other args stop the one that ran and start one in its place',
      )
      equal(b.read('s/kid')?.data, { id: 'y', n: 0 }, 'which begins as it is declared')
      equal(
        [of(changed, 'abort').map((abort) => abort.id), of(changed, 'launch').length],
        [[launchOf(started, 's/kid')], 1],
        'the old one’s work aborted and the new one’s launched',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'what is declared without from is asked once, as its state is entered, and ends as its state is left',
    run: (kernel) => {
      let asked = 0
      const parent = define({
        data: { n: 0 },
        initial: 'off',
        on: { N: set('n') },
        states: {
          off: { on: { ON: () => ({ at: 'on' }) } },
          on: {
            starts: { kid: { args: (data) => (asked++, { id: String(data['n']) }), state: kid } },
            follows: { rows: { feature: 'notes', view: 'all', updated: () => {} } },
            loads: { page: { work, done: () => {} } },
            on: { OFF: () => ({ at: 'off' }) },
          },
        },
      })
      const b = bench(kernel)
      equal(
        [of(b.start('s', parent), 'launch').length, running(b)],
        [0, ['s']],
        'nothing is asked for a state not active',
      )
      const entered = b.event('s', 'ON')
      equal(running(b), ['s', 's/kid'], 'entering the state that declares it starts it')
      equal(
        of(entered, 'follow').map(({ ref, feature, view, args }) => ({ ref, feature, view, args })),
        [{ ref: 's', feature: 'notes', view: 'all', args: {} }],
        'follows its view, given an empty table where it declares no args',
      )
      equal(
        of(entered, 'launch').map((launch) => [launch.ref, launch.input]),
        [
          ['s/kid', undefined],
          ['s', undefined],
        ],
        'and launches its read, after the work of the state it started',
      )
      b.event('s', { type: 'N', n: 5 } as AnyEvent)
      equal([asked, b.read('s/kid')?.data], [1, { id: '0', n: 0 }], 'a change to data asks it nothing again')

      const left = b.event('s', 'OFF')
      equal(running(b), ['s'], 'leaving the state stops what it started')
      equal(
        [
          of(left, 'unfollow').map((unfollow) => unfollow.follow),
          of(left, 'abort')
            .map((abort) => abort.id)
            .sort(),
        ],
        [
          [only(entered, 'follow').follow],
          of(entered, 'launch')
            .map((launch) => launch.work)
            .sort(),
        ],
        'stops following its view, and drops its read with the work of the state it started',
      )
      equal(handledOf(left), ['stop s/kid stop ok', 'event s OFF ok'], 'in the step that left it, as part of its move')
      const again = b.event('s', 'ON')
      equal(
        [asked, of(again, 'follow').length, of(again, 'launch').length, running(b)],
        [2, 1, 2, ['s', 's/kid']],
        'and entering it again asks again',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a view is followed for each key with its args, and its rows reach updated for as long as it is followed',
    run: (kernel) => {
      const seen: unknown[] = []
      const state = define({
        data: { keys: ['a'], page: 1, got: 0 },
        follows: {
          rows: {
            from: ['keys', 'page'],
            each: keysOf,
            args: (data, key) => (key === 'none' ? null : { key, page: data['page'] }),
            feature: 'notes',
            view: 'byKey',
            updated: (rows, { key, data }) => {
              seen.push([key, rows])
              return { data: { got: (data['got'] as number) + 1 } }
            },
          },
        },
        on: { SET: set('keys'), PAGE: set('page') },
      })
      const b = bench(kernel)
      const a = only(b.start('s', state), 'follow')
      equal(
        [a.ref, a.feature, a.view, a.args],
        ['s', 'notes', 'byKey', { key: 'a', page: 1 }],
        'a follow names the state, the view and what args made',
      )
      const rows = [{ id: 1 }]
      const updated = b.step({ kind: 'view', follow: a.follow, rows })
      equal(
        [seen, handledOf(updated), b.read('s')?.data['got']],
        [[['a', [{ id: 1 }]]], ['updated s rows ok'], 1],
        'rows are handed to updated in a step, with the key they are for',
      )
      ok(!Object.isFrozen(rows) && !Object.isFrozen(rows[0]), 'the producer still owns the rows')
      rows[0]!.id++
      const received = (seen[0] as [string, typeof rows])[1]
      ok(Object.isFrozen(received) && Object.isFrozen(received[0]), 'the handler saw a frozen snapshot')
      equal(received, [{ id: 1 }], 'later edits did not change the snapshot')

      const more = b.event('s', { type: 'SET', keys: ['a', 'b', 'none'] } as AnyEvent)
      equal(
        [of(more, 'follow').map((follow) => follow.args), of(more, 'unfollow')],
        [[{ key: 'b', page: 1 }], []],
        'a new key is followed, one whose args is null is not, and one that stays is left alone',
      )
      const paged = b.event('s', { type: 'PAGE', page: 2 } as AnyEvent)
      equal(
        [
          of(paged, 'unfollow')
            .map((unfollow) => unfollow.follow)
            .sort(),
          of(paged, 'follow').map((follow) => follow.args),
        ],
        [
          [a.follow, only(more, 'follow').follow].sort(),
          [
            { key: 'a', page: 2 },
            { key: 'b', page: 2 },
          ],
        ],
        'other args end each follow and begin one in its place',
      )
      const late = b.step({ kind: 'view', follow: a.follow, rows: [] })
      equal([late, seen.length], [[], 1], 'rows for a follow that has ended are too late: no step, and no handler')
      const gone = b.event('s', { type: 'SET', keys: [] } as AnyEvent)
      equal(of(gone, 'unfollow').length, 2, 'and keys that are gone are followed no more')
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a read is launched as it is asked for, again with other args or when a handler reloads it, and its done is a step',
    run: (kernel) => {
      const seen: unknown[] = []
      const state = define({
        data: { id: 'x', n: 0 },
        loads: {
          page: {
            from: ['id'],
            args: (data) => ({ id: data['id'] }),
            work,
            done: (outcome, { key }) => {
              seen.push([key, outcome])
              return { data: { n: 1 } }
            },
            progress: (update) => void seen.push(update),
          },
        },
        on: {
          SET: set('id'),
          AGAIN: (_event, { reload }) => reload('page'),
          BOTH: (event, { reload }) => (reload('page'), set('id')(event)),
          TWICE: (_event, { reload }) => (reload('page'), reload('page')),
          MISSING: (_event, { reload }) => reload('nope'),
        },
      })
      const b = bench(kernel)
      const first = only(b.start('s', state), 'launch')
      equal([first.ref, first.input], ['s', { id: 'x' }], 'its work is launched with what args made')
      b.step({ kind: 'progress', work: first.work, updates: ['half'] })
      const done = b.settle(first.work, DONE)
      equal(
        [seen, handledOf(done), b.read('s')?.data['n']],
        [['half', [undefined, DONE]], ['done s page ok'], 1],
        'what it said reaches progress, and how it ended reaches done, whose change is made',
      )
      equal(b.event('s', { type: 'SET', id: 'x' } as AnyEvent).length, 2, 'the same args launch nothing')

      const again = b.event('s', 'AGAIN')
      const second = only(again, 'launch')
      equal(
        [of(again, 'abort'), second.input],
        [[], { id: 'x' }],
        'a reload launches it again, with nothing to abort once it has settled',
      )
      const twice = b.event('s', 'TWICE')
      equal(
        [of(twice, 'abort').map((abort) => abort.id), of(twice, 'launch').length],
        [[second.work], 1],
        'a reload of one in flight aborts it, and two reloads in one step are one',
      )
      equal(b.settle(second.work, DONE), [], 'what was aborted settles to no handler')

      const third = only(twice, 'launch')
      const moved = b.event('s', { type: 'SET', id: 'y' } as AnyEvent)
      equal(
        [of(moved, 'abort').map((abort) => abort.id), only(moved, 'launch').input],
        [[third.work], { id: 'y' }],
        'other args abort the read and launch it again',
      )
      const both = b.event('s', { type: 'BOTH', id: 'z' } as AnyEvent)
      equal(
        [of(both, 'abort').map((abort) => abort.id), of(both, 'launch').map((launch) => launch.input)],
        [[only(moved, 'launch').work], [{ id: 'z' }]],
        'a reload beside other args launches it once',
      )
      const missing = b.event('s', 'MISSING')
      equal(
        [logOf(missing)?.handled[0]?.outcome, of(missing, 'defect').length],
        ['threw', 1],
        'and a reload of a read no state on the path declares throws',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a reload asks args again, reloads the key it names, and is undone with the handler that asked for it',
    run: (kernel) => {
      let asked = 0
      const ready: Def = { setup: ({ report }) => report({ type: 'READY' }) }
      const state = define({
        data: { keys: ['a', 'b'], n: 0 },
        initial: 'idle',
        loads: {
          page: {
            from: ['keys'],
            each: keysOf,
            args: (data, key) => {
              asked++
              if (data['n'] === 'throws') throw new Error('no args')
              return { key, n: data['n'] }
            },
            work,
            done: () => {},
          },
        },
        on: {
          N: set('n'),
          ONE: (_event, { reload }) => reload('page', 'a'),
          ALL: (_event, { reload }) => (reload('page'), reload('page', 'b')),
          FAIL: (_event, { reload }) => {
            reload('page')
            throw new Error('after asking')
          },
          GONE: (_event, { reload }) => reload('page', 'zz'),
          BAD: (_event, { reload }) => (reload('page', 'a'), { data: { n: 'throws' } }),
        },
        internal: { READY: (_event, { reload }) => reload('page') },
        states: { idle: { on: { GO: () => ({ at: 'busy' }) } }, busy: { starts: { kid: { state: ready } } } },
      })
      const b = bench(kernel)
      const [a, second] = of(b.start('s', state), 'launch').map((launch) => launch.work)
      b.event('s', { type: 'N', n: 1 } as AnyEvent)
      asked = 0
      const one = b.event('s', 'ONE')
      equal(
        [of(one, 'abort').map((abort) => abort.id), of(one, 'launch').map((launch) => launch.input)],
        [[a], [{ key: 'a', n: 1 }]],
        'a reload of one key launches that one again, given what args now makes',
      )
      const all = b.event('s', 'ALL')
      equal(
        [of(all, 'abort').map((abort) => abort.id), of(all, 'launch').length, asked],
        [[second, only(one, 'launch').work], 2, 3],
        'a reload of all of them asks args once for each key, however many times the step asked for it',
      )
      const failed = b.event('s', 'FAIL')
      equal(
        [of(failed, 'abort'), of(failed, 'launch'), logOf(failed)?.handled[0]?.outcome],
        [[], [], 'threw'],
        'a handler that throws takes its reload with it',
      )
      asked = 0
      const gone = b.event('s', 'GONE')
      equal(
        [gone.filter((output) => output.kind !== 'log').length, asked],
        [0, 0],
        'a reload of a key it does not ask for asks nothing and launches nothing',
      )
      const bad = b.event('s', 'BAD')
      equal(
        [of(bad, 'defect').length, of(bad, 'abort'), of(bad, 'launch'), asked],
        [1, [], [], 1],
        'and one whose args throws is one defect, and the read it had goes on',
      )

      const fresh = bench(kernel)
      fresh.start('s', state)
      for (const launch of of(fresh.all, 'launch')) fresh.settle(launch.work)
      const went = fresh.event('s', 'GO')
      equal(
        handledOf(went),
        ['event s GO ok', 'start s/kid start ok', 'event s READY ok'],
        'a handler may ask for a reload after the step has begun other things',
      )
      equal(of(went, 'launch').length, 2, 'and then what had settled is launched again')
      const early = bench(kernel)
      const now = define({
        loads: { page: { work, done: () => {} } },
        starts: { kid: { state: ready } },
        internal: { READY: (_event, { reload }) => reload('page') },
      })
      const begun = early.start('s', now)
      equal(
        [of(begun, 'launch').length, of(begun, 'abort')],
        [1, []],
        'while a read the step itself launched has not begun to run, so a reload leaves it be',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a state started reports to the one that started it, which tells it by the address child gives',
    run: (kernel) => {
      const heard: unknown[] = []
      const worker: Def = {
        data: { id: given },
        setup: ({ report, data }) => report({ type: 'READY', id: data['id'] } as AnyEvent),
        on: {
          PING: (_event, { report, ref }) => report({ type: 'PONG', from: ref } as AnyEvent),
          MUMBLE: (_event, { report }) => report({ type: 5 } as never),
        },
      }
      const parent = define({
        data: { keys: ['a'] },
        starts: { w: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: worker } },
        internal: {
          READY: (event) => void heard.push(['ready', said(event, 'id')]),
          PONG: (event) => void heard.push(['pong', said(event, 'from')]),
        },
        on: {
          PING: (_event, { tell, child }) => tell(child('w', 'a'), { type: 'PING' }),
          WHERE: (_event, { child }) => void heard.push([child('w'), child('w', 'zz')]),
          NONE: (_event, { child }) => void child('nope'),
        },
      })
      const b = bench(kernel)
      const started = b.start('s', parent)
      equal(heard, [['ready', 'a']], 'what its setup reports is handled by its starter in the step that started it')
      equal(
        handledOf(started),
        ['start s start ok', 'start s/w/a start ok', 'event s READY ok'],
        'as an event the starter raised',
      )
      b.event('s', 'PING')
      equal(heard[1], ['pong', 's/w/a'], 'and the starter reaches it at the address child gives')
      b.event('s', 'WHERE')
      equal(heard[2], ['s/w', 's/w/zz'], 'which is an address whether or not anything runs there')
      equal(logOf(b.event('s', 'NONE'))?.handled[0]?.outcome, 'threw', 'but not for a name it does not start')

      const mumbled = b.event('s/w/a', 'MUMBLE')
      equal(
        [handledOf(mumbled), of(mumbled, 'defect').length],
        [['event s/w/a MUMBLE threw'], 1],
        'a report of what is no event fails the handler that made it, and its starter hears nothing',
      )

      const outside = b.event('s', { type: 'READY', id: 'forged' } as AnyEvent)
      equal([heard.length, logOf(outside)], [3, undefined], 'a report is internal: the same event from outside is not')
      const alone = bench(kernel)
      const top = alone.start('t', define(worker), { id: 'x' })
      equal(
        of(top, 'trace').map((trace) => trace.about),
        ['ignored'],
        'and a state no state started reports to nobody',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'what a started state declares is asked in the step that starts it, and ends with the state that started it',
    run: (kernel) => {
      const leaf: Def = { data: { id: given }, holds: { h: { acquire: work, release: work } } }
      const branch: Def = {
        data: { id: given },
        starts: { leaf: { args: (data) => ({ id: `${String(data['id'])}.leaf` }), state: leaf } },
        follows: { rows: { feature: 'f', view: 'v', updated: () => {} } },
      }
      const root = define({
        initial: 'open',
        states: {
          open: {
            starts: { branch: { args: () => ({ id: 'b' }), state: branch } },
            on: { SHUT: () => ({ at: 'shut' }) },
          },
          shut: {},
        },
      })
      const b = bench(kernel)
      const started = b.start('s', root)
      equal(running(b), ['s', 's/branch', 's/branch/leaf'], 'a state started starts its own')
      equal(b.read('s/branch/leaf')?.data, { id: 'b.leaf' }, 'from its own data')
      equal([of(started, 'follow').length, of(started, 'acquire').length], [1, 1], 'and follows and holds its own')
      const hold = only(started, 'acquire').hold
      b.step({ kind: 'acquired', hold, outcome: { ok: true } })

      const shut = b.event('s', 'SHUT')
      equal(running(b), ['s'], 'leaving the state that started it stops it and everything under it')
      equal(
        handledOf(shut),
        ['stop s/branch/leaf stop ok', 'stop s/branch stop ok', 'event s SHUT ok'],
        'innermost first, as part of the move',
      )
      equal(
        [of(shut, 'unfollow').length, of(shut, 'release').map((release) => release.hold), of(shut, 'ended')],
        [1, [hold], []],
        'what they followed and held is ended, and the stop waits for the release',
      )
      equal(
        of(b.step({ kind: 'released', hold, outcome: { ok: true } }), 'ended'),
        [{ kind: 'ended', ref: 's/branch', gaveUp: [] }],
        'and is said once, for the state the starter stopped',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a step that runs out of budget starting states is halted, and a later step starts what is still asked for',
    run: (kernel) => {
      const parent = define({
        data: { keys: ['a', 'b', 'c'] },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: kid } },
        on: { NOTHING: () => {} },
      })
      const b = bench(kernel, { limits: { budget: 2 } })
      const started = b.start('s', parent)
      equal(
        [logOf(started)?.status, running(b), of(started, 'defect').length],
        ['halted', ['s', 's/kid/a'], 1],
        'each start is a handler run, so the budget halts the step that starts too many',
      )
      b.event('s', 'NOTHING')
      equal(running(b), ['s', 's/kid/a', 's/kid/b'], 'and the next step starts what its budget allows')
      b.event('s', 'NOTHING')
      equal(running(b), ['s', 's/kid/a', 's/kid/b', 's/kid/c'], 'until all that is asked for runs')

      const ending = define({
        data: { keys: ['a'] },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: kid } },
        on: {
          DROP: (_event, { raise }) => {
            raise({ type: 'X' })
            raise({ type: 'X' })
            return { data: { keys: [] } }
          },
          X: () => {},
        },
      })
      const c = bench(kernel, { limits: { budget: 2 } })
      c.start('e', ending)
      equal(
        [logOf(c.event('e', 'DROP'))?.status, running(c)],
        ['halted', ['e', 'e/kid/a']],
        'a halted step leaves what it no longer asks for running',
      )
      equal(
        [c.step({ kind: 'expired', timer: 999 }), running(c)],
        [[], ['e', 'e/kid/a']],
        'which an input that takes no step does not end',
      )
      c.event('e', 'X')
      equal(running(c), ['e'], 'and the next step does')
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a state that cannot be started is a defect, and is not tried again until what it is asked from changes',
    run: (kernel) => {
      let asked = 0
      const parent = define({
        data: { id: undefined as string | undefined, n: 0 },
        starts: {
          kid: {
            from: ['id'],
            args: (data) => (asked++, data['id'] === undefined ? {} : { id: data['id'] }),
            state: kid,
          },
        },
        on: { SET: set('id'), N: set('n') },
      })
      const b = bench(kernel)
      const started = b.start('s', parent)
      equal(
        [running(b), handledOf(started), of(started, 'defect').length],
        [['s'], ['start s start ok', 'start s/kid start refused'], 1],
        'a start that leaves a given field ungiven is refused, as a defect',
      )
      const aside = b.event('s', { type: 'N', n: 1 } as AnyEvent)
      equal([handledOf(aside), asked], [['event s N ok'], 1], 'and a later step does not try it again')
      b.event('s', { type: 'SET', id: 'x' } as AnyEvent)
      equal([running(b), asked], [['s', 's/kid'], 2], 'until the field it is asked from is set')

      // The addresses under a state an input started are that state's, for what it starts
      const keyed = define({
        data: { keys: [] as string[] },
        starts: { kid: { from: ['keys'], each: (data) => data['keys'] as string[], state: define({}) } },
        on: { KEYS: set('keys') },
      })
      const under = bench(kernel)
      under.start('p', keyed)
      const inside = under.start('p/kid/y', define({}))
      equal(
        [handledOf(inside), of(inside, 'defect').length, running(under)],
        [['start p/kid/y start refused'], 1, ['p']],
        'an input starts nothing at an address under a state an input started',
      )
      under.event('p', { type: 'KEYS', keys: ['y'] } as AnyEvent)
      equal(running(under), ['p', 'p/kid/y'], 'so the state its starter asks for there is started')
      const above = bench(kernel)
      above.start('p/kid/y', define({}))
      above.start('q', define({}))
      const over = above.start('p', keyed)
      equal(
        [handledOf(over), of(over, 'defect').length, running(above)],
        [['start p start refused'], 1, ['p/kid/y', 'q']],
        'nor a state above one an input started, whose address it could come to ask for',
      )
      above.stop('p/kid/y')
      above.start('p', keyed)
      above.start('pq', define({}))
      equal(
        running(above),
        ['p', 'pq', 'q'],
        'until that one has stopped, and a name that only begins the same is apart',
      )
    },
  },

  // holds: data.definition-checked
  {
    name: 'a definition whose starts, follows or loads is not one is refused as it is started',
    run: (kernel) => {
      const updated = (): void => {}
      const bad: Record<string, unknown> = {
        'a starts that is no table': { starts: [] },
        'a state started that is no definition': { starts: { k: { state: 1 } } },
        'a state started that is wrong inside': { starts: { k: { state: { initial: 'nope', states: { a: {} } } } } },
        'a from that is no list of fields': { data: { n: 0 }, starts: { k: { from: 'n', state: {} } } },
        'a from of a field nothing declares': { starts: { k: { from: ['n'], state: {} } } },
        'an each that is no function': { starts: { k: { each: ['a'], state: {} } } },
        'an args that is no function': { loads: { p: { args: 1, work, done: updated } } },
        'a follow with no view': { follows: { r: { feature: 'f', updated } } },
        'a follow with no updated': { follows: { r: { feature: 'f', view: 'v' } } },
        'a load with no work': { loads: { p: { done: updated } } },
        'a load with no done': { loads: { p: { work } } },
        'a load whose progress is no function': { loads: { p: { work, done: updated, progress: 1 } } },
      }
      for (const [what, def] of Object.entries(bad)) {
        const b = bench(kernel)
        const out = b.start('s', define(def as Def))
        equal(
          [b.read('s'), of(out, 'defect').length, handledOf(out)],
          [undefined, 1, ['start s start refused']],
          `${what} is refused`,
        )
      }
      const below: Def = {
        data: { n: 0 },
        initial: 'a',
        states: { a: { loads: { p: { from: ['n'], work, done: updated } } } },
      }
      const b = bench(kernel)
      b.start('s', define(below))
      equal(b.read('s')?.at, 'a', 'and from may name a field of a state above the one that declares it')

      const self: { starts?: unknown; data: Data } = { data: { depth: given } }
      self.starts = {
        next: {
          args: (data: Data) => ((data['depth'] as number) < 2 ? { depth: (data['depth'] as number) + 1 } : null),
          state: self,
        },
      }
      const c = bench(kernel)
      c.start('t', define(self as Def), { depth: 0 })
      equal(running(c), ['t', 't/next', 't/next/next'], 'a state may start one of its own kind')
      ok(
        throws(() => define({ starts: { k: { state: { on: new Map() } } } } as unknown as Def)),
        'and a state it starts is settled by define as it is itself',
      )
    },
  },

  // holds: reconcile.kept-identity
  {
    name: 'a key taken away and put back within one step is not stopped and started again',
    run: (kernel) => {
      const eager: Def = {
        data: { id: given, n: 0 },
        run: { work },
        setup: ({ report, data }) => report({ type: 'UP', id: data['id'] } as AnyEvent),
        on: { BUMP: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) },
      }
      const parent = define({
        data: { keys: ['k'], back: false },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: eager } },
        follows: { rows: { from: ['keys'], each: keysOf, feature: 'f', view: 'v', updated: () => {} } },
        internal: {
          RESTORE: () => ({ data: { keys: ['k'] } }),
          UP: (event, { data }) =>
            said(event, 'id') === 'j' && data['back'] ? { data: { keys: ['j', 'k'] } } : undefined,
        },
        on: {
          BLINK: (_event, { raise }) => (raise({ type: 'RESTORE' }), { data: { keys: [] } }),
          SWAP: () => ({ data: { keys: ['j'], back: true } }),
        },
      })
      const b = bench(kernel)
      b.start('s', parent)
      b.event('s/kid/k', 'BUMP')
      const blink = b.event('s', 'BLINK')
      equal(
        [handledOf(blink), b.read('s/kid/k')?.data, blink.filter((output) => output.kind !== 'publish').length],
        [['event s BLINK ok', 'event s RESTORE ok'], { id: 'k', n: 1 }, 1],
        'taken away by one handler and put back by the next, it goes on: nothing is stopped, started, or followed anew',
      )
      const swap = b.event('s', 'SWAP')
      equal(
        handledOf(swap),
        ['event s SWAP ok', 'start s/kid/j start ok', 'event s UP ok'],
        'nor where it is put back by a handler that what the step started brought about',
      )
      equal(
        [b.read('s/kid/k')?.data, running(b), of(swap, 'abort'), of(swap, 'unfollow'), of(swap, 'follow').length],
        [{ id: 'k', n: 1 }, ['s', 's/kid/j', 's/kid/k'], [], [], 1],
        'what is no longer asked for is ended only once the step has nothing more to handle',
      )

      const versioned: Def = {
        data: { id: given, rev: given },
        setup: ({ report, data }) => report({ type: 'UP', rev: data['rev'] } as AnyEvent),
      }
      const turning = define({
        data: { keys: ['k', 'm'], rev: 1 },
        starts: {
          kid: {
            from: ['keys', 'rev'],
            each: keysOf,
            args: (data, key) => ({ id: key, rev: key === 'm' ? data['rev'] : 0 }),
            state: versioned,
          },
        },
        internal: { UP: (event) => (said(event, 'rev') === 2 ? { data: { keys: ['k', 'm'] } } : undefined) },
        on: { TURN: () => ({ data: { keys: ['m'], rev: 2 } }) },
      })
      const t = bench(kernel)
      t.start('s', turning)
      equal(
        handledOf(t.event('s', 'TURN')),
        ['event s TURN ok', 'stop s/kid/m stop ok', 'start s/kid/m start ok', 'event s UP ok'],
        'nor where it is put back by what a state started anew brought about: only that state was stopped',
      )
    },
  },

  // holds: reconcile.args-that-throw
  {
    name: 'args that throws is one defect, leaves what is live as it was, and is not asked again for the same values',
    run: (kernel) => {
      let asked = 0
      const bad = (id: unknown): unknown => {
        asked++
        if (id === 'throws') throw new Error('no args')
        if (id === 'later') return { [['th', 'en'].join('')]: () => {} }
        if (id === 'number') return 5
        return { id }
      }
      // A list of keys with a `then`, which a caller that awaited it would be handed something else for
      const later: string[] = ['c']
      Object.defineProperty(later, ['th', 'en'].join(''), { value: () => {} })
      const parent = define({
        data: { id: 'x', keys: ['a'] as unknown, n: 0 },
        starts: {
          kid: { from: ['id'], args: (data) => bad(data['id']) as Data, state: kid },
          each: {
            from: ['keys'],
            each: (data) => (data['keys'] === 'later' ? later : (data['keys'] as string[])),
            args: (_data, key) => ({ id: key }),
            state: kid,
          },
        },
        loads: { page: { from: ['id'], args: (data) => bad(data['id']), work, done: () => {} } },
        on: { SET: set('id'), KEYS: set('keys'), N: set('n') },
      })
      const b = bench(kernel)
      const started = b.start('s', parent)
      b.event('s/kid', 'BUMP')
      asked = 0
      const threw = b.event('s', { type: 'SET', id: 'throws' } as AnyEvent)
      equal(
        [of(threw, 'defect').length, handledOf(threw), asked],
        [2, ['event s SET ok'], 2],
        'each declaration whose args throws is one defect, and the handler’s change is kept',
      )
      equal(
        [b.read('s/kid')?.data, of(threw, 'abort'), of(threw, 'launch'), of(threw, 'ended')],
        [{ id: 'x', n: 1 }, [], [], []],
        'the state it started and the read it launched go on as they were',
      )
      const aside = b.event('s', { type: 'N', n: 1 } as AnyEvent)
      const again = b.event('s', { type: 'SET', id: 'throws' } as AnyEvent)
      equal(
        [of(aside, 'defect').length + of(again, 'defect').length, asked],
        [0, 2],
        'and args is not called again while the field it is asked from holds that value',
      )
      const awaited = b.event('s', { type: 'SET', id: 'later' } as AnyEvent)
      equal(
        [of(awaited, 'defect').length, b.read('s/kid')?.data, of(awaited, 'launch')],
        [2, { id: 'x', n: 1 }, []],
        'args that gives what could be awaited is the same',
      )
      const number = b.event('s', { type: 'SET', id: 'number' } as AnyEvent)
      equal(
        [of(number, 'defect').length, b.read('s/kid')?.data, of(number, 'launch').map((launch) => launch.input)],
        [1, { id: 'x', n: 1 }, [5]],
        'and so is args that gives a state what is not its fields, though a read may be given anything',
      )
      const good = b.event('s', { type: 'SET', id: 'y' } as AnyEvent)
      equal(
        [b.read('s/kid')?.data, of(good, 'abort').length, of(good, 'launch').map((launch) => launch.input)],
        [{ id: 'y', n: 0 }, 2, [undefined, { id: 'y' }]],
        'and another value asks again, and is what it now wants',
      )
      ok(launchOf(started, 's/kid') > 0, 'the first launch was the state’s own work')

      for (const keys of ['a', [1], ['b', 'b'], 'later']) {
        const out = b.event('s', { type: 'KEYS', keys } as AnyEvent)
        const gave = keys === 'later' ? 'a list of keys that could be awaited' : JSON.stringify(keys)
        equal(
          [of(out, 'defect').length, running(b)],
          [1, ['s', 's/each/a', 's/kid']],
          `an each that gives ${gave} is a defect, and what runs goes on`,
        )
      }
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a step that asks again the declaration whose delivery it heard is a circle: what changed is kept, and what it has goes on',
    run: (kernel) => {
      const state = define({
        data: { page: 1, seen: 0, other: 0 },
        follows: {
          rows: {
            from: ['page'],
            args: (data) => ({ page: data['page'] }),
            feature: 'f',
            view: 'v',
            updated: (rows, { data }) =>
              rows === 'aside' ? { data: { other: 1 } } : { data: { page: (data['page'] as number) + 1, seen: 1 } },
          },
        },
        on: { PAGE: set('page') },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const follow = only(started, 'follow').follow
      const aside = b.step({ kind: 'view', follow, rows: 'aside' })
      equal(
        [handledOf(aside), of(aside, 'defect'), b.read('s')?.data['other']],
        [['updated s rows ok'], [], 1],
        'a delivery that sets another field is no circle',
      )
      const circle = b.step({ kind: 'view', follow, rows: 'more' })
      equal(
        [handledOf(circle), b.read('s')?.data],
        [['updated s rows ok'], { page: 2, seen: 1, other: 1 }],
        'one that sets the field it is asked from is handled, and what it changed is kept',
      )
      equal(
        of(circle, 'defect').map((defect) => defect.message),
        [
          "s follows rows is asked from the field 'page', which its own delivery set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'page' in the done of a call instead, which a later step takes",
        ],
        'the circle is its one defect, which names the declaration, the field and what to write instead',
      )
      equal(
        [of(circle, 'unfollow'), of(circle, 'follow')],
        [[], []],
        'and what it follows goes on, asked again for nothing',
      )
      const same = b.event('s', { type: 'PAGE', page: 2 } as AnyEvent)
      equal(
        [of(same, 'follow'), of(same, 'unfollow')],
        [[], []],
        'a later step that leaves the field as the circle left it asks nothing again',
      )
      const paged = b.event('s', { type: 'PAGE', page: 7 } as AnyEvent)
      equal(
        [of(paged, 'unfollow').map((one) => one.follow), of(paged, 'follow').map((one) => one.args)],
        [[follow], [{ page: 7 }]],
        'and one that sets it to something else asks it again',
      )

      const reading = define({
        data: { page: 1 },
        loads: {
          read: {
            from: ['page'],
            args: (data) => ({ page: data['page'] }),
            work,
            done: (_outcome, { raise }) => raise({ type: 'NEXT' }),
          },
        },
        internal: { NEXT: (_event, { data }) => ({ data: { page: (data['page'] as number) + 1 } }) },
      })
      const r = bench(kernel)
      const done = r.settle(only(r.start('r', reading), 'launch').work, DONE)
      equal(
        [handledOf(done), of(done, 'defect').length, of(done, 'launch'), r.read('r')?.data['page']],
        [['done r read ok', 'event r NEXT ok'], 1, [], 2],
        'a read whose done raises what sets it is the same: the step that heard the done handles what it raises',
      )

      const moving = define({
        data: { page: 1 },
        initial: 'a',
        states: {
          a: {
            follows: {
              rows: { from: ['page'], feature: 'f', view: 'v', updated: () => ({ at: 'b', data: { page: 2 } }) },
            },
          },
          b: {},
        },
      })
      const c = bench(kernel)
      const moved = c.step({ kind: 'view', follow: only(c.start('m', moving), 'follow').follow, rows: [] })
      equal(
        [handledOf(moved), of(moved, 'defect'), c.read('m')],
        [['updated m rows ok'], [], { at: 'b', data: { page: 2 }, pending: {}, armed: {} }],
        'a delivery that leaves the state that declares it asks nothing again, so it is no circle',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'the setups of the states a delivery enters are the step that heard it, and so are the moves they give',
    run: (kernel) => {
      const follows = (at: string): Readonly<Record<string, Follows>> => ({
        rows: {
          from: ['page'],
          args: (data) => ({ page: data['page'] }),
          feature: 'f',
          view: 'v',
          updated: () => ({ at }),
        },
      })
      const circle =
        "s follows rows is asked from the field 'page', which its own delivery set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'page' in the done of a call instead, which a later step takes"
      const entering = define({
        data: { page: 1 },
        initial: 'a',
        follows: follows('b'),
        states: { a: {}, b: { setup: () => ({ at: 'c', data: { page: 2 } }) }, c: {} },
      })
      const b = bench(kernel)
      const out = b.step({ kind: 'view', follow: only(b.start('s', entering), 'follow').follow, rows: [] })
      equal(
        [b.read('s')?.at, b.read('s')?.data],
        ['c', { page: 2 }],
        'the move a setup of the state the delivery entered gave is made, with its change',
      )
      equal(
        [of(out, 'defect').map((defect) => defect.message), of(out, 'unfollow'), of(out, 'follow')],
        [[circle], [], []],
        'and the field it set is a circle of the delivery the step heard, so what it follows goes on',
      )

      const setting = define({
        data: { page: 1 },
        initial: 'a',
        follows: follows('b'),
        states: { a: {}, b: { setup: () => ({ data: { page: 2 } }) } },
      })
      const c = bench(kernel)
      const set = c.step({ kind: 'view', follow: only(c.start('s', setting), 'follow').follow, rows: [] })
      equal(
        [c.read('s')?.at, c.read('s')?.data, of(set, 'defect').map((defect) => defect.message)],
        ['b', { page: 2 }, [circle]],
        'a change of the fields alone is the same',
      )

      const bouncing = define({
        data: { page: 1 },
        initial: 'a',
        follows: follows('p'),
        states: {
          a: {},
          p: { setup: () => ({ at: 'q', data: { page: 2 } }), exit: () => undefined },
          q: { setup: () => ({ at: 'p', data: { page: 3 } }), exit: () => undefined },
        },
      })
      const d = bench(kernel)
      const refused = d.step({ kind: 'view', follow: only(d.start('s', bouncing), 'follow').follow, rows: [] })
      equal(
        [d.read('s')?.at, d.read('s')?.data, logOf(refused)?.handled[0]?.outcome],
        ['a', { page: 1 }, 'refused'],
        'setups that move to each other are refused by the budget, and nothing of the delivery is kept',
      )
      equal(
        of(refused, 'defect').map((defect) => defect.message.includes("the step's budget")),
        [true],
        'so the budget is its one defect, and no field it is asked from changed to be a circle',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle through two declarations is refused where it would close, and the one it reached goes on',
    run: (kernel) => {
      const state = define({
        data: { x: 1, y: 1 },
        follows: {
          a: {
            from: ['x'],
            args: (data) => ({ x: data['x'] }),
            feature: 'f',
            view: 'a',
            updated: (_rows, { data }) => ({ data: { y: (data['y'] as number) + 1 } }),
          },
          b: {
            from: ['y'],
            args: (data) => ({ y: data['y'] }),
            feature: 'f',
            view: 'b',
            updated: (_rows, { data }) => ({ data: { x: (data['x'] as number) + 1 } }),
          },
        },
      })
      const b = bench(kernel)
      const started = of(b.start('s', state), 'follow')
      const [a] = started
      const first = b.step({ kind: 'view', follow: a?.follow ?? -1, rows: [] })
      equal(
        [of(first, 'defect'), of(first, 'follow').map((one) => [one.view, one.args])],
        [[], [['b', { y: 2 }]]],
        'what a delivers asks b again, which is no circle',
      )
      const again = only(first, 'follow').follow
      const second = b.step({ kind: 'view', follow: again, rows: [] })
      equal(
        [handledOf(second), b.read('s')?.data, of(second, 'unfollow'), of(second, 'follow')],
        [['updated s b ok'], { x: 2, y: 2 }, [], []],
        'what b, asked again by it, delivers would ask a again: what it changed is kept, and a goes on as it was',
      )
      equal(
        of(second, 'defect').map((defect) => defect.message),
        [
          "s follows a is asked from the field 'x', which the delivery of s follows b, which asking it led to, set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'x' in the done of a call instead, which a later step takes",
        ],
        'the circle is said where it closes, naming both',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle that sets two fields its declaration is asked from names both, and not one it left',
    run: (kernel) => {
      const state = define({
        data: { a: 1, b: 1, c: 1 },
        loads: {
          list: {
            from: ['a', 'b', 'c'],
            args: (data) => ({ a: data['a'], b: data['b'], c: data['c'] }),
            work,
            done: () => ({ data: { a: 2, c: 2 } }),
          },
        },
      })
      const b = bench(kernel)
      const out = b.settle(only(b.start('s', state), 'launch').work, DONE)
      equal(
        [handledOf(out), b.read('s')?.data, of(out, 'launch')],
        [['done s list ok'], { a: 2, b: 1, c: 2 }, []],
        'what changed is kept, and nothing is launched again',
      )
      equal(
        of(out, 'defect').map((defect) => defect.message),
        [
          "s loads list is asked from the fields 'a' and 'c', which its own delivery set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'a' and 'c' in the done of a call instead, which a later step takes",
        ],
        'and the defect names each field the step set',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle names the fields the step changed, and not one an earlier step changed while args gave the same',
    run: (kernel) => {
      const num = (data: Data, field: string): number => data[field] as number
      const state = define({
        data: { a: 1, b: 1 },
        loads: {
          sum: {
            from: ['a', 'b'],
            args: (data) => ({ sum: num(data, 'a') + num(data, 'b') }),
            work,
            done: () => ({ data: { b: 5 } }),
          },
        },
        on: { SET: () => ({ data: { a: 2, b: 0 } }) },
      })
      const b = bench(kernel)
      const launched = only(b.start('s', state), 'launch')
      const set = b.event('s', { type: 'SET' })
      equal([of(set, 'defect'), of(set, 'launch')], [[], []], 'a change after which args gives the same asks nothing')
      const out = b.settle(launched.work, DONE)
      equal(
        [handledOf(out), b.read('s')?.data, of(out, 'launch')],
        [['done s sum ok'], { a: 2, b: 5 }, []],
        'the done that changes the sum is a circle: kept, and nothing launched',
      )
      equal(
        of(out, 'defect').map((defect) => defect.message),
        [
          "s loads sum is asked from the field 'b', which its own delivery set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'b' in the done of a call instead, which a later step takes",
        ],
        'it names the field the step set, and not the one the event set before it',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle names a field the step set back to what an earlier step changed it from',
    run: (kernel) => {
      let n = 0
      const state = define({
        data: { page: 1 },
        loads: {
          list: {
            from: ['page'],
            args: () => ({ n }),
            work,
            done: () => {
              n++
              return { data: { page: 1 } }
            },
          },
        },
        on: { PAGE: set('page') },
      })
      const b = bench(kernel)
      const launched = only(b.start('s', state), 'launch')
      equal(of(b.event('s', { type: 'PAGE', page: 2 } as AnyEvent), 'launch'), [], 'args gives the same for page 2')
      const out = b.settle(launched.work, DONE)
      equal([b.read('s')?.data, of(out, 'launch')], [{ page: 1 }, []], 'the done sets it back, and is a circle')
      equal(
        of(out, 'defect').map((defect) => defect.message),
        [
          "s loads list is asked from the field 'page', which its own delivery set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'page' in the done of a call instead, which a later step takes",
        ],
        'it names the field, which the step changed from what it held as the step began',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle whose step left every field as it began says that its args reads something else',
    run: (kernel) => {
      let n = 0
      const back: Def = { setup: ({ report }) => report({ type: 'BACK' }) }
      const state = define({
        data: { page: 1, show: false },
        starts: { kid: { from: ['show'], args: (data) => (data['show'] === true ? {} : null), state: back } },
        loads: {
          list: {
            from: ['page'],
            args: () => ({ n }),
            work,
            done: () => {
              n++
              return { data: { page: 2, show: true } }
            },
          },
        },
        on: { BACK: () => ({ data: { page: 1 } }) },
      })
      const b = bench(kernel)
      const out = b.settle(only(b.start('s', state), 'launch').work, DONE)
      equal(
        [handledOf(out), b.read('s')?.data, of(out, 'launch')],
        [['done s list ok', 'start s/kid start ok', 'event s BACK ok'], { page: 1, show: true }, []],
        'what the started state reports sets page back as the step began, after the done was asked for page 2',
      )
      equal(
        of(out, 'defect').map((defect) => defect.message),
        [
          's loads list asks for something else in the step that heard its own delivery, though no field it is asked from changed: a circle, so what it has goes on as it was until a later step asks it for something else. Make its args read only the fields it is asked from',
        ],
        'no field changed, so it names the args',
      )
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle through three declarations is refused where it closes, each asked once again',
    run: (kernel) => {
      const next =
        (field: string) =>
        (_outcome: unknown, { data }: { data: Data }) => ({
          data: { [field]: (data[field] as number) + 1 },
        })
      const read = (field: string) => (data: Data) => ({ [field]: data[field] })
      const state = define({
        data: { x: 1, y: 1, z: 1 },
        loads: {
          a: { from: ['x'], args: read('x'), work, done: next('y') },
          b: { from: ['y'], args: read('y'), work, done: next('z') },
          c: { from: ['z'], args: read('z'), work, done: next('x') },
        },
      })
      const b = bench(kernel)
      const [a] = of(b.start('s', state), 'launch')
      ok(a !== undefined, 'each launches')
      const first = b.settle(a!.work, DONE)
      const second = b.settle(only(first, 'launch').work, DONE)
      const third = b.settle(only(second, 'launch').work, DONE)
      equal(
        [b.read('s')?.data, of(third, 'launch'), of(third, 'defect').length],
        [{ x: 2, y: 2, z: 2 }, [], 1],
        'c, asked again by b, asked again by a, would ask a again: refused there',
      )
      equal(
        of(third, 'defect').map((defect) => defect.message),
        [
          "s loads a is asked from the field 'x', which the delivery of s loads c, which asking it led to, set in the step that heard it: a circle, so what it has goes on as it was until a later step asks it for something else. Set 'x' in the done of a call instead, which a later step takes",
        ],
        'naming the delivery that closed it',
      )
    },
  },

  // holds: reconcile.circle-kept
  {
    name: 'the fix a circle names, a field set in the done of a call, asks the declaration again in the step that takes it',
    run: (kernel) => {
      const state = define({
        data: { page: 1 },
        calls: {
          bump: {
            kind: 'single',
            work,
            done: (_outcome, { data }) => ({ data: { page: (data['page'] as number) + 1 } }),
          },
        },
        loads: {
          read: {
            from: ['page'],
            args: (data) => ({ page: data['page'] }),
            work,
            done: (_outcome, { data, call }) => {
              if ((data['page'] as number) < 3) call('bump')
            },
          },
        },
      })
      const b = bench(kernel)
      const first = only(b.start('s', state), 'launch')
      const called = only(b.settle(first.work, DONE), 'launch')
      const bumped = b.settle(called.work, DONE)
      equal(
        [handledOf(bumped), of(bumped, 'defect'), of(bumped, 'launch').map((one) => one.input), b.read('s')?.data],
        [['done s bump ok'], [], [{ page: 2 }], { page: 2 }],
        'the call is done in a later step, which hears no delivery: the read is asked again, and no circle',
      )
    },
  },

  // holds: reconcile.circle-kept
  {
    name: 'a delivery whose step asks its own declaration nothing again is no circle',
    run: (kernel) => {
      /**
       * A state that follows a view asked from `x` as `declared` says, with the fields `data`; what the rows it is
       * handed are handled as, the data after, the follows the step began and ended, and its defects.
       */
      const once = (data: Data, declared: Omit<Follows, 'feature' | 'view'>, on: Def['on'] = {}) => {
        const b = bench(kernel)
        const follows = { rows: { feature: 'f', view: 'v', ...declared } }
        const started = b.start('s', define({ data, follows, on }))
        const follow = of(started, 'follow')[0]?.follow ?? -1
        const out = b.step({ kind: 'view', follow, rows: 'rows' })
        return {
          handled: handledOf(out),
          data: b.read('s')?.data,
          follows: of(out, 'follow').length,
          unfollows: of(out, 'unfollow').length,
          defects: of(out, 'defect').length,
        }
      }
      const byX = (data: Data): unknown => (data['x'] === null || data['x'] === undefined ? null : { x: data['x'] })
      equal(
        once({ x: 1 }, { from: ['x'], args: byX, updated: () => ({ data: { x: null } }) }),
        { handled: ['updated s rows ok'], data: { x: null }, follows: 0, unfollows: 1, defects: 0 },
        'one that clears the field to `null`, for which args asks for nothing, is kept, and what it followed is ended',
      )
      equal(
        once({ x: 1 }, { from: ['x'], args: byX, updated: () => ({ data: { x: undefined } }) }),
        { handled: ['updated s rows ok'], data: { x: undefined }, follows: 0, unfollows: 1, defects: 0 },
        'and to `undefined`',
      )
      equal(
        once(
          { x: 1 },
          { from: ['x'], args: (data) => (data['x'] as number) > 0 && {}, updated: () => ({ data: { x: 0 } }) },
        ),
        { handled: ['updated s rows ok'], data: { x: 0 }, follows: 0, unfollows: 1, defects: 0 },
        'and one that sets it to a value args gives `false` for',
      )
      equal(
        once(
          { x: 1 },
          { from: ['x'], args: (data) => ({ some: (data['x'] as number) > 0 }), updated: () => ({ data: { x: 2 } }) },
        ),
        { handled: ['updated s rows ok'], data: { x: 2 }, follows: 0, unfollows: 0, defects: 0 },
        'one after which args gives what it gave asks nothing again, so it is kept and what it follows goes on',
      )
      equal(
        once({ x: 1 }, { from: ['x'], updated: () => ({ data: { x: 2 } }) }),
        { handled: ['updated s rows ok'], data: { x: 2 }, follows: 0, unfollows: 0, defects: 0 },
        'as one with no args, which asks for the same whatever its fields hold',
      )
      equal(
        once({ x: 1 }, { from: ['x'], args: (data) => ({ x: data['x'] }), updated: () => ({ data: { x: 2 } }) }),
        { handled: ['updated s rows ok'], data: { x: 2 }, follows: 0, unfollows: 0, defects: 1 },
        'one after which args gives something else would ask it again: a circle, whose change is kept',
      )
      equal(
        once(
          { x: 1 },
          {
            from: ['x'],
            args: (data) => {
              if (data['x'] === 2) throw new Error('two')
              return { x: data['x'] }
            },
            updated: () => ({ data: { x: 2 } }),
          },
        ),
        { handled: ['updated s rows ok'], data: { x: 2 }, follows: 0, unfollows: 0, defects: 1 },
        'one after which args throws asks nothing: it is kept, and the defect is asking it, which goes on as it was',
      )
      equal(
        once(
          { x: 1 },
          { from: ['x'], args: (data) => ({ x: data['x'] }), updated: (_rows, { raise }) => raise({ type: 'X' }) },
          { X: () => ({ data: { x: 2 } }) },
        ),
        { handled: ['updated s rows ok', 'event s X ok'], data: { x: 2 }, follows: 0, unfollows: 0, defects: 1 },
        'and what its handler raises is handled in the step that heard it: what that sets is a circle as well',
      )

      /**
       * A state that follows a view for each of its `keys`, asked from `x`, as `declared` says; what the rows its
       * key `a` is handed are handled as, the keys after, and what the step began and ended, by key.
       */
      const keyed = (declared: Omit<Follows, 'feature' | 'view' | 'each' | 'from'>) => {
        const b = bench(kernel)
        const follows = { rows: { feature: 'f', view: 'v', each: keysOf, from: ['keys', 'x'], ...declared } }
        const started = b.start('s', define({ data: { keys: ['a', 'b'], x: 1 }, follows }))
        const ids = new Map(of(started, 'follow').map((follow) => [follow.follow, follow.args]))
        const [follow] = of(started, 'follow')
        const out = b.step({ kind: 'view', follow: follow?.follow ?? -1, rows: 'rows' })
        return {
          handled: handledOf(out),
          keys: b.read('s')?.data['keys'],
          follows: of(out, 'follow').map((one) => one.args),
          unfollows: of(out, 'unfollow').map((one) => ids.get(one.follow)),
        }
      }
      equal(
        keyed({ args: (_data, key) => ({ key }), updated: () => ({ data: { keys: ['b'] } }) }),
        { handled: ['updated s rows ok'], keys: ['b'], follows: [], unfollows: [{ key: 'a' }] },
        'for each key: one that drops its own key is kept, and what that key followed is ended',
      )
      equal(
        keyed({ args: (_data, key) => ({ key }), updated: () => ({ data: { keys: ['a', 'b', 'c'] } }) }),
        { handled: ['updated s rows ok'], keys: ['a', 'b', 'c'], follows: [{ key: 'c' }], unfollows: [] },
        'one that adds a key is kept, and the key added is followed',
      )
      equal(
        keyed({
          args: (data, key) => (key === 'a' ? { key } : { key, x: data['x'] }),
          updated: () => ({ data: { x: 2 } }),
        }),
        {
          handled: ['updated s rows ok'],
          keys: ['a', 'b'],
          follows: [{ key: 'b', x: 2 }],
          unfollows: [{ key: 'b', x: 1 }],
        },
        'one that asks another key again and not its own is kept, and that key is asked again',
      )
      equal(
        keyed({ args: (data, key) => ({ key, x: data['x'] }), updated: () => ({ data: { x: 2 } }) }),
        {
          handled: ['updated s rows ok'],
          keys: ['a', 'b'],
          follows: [{ key: 'b', x: 2 }],
          unfollows: [{ key: 'b', x: 1 }],
        },
        'one that asks its own key again is a circle for that key alone: it goes on, and the other key is asked again',
      )

      // A start delivers nothing: what its state reports is an event of its starter's, which may start it anew
      const reporter: Def = { data: { id: given }, setup: ({ report }) => report({ type: 'X' }) }
      const parent = define({
        data: { x: 1 },
        starts: {
          kid: {
            from: ['x'],
            args: (data) => ({ id: String(data['x']) }),
            state: reporter,
          },
        },
        internal: {
          X: (_event, { data }) => ((data['x'] as number) < 3 ? { data: { x: (data['x'] as number) + 1 } } : undefined),
        },
      })
      const b = bench(kernel)
      const started = b.start('s', parent)
      equal(
        [of(started, 'defect').length, b.read('s')?.data['x'], b.read('s/kid')?.data['id']],
        [0, 3, '3'],
        'a started state that reports what sets the field it is asked from is started anew, and is no circle',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'args are the same when they hold the same, whatever object they are',
    run: (kernel) => {
      const state = define({
        data: { q: { a: 1 } as unknown },
        follows: { rows: { from: ['q'], args: (data) => data['q'], feature: 'f', view: 'v', updated: () => {} } },
        on: { SET: set('q') },
      })
      const b = bench(kernel)
      b.start('s', state)
      const moves = (q: unknown): number[] => {
        const out = b.event('s', { type: 'SET', q } as AnyEvent)
        return [of(out, 'unfollow').length, of(out, 'follow').length]
      }
      equal(moves({ a: 1 }), [0, 0], 'another object that holds the same is the same')
      equal(moves({ a: 1, b: { c: [1, 2] } }), [1, 1], 'one that holds more is not')
      equal(moves({ b: { c: [1, 2] }, a: 1 }), [0, 0], 'the same through what it holds, in any order of keys')
      equal(moves({ a: 1, b: { c: [1] } }), [1, 1], 'one that holds less, deep inside, is not')
      equal(moves({ a: 1 }), [1, 1], 'nor one that holds less at its top')
      equal(moves([1]), [1, 1], 'a list is not a table')
      equal(moves({ 0: 1 }), [1, 1], 'nor a table a list, though they hold the same under the same keys')
      equal(moves([1]), [1, 1], 'either way')
      equal(moves({ 0: 1, length: 1 }), [1, 1], 'nor one that names its length as a list does')
      equal(moves(false), [1, 0], 'args that give false ask for nothing')
      equal(moves(null), [0, 0], 'as null does')
      equal(moves({ a: 1 }), [0, 1], 'until they give something again')
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a name of what a state starts holds no /, and a key may hold any text, written into its address apart',
    run: (kernel) => {
      const leaf: Def = {}
      const named = bench(kernel)
      const refused = named.start(
        's',
        define({ starts: { a: { each: () => ['x'], state: leaf }, 'a/x': { state: leaf } } }),
      )
      equal(
        [of(refused, 'defect').length, running(named)],
        [1, []],
        'a definition that starts a state under a name with a / is refused, since it could share an address',
      )
      const keyed = bench(kernel)
      const state = define({
        data: { keys: ['k'] },
        starts: { a: { from: ['keys'], each: keysOf, state: leaf } },
        on: { KEYS: set('keys') },
      })
      keyed.start('s', state)
      const parted = keyed.event('s', { type: 'KEYS', keys: ['k', 'k/x', 'k%2Fx', '50%', ''] } as AnyEvent)
      equal(
        [of(parted, 'defect'), running(keyed)],
        [[], ['s', 's/a/', 's/a/50%25', 's/a/k', 's/a/k%252Fx', 's/a/k%2Fx']],
        'a key with a / is one part of the address, and no two keys share one',
      )
      const at = define({
        starts: { a: { each: () => ['src/b.ts'], state: leaf } },
        answers: { WHERE: (_args, { child }) => child('a', 'src/b.ts') },
      })
      const asked = bench(kernel)
      asked.start('s', at)
      equal(
        [of(asked.ask('s', 'WHERE', 'me'), 'answer').map((answer) => answer.outcome), running(asked)],
        [[{ ok: true, value: 's/a/src%2Fb.ts' }], ['s', 's/a/src%2Fb.ts']],
        'and child gives the address it runs at',
      )
      const gone = keyed.event('s', { type: 'KEYS', keys: ['k/x'] } as AnyEvent)
      equal(
        [of(gone, 'defect'), running(keyed)],
        [[], ['s', 's/a/k%2Fx']],
        'a key that stays keeps its state, and the ones that went are stopped',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a reload a halted step did not get to is done by the step after it, and two reloads are one when they name the same',
    run: (kernel) => {
      const state = define({
        loads: { r: { work, done: () => {} } },
        on: {
          R: (_event, { reload, raise }) => {
            reload('r')
            for (let times = 0; times < 3; times++) raise({ type: 'X' })
          },
          X: () => {},
          NOTHING: () => {},
        },
      })
      const b = bench(kernel, { limits: { budget: 3 } })
      b.settle(only(b.start('s', state), 'launch').work, DONE)
      const halted = b.event('s', 'R')
      equal(
        [logOf(halted)?.status, handledOf(halted)[0], of(halted, 'launch')],
        ['halted', 'event s R ok', []],
        'the handler that asked is kept, and the halted step launches nothing',
      )
      const none = b.step({ kind: 'expired', timer: 999 })
      equal(
        [none, b.kernel.idle(b.config)],
        [[], true],
        'an input that takes no step begins nothing, and what is owed is not in flight',
      )
      equal(of(b.event('s', 'NOTHING'), 'launch').length, 1, 'so the step after it does')
      equal(of(b.event('s', 'NOTHING'), 'launch').length, 0, 'once')

      const names = define({
        data: { keys: ['x '] },
        loads: {
          r: { each: keysOf, work, done: () => {} },
          'r /x': { work, done: () => {} },
        },
        on: {
          BOTH: (_event, { reload }) => {
            reload('r', 'x ')
            reload('r /x')
            reload('r', 'x ')
          },
        },
      })
      const c = bench(kernel)
      for (const launch of of(c.start('n', names), 'launch')) c.settle(launch.work, DONE)
      equal(of(c.event('n', 'BOTH'), 'launch').length, 2, 'two reads told to reload are two, however their names read')
    },
  },

  // holds: reconcile.circle-refused
  {
    name: 'a circle found among what a read reported is said once, and the rest of what it said is handed over',
    run: (kernel) => {
      const state = define({
        data: { q: 0, seen: [] as string[] },
        loads: {
          r: {
            from: ['q'],
            args: (data) => ({ q: data['q'] }),
            work,
            progress: (update, { data }) =>
              update === 'bump'
                ? { data: { q: (data['q'] as number) + 1 } }
                : { data: { seen: [...(data['seen'] as string[]), update as string] } },
            done: () => {},
          },
        },
      })
      const b = bench(kernel)
      const read = only(b.start('s', state), 'launch').work
      const out = b.step({ kind: 'progress', work: read, updates: ['one', 'bump', 'two', 'bump'] })
      equal(
        [handledOf(out), of(out, 'defect').length, b.read('s')?.data],
        [
          ['progress s r ok', 'progress s r ok', 'progress s r ok', 'progress s r ok'],
          1,
          { q: 2, seen: ['one', 'two'] },
        ],
        'every update is handed over and kept, and the step that heard them says the circle once',
      )
      equal([of(out, 'abort'), of(out, 'launch')], [[], []], 'and the read goes on, asked again for nothing')
    },
  },

  // holds: drain.stop-is-never-refused
  {
    name: 'past the limit on steps nothing is begun, and rows and reads that come run no handler',
    run: (kernel) => {
      let ran = 0
      const parent = define({
        data: { keys: ['a', 'b'] },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: kid } },
      })
      const b = bench(kernel, { limits: { budget: 2, steps: 1 } })
      const halted = b.start('s', parent)
      equal([logOf(halted)?.status, running(b)], ['halted', ['s', 's/kid/a']], 'the one step it may take is halted')
      b.settle(launchOf(halted, 's/kid/a'))
      equal(running(b), ['s', 's/kid/a'], 'and what it still asks for is not started by what settles afterwards')

      const state = define({
        follows: { rows: { feature: 'f', view: 'v', updated: () => void ran++ } },
        loads: { page: { work, done: () => void ran++, progress: () => void ran++ } },
      })
      const c = bench(kernel, { limits: { steps: 1 } })
      const started = c.start('s', state)
      const outs = [
        c.step({ kind: 'view', follow: only(started, 'follow').follow, rows: [] }),
        c.step({ kind: 'progress', work: only(started, 'launch').work, updates: [1] }),
        c.settle(only(started, 'launch').work, DONE),
      ]
      equal(
        [ran, outs],
        [0, [[], [], [{ kind: 'publish', changed: ['s'] }]]],
        'rows, what a read says and how it ends run no handler, and readers are shown the read is no longer in flight',
      )

      const owing = define({
        data: { keys: ['a', 'b'] },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: kid } },
      })
      const late = bench(kernel, { limits: { budget: 2, steps: 2 } })
      late.start('z', define({}))
      equal(logOf(late.start('s', owing))?.status, 'halted', 'a step halted at the limit leaves a state still to start')
      late.stop('z')
      equal(running(late), ['s', 's/kid/a'], 'which a stop taken past the limit does not begin')
    },
  },

  // holds: work.standing-or-settled
  {
    name: 'standing work is dropped when its state is left, and settled work has its done run while its state is active',
    run: (kernel) => {
      const ran: string[] = []
      const note = (what: string) => (): void => void ran.push(what)
      const state = define({
        initial: 'a',
        answers: { SAVE: { work, done: () => (ran.push('answer'), 'saved') } },
        states: {
          a: {
            run: { work, done: note('run') },
            loads: { page: { work, done: note('load'), progress: note('load said') } },
            on: { GO: () => ({ at: 'b' }) },
          },
          b: { write: { work, done: () => (ran.push('write'), { at: 'c' }) } },
          c: {},
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const [run, load] = of(started, 'launch').map((launch) => launch.work) as [number, number]
      const save = only(b.ask('s', 'SAVE', 'me'), 'launch').work
      const moved = b.event('s', 'GO')
      equal(
        of(moved, 'abort')
          .map((abort) => abort.id)
          .sort(),
        [run, load].sort(),
        'a state’s run and its reads are aborted as it is left, and an answer above it is not',
      )
      b.step({ kind: 'progress', work: load, updates: ['late'] })
      equal(
        [b.settle(run, DONE), b.settle(load, DONE), ran],
        [[], [], []],
        'and what they settle to or say afterwards runs no handler',
      )
      const write = only(moved, 'launch').work
      const answered = b.settle(save, DONE)
      equal(
        [ran, of(answered, 'answer').map((answer) => answer.outcome)],
        [['answer'], [{ ok: true, value: 'saved' }]],
        'an answer’s done runs though the path moved, since the state that answers is still active',
      )
      b.settle(write, DONE)
      equal([ran, b.read('s')?.at], [['answer', 'write'], 'c'], 'and a write’s done runs, and makes its move')
    },
  },

  // holds: publish.rows-before-messages
  {
    name: 'a step’s outputs show readers what it changed before anything it sends, answers or begins',
    run: (kernel) => {
      const state = define({
        data: { n: 0, keys: [] as string[] },
        starts: { kid: { from: ['keys'], each: keysOf, args: (_data, key) => ({ id: key }), state: kid } },
        follows: { rows: { from: ['n'], args: (data) => data['n'], feature: 'f', view: 'v', updated: () => {} } },
        answers: { GET: (_args, { tell }) => (tell({ peer: 'window' }, { type: 'TOLD' }), 1) },
        on: {
          SAY: (_event, { tell }) => {
            tell({ peer: 'window' }, { type: 'CHANGED' })
            return { data: { n: 1, keys: ['a'] } }
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const out = b.event('s', 'SAY')
      equal(
        [out[0], out.findIndex((output) => output.kind === 'send') > 0],
        [{ kind: 'publish', changed: ['s', 's/kid/a'] }, true],
        'what changed, the states it started among it, comes first, and the message after',
      )
      equal(
        out.map((output) => output.kind),
        ['publish', 'send', 'launch', 'unfollow', 'follow', 'log'],
        'then what the step began and ended, and its log last',
      )
      const asked = b.ask('s', 'GET', 'me')
      equal(
        asked.map((output) => output.kind),
        ['send', 'answer', 'log'],
        'and a step that changed nothing shows nothing',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'two declarations that give one address: the second is a defect, and the state is the first one’s alone',
    run: (kernel) => {
      const plain: Def = { data: {} }
      const twice = define({
        starts: { kid: { state: plain } },
        initial: 'in',
        states: { in: { starts: { kid: { state: plain } }, on: { OUT: () => ({ at: 'out' }) } }, out: {} },
      })
      const b = bench(kernel)
      const started = b.start('p', twice)
      equal(
        [running(b), of(started, 'defect').length],
        [['p', 'p/kid'], 1],
        'one state runs there, and the declaration that found it there is a defect',
      )
      const out = b.event('p', 'OUT')
      equal(
        [running(b), of(out, 'ended'), of(out, 'defect')],
        [['p', 'p/kid'], [], []],
        'leaving the state whose declaration started nothing stops nothing',
      )
      equal(
        [of(b.stop('p'), 'stopped').length, running(b)],
        [1, []],
        'and a stop of its starter stops it, with the one that started it',
      )
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a reload names a key by its text: one that is no text fails its handler, and reloads nothing',
    run: (kernel) => {
      const keys: readonly unknown[] = [10n, 7, Symbol('k'), { toJSON: () => 'a' }, null, ['a']]
      for (const key of keys) {
        const state = define({
          data: { keys: ['a'] },
          loads: { rows: { from: ['keys'], each: keysOf, args: (_data, one) => one, work, done: () => {} } },
          on: {
            BAD: (_event, { reload }) => {
              reload('rows', key as string)
              reload('rows', 'a')
            },
            GOOD: (_event, { reload }) => reload('rows', 'a'),
          },
        })
        const b = bench(kernel)
        b.start('p', state)
        const bad = b.event('p', 'BAD')
        equal(
          [of(bad, 'defect').length, of(bad, 'launch'), of(bad, 'abort'), handledOf(bad)],
          [1, [], [], ['event p BAD refused']],
          `${String(typeof key)}: the handler fails, and what it reloaded beside it is undone with it`,
        )
        const good = b.event('p', 'GOOD')
        equal(
          [of(good, 'abort').length, of(good, 'launch').length],
          [1, 1],
          'and a reload of the key by its text launches it again',
        )
      }
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'a declaration that found its address taken is asked again when its values change, not when the address is free',
    run: (kernel) => {
      const plain: Def = { data: {} }
      const late = define({
        data: { on: false },
        starts: { kid: { state: plain, from: ['on'], args: (data) => (data['on'] ? {} : undefined) } },
        initial: 'in',
        states: { in: { starts: { kid: { state: plain } }, on: { OUT: () => ({ at: 'out' }) } }, out: {} },
        on: { ON: () => ({ data: { on: true } }), OFF: () => ({ data: { on: false } }) },
      })
      const b = bench(kernel)
      b.start('p', late)
      equal(
        [of(b.event('p', 'ON'), 'defect').length, running(b)],
        [1, ['p', 'p/kid']],
        'the one that asks second is a defect, and the state there goes on',
      )
      const out = b.event('p', 'OUT')
      equal(
        [of(out, 'ended').length, of(out, 'defect'), running(b)],
        [1, [], ['p']],
        'the state is stopped with the one that started it, and the one refused does not start it',
      )
      const again = b.event('p', 'ON')
      equal([of(again, 'defect'), running(b)], [[], ['p']], 'nor while its values are what they were')
      b.event('p', 'OFF')
      equal(
        [of(b.event('p', 'ON'), 'defect'), running(b)],
        [[], ['p', 'p/kid']],
        'it starts once they change to ask for it again',
      )
    },
  },
]
