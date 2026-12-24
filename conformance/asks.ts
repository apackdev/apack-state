// Asks: each ends once, and what a write's answer keeps.
import { answered, define, prepared, type Outcome } from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, rows, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const kindOf = (outcome: Outcome | undefined): string =>
  outcome === undefined ? 'nothing' : outcome.ok ? 'ok' : outcome.failure.kind

export const asks: readonly Case[] = [
  // holds: answer.ends-once
  // holds: answer.kept-refusal
  {
    name: 'a done that fails or refuses after its work succeeded says so to the asker, and never the work’s value',
    run: (kernel) => {
      const put: string[] = []
      const store = rows()
      const state = define({
        data: { n: 0 },
        answers: {
          THROWS: {
            work: () => {},
            done: () => {
              store.put('row', 1)
              throw new Error('broke')
            },
          },
          REFUSES: {
            work: () => {},
            done: (_outcome, { refuse, raise }) => {
              store.put('row', 2)
              raise({ type: 'SAID' })
              throw refuse('busy', 'not now')
            },
          },
          KEEPS: {
            work: () => {},
            done: (_outcome, { refuse }) => {
              store.put('kept', 3)
              return answered(refuse('busy', 'not now'), { data: { n: 1 } })
            },
          },
        },
        on: { SAID: () => void put.push('said') },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)
      const settle = (name: string): Outcome | undefined => {
        const work = only(b.ask('s', name, name), 'launch').work
        const [outcome, ...more] = answersTo(b.settle(work, { ok: true, value: 'what the work gave' }), name)
        equal(more, [], `${name}: it is answered once`)
        return outcome
      }
      equal(kindOf(settle('THROWS')), 'failed', 'a done that throws ends the ask as failed')
      equal(kindOf(settle('REFUSES')), 'busy', 'one that throws a refusal ends it as that refusal')
      equal([store.all(), put, b.read('s')?.data], [{}, [], { n: 0 }], 'and neither leaves a row, a word or a change')
      equal(kindOf(settle('KEEPS')), 'busy', 'a refusal that is returned answers no')
      equal([store.all(), b.read('s')?.data], [{ kept: 3 }, { n: 1 }], 'and keeps what its step did')
    },
  },

  // holds: answer.prepare-is-a-step
  {
    name: 'a prepare that answers at once may move as an answerer may, and one that launches may not leave its state',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        states: {
          a: {
            answers: {
              NOW: { prepare: () => answered('now', { at: 'b' }), work: () => {}, done: () => {} },
              LATER: { prepare: () => prepared(1, { at: 'b' }), work: () => {}, done: () => {} },
            },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const later = b.ask('s', 'LATER', 'asker')
      equal(
        [kindOf(answersTo(later, 'asker')[0]), of(later, 'launch'), b.read('s')?.at],
        ['failed', [], 'a'],
        'refused',
      )
      const now = b.ask('s', 'NOW', 'asker')
      equal(answersTo(now, 'asker'), [{ ok: true, value: 'now' }], 'one that answers at once is answered')
      equal([of(now, 'launch'), b.read('s')?.at], [[], 'b'], 'launches nothing, and its move is made')
    },
  },

  // holds: answer.ends-once
  {
    name: 'every ask ends once, however it ends, and one whose asker left ends with no answer',
    run: (kernel) => {
      const state = define({
        initial: 'open',
        on: { OUT: () => ({ at: 'shut' }) },
        answers: {
          VALUE: () => 'value',
          THROWS: () => {
            throw new Error('no')
          },
          REFUSES: (_args, { refuse }) => {
            throw refuse('busy', 'not now')
          },
          KEPT: (_args, { refuse }) => answered(refuse('busy', 'not now')),
          SLOW: { work: () => {}, done: (outcome) => (outcome.ok ? outcome.value : null) },
        },
        states: {
          open: { on: { HOLD: () => ({ at: 'wait' }) } },
          wait: { initial: 'keeping', states: { keeping: { postpones: ['VALUE'] } } },
          shut: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      b.ask('s', 'VALUE', 'value')
      b.ask('s', 'THROWS', 'throws')
      b.ask('s', 'REFUSES', 'refuses')
      b.ask('s', 'KEPT', 'kept')
      b.ask('s', 'NOPE', 'none')
      b.ask('nowhere', 'VALUE', 'nowhere')
      const slow = only(b.ask('s', 'SLOW', 'slow'), 'launch').work
      const gone = only(b.ask('s', 'SLOW', 'gone'), 'launch').work
      b.step({ kind: 'asker-gone', from: 'gone' })
      b.settle(slow, { ok: true, value: 'slowly' })
      b.settle(gone, { ok: true, value: 'unheard' })
      b.event('s', 'HOLD')
      b.ask('s', 'VALUE', 'left')
      b.ask('s', 'VALUE', 'kept-gone')
      b.step({ kind: 'asker-gone', from: 'kept-gone' })
      b.event('s', 'OUT')
      const stopped = only(b.ask('s', 'SLOW', 'stopped'), 'launch').work
      b.stop()

      // Everything delivered again ends nothing a second time
      for (const work of [slow, gone, stopped]) b.settle(work)
      for (const from of ['value', 'slow', 'gone', 'left', 'kept-gone', 'stopped']) b.step({ kind: 'asker-gone', from })

      const ended = (from: string): string[] => answersTo(b.all, from).map(kindOf)
      equal(
        {
          value: ended('value'),
          throws: ended('throws'),
          refuses: ended('refuses'),
          kept: ended('kept'),
          none: ended('none'),
          nowhere: ended('nowhere'),
          slow: ended('slow'),
          gone: ended('gone'),
          left: ended('left'),
          'kept-gone': ended('kept-gone'),
          stopped: ended('stopped'),
        },
        {
          value: ['ok'],
          throws: ['failed'],
          refuses: ['busy'],
          kept: ['busy'],
          none: ['unavailable'],
          nowhere: ['unavailable'],
          slow: ['ok'],
          gone: [],
          left: ['unavailable'],
          'kept-gone': [],
          stopped: ['abandoned'],
        },
        'each ask ended once, as what it ended as',
      )
    },
  },

  // holds: answer.prepare-is-a-step
  {
    name: 'prepare runs in the step its ask arrives in, with all a step may do, and one that fails launches nothing',
    run: (kernel) => {
      const store = rows()
      const work = (): void => {}
      const state = define({
        data: { claimed: false },
        answers: {
          SAVE: {
            prepare: (args, { tell }) => {
              store.put('prepared', args)
              tell({ peer: 'p' }, { type: 'SAVING' })
              return prepared({ doubled: 2 }, { data: { claimed: true } })
            },
            work,
            done: () => 'saved',
          },
          BARE: { prepare: (args) => ({ from: args }), work, done: () => 1 },
          NONE: { work, done: () => 1 },
          THROWS: {
            prepare: () => {
              store.put('threw', 1)
              throw new Error('no')
            },
            work,
            done: () => 1,
          },
          REFUSES: {
            prepare: (_args, { refuse, tell }) => {
              store.put('refused', 1)
              tell({ peer: 'p' }, { type: 'NEVER' })
              throw refuse('busy', 'no')
            },
            work,
            done: () => 1,
          },
          BARE_REFUSES: {
            prepare: (_args, { refuse, tell }) => {
              store.put('bareRefused', 1)
              tell({ peer: 'p' }, { type: 'NEVER' })
              return refuse('busy', 'bare')
            },
            work,
            done: () => 1,
          },
          BARE_REFUSES_NO_DONE: {
            prepare: (_args, { refuse, tell }) => {
              store.put('bareRefusedNoDone', 1)
              tell({ peer: 'p' }, { type: 'NEVER' })
              return refuse('busy', 'bare-no-done')
            },
            work,
          },
          EARLY: {
            prepare: (_args, { refuse }) => {
              store.put('early', 1)
              return answered(refuse('busy', 'kept'))
            },
            work,
            done: () => 1,
          },
        },
        initial: 'here',
        states: {
          here: {
            answers: {
              LEAVES: {
                prepare: () => {
                  store.put('leaves', 1)
                  return prepared(1, { at: 'there' })
                },
                work,
                done: () => 1,
              },
            },
          },
          there: {},
        },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)

      const out = b.ask('s', 'SAVE', 'save', { n: 1 })
      const launch = only(out, 'launch')
      ok(launch.fn === work, 'the work is launched by the step the ask arrived in')
      equal(launch.input, { doubled: 2 }, 'with what prepare made')
      equal(of(out, 'send').length, 1, 'what prepare said leaves with that step')
      equal(store.get('prepared'), { n: 1 }, 'the row it wrote is kept')
      equal(b.read('s')?.data, { claimed: true }, 'and the change it made is made')
      equal(logOf(out)?.handled, [{ ref: 's', kind: 'ask', name: 'SAVE', outcome: 'ok' }], 'all in the one step')
      equal(answersTo(out, 'save'), [], 'which answers nothing yet')

      equal(
        only(b.ask('s', 'BARE', 'bare', 7), 'launch').input,
        { from: 7 },
        'what prepare returns is what the work is given',
      )
      equal(only(b.ask('s', 'NONE', 'none', 7), 'launch').input, 7, 'and with no prepare, the ask’s arguments are')

      for (const [name, kind, defects, message] of [
        ['THROWS', 'failed', 1, undefined],
        ['REFUSES', 'busy', 0, 'no'],
        ['BARE_REFUSES', 'busy', 0, 'bare'],
        ['BARE_REFUSES_NO_DONE', 'busy', 0, 'bare-no-done'],
      ] as const) {
        const failed = b.ask('s', name, name)
        equal(of(failed, 'launch'), [], `${name}: a prepare that fails launches nothing`)
        equal(of(failed, 'send'), [], `${name}: says nothing`)
        equal(of(failed, 'defect').length, defects, `${name}: defect count matches refusal vs throw`)
        const [ended] = answersTo(failed, name)
        equal(kindOf(ended), kind, `${name}: and ends its ask`)
        if (message !== undefined) {
          equal(ended && !ended.ok ? ended.failure.message : undefined, message, `${name}: keeps the refusal message`)
        }
      }
      equal(
        [store.get('threw'), store.get('refused'), store.get('bareRefused'), store.get('bareRefusedNoDone')],
        [undefined, undefined, undefined, undefined],
        'and leaves no row',
      )

      const leaves = b.ask('s', 'LEAVES', 'leaves')
      equal(of(leaves, 'launch'), [], 'a prepare whose change leaves the state that answers launches nothing')
      equal(answersTo(leaves, 'leaves').map(kindOf), ['failed'], 'its ask ends as failed')
      equal([b.read('s')?.at, store.get('leaves')], ['here', undefined], 'and its change and its row are taken back')

      const early = b.ask('s', 'EARLY', 'early')
      equal(of(early, 'launch'), [], 'a prepare that answers launches nothing')
      equal(answersTo(early, 'early').map(kindOf), ['busy'], 'and its answer is the ask’s')
      equal(store.get('early'), 1, 'with what it wrote kept')
    },
  },

  // holds: answer.done-while-active
  {
    name: 'done runs once while its state is active whether or not the asker is there, and an asker that leaves loses only the answer',
    run: (kernel) => {
      const store = rows()
      let dones = 0
      const state = define({
        data: { saved: 0 },
        answers: {
          SAVE: {
            work: () => {},
            done: (outcome, { args }) => {
              dones++
              store.put(`saved ${String(args)}`, outcome.ok)
              return answered('done', { data: { saved: dones } })
            },
          },
        },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)

      const stays = only(b.ask('s', 'SAVE', 'stays', 1), 'launch').work
      equal(answersTo(b.settle(stays), 'stays'), [{ ok: true, value: 'done' }], 'an asker that is there is answered')
      equal(dones, 1, 'by done, once')

      const leaves = only(b.ask('s', 'SAVE', 'leaves', 2), 'launch').work
      const left = b.step({ kind: 'asker-gone', from: 'leaves' })
      equal(of(left, 'abort'), [{ kind: 'abort', id: leaves }], 'an asker that leaves aborts the work’s signal')
      equal(dones, 1, 'and done has not run')

      const out = b.settle(leaves, { ok: false, failure: { kind: 'failed', message: 'stopped on its signal' } })
      equal(dones, 2, 'done runs when the work settles, with the asker gone')
      equal(store.all(), { 'saved 1': true, 'saved 2': false }, 'given how the work ended, and its rows are kept')
      equal(b.read('s')?.data, { saved: 2 }, 'and its change is made')
      equal(of(out, 'answer'), [], 'only the answer is lost')

      b.settle(leaves)
      b.settle(stays)
      equal(dones, 2, 'and done does not run again')
    },
  },

  // holds: answer.unsettled-exit-is-a-defect
  {
    name: 'a state left with its answer’s work unsettled is reported by name, and its done does not run',
    run: (kernel) => {
      let dones = 0
      const state = define({
        initial: 'a',
        states: {
          a: {
            on: { LEAVE: () => ({ at: 'b' }) },
            answers: {
              SAVE_FILE: {
                work: () => {},
                done: () => {
                  dones++
                  return 1
                },
              },
            },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const work = only(b.ask('s', 'SAVE_FILE', 'asker'), 'launch').work
      const out = b.event('s', 'LEAVE')
      const defects = of(out, 'defect')
      equal(defects.length, 1, 'leaving is reported')
      ok(defects[0]?.message.includes('SAVE_FILE'), 'and the report names the write')
      equal(of(out, 'abort'), [{ kind: 'abort', id: work }], 'the work’s signal is aborted')
      equal(answersTo(out, 'asker').map(kindOf), ['abandoned'], 'and its asker is told')
      equal(logOf(b.settle(work)), undefined, 'the work settling later takes no step')
      equal(dones, 0, 'and done never runs')
    },
  },

  // holds: answer.prepare-is-a-step
  // holds: answer.unsettled-exit-is-a-defect
  // holds: step.withdraws-what-it-ends
  {
    name: 'an answer whose state its own step leaves launches no work, is no defect, and its asker is told',
    run: (kernel) => {
      const ran: string[] = []
      const given: unknown[] = []
      const work = (): void => {}
      const away = { AWAY: () => ({ at: 'b' }) }
      const state = define({
        initial: 'a',
        on: { BACK: () => ({ at: 'a' }) },
        states: {
          a: {
            answers: {
              PREPARED: {
                prepare: (args, { raise }) => (raise({ type: 'AWAY' }), args),
                work,
                done: () => void ran.push('done'),
              },
              FORWARD: (_args, { raise, forward }) => (raise({ type: 'AWAY' }), forward('other')),
              DONE_FORWARD: {
                work,
                done: (outcome, { raise, forward }) => {
                  given.push(outcome.ok ? outcome.value : null)
                  raise({ type: 'AWAY' })
                  return forward('other')
                },
              },
            },
            internal: away,
          },
          b: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const name of ['PREPARED', 'FORWARD']) {
        const out = b.ask('s', name, 'asker', 1)
        equal(
          [of(out, 'launch').length, of(out, 'abort').length, of(out, 'defect'), answersTo(out, 'asker').map(kindOf)],
          [0, 0, [], ['abandoned']],
          `${name}: a leave its handler raised takes the work back, so it is not launched, and its asker is told`,
        )
        ok(kernel.idle(b.config) && b.read('s')?.at === 'b', `${name}: and nothing is owed for it`)
        b.event('s', 'BACK')
      }
      const first = only(b.ask('s', 'DONE_FORWARD', 'asker'), 'launch').work
      const out = b.settle(first, { ok: true, value: 'first' })
      equal(given, ['first'], 'the work launched a step before ran and settled, and its done, which left, was given it')
      equal(
        [of(out, 'launch').length, of(out, 'abort').length, of(out, 'defect'), answersTo(out, 'asker').map(kindOf)],
        [0, 0, [], ['abandoned']],
        'what that done forwards next is taken back, so nothing of the answer is left in flight and that is no defect',
      )
      ok(kernel.idle(b.config), 'and is owed nothing')
      equal(ran, [], 'no done of any of it runs')
    },
  },

  // holds: answer.kept-refusal
  {
    name: 'a thrown refusal takes its step back, a kept one keeps it, and a bare returned one is thrown',
    run: (kernel) => {
      const store = rows()
      const state = define({
        data: { n: 0 },
        answers: {
          THROWN: (_args, { refuse, tell }) => {
            store.put('thrown', 1)
            tell({ peer: 'p' }, { type: 'THROWN' })
            throw refuse('busy', 'no', { retry: 5 })
          },
          KEPT: (_args, { refuse, tell }) => {
            store.put('kept', 1)
            tell({ peer: 'p' }, { type: 'KEPT' })
            return answered(refuse('busy', 'no', { retry: 5 }), { data: { n: 1 } })
          },
          BARE: (_args, { refuse, tell }) => {
            store.put('bare', 1)
            tell({ peer: 'p' }, { type: 'BARE' })
            return refuse('busy', 'no')
          },
        },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)
      const no = { ok: false, failure: { kind: 'busy', message: 'no', retry: 5 } }

      const thrown = b.ask('s', 'THROWN', 'thrown')
      equal(answersTo(thrown, 'thrown'), [no], 'a thrown refusal answers no, with its kind and data')
      equal(of(thrown, 'send'), [], 'and takes back what the step said')
      equal(of(thrown, 'defect'), [], 'and is an answer, not a defect')

      const kept = b.ask('s', 'KEPT', 'kept')
      equal(answersTo(kept, 'kept'), [no], 'a kept refusal answers no')
      equal(of(kept, 'send').length, 1, 'and keeps what the step said')
      equal(b.read('s')?.data, { n: 1 }, 'and its change')

      const bare = b.ask('s', 'BARE', 'bare')
      equal(answersTo(bare, 'bare').map(kindOf), ['busy'], 'a refusal returned bare answers no')
      equal(of(bare, 'send'), [], 'and is a thrown one')
      equal(store.all(), { kept: 1 }, 'only the kept refusal’s row is there')
    },
  },

  // holds: answer.kept-refusal-with-refused-change
  {
    name: 'a kept refusal beside a change that is refused keeps nothing, and its ask ends as failed',
    run: (kernel) => {
      const store = rows()
      const state = define({
        data: { n: 0 },
        answers: {
          KEPT: (_args, { refuse, tell }) => {
            store.put('kept', 1)
            tell({ peer: 'p' }, { type: 'KEPT' })
            return answered(refuse('busy', 'no'), { data: { nope: 1 } })
          },
        },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)
      const out = b.ask('s', 'KEPT', 'kept')
      equal(answersTo(out, 'kept').map(kindOf), ['failed'], 'the ask ends as failed, not as the refusal')
      equal(store.all(), {}, 'no row is kept')
      equal(of(out, 'send'), [], 'nothing it said is kept')
      equal(b.read('s')?.data, { n: 0 }, 'and nothing changed')
      equal(of(out, 'defect').length, 1, 'which is reported')
    },
  },

  // holds: answer.kept-refusal
  {
    name: 'a refusal ends its ask with its kind, its message and its data, and its data does not rename it',
    run: (kernel) => {
      const failure = { kind: 'full', message: 'no room', left: 0 }
      const state = define({
        answers: {
          THROWN: (_args, { refuse }) => {
            throw refuse('full', 'no room', { kind: 'other', message: 'other', left: 0 })
          },
          KEPT: (_args, { refuse }) =>
            answered(refuse('full', 'no room', { kind: 'other', message: 'other', left: 0 })),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const [name, outcome] of [
        ['THROWN', 'refused'],
        ['KEPT', 'ok'],
      ] as const) {
        const out = b.ask('s', name, 'asker')
        equal(answersTo(out, 'asker'), [{ ok: false, failure }], `${name}: the ask ends with the refusal`)
        equal(logOf(out)?.handled, [{ ref: 's', kind: 'ask', name, outcome }], `${name}: and its handler is logged`)
        equal(of(out, 'defect'), [], `${name}: a refusal is no defect`)
      }
    },
  },

  // holds: answer.done-while-active
  // holds: answer.forward
  {
    name: 'a done that forwards once its asker has left asks nobody, and the change beside it is made',
    run: (kernel) => {
      const state = define({
        data: { saved: 0 },
        answers: {
          SAVE: { work: () => {}, done: (_outcome, { forward }) => answered(forward('other'), { data: { saved: 1 } }) },
          LOST: { work: () => {}, done: (_outcome, { forward }) => forward(5 as never) },
        },
      })
      const b = bench(kernel)
      b.start('other', define({ answers: { SAVE: { work: () => {} } } }))
      b.start('s', state)
      const work = only(b.ask('s', 'SAVE', 'leaves'), 'launch').work
      b.step({ kind: 'asker-gone', from: 'leaves' })
      const out = b.settle(work)
      equal([of(out, 'launch'), of(out, 'answer')], [[], []], 'whoever would have been answered has gone')
      equal(
        of(out, 'trace').filter((trace) => trace.about === 'gone').length,
        1,
        'which is said, as it is of an answer that is a value',
      )
      equal([b.read('s')?.data, kernel.owed(b.config, work)], [{ saved: 1 }, undefined], 'its change is made')
      const lost = only(b.ask('s', 'LOST', 'leaves too'), 'launch').work
      b.step({ kind: 'asker-gone', from: 'leaves too' })
      equal(of(b.settle(lost), 'defect').length, 1, 'what it forwards to is looked at all the same')
    },
  },

  // holds: answer.done-while-active
  {
    name: 'an answer’s done is the one its own state declares, whatever a state above answers by that name',
    run: (kernel) => {
      const ran: string[] = []
      const answerer = (name: string) => ({
        work: () => {},
        done: () => {
          ran.push(name)
          return name
        },
      })
      const state = define({
        initial: 'in',
        answers: { SAVE: answerer('outer') },
        states: { in: { answers: { SAVE: answerer('inner') } } },
      })
      const b = bench(kernel)
      b.start('s', state)
      const work = only(b.ask('s', 'SAVE', 'asker'), 'launch').work
      equal(answersTo(b.settle(work), 'asker'), [{ ok: true, value: 'inner' }], 'the asker is answered by it')
      equal(ran, ['inner'], 'and no other runs')
    },
  },

  // holds: answer.unsettled-exit-is-a-defect
  {
    name: 'a stop gives up an answer’s work with no defect, and names it once it has finished',
    run: (kernel) => {
      const ran: string[] = []
      const state = define({ answers: { SAVE: { work: () => {}, done: () => void ran.push('done') } } })
      const b = bench(kernel)
      b.start('s', state)
      const work = only(b.ask('s', 'SAVE', 'asker'), 'launch').work
      const out = b.stop('s')
      equal(of(out, 'defect'), [], 'a stop is not a defect')
      equal(of(out, 'abort'), [{ kind: 'abort', id: work }], 'the work is aborted')
      equal(kindOf(answersTo(out, 'asker')[0]), 'abandoned', 'and its asker is told')
      equal(of(out, 'stopped'), [], 'the stop has not finished while the work has not settled')

      const stopped = only(b.settle(work), 'stopped')
      equal([stopped.ref, stopped.gaveUp.length], ['s', 1], 'once it settles the stop finishes')
      ok(stopped.gaveUp[0]?.includes('SAVE'), 'naming the answer it gave up')
      equal(ran, [], 'and its done never runs')
    },
  },

  // holds: answer.launch-names-its-ask
  {
    name: 'the work of an answer names the ask it answers, a kept one by its own asker, and no other work names one',
    run: (kernel) => {
      const work = (): void => {}
      const state = define({
        data: { keys: ['k'] },
        initial: 'open',
        run: { work },
        loads: { read: { work, done: () => {} } },
        answers: { SAVE: { work, done: () => 'saved' } },
        on: { WAIT: () => ({ at: 'waiting' }), OPEN: () => ({ at: 'open' }) },
        states: { open: {}, waiting: { postpones: ['SAVE'] } },
      })
      const b = bench(kernel)
      const started = of(b.start('s', state), 'launch')
      equal(
        started.map((launch) => 'asked' in launch),
        [false, false],
        'what a state runs and loads of its own names no ask',
      )
      equal(only(b.ask('s', 'SAVE', 'asker'), 'launch').asked, 'asker', 'an answer’s work names whoever asked')
      b.event('s', 'WAIT')
      equal(of(b.ask('s', 'SAVE', 'kept'), 'launch'), [], 'a kept ask launches nothing')
      equal(
        only(b.event('s', 'OPEN'), 'launch').asked,
        'kept',
        'and once it is handled, in a step another input began, its work names the ask it was kept for',
      )
    },
  },

  // holds: answer.done-optional
  {
    name: 'a two-phase answer with no done answers with the work’s value, fails as failed, and stays owed until settled',
    run: (kernel) => {
      const work = (): void => {}
      const state = define({
        data: { base: 10 },
        initial: 'live',
        on: { LEAVE: () => ({ at: 'gone' }) },
        states: {
          live: {
            answers: {
              DIRECT: { work },
              PREPPED: { prepare: (args, { data }) => ({ args, base: data.base }), work },
            },
          },
          gone: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)

      // 1. Direct (no prepare, no done): ok returns value directly
      const w1 = only(b.ask('s', 'DIRECT', 'a1', { x: 1 }), 'launch')
      equal(w1.input, { x: 1 }, 'work receives ask args')
      equal(
        answersTo(b.settle(w1.work, { ok: true, value: 42 }), 'a1'),
        [{ ok: true, value: 42 }],
        'ok answers with work’s value',
      )

      // 2. Direct (no done): work failure ends ask as failed
      const w2 = only(b.ask('s', 'DIRECT', 'a2'), 'launch').work
      const [failed] = answersTo(b.settle(w2, { ok: false, failure: { kind: 'failed', message: 'boom' } }), 'a2')
      equal(kindOf(failed), 'failed', 'work failure ends ask as failed')

      // 3. Prepared (with prepare, no done): ok returns value directly
      const w3 = only(b.ask('s', 'PREPPED', 'a3', { k: 'v' }), 'launch')
      equal(w3.input, { args: { k: 'v' }, base: 10 }, 'prepare hands input to work')
      equal(
        answersTo(b.settle(w3.work, { ok: true, value: 'done' }), 'a3'),
        [{ ok: true, value: 'done' }],
        'prepared work without done answers with work’s value',
      )

      // 4. Leaving the state while in flight with no done is still a defect and abandons the ask
      const w4 = only(b.ask('s', 'DIRECT', 'a4'), 'launch').work
      const left = b.event('s', 'LEAVE')
      ok(of(left, 'defect').length > 0, 'leaving while owed is still a defect')
      equal(of(left, 'abort'), [{ kind: 'abort', id: w4 }], 'work is aborted')
      equal(kindOf(answersTo(left, 'a4')[0]), 'abandoned', 'asker is told abandoned')

      // 5. A non-function `done` is still refused when starting the definition
      const bad = define({ answers: { BAD: { work, done: 1 as never } } })
      const started = b.start('bad', bad)
      ok(of(started, 'defect').length > 0, 'non-function done is refused at start')
      equal(b.read('bad'), undefined, 'refused definition does not start')
    },
  },

  // holds: answer.done-input
  {
    name: 'a two-phase answer’s done receives what its work was given as scope.input, frozen, on both ok and failure',
    run: (kernel) => {
      const seen: Array<{
        readonly which: string
        readonly args: unknown
        readonly input: unknown
        readonly frozen: boolean
      }> = []
      const work = (): void => {}
      const state = define({
        data: { base: 10 },
        answers: {
          PREPPED: {
            prepare: (args, { data }) => ({ doubled: (args as { n: number }).n * 2, base: data['base'] }),
            work,
            done: (outcome, { args, input }) => {
              seen.push({ which: outcome.ok ? 'ok' : 'fail', args, input, frozen: Object.isFrozen(input) })
              return outcome.ok ? { got: outcome.value, input } : { failed: outcome.failure.message, input }
            },
          },
          WRAPPED: {
            prepare: (args) => prepared({ unwrapped: args }, { data: { base: 99 } }),
            work,
            done: (_outcome, { args, input }) => {
              seen.push({ which: 'wrapped', args, input, frozen: Object.isFrozen(input) })
              return input
            },
          },
          DIRECT: {
            work,
            done: (outcome, { args, input }) => {
              seen.push({
                which: outcome.ok ? 'direct-ok' : 'direct-fail',
                args,
                input,
                frozen: Object.isFrozen(input),
              })
              return input
            },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)

      const w1 = only(b.ask('s', 'PREPPED', 'a1', { n: 3 }), 'launch').work
      equal(
        answersTo(b.settle(w1, { ok: true, value: 'v1' }), 'a1'),
        [{ ok: true, value: { got: 'v1', input: { doubled: 6, base: 10 } } }],
        'done receives prepare’s result as scope.input on ok',
      )

      const w2 = only(b.ask('s', 'PREPPED', 'a2', { n: 5 }), 'launch').work
      equal(
        answersTo(b.settle(w2, { ok: false, failure: { kind: 'failed', message: 'err' } }), 'a2'),
        [{ ok: true, value: { failed: 'err', input: { doubled: 10, base: 10 } } }],
        'done receives prepare’s result as scope.input on failure',
      )

      const w3 = only(b.ask('s', 'WRAPPED', 'a3', { k: 1 }), 'launch').work
      equal(
        answersTo(b.settle(w3, { ok: true, value: 0 }), 'a3'),
        [{ ok: true, value: { unwrapped: { k: 1 } } }],
        'prepared(input, next) unwraps to input in done’s scope.input',
      )

      const w4 = only(b.ask('s', 'DIRECT', 'a4', { n: 4 }), 'launch').work
      equal(
        answersTo(b.settle(w4, { ok: true, value: 0 }), 'a4'),
        [{ ok: true, value: { n: 4 } }],
        'without prepare, done receives the ask’s args as scope.input on ok',
      )

      const w5 = only(b.ask('s', 'DIRECT', 'a5', { n: 8 }), 'launch').work
      equal(
        answersTo(b.settle(w5, { ok: false, failure: { kind: 'failed', message: 'no' } }), 'a5'),
        [{ ok: true, value: { n: 8 } }],
        'without prepare, done receives the ask’s args as scope.input on failure',
      )

      equal(
        seen,
        [
          { which: 'ok', args: { n: 3 }, input: { doubled: 6, base: 10 }, frozen: true },
          { which: 'fail', args: { n: 5 }, input: { doubled: 10, base: 10 }, frozen: true },
          { which: 'wrapped', args: { k: 1 }, input: { unwrapped: { k: 1 } }, frozen: true },
          { which: 'direct-ok', args: { n: 4 }, input: { n: 4 }, frozen: true },
          { which: 'direct-fail', args: { n: 8 }, input: { n: 8 }, frozen: true },
        ],
        'scope.input matches work’s input and is frozen across every path',
      )
    },
  },
]
