// Type tests for `@apackdev/state/explore` (`explore/index.ts`): typed net scenarios, honest result flags, and
// `this: void` unbound callbacks.
import { defineNet } from '../door/index.ts'
import {
  everyOrder,
  explore,
  formatExplored,
  replay,
  sample,
  type CompleteExplored,
  type Defect,
  type Explored,
  type Replayed,
  type Run,
  type TeardownOptions,
} from '../explore/index.ts'

type AuditPeer = { readonly events: { readonly type: 'LOG'; readonly line: string } }
type MyNet = { readonly here: {}; readonly peers: { readonly audit: AuditPeer }; readonly views: {} }

const net = defineNet<MyNet>({ peers: { audit: true } })
const counter = net.state<{ data: { n: number } }, { type: 'INC' }>()({
  data: { n: 0 },
  on: {
    INC: (_event, { data, tell }) => {
      tell('audit', { type: 'LOG', line: 'inc' })
      return { data: { n: data.n + 1 } }
    },
  },
})

// holds: package.explore-one-system
export const typedNetExplore = (): void => {
  const scenario = (run: Run<MyNet>) => {
    run.system.peer('audit', (event) => {
      const _line: string = event.line
      void _line
    })
    // @ts-expect-error undeclared peer is refused on Run<MyNet>['system']
    run.system.peer('other', () => {})

    const h = run.system.start('counter', counter)
    run.schedule.does('u', [
      'inc',
      () => {
        void run.system.send(h, { type: 'INC' })
        // @ts-expect-error undeclared event is refused
        void run.system.send(h, { type: 'NOPE' })
      },
    ])
    return () => {
      const _n: number | undefined = run.system.read(h)?.data.n
      void _n
    }
  }

  const explored: Promise<Explored> = explore<MyNet>(scenario, {
    limit: 100,
    faults: { store: ['aborted', 'unknown'] },
    expects: (defect: Defect) => defect.message.includes('aborted'),
  })
  const complete: Promise<CompleteExplored> = everyOrder<MyNet>(scenario)
  const sampled: Promise<Explored> = sample<MyNet>(scenario, { seed: 1, runs: 10 })
  // @ts-expect-error sample() is never complete and cannot be typed as CompleteExplored
  const _notComplete: Promise<CompleteExplored> = sample<MyNet>(scenario, { seed: 1, runs: 10 })
  void _notComplete
  const replayed: Promise<Replayed> = replay<MyNet>(scenario, [0, 1])

  void explored.then((r) => {
    const _scope: 'one-system' = r.scope
    const _reduced: false = r.reduced
    const _complete: boolean = r.complete
    const _orderings: number = r.orderings
    const _times: readonly number[] = r.times
    const _text: string = formatExplored(r)
    void [_scope, _reduced, _complete, _orderings, _times, _text]
  })
  void complete.then((r) => {
    const _mustBeTrue: true = r.complete
    const _reduced: false = r.reduced
    const _scope: 'one-system' = r.scope
    void [_mustBeTrue, _reduced, _scope]
  })
  void [sampled, replayed]
}

// holds: package.explore-one-system
export const callbacksAreUnbound = (): void => {
  function boundScenario(this: { readonly x: number }, _run: Run) {}
  // @ts-expect-error scenario callback must not declare a `this`
  void explore(boundScenario)

  function boundExpects(this: { readonly x: number }, _defect: Defect): boolean {
    return true
  }
  // @ts-expect-error expects callback must not declare a `this`
  void explore(() => {}, { expects: boundExpects })

  function boundExpectsFault(this: { readonly x: number }, _error: unknown, _what: string): boolean {
    return true
  }
  // @ts-expect-error expectsFault callback must not declare a `this`
  void explore(() => {}, { expectsFault: boundExpectsFault })

  function boundLog(this: { readonly x: number }): void {}
  // @ts-expect-error log callback must not declare a `this`
  void explore(() => {}, { log: boundLog })

  function boundDeliver<T>(this: { readonly x: number }, _delivery: unknown, run: () => T): T {
    return run()
  }
  // @ts-expect-error deliver callback must not declare a `this`
  void explore(() => {}, { deliver: boundDeliver })

  function boundFrame(this: { readonly x: number }, run: () => void): void {
    run()
  }
  // @ts-expect-error frame callback must not declare a `this`
  void explore(() => {}, { frame: boundFrame })

  // @ts-expect-error sample requires seed and runs
  void sample(() => {}, {})
}

// holds: package.explore-one-system
export const teardownExplore = (): void => {
  const scenario = ({ system }: Run) => {
    void system.stop(undefined, { withinMs: 1 })
    return () => undefined
  }
  void explore(scenario, { teardown: { timeoutMs: 10 } })
  void explore(scenario, { teardown: { timeoutMs: 10, borrowGraceMs: 0 } satisfies TeardownOptions })
  // @ts-expect-error it is given limits, and is not merely turned on
  void explore(scenario, { teardown: true })
}
