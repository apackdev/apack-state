// The gate: what a step asked for leaves once the store is durable past the step's commit, in commit order, and a
// step whose commit is lost or never confirmed leaves nothing but the failure of its asks.
import type { GateConfig, GateInput, GateOutput, Kernel, Output } from '../contract/index.ts'
import type { Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const work = (): void => {}
const launch = (id: number): Output => ({ kind: 'launch', work: id, ref: 's', fn: work, input: id })
const answer = (to: string): Output => ({ kind: 'answer', to, outcome: { ok: true, value: to } })
const refusal = (to: string): Output => ({
  kind: 'answer',
  to,
  outcome: { ok: false, failure: { kind: 'busy', message: 'not now' } },
})
const publish: Output = { kind: 'publish', changed: ['s'] }

/** A gate's output as a case compares it: a step that goes without its configuration, which is compared apart. */
type Seen =
  | Exclude<GateOutput, { kind: 'go' }>
  | { readonly kind: 'go'; readonly commit: number; readonly outputs: readonly Output[] }

const go = (commit: number, outputs: readonly Output[]): Seen => ({ kind: 'go', commit, outputs })
const seen = (outputs: readonly GateOutput[]): Seen[] =>
  outputs.map((output) => (output.kind === 'go' ? go(output.commit, output.outputs) : output))

interface GateBench {
  config: GateConfig
  readonly tell: (input: GateInput) => readonly Seen[]
  readonly committed: (commit: number, outputs: readonly Output[], asked?: string) => readonly Seen[]
  readonly idle: () => boolean
}

const gateBench = (kernel: Kernel, watermark = true): GateBench => {
  const b: GateBench = {
    config: kernel.gate.create({ watermark }),
    tell: (input) => {
      const stepped = kernel.gate.step(b.config, input)
      b.config = stepped.gate
      return seen(stepped.outputs)
    },
    committed: (commit, outputs, asked) =>
      b.tell({
        kind: 'committed',
        commit,
        config: kernel.create(),
        outputs,
        ...(asked === undefined ? {} : { asked }),
      }),
    idle: () => kernel.gate.idle(b.config),
  }
  return b
}

/** The commits let go, in order. */
const went = (outputs: readonly Seen[]): number[] =>
  outputs.flatMap((output) => (output.kind === 'go' ? [output.commit] : []))
const dropped = (outputs: readonly Seen[]): Extract<GateOutput, { kind: 'dropped' }>[] =>
  outputs.filter((output): output is Extract<GateOutput, { kind: 'dropped' }> => output.kind === 'dropped')

export const gate: readonly Case[] = [
  // holds: gate.nothing-leaves-above-the-watermark
  // holds: gate.readers-see-what-left
  {
    name: 'nothing of a step leaves until the store is durable up to its commit, and then all of it does, as it was',
    run: (kernel) => {
      const b = gateBench(kernel)
      const outputs = [publish, launch(1), answer('asker')]
      const empty = b.config
      ok(b.idle(), 'a gate that was told nothing holds nothing')
      equal(b.committed(3, outputs), [], 'a step that committed leaves nothing')
      ok(!b.idle(), 'and is held')
      ok(kernel.gate.idle(empty), 'by the gate that came back, and not the one that was given')
      equal(b.tell({ kind: 'durable', upTo: 2 }), [], 'nor when the store is durable short of it')

      const before = b.config
      const first = kernel.gate.step(before, { kind: 'durable', upTo: 3 })
      equal(seen(first.outputs), [go(3, outputs)], 'durable up to it, the step leaves with what it asked for, in order')
      equal(
        seen(kernel.gate.step(before, { kind: 'durable', upTo: 3 }).outputs),
        seen(first.outputs),
        'the gate it was given is as it was',
      )
      b.config = first.gate
      ok(b.idle(), 'and nothing is held')

      equal(b.tell({ kind: 'durable', upTo: 3 }), [], 'being told the same again lets nothing go twice')
      equal(b.committed(3, [publish]), [go(3, [publish])], 'a step at a commit already durable leaves as it commits')

      const shown = kernel.create()
      const hidden = kernel.create()
      const reader = gateBench(kernel)
      reader.tell({ kind: 'committed', commit: 1, config: shown, outputs: [publish] })
      reader.tell({ kind: 'committed', commit: 2, config: hidden, outputs: [publish] })
      const let1 = kernel.gate.step(reader.config, { kind: 'durable', upTo: 1 }).outputs
      ok(
        let1.length === 1 && let1[0]?.kind === 'go' && let1[0].config === shown,
        'a step that leaves carries its configuration, which is what a reader is given from then, and no later one',
      )

      b.tell({ kind: 'durable', upTo: 9 })
      b.tell({ kind: 'durable', upTo: 5 })
      equal(b.committed(7, [publish]), [go(7, [publish])], 'and how far it is durable never goes back')
    },
  },

  // holds: gate.watermark-order
  // holds: gate.in-commit-order
  {
    name: 'each interrupted replay advances the published prefix even at an equal or lower watermark',
    run: (kernel) => {
      for (const upTo of [4, 3, 1]) {
        const b = gateBench(kernel)
        for (const commit of [1, 2, 3, 4]) b.committed(commit, [publish])
        equal(went(b.tell({ kind: 'durable', upTo: 4, interruptedAfter: 1 })), [1], 'the first publication')
        equal(b.tell({ kind: 'durable', upTo }), [], 'ordinary repeat reports do not drain an interrupted batch')
        equal(b.tell({ kind: 'durable', upTo, interruptedAfter: 0 }), [], 'no step was published')
        equal(b.tell({ kind: 'durable', upTo: NaN, interruptedAfter: 1 }), [], 'invalid reports cannot release steps')
        equal(went(b.tell({ kind: 'durable', upTo, interruptedAfter: 1 })), [2], 'the second publication')
        const end = b.tell({ kind: 'lost', durable: 1, why: 'disk gone' })
        equal(went(end), [], 'no published step leaves twice')
        equal(
          dropped(end).map((step) => step.commit),
          [3, 4],
          'only the unpublished suffix is dropped',
        )
        ok(
          end.some(
            (step) =>
              step.kind === 'defect' &&
              step.message.includes('durable up to 4,') &&
              step.message.includes('steps up to 2 '),
          ),
          'the original confirmation and the exact published prefix survive both interruptions',
        )
        ok(b.idle(), 'the loss closes an empty gate')
      }
    },
  },

  // holds: gate.in-commit-order
  {
    name: 'steps leave in the order they committed, and none ahead of one before it',
    run: (kernel) => {
      const b = gateBench(kernel)
      b.tell({ kind: 'durable', upTo: 2 })
      b.committed(3, [launch(1)])
      equal(b.committed(2, [answer('refused')]), [], 'a step that is durable already waits behind one that is not')
      b.committed(4, [launch(2)])
      b.committed(6, [launch(3)])
      const out = b.tell({ kind: 'durable', upTo: 4 })
      equal(
        out,
        [go(3, [launch(1)]), go(2, [answer('refused')]), go(4, [launch(2)])],
        'each leaves in the order it committed, and one not yet durable stays',
      )
      ok(!b.idle(), 'which is still held')
      equal(went(b.tell({ kind: 'durable', upTo: 6 })), [6], 'until the store is durable up to it')

      const behind = gateBench(kernel)
      behind.tell({ kind: 'durable', upTo: 2 })
      behind.committed(5, [launch(1)])
      behind.committed(2, [answer('refused')])
      equal(behind.tell({ kind: 'durable', upTo: 3 }), [], 'one behind a step that is not durable stays behind it')
      equal(went(behind.tell({ kind: 'durable', upTo: 5 })), [5, 2], 'and leaves after it')
    },
  },

  // holds: gate.read-only-step-waits-for-what-it-read
  {
    name: 'a step that wrote nothing waits for the commit it read at',
    run: (kernel) => {
      const b = gateBench(kernel)
      b.tell({ kind: 'durable', upTo: 2 })
      equal(b.committed(2, [answer('early')]), [go(2, [answer('early')])], 'one that read what is durable leaves')
      equal(b.committed(3, [answer('late')]), [], 'one that read a commit not yet durable does not')
      equal(b.tell({ kind: 'durable', upTo: 3 }), [go(3, [answer('late')])], 'until that commit is')

      const fresh = gateBench(kernel)
      equal(fresh.committed(0, [answer('first')]), [], 'before the store has said anything, nothing is durable')
      equal(went(fresh.tell({ kind: 'durable', upTo: 0 })), [0], 'not the first commit either, until it says so')
    },
  },

  // holds: gate.loss-is-reported
  // holds: answer.lost-commit-says-so
  {
    name: 'a commit that is lost leaves nothing, fails its asks with why, is a defect and halts',
    run: (kernel) => {
      const b = gateBench(kernel)
      b.committed(3, [launch(1)], 'kept')
      b.committed(4, [launch(2)], 'asked')
      b.committed(5, [answer('answered'), publish, refusal('asked'), answer('answered')], 'third')
      const out = b.tell({ kind: 'lost', durable: 3, why: 'the disk is full' })

      equal(out[0], go(3, [launch(1)]), 'what the store kept leaves as it was')
      equal(went(out), [3], 'and nothing of a commit that was lost does')
      const lost = dropped(out)
      equal(
        lost.map((step) => [step.commit, step.answers.map(({ to }) => to)]),
        [
          [4, ['asked']],
          [5, ['third', 'answered', 'asked']],
        ],
        'each lost step answers the ask it took and the asks it answered, each once',
      )
      for (const { why, answers } of lost) {
        ok(why.includes('the disk is full'), 'with the reason the store gave')
        for (const { outcome } of answers) {
          ok(!outcome.ok && outcome.failure.kind === 'lost', 'as failed, and lost, which does not say nothing changed')
          ok(!outcome.ok && outcome.failure.message.includes('the disk is full'), 'in words that give the reason')
        }
      }
      const [defect, halt] = out.slice(-2)
      ok(defect?.kind === 'defect' && defect.message.includes('the disk is full'), 'it is reported as a defect')
      equal(halt, { kind: 'halt' }, 'and the system is stopped, last')
      equal(out.length, 5, 'and that is all')
      ok(b.idle(), 'nothing is held after')

      const after = b.committed(6, [launch(3)], 'later')
      equal(went(after), [], 'a step committed after leaves nothing')
      equal(
        dropped(after).map((step) => step.answers.map(({ to, outcome }) => [to, !outcome.ok && outcome.failure.kind])),
        [[['later', 'lost']]],
        'and its ask fails the same way',
      )
      equal(b.tell({ kind: 'durable', upTo: 9 }), [], 'and nothing the store says after lets anything go')
      equal(b.tell({ kind: 'lost', durable: 9, why: 'again' }), [], 'nor halts it twice')

      const broken = gateBench(kernel)
      broken.tell({ kind: 'durable', upTo: 5 })
      broken.committed(4, [launch(1)])
      broken.committed(6, [launch(2)], 'asker')
      const breaking = broken.tell({ kind: 'lost', durable: 3, why: 'torn' })
      equal([went(breaking), dropped(breaking).map((step) => step.commit)], [[], [6]], 'what is held is dropped')
      const said = breaking.find((output) => output.kind === 'defect')
      ok(
        said?.kind === 'defect' && said.message.includes('durable up to 5') && said.message.includes('has left'),
        'and a loss of what the store had said was durable says so: what those steps asked for has left',
      )
      ok(
        !(defect?.kind === 'defect' && defect.message.includes('durable up to')),
        'which a loss of what was never said to be durable does not say',
      )

      const empty = gateBench(kernel)
      equal(
        empty.tell({ kind: 'lost', durable: 1, why: 'gone' }).map((output) => output.kind),
        ['defect', 'halt'],
        'a loss with nothing held is still a defect and a halt',
      )
    },
  },

  // holds: gate.stop-keeps-what-is-durable
  {
    name: 'a stop lets go what is durable as it was, and drops the rest with why',
    run: (kernel) => {
      const b = gateBench(kernel)
      b.committed(3, [launch(1), answer('first')])
      b.committed(4, [launch(2)], 'second')
      b.committed(5, [publish])
      const out = b.tell({ kind: 'stop', durable: 3, why: 'the app is closing' })
      equal(out[0], go(3, [launch(1), answer('first')]), 'the step that is durable leaves as it was')
      equal(went(out), [3], 'and no other')
      equal(
        dropped(out).map((step) => [step.commit, step.why.includes('the app is closing'), step.answers.length]),
        [
          [4, true, 1],
          [5, true, 0],
        ],
        'each of the rest is dropped with why, and an ask it took is answered',
      )
      const [failed] = dropped(out)[0]?.answers ?? []
      ok(
        failed !== undefined &&
          failed.to === 'second' &&
          !failed.outcome.ok &&
          failed.outcome.failure.kind === 'unconfirmed',
        'as unconfirmed: it committed and was never known to be durable',
      )
      equal(out.length, 3, 'a stop is no defect and no halt')
      ok(b.idle(), 'nothing is held after')
      const late = b.committed(6, [publish], 'late')
      equal(went(late), [], 'and a step committed after a stop does not leave')
      equal(
        dropped(late).map((step) => step.answers.map(({ to, outcome }) => [to, !outcome.ok && outcome.failure.kind])),
        [[['late', 'unconfirmed']]],
        'its ask ending as unconfirmed too',
      )
      equal(b.tell({ kind: 'durable', upTo: 9 }), [], 'whatever the store says')
      equal(b.tell({ kind: 'lost', durable: 9, why: 'late' }), [], 'and a loss of nothing that left halts nothing')
      equal(b.tell({ kind: 'stop', durable: 9, why: 'again' }), [], 'nor does a second stop')
    },
  },

  // holds: gate.loss-after-close
  {
    name: 'a store that kept less than it had said has lost what left, and says so whenever it is told',
    run: (kernel) => {
      const told = (b: GateBench, input: GateInput): [string[], string] => {
        const out = b.tell(input)
        const defect = out.find((output) => output.kind === 'defect')
        return [out.map((output) => output.kind), defect?.kind === 'defect' ? defect.message : '']
      }
      const left = (): GateBench => {
        const b = gateBench(kernel)
        b.committed(1, [answer('a')])
        b.committed(2, [answer('b')])
        equal(went(b.tell({ kind: 'durable', upTo: 2 })), [1, 2], 'two steps leave')
        return b
      }

      const stopping = left()
      stopping.committed(3, [answer('c')])
      const stopped = stopping.tell({ kind: 'stop', durable: 0, why: 'closing' })
      equal(
        stopped.map((output) => output.kind),
        ['dropped', 'defect', 'halt'],
        'a stop that finds less than was said is a loss: a defect and a halt',
      )
      const [gone] = dropped(stopped)
      ok(
        gone?.why.includes('durable up to 2') === true && gone.why.includes('has left') && gone.why.includes('closing'),
        'in words that say what had left',
      )
      equal(
        gone?.answers.map(({ to, outcome }) => [to, !outcome.ok && outcome.failure.kind]),
        [['c', 'lost']],
        'and what it held is lost, not unconfirmed',
      )

      const after = left()
      equal(after.tell({ kind: 'stop', durable: 2, why: 'closing' }), [], 'a stop with nothing held says nothing')
      const [kinds, message] = told(after, { kind: 'lost', durable: 0, why: 'disk' })
      equal(kinds, ['defect', 'halt'], 'a loss after a stop is a defect, and halts the gate that had only stopped')
      ok(message.includes('durable up to 2') && message.includes('disk'), 'naming what the store had said')
      equal(
        dropped(after.committed(3, [], 'late')).map((step) =>
          step.answers.map(({ outcome }) => !outcome.ok && outcome.failure.kind),
        ),
        [['lost']],
        'and what commits after is lost',
      )

      const twice = left()
      const [once, kept] = told(twice, { kind: 'lost', durable: 2, why: 'one' })
      equal(once, ['defect', 'halt'], 'a loss halts')
      ok(!kept.includes('had said'), 'and one that kept every step that left names nothing that has left')
      const [deeper, words] = told(twice, { kind: 'lost', durable: 0, why: 'two' })
      equal(deeper, ['defect'], 'a deeper loss after it is a defect again, and no second halt')
      ok(words.includes('durable up to 2') && words.includes('two'), 'naming what the store had said')
      equal(told(twice, { kind: 'lost', durable: 0, why: 'three' })[0], [], 'and the same loss again says nothing')
      equal(
        told(twice, { kind: 'stop', durable: -1, why: 'four' })[0],
        ['defect'],
        'a stop that finds less is one more',
      )

      const raised = left()
      raised.tell({ kind: 'stop', durable: 2, why: 'closing' })
      raised.tell({ kind: 'durable', upTo: 7 })
      equal(
        told(raised, { kind: 'lost', durable: 5, why: 'flush' })[0],
        [],
        'what the store says is durable after a close lets nothing go, so losing it loses nothing that left',
      )
      const [reached, more] = told(raised, { kind: 'lost', durable: 1, why: 'flush' })
      equal(reached, ['defect', 'halt'], 'a loss that reaches a step that left is one')
      ok(
        more.includes('durable up to 7') && more.includes('steps up to 2 asked for has left'),
        'naming what the store had said, and how far what left on its word goes',
      )

      const unsaid = left()
      unsaid.committed(3, [answer('c')])
      unsaid.committed(4, [answer('d')])
      equal(
        dropped(unsaid.tell({ kind: 'stop', durable: 2, why: 'closing' })).map((step) => step.commit),
        [3, 4],
        'a stop drops what it holds',
      )
      unsaid.tell({ kind: 'durable', upTo: 4 })
      equal(
        told(unsaid, { kind: 'lost', durable: 3, why: 'disk' })[0],
        [],
        'and a loss of a step that was dropped is no loss of what left, whatever the store said of it after',
      )

      const lower = left()
      lower.tell({ kind: 'stop', durable: 2, why: 'closing' })
      lower.tell({ kind: 'durable', upTo: 0 })
      ok(
        told(lower, { kind: 'lost', durable: 1, why: 'flush' })[1].includes('durable up to 2'),
        'and it never says less than it has said',
      )

      const below = left()
      below.tell({ kind: 'lost', durable: 1, why: 'one' })
      equal(told(below, { kind: 'lost', durable: 1, why: 'same' })[0], [], 'a loss leaves the gate at what was kept')
      const above = left()
      above.tell({ kind: 'stop', durable: 5, why: 'closing' })
      equal(told(above, { kind: 'lost', durable: 3, why: 'flush' })[0], [], 'nothing past the last step left')
      ok(
        told(above, { kind: 'lost', durable: 1, why: 'flush' })[1].includes('durable up to 5'),
        'and a stop leaves it at what the stop found',
      )

      const ahead = gateBench(kernel)
      ahead.tell({ kind: 'durable', upTo: 5 })
      ahead.committed(1, [answer('a')])
      ahead.committed(6, [answer('f')])
      const early = ahead.tell({ kind: 'stop', durable: 3, why: 'closing' })
      equal(
        [
          early.map((output) => output.kind),
          dropped(early)[0]?.answers.map(({ outcome }) => !outcome.ok && outcome.failure.kind),
        ],
        [['dropped'], ['unconfirmed']],
        'a stop below what the store said, and not below any step that left, is a stop',
      )

      const closing = gateBench(kernel)
      closing.committed(1, [answer('a')])
      closing.committed(2, [answer('b')])
      equal(went(closing.tell({ kind: 'stop', durable: 2, why: 'closing' })), [1, 2], 'what a stop lets go has left')
      equal(
        told(closing, { kind: 'lost', durable: 1, why: 'disk' })[0],
        ['defect', 'halt'],
        'so a loss that reaches it is one',
      )

      const unheld = gateBench(kernel, false)
      unheld.committed(1, [answer('a')])
      unheld.committed(2, [answer('b')])
      const [plain, unpromised] = told(unheld, { kind: 'lost', durable: 0, why: 'disk' })
      equal(plain, ['defect', 'halt'], 'with a store that only commits a loss is a defect and a halt')
      ok(!unpromised.includes('had said'), 'which names no word the store never gave')
    },
  },

  // holds: gate.absent-without-a-watermark
  {
    name: 'with a store that only commits, a step leaves as its commit returns',
    run: (kernel) => {
      const b = gateBench(kernel, false)
      equal(b.committed(7, [launch(1)]), [go(7, [launch(1)])], 'a step leaves when it commits')
      equal(b.committed(2, [publish]), [go(2, [publish])], 'whatever its number')
      ok(b.idle(), 'and nothing is ever held')
      equal(b.tell({ kind: 'durable', upTo: 9 }), [], 'being told how far it is durable does nothing')
    },
  },

  // holds: gate.watermark-order
  {
    name: 'non-finite durable or commit numbers never release unsynced held steps',
    run: (kernel) => {
      // 1. durable(NaN) / durable(Infinity) / durable(-Infinity) release nothing
      const b1 = gateBench(kernel)
      b1.committed(1, [publish])
      equal(went(b1.tell({ kind: 'durable', upTo: Number.NaN })), [], 'durable(NaN) releases nothing')
      equal(
        went(b1.tell({ kind: 'durable', upTo: Number.POSITIVE_INFINITY })),
        [],
        'durable(+Infinity) releases nothing',
      )
      equal(
        went(b1.tell({ kind: 'durable', upTo: Number.NEGATIVE_INFINITY })),
        [],
        'durable(-Infinity) releases nothing',
      )
      equal(went(b1.tell({ kind: 'durable', upTo: 1 })), [1], 'valid durable(1) still releases held step afterwards')

      // 2. lost(NaN) and lost(+Infinity) drop all held steps without releasing any
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
        const b2 = gateBench(kernel)
        b2.committed(1, [publish], 'a1')
        const out = b2.tell({ kind: 'lost', durable: bad, why: 'corrupt' })
        equal(went(out), [], `lost(${String(bad)}) releases nothing`)
        equal(
          dropped(out).map((s) => s.commit),
          [1],
          `lost(${String(bad)}) drops held step`,
        )
        ok(
          out.some((o) => o.kind === 'halt'),
          `lost(${String(bad)}) halts`,
        )
      }

      // 3. stop(NaN) and stop(+Infinity) drop all held steps without releasing any
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
        const b3 = gateBench(kernel)
        b3.committed(1, [publish], 'a1')
        const out = b3.tell({ kind: 'stop', durable: bad, why: 'closing' })
        equal(went(out), [], `stop(${String(bad)}) releases nothing`)
        equal(
          dropped(out).map((s) => s.commit),
          [1],
          `stop(${String(bad)}) drops held step`,
        )
      }

      // 3b. Open-gate stop(-Infinity) and lost(-Infinity) fall back to cfg.durable (never fabricate a loss of already-left commits)
      {
        const bStop = gateBench(kernel)
        bStop.tell({ kind: 'durable', upTo: 2 })
        equal(went(bStop.committed(2, [publish])), [2], 'commit 2 leaves when durable is 2')
        bStop.committed(3, [publish], 'a3')
        const out = bStop.tell({ kind: 'stop', durable: Number.NEGATIVE_INFINITY, why: 'closing' })
        equal(went(out), [], 'stop(-Infinity) releases no held step')
        equal(
          dropped(out).map((s) => s.commit),
          [3],
          'stop(-Infinity) drops held step 3 as unconfirmed',
        )
        equal(
          out.some((o) => o.kind === 'halt' || o.kind === 'defect'),
          false,
          'stop(-Infinity) does not fabricate a loss of already-left commit 2',
        )
      }
      {
        const bLost = gateBench(kernel)
        bLost.tell({ kind: 'durable', upTo: 2 })
        equal(went(bLost.committed(2, [publish])), [2], 'commit 2 leaves when durable is 2')
        bLost.committed(3, [publish], 'a3')
        const out = bLost.tell({ kind: 'lost', durable: Number.NEGATIVE_INFINITY, why: 'corrupt' })
        equal(went(out), [], 'lost(-Infinity) releases no held step')
        equal(
          dropped(out).map((s) => s.commit),
          [3],
          'lost(-Infinity) drops held step 3',
        )
        const def = out.find((o) => o.kind === 'defect')
        ok(
          def?.kind === 'defect' &&
            def.message.includes('committed after 2') &&
            !def.message.includes('durable up to 2'),
          'lost(-Infinity) falls back to cfg.durable=2 without fabricating loss of already-left commit 2',
        )
      }

      // 4. Non-finite commit numbers (-Infinity, +Infinity, NaN) never leave immediately or on durable / stop / lost
      for (const bad of [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NaN]) {
        const b4 = gateBench(kernel)
        b4.tell({ kind: 'durable', upTo: 5 })
        equal(went(b4.committed(bad, [publish], 'a1')), [], `committed(${String(bad)}) is held even when durable is 5`)
        equal(went(b4.tell({ kind: 'durable', upTo: 10 })), [], `durable(10) never releases commit ${String(bad)}`)

        const b5 = gateBench(kernel)
        equal(went(b5.committed(bad, [publish], 'a1')), [], `fresh gate holds commit ${String(bad)}`)
        const stopped = b5.tell({ kind: 'stop', durable: Number.NaN, why: 'closing' })
        equal(went(stopped), [], `stop(NaN) never releases commit ${String(bad)}`)
        equal(dropped(stopped).length, 1, `stop(NaN) drops commit ${String(bad)}`)

        const b6 = gateBench(kernel)
        b6.committed(bad, [publish], 'a1')
        const lostOut = b6.tell({ kind: 'lost', durable: Number.NaN, why: 'corrupt' })
        equal(went(lostOut), [], `lost(NaN) never releases commit ${String(bad)}`)
        equal(dropped(lostOut).length, 1, `lost(NaN) drops commit ${String(bad)}`)
      }

      // 5. After closing, non-finite durable/lost/stop neither corrupts durable nor raises a bogus loss
      {
        const b7 = gateBench(kernel)
        b7.tell({ kind: 'durable', upTo: 2 })
        equal(went(b7.committed(2, [publish])), [2], 'step 2 leaves when durable is already 2')
        b7.tell({ kind: 'stop', durable: 2, why: 'shutting down' })
        // Post-close durable(+Infinity) must be ignored (must not overwrite durable=2)
        equal(b7.tell({ kind: 'durable', upTo: Number.POSITIVE_INFINITY }), [], 'post-close durable(+Infinity) ignored')
        // Post-close lost(-Infinity) and stop(-Infinity) must fall back to durable=2 (no bogus loss)
        equal(
          b7.tell({ kind: 'lost', durable: Number.NEGATIVE_INFINITY, why: 'corrupt' }),
          [],
          'post-close lost(-Infinity) ignored',
        )
        equal(
          b7.tell({ kind: 'stop', durable: Number.NEGATIVE_INFINITY, why: 'corrupt' }),
          [],
          'post-close stop(-Infinity) ignored',
        )
        // A real post-close loss below 2 still reports durable up to 2 (not Infinity)
        const realLoss = b7.tell({ kind: 'lost', durable: 1, why: 'disk lost 2' })
        const defect = realLoss.find((o) => o.kind === 'defect')
        ok(defect?.kind === 'defect' && defect.message.includes('durable up to 2'), 'durable stayed 2, not Infinity')
      }
    },
  },
]
