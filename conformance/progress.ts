// What work says while it runs: progress, handed over in order while the work flies, and asks of its own, which
// end with it and are bounded in how deep they nest.
import { answered, define, prepared, type Outcome, type Output } from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Bench, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const kindOf = (outcome: Outcome | undefined): string =>
  outcome === undefined ? 'none' : outcome.ok ? 'ok' : outcome.failure.kind

const progressed = (b: Bench, work: number, ...updates: unknown[]): readonly Output[] =>
  b.step({ kind: 'progress', work, updates })

/** An ask made by work that is in flight. */
const askBy = (b: Bench, by: number, to: string, name: string, from: string): readonly Output[] =>
  b.step({ kind: 'ask', to, name, from, args: undefined, by })

const slow = define({ answers: { PING: { work: () => {}, done: () => 'pinged' } } })

export const progress: readonly Case[] = [
  // holds: work.progress-in-order
  {
    name: 'progress is handed to the state its work belongs to, in order, in one step, and before its done',
    run: (kernel) => {
      const frozen: boolean[] = []
      const state = define({
        data: { seen: [] as unknown[] },
        initial: 'run',
        states: {
          run: {
            run: {
              work: () => {},
              progress: (update, { data }) => {
                frozen.push(Object.isFrozen(update))
                const seen = [...(data['seen'] as unknown[]), update]
                return update === 'leave' ? { at: 'idle', data: { seen } } : { data: { seen } }
              },
              done: (_outcome, { data }) => ({ data: { seen: [...(data['seen'] as unknown[]), 'done'] } }),
            },
            on: { AGAIN: () => ({ at: 'run' }) },
          },
          idle: { on: { AGAIN: () => ({ at: 'run' }) } },
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const first = only(started, 'launch').work
      const out = progressed(b, first, { n: 1 }, { n: 2 })
      const since = logOf(started)?.number
      equal(
        logOf(out)?.handled,
        [
          { ref: 's', kind: 'progress', name: 'run', outcome: 'ok', since },
          { ref: 's', kind: 'progress', name: 'run', outcome: 'ok', since },
        ],
        'each update is handed to the progress its state declares, all in one step',
      )
      equal(b.read('s')?.data['seen'], [{ n: 1 }, { n: 2 }], 'in the order they were reported')
      equal(frozen, [true, true], 'each frozen, as every input is')

      b.settle(first)
      equal(b.read('s')?.data['seen'], [{ n: 1 }, { n: 2 }, 'done'], 'and before its done')
      const late = progressed(b, first, 'late')
      equal(
        [logOf(late), b.read('s')?.data['seen']],
        [undefined, [{ n: 1 }, { n: 2 }, 'done']],
        'none after it settled',
      )

      const second = only(b.event('s', 'AGAIN'), 'launch').work
      const left = progressed(b, second, 'a', 'leave', 'b')
      equal(
        logOf(left)?.handled.length,
        2,
        'once a handler of progress drops the work, the rest of what it said is ignored',
      )
      equal(
        b.read('s'),
        { at: 'idle', data: { seen: [{ n: 1 }, { n: 2 }, 'done', 'a', 'leave'] }, pending: {}, armed: {} },
        'and changes nothing',
      )
      const dropped = progressed(b, second, 'dropped')
      equal([logOf(dropped), b.read('s')?.at], [undefined, 'idle'], 'as is what dropped work says after')
    },
  },

  // holds: work.progress-in-order
  {
    name: 'progress of an ask’s work goes to its asker in no step, and work with nobody to tell says nothing',
    run: (kernel) => {
      let ran = 0
      const state = define({
        answers: { SAVE: { work: () => {}, done: () => 'saved' } },
        initial: 'w',
        states: {
          w: { write: { work: () => {}, done: () => ({ at: 'r' }) } },
          r: { run: { work: () => {}, progress: () => void ran++ } },
        },
      })
      const b = bench(kernel, { limits: { steps: 7 } })
      const write = only(b.start('s', state), 'launch').work
      equal([progressed(b, write, 1), ran], [[], 0], 'work whose state declares no progress says nothing')

      const save = only(b.ask('s', 'SAVE', 'asker'), 'launch').work
      const told = progressed(b, save, 1, 2)
      equal(told, [{ kind: 'progress', to: 'asker', updates: [1, 2] }], 'what an ask’s work says is for its asker')
      equal(logOf(told), undefined, 'and takes no step')

      const other = only(b.ask('s', 'SAVE', 'other'), 'launch').work
      b.step({ kind: 'asker-gone', from: 'other' })
      equal(progressed(b, other, 3), [], 'an asker that left is told nothing')
      b.settle(save)
      equal(progressed(b, save, 4), [], 'nor is any once the work has settled')

      const standing = only(b.settle(write), 'launch').work
      progressed(b, standing, 'in time')
      equal(ran, 1, 'standing work’s progress runs its handler')
      equal(logOf(b.settle(other))?.number, 7, 'the last step the system is allowed is taken')
      equal([progressed(b, standing, 'past the limit'), ran], [[], 1], 'and past the limit on steps none does')
    },
  },

  // holds: step.runaway-halts
  {
    name: 'each update of a batch of progress is a handler run, so a batch past the budget halts its step',
    run: (kernel) => {
      const state = define({
        data: { seen: [] as unknown[], raised: 0 },
        run: {
          work: () => {},
          progress: (update, { data, raise }) => {
            if (update === 'raise') raise({ type: 'SEEN' })
            return { data: { seen: [...(data['seen'] as unknown[]), update] } }
          },
        },
        internal: { SEEN: (_event, { data }) => ({ data: { raised: (data['raised'] as number) + 1 } }) },
      })
      const b = bench(kernel, { limits: { budget: 3 } })
      const work = only(b.start('s', state), 'launch').work
      const within = progressed(b, work, 1, 2, 3)
      equal(
        [logOf(within)?.status, of(within, 'defect'), b.read('s')?.data['seen']],
        ['committed', [], [1, 2, 3]],
        'a batch of as many updates as the budget is handed over whole',
      )

      const out = progressed(b, work, 4, 5, 6, 7, 8)
      equal(logOf(out)?.handled.length, 3, 'a longer one runs its budget of handlers')
      equal(logOf(out)?.status, 'halted', 'and its step is halted')
      equal(of(out, 'defect').length, 1, 'which is a defect, once')
      equal(b.read('s')?.data['seen'], [1, 2, 3, 4, 5, 6], 'what it had accepted is committed')
      equal(
        of(out, 'trace')
          .filter((trace) => trace.about === 'dropped')
          .map((trace) => trace.line),
        ['s: 2 of what its run said was dropped with a halted step'],
        'and the rest of what the work said is dropped, which is traced',
      )

      const raising = progressed(b, work, 'raise', 'raise', 9, 10)
      equal(
        [logOf(raising)?.handled.length, logOf(raising)?.status, of(raising, 'defect').length],
        [3, 'halted', 1],
        'a batch that is halted with events raised is halted once',
      )
      equal(b.read('s')?.data['raised'], 0, 'and what its handlers raised is dropped with it')
      equal(
        [logOf(progressed(b, work, 'raise', 11))?.status, b.read('s')?.data['raised']],
        ['committed', 1],
        'and the next batch is taken',
      )
    },
  },

  // holds: work.ask-ends-with-it
  {
    name: 'an ask made by work is given up when the work ends or is dropped, and work that has ended asks nothing',
    run: (kernel) => {
      let pinged = 0
      const asking = define({
        initial: 'a',
        states: {
          a: { answers: { GO: { work: () => {}, done: () => 'went' } }, on: { LEAVE: () => ({ at: 'b' }) } },
          b: { on: { BACK: () => ({ at: 'a' }) } },
        },
      })
      const keeping = define({
        initial: 'busy',
        answers: { PING: () => void pinged++ },
        states: {
          busy: { postpones: ['PING'], on: { FREE: () => ({ at: 'free' }) } },
          free: { on: { BUSY: () => ({ at: 'busy' }) } },
        },
      })
      const b = bench(kernel)
      b.start('asks', asking)
      b.start('slow', slow)
      b.start('keeps', keeping)

      // The work ends
      const first = only(b.ask('asks', 'GO', 'x'), 'launch').work
      const nested = only(askBy(b, first, 'slow', 'PING', 'first'), 'launch').work
      askBy(b, first, 'keeps', 'PING', 'first-kept')
      const ended = b.settle(first)
      equal(
        of(ended, 'abort'),
        [{ kind: 'abort', id: nested }],
        'when work settles, the work of what it asked is aborted',
      )
      equal(
        of(ended, 'trace').filter((trace) => trace.about === 'gone').length,
        1,
        'and an ask of its that was kept ends, which is traced',
      )
      equal(kindOf(answersTo(ended, 'x')[0]), 'ok', 'in the step that answers its own asker')
      equal(
        [answersTo(ended, 'first').map(kindOf), answersTo(ended, 'first-kept').map(kindOf)],
        [['abandoned'], ['abandoned']],
        'and each is answered as abandoned, the one in flight and the one kept',
      )
      equal(of(b.settle(nested), 'answer'), [], 'what the aborted work gives then answers nobody')

      // Progress can still be awaiting publication when the work lands.
      const landed = only(b.ask('asks', 'GO', 'waits'), 'launch').work
      const active = only(askBy(b, landed, 'slow', 'PING', 'active'), 'launch').work
      askBy(b, landed, 'keeps', 'PING', 'kept')
      const retired = b.step({ kind: 'landed', work: landed })
      equal(of(retired, 'abort'), [{ kind: 'abort', id: active }], 'landing aborts the nested work')
      equal(
        ['active', 'kept', 'waits'].map((from) => answersTo(retired, from).map(kindOf)),
        [['abandoned'], ['abandoned'], []],
        'landing gives up the asks but does not run done',
      )
      equal(b.step({ kind: 'landed', work: landed }), [], 'landing is idempotent')
      equal(of(progressed(b, landed, 1), 'progress').length, 1, 'queued progress is still owed')
      equal(
        kindOf(answersTo(askBy(b, landed, 'slow', 'PING', 'after'), 'after')[0]),
        'abandoned',
        'landed work cannot ask',
      )
      equal(kindOf(answersTo(b.settle(landed), 'waits')[0]), 'ok', 'settling delivers done as usual')
      equal(of(b.settle(active), 'answer'), [], 'a late result has no asker')

      // The work is dropped
      const second = only(b.ask('asks', 'GO', 'y'), 'launch').work
      const under = only(askBy(b, second, 'slow', 'PING', 'second'), 'launch').work
      askBy(b, second, 'keeps', 'PING', 'second-kept')
      const left = b.event('asks', 'LEAVE')
      equal(
        of(left, 'abort').map((abort) => abort.id),
        [second, under],
        'when work is dropped, it is aborted and so is the work of what it asked',
      )
      equal(of(left, 'trace').filter((trace) => trace.about === 'gone').length, 1, 'and its kept ask ends')
      equal(
        [answersTo(left, 'y'), answersTo(left, 'second'), answersTo(left, 'second-kept')].map((answers) =>
          answers.map(kindOf),
        ),
        [['abandoned'], ['abandoned'], ['abandoned']],
        'the dropped work may be running yet, so each ask it made is answered as abandoned, as its own is',
      )
      equal(of(b.settle(under), 'answer'), [], 'and what the aborted work gives then answers nobody')

      b.event('keeps', 'FREE')
      equal(pinged, 0, 'an ask that ended while kept is never handled')
      equal(
        [answersTo(b.all, 'first-kept').length, answersTo(b.all, 'second-kept').length],
        [1, 1],
        'and is answered that once',
      )

      // Work that has ended
      for (const [what, work] of [
        ['settled', first],
        ['dropped', second],
      ] as const) {
        const late = askBy(b, work, 'slow', 'PING', `late ${what}`)
        equal(
          [kindOf(answersTo(late, `late ${what}`)[0]), of(late, 'launch')],
          ['abandoned', []],
          `${what}: an ask by work that has ended is answered as abandoned, and nothing takes it`,
        )
      }
      b.settle(second)
      b.event('asks', 'BACK')
      const third = only(b.ask('asks', 'GO', 'z'), 'launch').work
      const kept = only(askBy(b, third, 'slow', 'PING', 'third'), 'launch').work
      const other = only(b.ask('slow', 'PING', 'outside'), 'launch').work
      equal(of(b.settle(third), 'abort'), [{ kind: 'abort', id: kept }], 'only what that work asked is given up')
      equal(kindOf(answersTo(b.settle(other), 'outside')[0]), 'ok', 'and an ask of anyone else is answered')

      // The state that answers is left before the work that asked ends
      const outer = only(b.ask('asks', 'GO', 'outer'), 'launch').work
      const inner = only(askBy(b, outer, 'asks', 'GO', 'inner'), 'launch').work
      const elsewhere = only(b.ask('slow', 'PING', 'elsewhere'), 'launch').work
      askBy(b, elsewhere, 'asks', 'GO', 'across')
      const dropping = b.event('asks', 'LEAVE')
      equal(
        [answersTo(dropping, 'outer'), answersTo(dropping, 'inner'), answersTo(dropping, 'across')].map((answers) =>
          answers.map(kindOf),
        ),
        [['abandoned'], ['abandoned'], ['abandoned']],
        'an ask whose answering state is left is abandoned',
      )
      equal(
        answersTo(b.settle(elsewhere), 'across'),
        [],
        'and is not answered again when the work that asked it, which runs elsewhere, ends',
      )
      equal(
        [of(b.settle(outer), 'answer'), of(b.settle(inner), 'answer')],
        [[], []],
        'and is not answered again when the work that asked it ends, nor when its own work does',
      )
      b.event('asks', 'BACK')

      // An asker that left is told nothing, and what it asked through work is not told either
      const fourth = only(b.ask('asks', 'GO', 'leaver'), 'launch').work
      b.event('keeps', 'BUSY')
      askBy(b, fourth, 'keeps', 'PING', 'fourth-kept')
      const leaving = b.step({ kind: 'asker-gone', from: 'leaver' })
      equal(
        [of(leaving, 'abort').map((abort) => abort.id), of(leaving, 'answer')],
        [[fourth], []],
        'an asker that left has its work aborted and is sent nothing',
      )
      equal(
        answersTo(b.settle(fourth), 'fourth-kept').map(kindOf),
        ['abandoned'],
        'and what that work asked ends when the work does',
      )
    },
  },

  // holds: work.ask-ends-with-it
  {
    name: 'an ask in the queue of a step as the work that asked ends, or whose own answer ends that work, is given up',
    run: (kernel) => {
      let saved = 0
      for (const forwards of [false, true]) {
        // SAVE is answered whatever state it is in, and its work has a done where the asker names it so
        const answer = { prepare: () => (saved++, undefined), work: () => {} }
        const state = define({
          initial: 'on',
          answers: {
            SAVE: answer,
            STORE: { ...answer, done: () => 'stored' },
            // Each leaves the state whose work asked it, as it is answered
            QUIT: { prepare: () => prepared(1, { at: 'off' }), work: () => {} },
            CLOSE: { prepare: () => prepared(1, { at: 'off' }), work: () => {}, done: () => 'closed' },
            NOW: () => answered('now', { at: 'off' }),
            PASS: (_args, { forward }) => answered(forward('slow'), { at: 'off' }),
          },
          states: {
            on: {
              initial: 'busy',
              run: { work: () => {} },
              on: { LEAVE: () => ({ at: 'off' }), FREE: () => ({ at: 'on.free' }), BUSY: () => ({ at: 'on.busy' }) },
              states: { busy: { postpones: ['LEAVE', 'SAVE', 'STORE'] }, free: {} },
            },
            off: { on: { BACK: () => ({ at: 'on' }) } },
          },
        })
        const b = bench(kernel)
        b.start('slow', slow)
        // What the work asks is asked for it by the work of an answer nobody has a use for, once it is gone
        b.start('asks', define({ answers: { GO: { work: () => {} } } }))
        b.start('s', state)
        const runOf = (outputs: readonly Output[]) => of(outputs, 'launch').find((one) => one.asked === undefined)?.work
        let run = runOf(b.all) as number
        const by = () => (forwards ? only(askBy(b, run, 'asks', 'GO', `go ${run}`), 'launch').work : run)
        const again = () => (run = runOf(b.event('s', 'BACK')) as number)

        for (const name of ['SAVE', 'STORE']) {
          saved = 0
          const asker = by()
          b.event('s', 'LEAVE')
          askBy(b, asker, 's', name, `${name} ${run}`)
          const freed = b.event('s', 'FREE')
          equal(b.read('s')?.at, 'off', `${name}: what was kept before it left the state whose work asked`)
          equal(answersTo(freed, `${name} ${run}`).map(kindOf), ['abandoned'], `${name}: so it is given up`)
          equal([of(freed, 'launch'), saved], [[], 0], `${name}: and nothing of it is begun`)
          again()
        }
        // Kept again by the state it comes to, it would be handled in a later step
        const waits = by()
        askBy(b, waits, 's', 'SAVE', 'waits')
        b.step({ kind: 'landed', work: waits })
        equal(answersTo(b.all, 'waits').map(kindOf), ['abandoned'], 'one that is kept as its asker lands is given up')

        b.event('s', 'LEAVE')
        b.event('s', 'FREE')
        for (const name of ['QUIT', 'CLOSE', 'PASS']) {
          again()
          const asker = by()
          const from = `${name} ${run}`
          const outputs = askBy(b, asker, 's', name, from)
          equal(b.read('s')?.at, 'off', `${name}: its own answer left the state whose work asked`)
          equal(answersTo(outputs, from).map(kindOf), ['abandoned'], `${name}: it is given up as any the work made`)
          const launched = of(outputs, 'launch').map(({ work }) => work)
          equal(
            launched.length,
            name === 'CLOSE' ? 1 : 0,
            `${name}: nothing is launched for it but what a done waits for`,
          )
          for (const work of launched) {
            equal(
              of(outputs, 'abort').some(({ id }) => id === work),
              true,
              `${name}: which is told to end at once`,
            )
            equal(kernel.owed(b.config, work)?.ending, false, `${name}: and is wanted still`)
            equal(of(b.settle(work), 'answer'), [], `${name}: though it answers nobody`)
          }
        }
        // An answer given at once is given, though it ends the work that asked for it
        again()
        const now = askBy(b, by(), 's', 'NOW', 'now')
        equal([b.read('s')?.at, answersTo(now, 'now').map(kindOf)], ['off', ['ok']], 'one answered at once is answered')
        equal(of(b.all, 'defect'), [], 'nothing of this is a defect')
        for (const { work } of of(b.all, 'launch')) b.settle(work)
        ok(kernel.idle(b.config), 'and nothing of it is owed in the end')
      }
    },
  },

  // holds: answer.depth-bounded
  {
    name: 'asks nest as deep as the limit, and the next is failed with a defect that names the cycle where there is one',
    run: (kernel) => {
      const state = define({
        answers: { PING: { work: () => {}, done: () => {} }, PONG: { work: () => {}, done: () => {} } },
      })
      const chained = (asks: number): { b: Bench; deepest: number } => {
        const b = bench(kernel, { limits: { asks } })
        for (const ref of ['a', 'b', 'c']) b.start(ref, state)
        let work = only(b.ask('a', 'PING', 'outside'), 'launch').work
        for (let depth = 1; depth < asks; depth++) {
          work = only(
            askBy(b, work, depth % 2 === 1 ? 'b' : 'a', depth % 2 === 1 ? 'PONG' : 'PING', `n${depth}`),
            'launch',
          ).work
        }
        return { b, deepest: work }
      }

      const { b, deepest } = chained(2)
      const cycle = askBy(b, deepest, 'a', 'PING', 'cycle')
      const message = 'Ask cycle (depth 2): a PING -> b PONG -> a PING'
      equal(of(cycle, 'launch'), [], 'an ask past the limit on depth is not taken')
      equal(answersTo(cycle, 'cycle'), [{ ok: false, failure: { kind: 'failed', message } }], 'and ends as failed')
      equal(
        of(cycle, 'defect').map((defect) => defect.message),
        [message],
        'as a defect that names the cycle, from where it closes',
      )

      const straight = askBy(b, deepest, 'c', 'PING', 'straight')
      const exceeded = 'Ask depth exceeded (2): a PING -> b PONG -> c PING'
      equal(
        [of(straight, 'defect').map((defect) => defect.message), kindOf(answersTo(straight, 'straight')[0])],
        [[exceeded], 'failed'],
        'and one that closes no cycle names the chain',
      )

      const inner = chained(3)
      const tail = askBy(inner.b, inner.deepest, 'b', 'PONG', 'tail')
      equal(
        of(tail, 'defect').map((defect) => defect.message),
        ['Ask cycle (depth 3): b PONG -> a PING -> b PONG'],
        'a cycle is named from the ask it comes back to, not from the first ask',
      )

      const fresh = only(b.ask('a', 'PING', 'fresh'), 'launch').work
      equal(of(askBy(b, fresh, 'b', 'PONG', 'shallow'), 'launch').length, 1, 'depth is of one chain, not of the system')
      equal(of(b.ask('c', 'PING', 'plain'), 'defect'), [], 'and an ask nothing’s work made is at no depth')
    },
  },

  // holds: work.dropped-is-awaited
  {
    name: 'work is told to stop once, whatever gives it up and however often',
    run: (kernel) => {
      const work = (): void => {}
      const both = define({
        initial: 'a',
        states: {
          a: { run: { work }, answers: { SLOW: { work, done: () => 1 } }, on: { GO: () => ({ at: 'b' }) } },
          b: {},
        },
      })
      const ids = (outputs: readonly Output[]): number[] => of(outputs, 'abort').map((abort) => abort.id)
      // One state holds the work that asked and the work that answers, and is stopped
      const b = bench(kernel)
      const standing = only(b.start('s', both), 'launch').work
      const answering = only(askBy(b, standing, 's', 'SLOW', 'q'), 'launch').work
      const stopped = b.stop('s')
      equal(
        ids(stopped).sort((one, other) => one - other),
        [standing, answering],
        'each is aborted once in the step that drops both',
      )
      equal(answersTo(stopped, 'q').length, 1, 'and the ask is answered once')

      // An asker that left aborts the work of its ask, which leaving its state then drops
      const c = bench(kernel)
      c.start('s', both)
      const asked = only(c.ask('s', 'SLOW', 'leaver'), 'launch').work
      equal(ids(c.step({ kind: 'asker-gone', from: 'leaver' })), [asked], 'it is aborted when its asker leaves')
      const left = c.event('s', 'GO')
      equal(ids(left).includes(asked), false, 'and not again when its state is left, which still waits for it')
      equal(of(c.settle(asked), 'answer'), [], 'what it gives then answers nobody')
    },
  },
]
