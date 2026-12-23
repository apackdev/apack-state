// The host an exemplar runs on is the one apack runs on, over what a program would give it: a store that keeps nothing, a
// clock moved by hand, and peers and views that are functions. Nothing of what a host does is done here, so an exemplar
// that passes does what it would in apack.
import type { AnyEvent, Kernel, Outcome, Output } from '../contract/index.ts'
import { host as system, type Clock, type Host as System, type Store } from '../host/index.ts'

export interface Host extends Pick<System, 'start' | 'stop' | 'read' | 'settled' | 'idle'> {
  readonly send: <E extends AnyEvent>(to: string, event: E) => Promise<void>
  /** Asks, and settles with what the ask ends with. */
  readonly ask: (to: string, name: string, args?: unknown) => Promise<Outcome>
  /** Settles once whatever was ready to go on has gone on, with what still waits left waiting. */
  readonly turn: () => Promise<void>
  /** Moves the clock on, expiring the timers that come due, in order. */
  readonly advance: (ms: number) => void
  /** Every output so far. */
  readonly outputs: readonly Output[]
  /** Everything reported so far: each defect, and each callback of the exemplar's that threw. */
  readonly defects: () => readonly string[]
}

/** The peers a host joins: each answers what it is asked with what it gives, and one not here is unavailable. */
export type Peers = Readonly<Record<string, (name: string, args: unknown) => unknown>>

/** What a host calls when a state follows a view: returns a cleanup called on unfollow. */
export type Views = (feature: string, view: string, args: unknown, push: (rows: unknown) => void) => (() => void) | void

/** Each step is kept as it ends, and there is nothing to wait for before what it did is told. */
const keeping = (): Store => {
  let commit = 0
  return {
    watermark: false,
    step: (run) => {
      run((handler) => handler())
      return { kind: 'committed', commit: ++commit }
    },
    committed: () => commit,
    durable: () => commit,
    watch: () => () => {},
  }
}

const handMoved = (): Clock & { readonly advance: (ms: number) => void } => {
  let now = 0
  let made = 0
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>()
  return {
    now: () => now,
    after: (ms, run) => {
      const timer = ++made
      timers.set(timer, { at: now + ms, run })
      return () => void timers.delete(timer)
    },
    advance: (ms) => {
      const until = now + ms
      for (;;) {
        const due = [...timers].filter(([, { at }]) => at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
        if (due === undefined) break
        const [timer, { at, run }] = due
        timers.delete(timer)
        now = at
        run()
      }
      now = until
    },
  }
}

/** What was thrown, in words: an error may fail as it is read, and is reported all the same. */
const messageOf = (error: unknown): string => {
  try {
    return error instanceof Error ? `${error.message}` : String(error)
  } catch {
    return 'an unreadable error'
  }
}

export const host = (kernel: Kernel, peers: Peers = {}, views?: Views): Host => {
  const outputs: Output[] = []
  const defects: string[] = []
  const clock = handMoved()
  const { start, stop, send, ask, read, settled, idle } = system({
    kernel,
    clock,
    store: keeping(),
    watch: { stepped: (step) => void outputs.push(...step.outputs) },
    outside: {
      defect: ({ message }) => void defects.push(message),
      fault: (error, what) => void defects.push(`${what} threw: ${messageOf(error)}`),
      ask: (peer, name, args, done) => {
        const answer = Object.hasOwn(peers, peer) ? peers[peer] : undefined
        if (answer) done({ ok: true, value: answer(name, args) })
        else done({ ok: false, failure: { kind: 'unavailable', message: `${peer} is a peer nothing asks` } })
        return () => {}
      },
      ...(views && { view: (...followed) => views(...followed) ?? (() => {}) }),
    },
  })
  return {
    start,
    stop,
    send: (to, event) => send(to, event),
    ask: (to, name, args) => ask(to, name, args).outcome,
    read,
    // There is no telling when nothing more is ready, and this is further than any exemplar has to go
    turn: async () => {
      for (let turns = 0; turns < 64; turns++) await Promise.resolve()
    },
    settled,
    advance: clock.advance,
    outputs,
    defects: () => defects,
    idle,
  }
}
