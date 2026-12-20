// The gate: the steps that committed, held in the order they did, and let go from the front as the store says how
// far it is durable. What it holds is a map by place in that order, so a step joins at the back and leaves at the
// front without the others being copied or looked at.
import type { Config, Gate, GateConfig, GateInput, GateOutput, Outcome, Output } from '../contract/index.ts'
import { drop, empty, get, type PMap, put } from './map.ts'

interface Held {
  readonly commit: number
  readonly config: Config
  readonly outputs: readonly Output[]
  readonly asked: string | undefined
}

interface Cfg {
  readonly watermark: boolean
  /** How far the store has said it is durable. */
  readonly durable: number
  /** The last step that left, which is how far a loss can reach what has gone. */
  readonly left: number
  /** The steps held, by their place in the order they committed: `first` is the oldest, `next` the place to come. */
  readonly held: PMap<Held>
  readonly first: number
  readonly next: number
  /** Why nothing more is held, once it has halted or stopped. */
  readonly closed: { readonly kind: string; readonly because: string } | undefined
}

type Stepped = { readonly gate: GateConfig; readonly outputs: readonly GateOutput[] }

const open = (gate: GateConfig): Cfg => gate as unknown as Cfg
const close = (cfg: Cfg): GateConfig => Object.freeze(cfg) as unknown as GateConfig

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('the gate lost track of a step it holds')
  return value
}

const failure = (kind: string, because: string): Outcome => ({ ok: false, failure: { kind, message: because } })

const heldOf = (input: GateInput & { kind: 'committed' }): Held => ({
  commit: input.commit,
  config: input.config,
  outputs: input.outputs,
  asked: input.asked,
})

const go = (step: Held): GateOutput => ({ kind: 'go', commit: step.commit, config: step.config, outputs: step.outputs })

/** A step that will never leave: each of its askers once, in the order the step names them. */
const dropped = (step: Held, kind: string, because: string): GateOutput => {
  const askers = new Set<string>()
  if (step.asked !== undefined) askers.add(step.asked)
  for (const output of step.outputs) if (output.kind === 'answer') askers.add(output.to)
  return {
    kind: 'dropped',
    commit: step.commit,
    why: because,
    answers: Array.from(askers, (to) => ({ to, outcome: failure(kind, because) })),
  }
}

/**
 * Lets go the steps at the front that the store is durable past. It costs by how many leave: the first that must
 * wait ends it, and nothing behind that one is looked at.
 */
const release = (
  cfg: Cfg,
  durable: number,
  out: GateOutput[],
  limit = Infinity,
): Pick<Cfg, 'held' | 'first' | 'left'> => {
  let { held, first, left } = cfg
  const end = Math.min(cfg.next, first + limit)
  for (; first < end; first++) {
    const step = must(get(held, first))
    if (!(Number.isFinite(step.commit) && step.commit <= durable)) break
    out.push(go(step))
    held = drop(held, first)
    left = Math.max(left, step.commit)
  }
  return { held, first, left }
}

/** The gate closes: what the store kept leaves, and every step behind is dropped for `kind`. */
const ending = (cfg: Cfg, durable: number, kind: string, because: string, out: GateOutput[]): Cfg => {
  // A read may name an older snapshot but still depends on the step ahead of it.
  const front = release(cfg, durable, out, cfg.left > durable ? 0 : undefined)
  for (let place = front.first; place < cfg.next; place++)
    out.push(dropped(must(get(front.held, place)), kind, because))
  return { ...cfg, durable, left: front.left, held: empty(), first: cfg.next, closed: { kind, because } }
}

/** How far steps left on the store's word: as far as it said it was durable, and no further than the last that went. */
const gone = (cfg: Cfg): number => Math.min(cfg.durable, cfg.left)

/** Why a store that kept up to `durable` is a loss, and of what: more than it held, where what it had said has left. */
const loss = (cfg: Cfg, durable: number, why: string): string => {
  const said =
    durable < gone(cfg)
      ? `, though it had said it was durable up to ${cfg.durable}, so what the steps up to ${gone(cfg)} asked for has left`
      : ''
  return `the store lost what was committed after ${durable}${said}: ${why}`
}

/** The gate closes on a loss: what the store kept leaves, the rest is dropped, and it is a defect and a halt. */
const lose = (cfg: Cfg, durable: number, why: string): Stepped => {
  const because = loss(cfg, durable, why)
  const outputs: GateOutput[] = []
  const next = ending(cfg, durable, 'lost', because, outputs)
  outputs.push({ kind: 'defect', message: because }, { kind: 'halt' })
  return { gate: close(next), outputs }
}

/** What a gate that has closed makes of what it is told: it holds nothing, and still says what the store lost. */
const afterClosing = (
  gate: GateConfig,
  cfg: Cfg,
  closed: { kind: string; because: string },
  input: GateInput,
): Stepped => {
  if (input.kind === 'committed') return { gate, outputs: [dropped(heldOf(input), closed.kind, closed.because)] }
  if (input.kind === 'durable') {
    return Number.isFinite(input.upTo) && input.upTo > cfg.durable
      ? { gate: close({ ...cfg, durable: input.upTo }), outputs: [] }
      : { gate, outputs: [] }
  }
  // Nothing is held to drop, but a store that kept less than what left on its word has lost it
  const kept = Number.isFinite(input.durable) ? input.durable : cfg.durable
  if (!(kept < gone(cfg))) return { gate, outputs: [] }
  const because = loss(cfg, kept, input.why)
  const halted = closed.kind === 'lost'
  return {
    gate: close({ ...cfg, durable: kept, closed: { kind: 'lost', because } }),
    outputs: halted ? [{ kind: 'defect', message: because }] : [{ kind: 'defect', message: because }, { kind: 'halt' }],
  }
}

const step = (gate: GateConfig, input: GateInput): Stepped => {
  const cfg = open(gate)
  if (cfg.closed !== undefined) return afterClosing(gate, cfg, cfg.closed, input)
  switch (input.kind) {
    case 'committed': {
      const step = heldOf(input)
      if (!cfg.watermark || (cfg.first === cfg.next && Number.isFinite(input.commit) && input.commit <= cfg.durable)) {
        return { gate: close({ ...cfg, left: Math.max(cfg.left, step.commit) }), outputs: [go(step)] }
      }
      return { gate: close({ ...cfg, held: put(cfg.held, cfg.next, step), next: cfg.next + 1 }), outputs: [] }
    }
    case 'durable': {
      // A replay names steps already published since the previous interruption.
      // The watermark need not advance again for that prefix to leave the queue.
      if (!Number.isFinite(input.upTo) || (input.upTo <= cfg.durable && !input.interruptedAfter))
        return { gate, outputs: [] }
      const durable = Math.max(cfg.durable, input.upTo)
      const outputs: GateOutput[] = []
      return {
        gate: close({ ...cfg, durable, ...release(cfg, durable, outputs, input.interruptedAfter) }),
        outputs,
      }
    }
    case 'lost':
      return lose(cfg, Number.isFinite(input.durable) ? input.durable : cfg.durable, input.why)
    case 'stop': {
      const kept = Number.isFinite(input.durable) ? input.durable : cfg.durable
      // A stop that finds the store durable below what left on its word is a loss, and is told as one
      if (kept < gone(cfg)) return lose(cfg, kept, input.why)
      const because = `the system stopped before the store was durable past ${kept}: ${input.why}`
      const outputs: GateOutput[] = []
      return { gate: close(ending(cfg, kept, 'unconfirmed', because, outputs)), outputs }
    }
  }
}

/** The gate. A step joining or leaving costs the log of how many are held, and whether any is costs nothing. */
export const gate: Gate = {
  create: ({ watermark }) =>
    close({
      watermark,
      durable: Number.NEGATIVE_INFINITY,
      left: Number.NEGATIVE_INFINITY,
      held: empty<Held>(),
      first: 0,
      next: 0,
      closed: undefined,
    }),
  step,
  idle: (gate) => {
    const cfg = open(gate)
    return cfg.first === cfg.next
  },
}
