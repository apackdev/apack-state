// Compare published decisions with the independent slot model. Start each call before
// any edit in its interval. Host schedules cover revocation before adapter entry.
import { define, type Output } from '../contract/index.ts'
import { bench, of } from '../conformance/bench.ts'
import { equal, ok } from '../conformance/expect.ts'
import type { Model } from './kit.ts'
import { lifecycle } from './lifecycle.ts'

type Call = Extract<Output, { kind: 'acquire' | 'release' | 'update' }>
const state = (updates: boolean) =>
  define({
    data: { value: 'A' },
    holds: {
      item: {
        from: ['value'],
        args: (data) => data['value'],
        acquire() {},
        release() {},
        ...(updates ? { update() {} } : {}),
      },
    },
    on: { A: () => ({ data: { value: 'A' } }), B: () => ({ data: { value: 'B' } }) },
  })

// Independently vary the number of selections before each acknowledgement. Failure at any
// one adapter boundary must neither confer readiness nor allow an unconfirmed replacement.
export const changing: Model['run'] = async (kernel) => {
  let cases = 0
  for (const updates of [true, false]) {
    const def = state(updates)
    for (let schedule = 0; schedule < 81; schedule++)
      for (let fault = -1; fault < 4; fault++) {
        const model = lifecycle()
        const slot = model.enter(updates)
        const b = bench(kernel)
        let call: Call | undefined,
          ready = false,
          turn = 0
        let moves = schedule
        let target: 'A' | 'B' = 'A'
        const where = () => `updates=${updates}, schedule=${schedule}, failure=${fault}, turn=${turn}`
        const publish = (outputs: readonly Output[]) => {
          while (model.pending()) model.publish()
          for (const output of outputs) {
            if (output.kind === 'availability') ready = output.status === 'ready'
            if (output.kind === 'acquire' || output.kind === 'update' || output.kind === 'release') {
              ok(!call, `overlapping operations at ${where()}`)
              call = output
              const job = slot.host.operation?.job
              ok(job && model.invoke(slot, job.id), `unexpected call at ${where()}`)
              if (job?.kind === 'update') model.mutate(slot, job.id)
            }
          }
          const job = slot.host.operation?.job
          equal(
            [call?.kind, call && call.kind !== 'release' ? call.input : undefined, ready],
            [job?.kind, job && job.kind !== 'release' ? job.target.args : undefined, slot.host.ready],
            where(),
          )
        }
        const finish = (op: Call) => {
          const id = slot.host.operation!.job.id
          const fail = turn++ === fault
          model.settle(slot, id, fail ? 'failure' : 'success')
          model.acknowledge(slot, id)
          const outcome = fail
            ? ({ ok: false, failure: { kind: 'failed', message: 'failed' } } as const)
            : ({ ok: true } as const)
          call = undefined
          if (op.kind === 'update')
            publish(b.step({ kind: 'updated', hold: op.hold, operation: op.operation, outcome }))
          else publish(b.step({ kind: op.kind === 'acquire' ? 'acquired' : 'released', hold: op.hold, outcome }))
        }
        publish(b.start('s', def))
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < moves % 3; j++) {
            target = target === 'A' ? 'B' : 'A'
            model.select(slot, target)
            publish(b.event('s', target))
          }
          moves = Math.floor(moves / 3)
          if (call) finish(call)
        }
        model.stop(slot)
        publish(b.stop('s'))
        while (call) {
          ok(turn < 7, where())
          finish(call)
        }
        equal(of(b.all, 'stopped').length, 1, where())
        ok(kernel.idle(b.config), where())
        cases++
      }
  }
  return cases
}
