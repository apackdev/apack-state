// The durability gate: a store that says how far it is durable, late, in any order against the steps that commit.
import { define, prepared, type Def, type Kernel, type Outcome, type Output, type Unit } from '../contract/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host, type Store } from '../host/index.ts'
import type { SyncAnswer } from '../sim/index.ts'
import { every, type Model } from './kit.ts'
import type { Left, Took, World } from './world.ts'

/** A state whose PUT writes a row and tells a peer, with an ask that reads and one that is refused. */
const counter = (w: World): Def =>
  define({
    data: { n: 0 },
    on: {
      PUT: (_event, { data, tell }) => {
        const n = (data['n'] as number) + 1
        w.put('n', n)
        tell({ peer: 'window' }, { type: 'PUT' })
        return { data: { n } }
      },
    },
    answers: {
      GET: (_args, { data }) => data['n'],
      NO: (_args, { refuse }) => {
        throw refuse('no', 'it is refused')
      },
    },
  })

/** Everything a step made, as it was, for the steps that `left` says. */
const outputsOf = (w: World, left: (commit: number, at: number) => boolean): unknown[] =>
  w.took.flatMap(({ outputs, commit }, at) => (left(commit, at) ? [...outputs] : []))

export const watermark: Model['run'] = (kernel) =>
  every(kernel, { watermark: true }, (w, schedule) => {
    w.start('s', counter(w))
    schedule.does('user', ['puts', () => w.event('s', 'PUT')], ['puts again', () => w.event('s', 'PUT')])
    schedule.does(
      'asker',
      ['reads', () => w.ask('s', 'GET', 'reader')],
      ['is refused', () => w.ask('s', 'NO', 'refused')],
    )
    let last = 0
    w.leaving(({ commit, durable }) => {
      ok(commit <= durable, `an output of commit ${commit} left while the store was durable to ${durable}`)
      ok(commit >= last, 'and none left ahead of a step that committed before it')
      last = commit
    })
    w.always(() => {
      const shown = w.read('s')?.data['n'] as number | undefined
      ok(shown === undefined || shown <= w.durable(), 'a reader is shown no step the store is not durable past')
      for (const outcomes of w.ends.values()) ok(outcomes.length <= 1, 'an ask is never ended twice')
      equal(
        w.left.map(({ output }) => output),
        outputsOf(w, (commit) => commit <= w.durable()),
        'every step the store is durable past has left, and no other',
      )
    })
    return () => {
      equal(w.commit(), 2, 'each put is a commit, and a step that wrote nothing is none')
      equal(
        w.left.map(({ output }) => output),
        outputsOf(w, () => true),
        'at rest every step has left, whole, as it was, in the order the steps were taken',
      )
      const read = w.took.find(({ input }) => input.kind === 'ask' && input.name === 'GET')
      equal(w.ends.get('reader'), [{ ok: true, value: read?.commit }], 'the read answers what it read')
      equal(w.ends.get('refused')?.[0]?.ok, false, 'and the refusal answers no')
      ok(w.idle(), 'nothing is held at rest')
    }
  })

export const loss: Model['run'] = (kernel) =>
  every(kernel, { watermark: true, loses: 2 }, (w, schedule) => {
    const state = define({
      answers: {
        SAVE: {
          prepare: (args) => (w.put(String(args), true), prepared(args)),
          work: (input) => input,
          done: () => 'saved',
        },
      },
    })
    w.start('s', state)
    schedule.does('first asker', ['asks', () => w.ask('s', 'SAVE', 'one', 'one')])
    schedule.does('second asker', ['asks', () => w.ask('s', 'SAVE', 'two', 'two')])
    w.leaving(({ commit }) => ok(commit < 2, 'nothing of the lost commit, or of a step after it, leaves'))
    w.always(() => {
      for (const outcomes of w.ends.values()) ok(outcomes.length <= 1, 'an ask is never ended twice')
    })
    return () => {
      const lost = w.took.find(({ input, commit }) => input.kind === 'ask' && commit === 2)
      const from = lost?.input.kind === 'ask' ? lost.input.from : ''
      const [outcome] = w.ends.get(from) ?? []
      ok(outcome !== undefined && !outcome.ok, 'the ask whose commit was lost ends, as no')
      equal(outcome.failure.kind, 'lost', 'with a failure of its own kind')
      ok(w.defects.includes(outcome.failure.message), 'that says what the defect says, as the gate ended it')
      ok(!/nothing (was )?changed/.test(outcome.failure.message), 'whose words do not say nothing changed')
      ok(w.works.size <= 1, 'and its work is never launched')
      equal([...w.works.values()].filter((flight) => flight.ran).length, w.works.size, 'while what did leave ran')
      ok(w.closed() && w.defects.length >= 1, 'the loss is a defect, and the system stops')
      equal(
        w.left.map(({ output }) => output),
        outputsOf(w, (commit) => commit < 2),
        'every step the store kept has left, whole, and no other',
      )
      for (const asker of w.asked) equal(w.ends.get(asker)?.length, 1, `${asker} ended once`)
    }
  })

/** A stop under every order, with a store that is durable as far as it said or, flushed, as far as it was given. */
const stopping = (kernel: Kernel, flushes: boolean): Promise<number> =>
  every(kernel, { watermark: true, flushes }, (w, schedule) => {
    let durable = -1
    let taken = -1
    w.start('s', counter(w))
    schedule.does('user', ['puts', () => w.event('s', 'PUT')], ['asks', () => w.ask('s', 'GET', 'reader')])
    schedule.does('host', [
      'stops',
      () => {
        durable = flushes ? w.commit() : w.durable()
        taken = w.took.length
        w.close('the system is stopping')
      },
    ])
    w.always(() => {
      for (const outcomes of w.ends.values()) ok(outcomes.length <= 1, 'an ask is never ended twice')
    })
    return () => {
      const kept = (commit: number, at: number): boolean => at < taken && commit <= durable
      equal(
        w.left.map(({ output }) => output),
        outputsOf(w, kept),
        'every step that was durable when it stopped has left, whole and as it was, and no other',
      )
      const rest = w.took.filter(({ commit }, at) => at < taken && commit > durable)
      equal(
        w.dropped.map(({ commit, why }) => [commit, why.includes('the system is stopping')]),
        rest.map(({ commit }) => [commit, true]),
        'and each of the rest is dropped, with why',
      )
      if (flushes) equal(w.dropped, [], 'so a store that kept all it was given drops nothing')
      for (const { input } of rest) {
        if (input.kind !== 'ask') continue
        const [outcome] = w.ends.get(input.from) ?? []
        ok(outcome !== undefined && !outcome.ok, 'an ask of a step that was dropped ends as no')
        equal(outcome.failure.kind, 'unconfirmed', 'as unconfirmed, which a stop is and a loss is not')
        ok(outcome.failure.message.includes('the system is stopping'), 'and it says why')
      }
      for (const asker of w.asked) equal(w.ends.get(asker)?.length, 1, `${asker} ended once`)
    }
  })

export const stop: Model['run'] = async (kernel) => (await stopping(kernel, false)) + (await stopping(kernel, true))

const diagnosticError = new Error('intentional crashable diagnostic')

/** A state with single-handler writes (plus trace and defect diagnostics), two-handler internal raises, and a read-only ask. */
const crashable = (put: (key: string, value: unknown) => void): Def =>
  define({
    data: { n: 0 },
    on: {
      PUT: (_event, { data, tell, raise }) => {
        const n = (data['n'] as number) + 1
        put(`put:${n}`, n)
        tell({ peer: 'window' }, { type: `PUT:${n}` })
        raise({ type: 'UNHANDLED' })
        raise({ type: 'WARN' })
        return { data: { n } }
      },
      MULTI: (_event, { data, tell, raise }) => {
        const n = (data['n'] as number) + 1
        put('m1', n)
        tell({ peer: 'window' }, { type: `M1:${n}` })
        raise({ type: 'SECOND' })
        return { data: { n } }
      },
    },
    internal: {
      SECOND: (_event, { data, tell }) => {
        const n = (data['n'] as number) + 1
        put('m2', n)
        tell({ peer: 'window' }, { type: `M2:${n}` })
        return { data: { n } }
      },
      WARN: () => {
        throw diagnosticError
      },
    },
    answers: {
      GET: (_args, { data }) => data['n'],
    },
  })

/** Replays `kept` inputs on a fresh durable-on-return store and returns its outputs, diagnostics, asks, reader state and rows. */
const replayDurable = (
  kernel: Kernel,
  kept: readonly Took[],
): {
  readonly outputs: readonly Output[]
  readonly defects: readonly string[]
  readonly traces: readonly { readonly about: string; readonly line: string }[]
  readonly ends: ReadonlyMap<string, readonly Outcome[]>
  readonly shown: number | undefined
  readonly rows: ReadonlyMap<string, unknown>
} => {
  let rows = new Map<string, unknown>()
  let dirty = false
  let commit = 0
  const unit: Unit = (run) => {
    const [held, was] = [new Map(rows), dirty]
    try {
      return run()
    } catch (error) {
      rows = held
      dirty = was
      throw error
    }
  }
  const store: Store = {
    watermark: false,
    step: (run) => {
      run(unit)
      if (dirty) {
        dirty = false
        commit += 1
      }
      return { kind: 'committed', commit }
    },
    committed: () => commit,
    durable: () => commit,
    watch: () => () => {},
  }
  const outputs: Output[] = []
  const defects: string[] = []
  const traces: { readonly about: string; readonly line: string }[] = []
  const ends = new Map<string, Outcome[]>()
  const refDef = crashable((key, value) => {
    rows.set(key, value)
    dirty = true
  })
  const stepTimes = kept.map(({ outputs }) => {
    const logged = outputs.find((o) => o.kind === 'log')
    return logged?.kind === 'log' ? logged.step.now : 0
  })
  let stepIdx = 0
  const h = host({
    kernel,
    store,
    clock: { now: () => stepTimes[stepIdx] ?? 0, after: () => () => {} },
    outside: {
      defect: ({ message }) => void defects.push(message),
      trace: (about, line) => void traces.push({ about, line }),
    },
    watch: {
      leaves: (output) => void outputs.push(output),
      ended: (to, outcome) => void ends.set(to, [...(ends.get(to) ?? []), outcome]),
    },
  })
  for (const { input } of kept) {
    if (input.kind === 'start') h.input({ ...input, state: refDef })
    else h.input(input)
    stepIdx += 1
  }
  const shown = h.read('s')?.data['n'] as number | undefined
  h.close('reference replay done')
  return { outputs, defects, traces, ends, shown, rows }
}

/** Asserts prefix equivalence of `left`, diagnostics, ask settlements and reader state against a durable-on-return replay. */
const assertPrefix = (
  kernel: Kernel,
  took: readonly Took[],
  left: readonly Left[],
  recovered: { readonly durable: number; readonly rows: ReadonlyMap<string, unknown> },
  observed: {
    readonly defects: readonly string[]
    readonly traces: readonly { readonly about: string; readonly line: string }[]
    readonly ends: ReadonlyMap<string, readonly Outcome[]>
    readonly shown: number | undefined
  },
): void => {
  for (const { output, commit } of left) {
    ok(
      commit <= recovered.durable,
      `output ${output.kind} of commit ${commit} left ahead of recovered durable ${recovered.durable}`,
    )
  }
  const kept = took.filter(({ commit }) => commit <= recovered.durable)
  const ref = replayDurable(kernel, kept)
  equal(recovered.rows, ref.rows, 'recovered rows match durable-on-return reference rows for kept commits')
  ok(
    left.length <= ref.outputs.length,
    `crashed run emitted ${left.length} outputs, more than reference ${ref.outputs.length}`,
  )
  equal(
    left.map(({ output }) => output),
    ref.outputs.slice(0, left.length),
    'outputs that left before crash are an exact prefix of durable-on-return reference outputs',
  )
  ok(
    observed.defects.length <= ref.defects.length,
    `crashed run emitted ${observed.defects.length} defects, more than reference ${ref.defects.length}`,
  )
  equal(
    observed.defects,
    ref.defects.slice(0, observed.defects.length),
    'defects that left before crash are an exact prefix of durable-on-return reference defects',
  )
  ok(
    observed.traces.length <= ref.traces.length,
    `crashed run emitted ${observed.traces.length} traces, more than reference ${ref.traces.length}`,
  )
  equal(
    observed.traces,
    ref.traces.slice(0, observed.traces.length),
    'traces that left before crash are an exact prefix of durable-on-return reference traces',
  )
  for (const [asker, outcomes] of observed.ends) {
    const refOutcomes = ref.ends.get(asker) ?? []
    ok(
      outcomes.length <= refOutcomes.length,
      `ask ${asker} settled ${outcomes.length} time(s) before crash, ahead of reference ${refOutcomes.length}`,
    )
    equal(outcomes, refOutcomes.slice(0, outcomes.length), `ask ${asker} settlement matches reference`)
  }
  ok(
    observed.shown === undefined || (ref.shown !== undefined && observed.shown <= ref.shown),
    `reader saw n=${String(observed.shown)} ahead of durable reference n=${String(ref.shown)}`,
  )
}

export const prefixEquivalence: Model['run'] = async (kernel) => {
  let sawCrashBeforeSync = 0
  let sawCrashMidStep = 0
  let sawDefect = 0
  let sawTrace = 0

  // 1. Crash at every schedule point relative to commits and syncs (between a commit and its sync)
  const betweenCommitAndSync = await every(kernel, { watermark: true }, (w, schedule) => {
    w.start('s', crashable(w.put))
    schedule.does('user', ['puts', () => w.event('s', 'PUT')], ['multi', () => w.event('s', 'MULTI')])
    schedule.does('asker', ['reads', () => w.ask('s', 'GET', 'reader')])
    let leftBefore: readonly Left[] = []
    let tookBefore: readonly Took[] = []
    let defectsBefore: readonly string[] = []
    let tracesBefore: readonly { readonly about: string; readonly line: string }[] = []
    let endsBefore = new Map<string, readonly Outcome[]>()
    let shownBefore: number | undefined
    let recovered: { readonly durable: number; readonly rows: ReadonlyMap<string, unknown> } | undefined
    schedule.does('crash', [
      'crashes',
      () => {
        leftBefore = w.left.slice()
        tookBefore = w.took.slice()
        defectsBefore = w.defects.slice()
        tracesBefore = w.traces.slice()
        endsBefore = new Map([...w.ends].map(([k, v]) => [k, v.slice()]))
        shownBefore = w.read('s')?.data['n'] as number | undefined
        if (w.commit() > w.durable()) sawCrashBeforeSync += 1
        if (defectsBefore.length > 0) sawDefect += 1
        if (tracesBefore.length > 0) sawTrace += 1
        recovered = w.crash()
        w.close('simulated crash')
      },
    ])
    return () => {
      ok(recovered !== undefined, 'crash ran')
      assertPrefix(kernel, tookBefore, leftBefore, recovered, {
        defects: defectsBefore,
        traces: tracesBefore,
        ends: endsBefore,
        shown: shownBefore,
      })
    }
  })
  ok(sawCrashBeforeSync > 0, 'explored crashes between a commit and its sync')
  ok(sawDefect > 0, 'explored runs that produced a diagnostic defect')
  ok(sawTrace > 0, 'explored runs that produced a diagnostic trace')

  // 2. Crash between two handlers of one step (handler 1 wrote and raised, crash before handler 2)
  const betweenHandlers = await every(kernel, { watermark: true, catchSendRejections: true }, (w, schedule) => {
    w.start('s', crashable(w.put))
    schedule.does(
      'user',
      ['puts', () => w.event('s', 'PUT')],
      [
        'multi crashes mid-step',
        () => {
          w.failNext({ kind: 'crash-between-handlers', after: 1 })
          w.event('s', 'MULTI')
          sawCrashMidStep += 1
        },
      ],
    )
    return () => {
      ok(w.closed(), 'host closed after crash between handlers')
      equal(w.get('m1'), undefined, 'handler 1 row was discarded by crash between handlers')
      equal(w.get('m2'), undefined, 'handler 2 row was never written')
      equal(w.durableGet('m1'), undefined, 'handler 1 row is not durable')
      equal(w.durableGet('m2'), undefined, 'handler 2 row is not durable')
      for (const { output } of w.left) {
        if (output.kind === 'send') {
          ok(
            !output.event.type.startsWith('M1:') && !output.event.type.startsWith('M2:'),
            'no output of crashed multi-handler step left',
          )
        }
      }
      const durableRows = new Map<string, unknown>()
      for (const k of ['put:1', 'm1', 'm2']) {
        const v = w.durableGet(k)
        if (v !== undefined) durableRows.set(k, v)
      }
      assertPrefix(
        kernel,
        w.took,
        w.left,
        { durable: w.durable(), rows: durableRows },
        {
          defects: w.defects.filter((m) => !m.startsWith('step event commit unknown:')),
          traces: w.traces,
          ends: w.ends,
          shown: w.read('s')?.data['n'] as number | undefined,
        },
      )
    }
  })
  ok(sawCrashMidStep > 0, 'explored crashes between two handlers of one step')

  // 3. Every SyncAnswer kind (lost, throw, reject, never, late) preserves prefix equivalence against durable-on-return
  const syncAnswers: readonly SyncAnswer[] = [
    { kind: 'lost', why: 'sync lost' },
    { kind: 'throw', error: new Error('sync threw') },
    { kind: 'reject', error: new Error('sync rejected') },
    { kind: 'never' },
    { kind: 'late', afterMs: 1_500 },
  ]
  let bySyncAnswer = 0
  for (const syncAnswer of syncAnswers) {
    bySyncAnswer += await every(
      kernel,
      { watermark: true, syncAnswer, sync: { softMs: 1_000, hardMs: 3_000 } },
      (w, schedule) => {
        w.start('s', crashable(w.put))
        schedule.does('user', ['puts', () => w.event('s', 'PUT')], ['multi', () => w.event('s', 'MULTI')])
        schedule.does('asker', ['reads', () => w.ask('s', 'GET', 'reader')])
        return () => {
          const durableRows = new Map<string, unknown>()
          for (const k of ['put:1', 'm1', 'm2']) {
            const v = w.durableGet(k)
            if (v !== undefined) durableRows.set(k, v)
          }
          const isHostCloseDefect = (m: string): boolean => m.startsWith('sync ') || m.startsWith('the store lost ')
          const keptEnds = new Map<string, readonly Outcome[]>()
          for (const [asker, outcomes] of w.ends) {
            // Asks ended by close/loss/bound are how the run ended, not step outputs in the prefix
            const stepOutcomes = outcomes.filter((o) => o.ok)
            if (stepOutcomes.length > 0) keptEnds.set(asker, stepOutcomes)
          }
          assertPrefix(
            kernel,
            w.took,
            w.left,
            { durable: w.durable(), rows: durableRows },
            {
              defects: w.defects.filter((m) => !isHostCloseDefect(m)),
              traces: w.traces,
              ends: keptEnds,
              shown: w.read('s')?.data['n'] as number | undefined,
            },
          )
        }
      },
    )
  }

  return betweenCommitAndSync + betweenHandlers + bySyncAnswer
}

/**
 * Invariant `left <= durable <= committed`, each only rising, plus host-asked sync counts under every schedule:
 * - read-only step on durable commit: 0 syncs
 * - read-only step on commit made beside the system: 1 sync
 * - N writing steps arriving during one sync: at most 2 syncs
 * - write-only step with no output while work is in flight: 1 sync when the input queue drains
 */
export const watermarkOrder: Model['run'] = async (kernel) => {
  let total = 0

  // 1. `left <= durable <= committed`, each only rising, across writes, reads, and beside-system commits
  total += await every(kernel, { watermark: true }, (w, schedule) => {
    w.start('s', counter(w))
    schedule.does('user', ['put 1', () => w.event('s', 'PUT')], ['put 2', () => w.event('s', 'PUT')])
    schedule.does('pack', ['writes beside', () => void w.commitBeside('ext', 1)])
    schedule.does('asker', ['reads', () => w.ask('s', 'GET', 'reader')])
    let maxLeft = 0
    let prevLeft = 0
    let prevDurable = 0
    let prevCommitted = 0
    w.leaving(({ commit }) => {
      ok(commit >= maxLeft, `left went back from ${maxLeft} to ${commit}`)
      maxLeft = commit
    })
    w.always(() => {
      const d = w.durable()
      const c = w.commit()
      ok(maxLeft >= prevLeft, `left decreased (${prevLeft} -> ${maxLeft})`)
      ok(d >= prevDurable, `durable decreased (${prevDurable} -> ${d})`)
      ok(c >= prevCommitted, `committed decreased (${prevCommitted} -> ${c})`)
      ok(maxLeft <= d, `left (${maxLeft}) exceeded durable (${d})`)
      ok(d <= c, `durable (${d}) exceeded committed (${c})`)
      prevLeft = maxLeft
      prevDurable = d
      prevCommitted = c
    })
    return () => {
      ok(w.idle(), 'at rest nothing is held')
      ok(w.syncCount() >= 1 && w.syncCount() <= 3, `bounded host-asked syncs (got ${w.syncCount()})`)
      const targets = w.syncTargets()
      for (let i = 1; i < targets.length; i++) {
        ok(targets[i]! > targets[i - 1]!, `sync targets strictly rise: [${targets.join(', ')}]`)
      }
    }
  })

  // 2. A silent write does not wait for unrelated work to settle.
  let syncedWhileBusy = 0
  total += await every(kernel, { watermark: true }, (w, schedule) => {
    const writeOnly = define({
      data: { started: false },
      on: {
        BEGIN: () => ({ data: { started: true } }),
        WRITE_SILENT: () => {
          w.put('silent', 1)
        },
      },
      states: {
        idle: { on: { GO: () => ({ at: 'working' }) } },
        working: {
          run: {
            work: () => 'ok',
            done: () => ({ at: 'idle' }),
          },
          on: {
            WRITE_SILENT: () => {
              w.put('silent', 1)
            },
          },
        },
      },
      initial: 'idle',
    })
    w.start('s', writeOnly)
    w.event('s', 'GO')
    schedule.does('writer', [
      'writes silently',
      () => {
        const busy = !w.idle()
        w.event('s', 'WRITE_SILENT')
        equal(w.syncTargets(), [1], 'draining the input queue asks for the silent write')
        if (busy) syncedWhileBusy += 1
      },
    ])
    return () => {
      ok(w.idle(), 'quiescence synced the silent write and reached idle')
      equal(w.durableGet('silent'), 1, 'silent write is durable at rest')
      equal(w.syncCount(), 1, 'nothing asked twice')
    }
  })
  ok(syncedWhileBusy > 0, 'a silent write asked for sync while work was in flight')

  // An independent application timer can fire on either side of durability. The second tell covers two commits.
  let pending = false
  let durable = false
  total += await every(kernel, { watermark: true }, (w) => {
    let fired = 0
    w.start(
      'timer',
      define({
        arms: {
          live: {
            after: 5,
            expired: () => {
              fired++
              if (w.commit() > w.durable()) pending = true
              else durable = true
            },
          },
          stale: {
            after: 10,
            expired: () => {
              fired++
            },
          },
        },
        on: {
          ARM: (_e, { arm }) => {
            arm('live')
            arm('stale')
          },
          DISARM: (_e, { disarm }) => disarm('stale'),
        },
      }),
    )
    w.event('timer', 'ARM')
    w.event('timer', 'DISARM')
    w.start('s', counter(w))
    for (let i = 0; i < 3; i++) w.event('s', 'PUT')
    return () => {
      equal(w.took.filter(({ input }) => input.kind === 'expired').length, 2, 'the cancelled timer still arrived late')
      equal(fired, 1, 'only the live timer ran')
      equal(w.syncTargets(), [1, 3], 'one wait in flight')
      equal(
        w.watchEvents,
        [
          ['durable', 1],
          ['durable', 3],
        ],
        'one notification covers commits two and three',
      )
    }
  })
  ok(pending && durable, 'the timer fired both before and after durability')

  return total
}
