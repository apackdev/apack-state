// The kernel against the reference, on inputs no case was written for: sequences drawn from a seed over a few small
// definitions, with every output, every readable state and whether anything is in flight compared after each input.
// Functions are compared by identity. Each kernel is handed a copy of its own of every input, so what one freezes
// of what it was given the other does not see frozen. How frozen each value is, what each kernel was handed among
// them, is compared as well. A step touches no clock or timer and calls no work, which is held of each kernel.
//
//   node --test 'checks/differential/kernel.test.mjs'
//
// A failure names its seed. `SEED=<n> SEQUENCES=1 node --test checks/differential/kernel.test.mjs` runs that one again.
import { deepStrictEqual, ok } from 'node:assert'
import { test } from 'node:test'
import { answered, define, defined, FORWARD_WORK, given, prepared } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

const SEQUENCES = Number(process.env.SEQUENCES ?? 12000)
const FIRST = Number(process.env.SEED ?? 1)
const LENGTH = 48

// ---- A seed ----

const seeded = (seed) => {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const below = (n) => Math.floor(next() * n)
  return { next, below, pick: (list) => list[below(list.length)], chance: (p) => next() < p }
}

// ---- Rows, one store for each kernel, with the unit that takes back what a failed handler wrote ----

const store = () => {
  let held = new Map()
  return {
    put: (key, value) => void held.set(key, value),
    all: () => Object.fromEntries(held),
    copy: () => {
      const other = store()
      for (const [key, value] of held) other.put(key, value)
      return other
    },
    unit: (run) => {
      const before = new Map(held)
      try {
        return run()
      } catch (error) {
        held = before
        throw error
      }
    },
  }
}

/** The store the handlers write to: whichever kernel is being stepped. */
let rows = store()
/** A scope a handler kept past its return, and what is tried with it later: that kernel's, like its rows. */
let stashed
/** What handlers made of their own in this step, not taken from an input: whether each is frozen is compared. */
let made = []

/** Whether a value takes a write: the write is tried, and what it did is the answer. */
const takes = (value) => {
  try {
    value.tampered = true
    return 'took a write'
  } catch {
    return 'refused a write'
  }
}

/** Uses a scope that was kept, from where a move calls: its handler has returned, so the scope is dead. */
const late = () => {
  if (stashed === undefined) return
  const { scope, how } = stashed
  stashed = undefined
  if (how === 'raise') scope.raise({ type: 'GO' })
  else if (how === 'tell') scope.tell('s', { type: 'GO' })
  else if (how === 'arm') scope.arm('t1')
  else if (how === 'disarm') scope.disarm('t1')
  else if (how === 'report') scope.report({ type: 'GO' })
  else if (how === 'child') scope.child('kid', 'k1')
  else if (how === 'reload') scope.reload('rows')
  else if (how === 'call') scope.call('one', 1)
  else if (how === 'cancel') scope.cancel('one')
  else if (how === 'read') scope.read(scope.ref)
  else if (how === 'forward') scope.forward?.('s')
  else scope.refuse?.('late', 'a refusal made after its handler returned')
}

/**
 * Whom a handler tells that is neither an address, a peer nor a root, or a peer only as first read, each made anew where it is
 * told so that each kernel meets its own. A program names one by its place, since what it holds would not survive
 * the copy each kernel is handed.
 */
const NOBODY = [
  () => undefined,
  () => null,
  () => 5,
  () => ({}),
  () => [],
  () => ({ peer: 5 }),
  () => ({ started: 's' }),
  () => ({ root: 5 }),
  () => ({ peer: 5, root: 's' }),
  () => Object.assign(() => {}, { peer: 'window' }),
  () => {
    let named = 0
    return Object.defineProperty({}, 'peer', { get: () => (named++ === 0 ? 'window' : 5), enumerable: true })
  },
]

// ---- Definitions whose handlers do what their event, their ask or their data tells them ----

/** Does what a program says with the scope, and gives the change it carries. A handler has no state of its own. */
const run = (program, scope) => {
  if (program === null || typeof program !== 'object') return undefined
  for (const [op, a, b, c] of program.ops ?? []) {
    // A handler that catches what its scope threw goes on, and has failed all the same
    if (op === 'caught') {
      try {
        run({ ops: [a] }, scope)
      } catch {
        continue
      }
    } else if (op === 'raise') scope.raise(a)
    else if (op === 'tell') scope.tell(typeof a === 'number' ? NOBODY[a]() : a, b)
    else if (op === 'arm') scope.arm(a, b, c)
    else if (op === 'disarm') scope.disarm(a, b)
    // What a call is given that is not one value is made where it is called, as what a change holds is
    else if (op === 'call') scope.call(a, b === 'reads' ? unsoundOf(false) : b, c)
    else if (op === 'cancel') scope.cancel(a, b)
    else if (op === 'report') scope.report(a)
    else if (op === 'reload') scope.reload(a, b)
    // What a handler reads of its own state, or of one under it, is compared as a row: it is all it makes of it
    else if (op === 'read')
      rows.put(`read ${scope.ref} ${a}`, a === 'snapshot' ? scope.snapshot : scope.read(placeOf(a, scope.ref)))
    // The address a state names is compared as a row: it is all a handler makes of it
    else if (op === 'child') rows.put(`child ${a} ${b}`, scope.child(a, b))
    else if (op === 'put') {
      const key = 'key' in scope ? `:${scope.key}` : ''
      const input = 'input' in scope ? `:${show(scope.input)}` : ''
      rows.put(a, `${scope.ref}@${scope.at}:${b}:${scope.now}:${Object.keys(scope.data)}${key}${input}`)
    } else if (op === 'poke') program.bag.n++
    else if (op === 'pokeData' && typeof scope.data.n === 'object') (scope.data.n[SYM] ?? scope.data.n).deep.push(1)
    else if (op === 'stash') stashed = { scope, how: a }
    // What a handler is given takes no write, and a value it made is frozen only where its change is taken
    else if (op === 'tamper') rows.put(`tamper ${scope.ref}`, takes(scope.data))
    else if (op === 'fresh') {
      const value = { made: [b] }
      made.push(value)
      return { ...program.next, data: { ...program.next?.data, [a]: value } }
    } else if (op === 'throw') throw new Error(a)
    else if (op === 'refuse') throw scope.refuse('declined', a, b === 2 ? { why: b, ...OVERRIDING } : { why: b })
    else if (op === 'reads' && a === 'raise') scope.raise({ type: 'GO', held: unsoundOf(b) })
    else if (op === 'reads' && a === 'tell') scope.tell('s', { type: 'GO', held: unsoundOf(b) })
    // A change whose data reads a field through a getter, made here: one that came in an input was not taken
    else if (op === 'reads') return { ...program.next, data: { ...program.next?.data, n: unsoundOf(b) } }
  }
  return realizeNext(program.next)
}

const makeCycle = () => {
  const c = { ok: 1 }
  c.self = c
  return c
}

/** Realises symbolic tags that handlers return directly without smuggling non-plain values inside the triggering input. */
const realizeValue = (value) => {
  if (value === '__thenable__') return thenable
  if (value === '__callable__') return callable
  if (value === '__map__') return new Map([['k', 1]])
  if (value === '__date__') return new Date(0)
  if (value === '__box__') return new Box()
  if (value === '__fn__') return () => 1
  if (value === '__cycle__') return makeCycle()
  return value
}

const realizeNext = (next) => {
  if (next === '__thenable__') return thenable
  if (next === '__callable__') return callable
  if (next === '__data_map__') return { data: new Map([['n', 1]]) }
  if (next === '__data_thenable__') return { data: thenable }
  if (next === '__nonplain_map__') return { data: { n: new Map([['k', 1]]) } }
  if (next === '__nonplain_date__') return { data: { n: new Date(0) } }
  if (next === '__nonplain_box__') return { data: { n: new Box() } }
  if (next === '__nonplain_fn__') return { data: { n: () => 1 } }
  if (next === '__nonplain_cycle__') return { data: { n: makeCycle() } }
  return next
}

/** Where a handler at `ref` reads: its own address, one under it, or one it may not read. */
// holds: handler.scope-reads-under
const placeOf = (where, ref) => {
  if (where === 'up') return ref.slice(0, Math.max(0, ref.lastIndexOf('/')))
  if (where === 'other') return ref.startsWith('s') ? '1' : 's'
  if (where === 'nothing') return 5
  return `${ref}${where}`
}

const on = (event, scope) => run(event.program, scope)
/** A handler of what a state raised, which says it is the one that ran. */
const inside = (event, scope) => (rows.put('handled inside', `${scope.ref} ${event?.type}`), on(event, scope))

/** Ends an ask the way `how` says, with `next` the change the program carried. */
// holds: answer.kept-refusal
// holds: answer.kept-refusal-with-refused-change
const end = (how, rawValue, next, scope) => {
  const value = realizeValue(rawValue)
  if (how === 'answered') return answered(value, next)
  if (how === 'declined') return answered(scope.refuse('declined', 'kept', { value }), next)
  if (how === 'refusal') return scope.refuse('declined', 'returned')
  if (how === 'overriding') return scope.refuse('declined', 'returned', { ...OVERRIDING, value })
  if (how === 'thenable') return thenable
  if (how === 'forward') return scope.forward(typeof value === 'number' ? NOBODY[value]() : value)
  if (how === 'forward beside')
    return answered(scope.forward(typeof value === 'number' ? NOBODY[value]() : value), next)
  return value
}

const answerer = (args, scope) => end(args?.how, args?.value, run(args?.program, scope), scope)

/** How often work, an acquire or a release was called. A kernel only says to call them, so this stays 0. */
let called = 0
const work = (input) => (called++, input)
// holds: answer.prepare-is-a-step
// holds: answer.done-input
// holds: answer.launch-names-its-ask
// holds: answer.unsettled-exit-is-a-defect
// holds: work.standing-or-settled
const twoPhase = {
  prepare: (args, scope) => {
    const next = run(args?.program, scope)
    if (args?.how === 'prepared') return prepared(realizeValue(args.value), next)
    return end(args?.how, args?.value, next, scope)
  },
  work,
  done: (outcome, scope) => {
    const told = outcome.ok ? outcome.value : outcome.failure.error
    const raw = told?.value
    const special = (v) =>
      v === '__thenable__' ||
      v === '__callable__' ||
      v === '__map__' ||
      v === '__date__' ||
      v === '__box__' ||
      v === '__fn__' ||
      v === '__cycle__'
    const forwardingTarget = told?.how === 'forward' || told?.how === 'forward beside'
    const value = forwardingTarget || special(raw) ? raw : [raw, special(scope.args?.value), show(scope.input)]
    return end(told?.how, value, run(told?.program, scope), scope)
  },
}
const noPrepare = { work, done: twoPhase.done }
/** An answer whose done says it is the one that ran, beside one of the same name above it that does not. */
const ownDone = {
  work,
  done: (outcome, scope) => (rows.put('done of its own', scope.ref), twoPhase.done(outcome, scope)),
}

const done = (outcome, scope) => run(outcome.ok ? outcome.value?.program : outcome.failure.error?.program, scope)
const progress = (update, scope) => run(update?.program, scope)
const args = (data) => {
  late()
  if (data.bad === true) throw new Error('the args were asked to throw')
  // What the state may read is part of what it launches with
  return { n: data.n, sees: Object.keys(data).join(',') }
}
const acquire = () => void called++
const release = () => void called++
const hold = {
  args,
  acquire,
  release,
  acquired: (scope) => run(scope.data.plan?.acquired, scope),
  failed: (failure, scope) => run(failure.error?.program, scope),
}
const bare = { acquire, release }
const expired = (scope) => run(scope.data.plan?.expired, scope)
// holds: path.setup-changes
// holds: path.setup-moves-bounded
/** A setup does what its state's plan says, and gives the change the program carried: a move is made once all is entered. */
const setup = (scope) => run(scope.data.plan?.setup, scope)
/** An exit does what its state's plan says, and gives the change the program carried, which is not looked at. */
// holds: handler.exit-as-left
// holds: handler.exit-changes-nothing
const exit = (scope) => run(scope.data.plan?.exit, scope)
/**
 * What a reader is shown in flight, as text: its names sorted, which no kernel need keep in order, and under each
 * its keys in the order the reader is shown them, which every kernel keeps alike.
 */
const flightShown = (value) =>
  JSON.stringify(
    ['pending', 'armed'].map((under) =>
      Object.keys(value[under])
        .sort()
        .map((name) => {
          const held = value[under][name]
          return [name, typeof held === 'object' ? Object.keys(held) : held]
        }),
    ),
  )
// holds: handler.innermost-first
// holds: handler.internal-is-inside-only
// holds: path.leaves-then-enters
// holds: path.enters-in-order
// holds: data.goes-with-its-state
// holds: data.given-is-given
// holds: write.is-a-state
// holds: held.declared
// holds: held.released-in-order
// holds: timer.belongs-to-its-state
// holds: postpone.keeps
// holds: postpone.is-not-a-step
// holds: postpone.handled-in-order
// holds: postpone.ends-with-the-parent
// holds: step.withdraws-what-it-ends
const tree = define({
  data: { n: 0, first: 'a', plan: null, bad: false },
  exit,
  initial: (data) => {
    late()
    // What was given is frozen before anything reads it, a state's own start included
    if (data.bad === true && typeof data.n === 'object') data.n.deep.push(1)
    if (data.bad === true) rows.put('initial', takes(data))
    return data.first
  },
  setup,
  on: { GO: on, PING: on },
  internal: { TICK: on, GO: inside },
  answers: { GET: answerer, SLOW: twoPhase },
  postpones: ['ROOTKEEP'],
  arms: { t1: { after: 5, expired }, t2: { whenArmed: 'ignore', expired } },
  states: {
    a: {
      data: { ax: 1 },
      initial: 'x',
      postpones: ['KEEPME', 'SLOW'],
      on: { PING: on },
      setup,
      exit,
      holds: { h1: hold, h2: bare },
      // Work on a state whose child postpones an ask: what the work asks is kept under the state the work is on
      run: { args, work, done, progress },
      states: {
        x: { on: { GO: on }, run: { args, work, done, progress } },
        y: {
          data: { yy: 0 },
          postpones: ['GO', 'SLOW'],
          answers: { GET: answerer, QUICK: noPrepare },
          arms: { t4: { after: 1, expired } },
          on: { KEEPME: on },
        },
      },
    },
    b: {
      data: { must: given },
      write: { args, work, done, progress },
      on: { PING: on },
      // An answer with work on the state of a write: which of the two settles first decides which move is made
      answers: { GET: answerer, QUICK: noPrepare },
    },
    c: {
      initial: 'w',
      setup,
      states: {
        w: { run: { work }, holds: { h: bare }, postpones: ['PING'] },
        v: { setup, exit, internal: { TICK: on }, arms: { t3: { expired } }, answers: { SLOW: ownDone } },
      },
    },
  },
})

const flat = define({
  data: { n: 0, plan: null, bad: false },
  on: { GO: on, PING: on, TICK: on },
  answers: { GET: answerer, SLOW: twoPhase, QUICK: noPrepare },
  postpones: ['KEEPME'],
  arms: { t1: { after: 2, expired }, t2: { after: 9, whenArmed: 'ignore', expired } },
  holds: { h1: hold },
  run: { args, work, progress },
  setup,
  exit,
})

const writer = define({
  data: { n: 0, plan: null, bad: false },
  initial: 'idle',
  setup,
  states: {
    idle: { on: { GO: on, PING: on }, answers: { GET: answerer } },
    busy: {
      data: { must: 0 },
      write: { args, work, done, progress },
      postpones: ['GO', 'GET', 'SLOW'],
      on: { PING: on },
      answers: { QUICK: twoPhase },
      holds: { h1: hold },
      exit,
    },
    after: { answers: { SLOW: twoPhase, GET: answerer }, on: { GO: on }, internal: { TICK: on } },
  },
})

// ---- Definitions whose data says what they start, follow and load ----

const updated = (rows, scope) => run(rows?.program, scope)

/** The keys a declaration is asked under: whatever the state's `want` holds for it, a list of keys or not. */
const keysFor = (name) => (data) => {
  late()
  const keys = data.want?.[name]?.keys
  if (keys === 'throw') throw new Error('the each was asked to throw')
  // What could be awaited, and a list of keys that could be
  if (keys === 'thenable') return thenable
  if (keys === 'thenable list') return Object.assign(['k1'], { [THEN]: () => {} })
  // Depends on `bad` (outside `from: ['want']`), so a reload after flipping `bad` reveals an unbegun key with nothing live
  if (keys === 'whenBad') return data.bad ? ['k1'] : []
  return keys === undefined ? [] : keys
}

/** What a declaration is given: what `want` holds for it, under the key where there is one. */
const given1 = (wanted, key, data) => {
  const args = key === undefined ? wanted : wanted?.[key]
  if (args === 'throw') throw new Error('the args were asked to throw')
  // Not one value, made here: a change that held it would not have been made
  if (args === 'reads') return reads(false)
  if (args === 'thenable') return thenable
  if (args === 'whenBad') return data?.bad ? { n: data.n } : null
  return args
}
const argsFor = (name) => (data, key) => given1(data.want?.[name]?.args, key, data)
const argsOne = (field, name) => (data) => given1(data[field]?.[name], undefined, data)

const timers = { t1: { after: 4, expired }, t2: { after: 2, whenArmed: 'ignore', expired } }

const LEAF = {
  data: { n: 0, plan: null },
  setup,
  exit,
  on: { GO: on, PING: on },
  arms: timers,
  holds: { h: bare },
  run: { work },
}
const leaf = define({ ...LEAF })
// A state a state starts need not be built by define itself: its starter's define settles it. Its write is what a
// stop of its starter gives up while the write is on its way
const writes = { ...LEAF, initial: 'w', states: { w: { write: { args, work, done } }, x: {} } }

const kid = define({
  data: { n: 0, plan: null, want: null, bad: false },
  setup,
  exit,
  on: { GO: on, PING: on },
  internal: { TICK: on },
  answers: { GET: answerer, SLOW: twoPhase },
  arms: timers,
  holds: { h1: hold },
  starts: { grand: { from: ['want'], args: argsOne('want', 'grand'), state: leaf } },
  loads: { sub: { from: ['want'], args: argsOne('want', 'sub'), work, done, progress } },
  // Only a state's name is a part of an address: a view's may hold a /
  follows: { 'a/b': { feature: 'f', view: 'slash', updated } },
})

// holds: work.declared
// holds: reconcile.kept-identity
// holds: reconcile.args-that-throw
// holds: reconcile.circle-refused
// holds: reconcile.circle-kept
const host = define({
  data: { n: 0, plan: null, want: null, bad: false },
  initial: 'out',
  setup,
  on: { GO: on, PING: on },
  internal: { TICK: on },
  answers: { GET: answerer, SLOW: twoPhase },
  arms: { ...timers, t3: { expired } },
  starts: {
    kid: { from: ['want'], each: keysFor('kid'), args: argsFor('kid'), state: kid },
    solo: { from: ['want', 'n'], args: argsOne('want', 'solo'), state: kid },
    always: { state: writes },
  },
  follows: {
    feed: { from: ['want'], each: keysFor('feed'), args: argsFor('feed'), feature: 'f', view: 'feed', updated },
    one: { feature: 'f', view: 'one', updated },
  },
  loads: {
    rows: { from: ['want'], each: keysFor('rows'), args: argsFor('rows'), work, done, progress },
    once: { work, done },
  },
  states: {
    out: { on: { GO: on } },
    in: {
      data: { iw: null },
      postpones: ['KEEPME'],
      exit,
      on: { PING: on },
      // An answer whose prepare may move out of the state that starts something: the stop of what it started is
      // taken back with the move
      answers: { SLOW: twoPhase },
      starts: { deep: { from: ['iw'], args: argsOne('iw', 'deep'), state: leaf } },
      follows: { near: { from: ['iw', 'n'], args: argsOne('iw', 'near'), feature: 'f', view: 'near', updated } },
      loads: { inner: { from: ['iw'], args: argsOne('iw', 'inner'), work, done } },
    },
  },
})

// ---- A definition whose handlers call, and whose timers and reads are for each key ----

/** What a call's args makes of what it was called with, and of the data as the change left it. */
const callArgs = (input, data, key) => {
  late()
  if (input === 'throw') throw new Error('the args were asked to throw')
  if (input === 'thenable') return thenable
  return { input, key, n: data.n, sees: Object.keys(data).join(',') }
}

// holds: call.after-the-handler
// holds: call.when-pending
// holds: call.concurrency
// holds: call.cancel
// holds: call.belongs-to-its-state
// holds: call.declared
// holds: timer.keyed
// holds: publish.in-flight
// holds: data.names-shared-alike
// holds: reconcile.loads-take-turns
// holds: reconcile.loads-poll
// holds: step.withdraws-what-it-ends
const caller = define({
  data: { n: 0, plan: null, want: null, bad: false },
  initial: 'idle',
  setup,
  on: { GO: on, PING: on },
  internal: { TICK: on },
  answers: { GET: answerer, SLOW: twoPhase },
  arms: {
    t1: { after: 4, expired },
    k1: { each: true, after: 3, expired },
    k2: { each: true, after: 2, whenArmed: 'ignore', expired },
  },
  calls: {
    one: { kind: 'single', work, args: callArgs, progress, done },
    again: { kind: 'single', whenPending: 'restart', work, done },
    each: { kind: 'each', work, args: callArgs, progress, done, concurrency: 2 },
    most: { kind: 'each', whenPending: 'restart', work, concurrency: 1 },
    many: { kind: 'many', work, args: callArgs, done, concurrency: 2 },
  },
  loads: {
    rows: {
      from: ['want'],
      each: keysFor('rows'),
      args: argsFor('rows'),
      work,
      done,
      progress,
      concurrency: 1,
      every: 5,
    },
    sub: { from: ['want'], args: argsOne('want', 'sub'), work, done, every: { ms: 3, first: 'after' } },
  },
  states: {
    // Two states that share the name of a call and of a timer, each declared alike
    idle: {
      on: { GO: on },
      calls: { side: { kind: 'single', work, done } },
      arms: { near: { after: 1, expired } },
    },
    busy: {
      data: { iw: null },
      on: { PING: on },
      calls: { side: { kind: 'single', whenPending: 'restart', work, args: callArgs, done } },
      arms: { near: { after: 6, expired } },
      loads: { inner: { from: ['iw'], args: argsOne('iw', 'inner'), work, done, every: 2 } },
    },
  },
})

// A state that starts one of its own kind, as deep as its data says
const again = {
  data: { n: 0, plan: null, want: null },
  setup,
  exit,
  on: { GO: on, PING: on },
  arms: timers,
  loads: { sub: { from: ['want'], args: argsOne('want', 'sub'), work, done } },
  starts: { me: { from: ['want'], args: argsOne('want', 'me') } },
}
again.starts.me.state = again
define(again)

// A declaration that is no enumerable key of its definition is none: nothing answers by it
// holds: data.own-keys-only
const hidden = define(
  Object.defineProperty({ data: { n: 0, plan: null, bad: false }, on: { GO: on } }, 'answers', {
    value: { GET: answerer },
    enumerable: false,
  }),
)

// Two declarations that give one address: what the first started is its own, and the second's is a defect
const twice = define({
  data: { n: 0, plan: null, want: null, bad: false },
  initial: 'in',
  starts: { kid: { state: leaf } },
  on: { GO: on, PING: on },
  states: { in: { starts: { kid: { state: leaf } }, on: { GO: on } }, out: {} },
})

/** What `define` makes of a definition, or nothing where it refuses to build it. */
const built = (def) => {
  try {
    return define(def)
  } catch {
    return undefined
  }
}

// Definitions that must not start, each for a reason of its own
// holds: data.definition-checked
// holds: data.definition-frozen
const broken = [
  { on: { GO: on } },
  Object.freeze({ on: Object.freeze({ GO: on }) }),
  ...[
    { write: null },
    { run: null },
    { run: 5 },
    { initial: 'a', states: { a: null } },
    { initial: 'a', states: { a: 5 } },
    { initial: 'a', states: null },
    { holds: [] },
    { holds: { h: null } },
    { on: 5 },
    { data: 5 },
    { answers: { GET: null } },
    { arms: { t1: null } },
    { arms: { t1: { expired, after: 'soon' } } },
    { arms: { t1: { expired, after: -1 } } },
    { arms: { t1: { expired, after: Number.POSITIVE_INFINITY } } },
    { arms: { t1: { expired, whenArmed: 'never' } } },
    { run: { work, progress: 1 } },
    { write: { work, done, progress: 'no' } },
    { initial: 'a', states: { a: { initial: 'b', states: { b: { internal: [] } } } } },
    { starts: [] },
    { starts: { a: null } },
    { starts: { 'a/b': { state: {} } } },
    { starts: { 'a/b': null } },
    { starts: { a: { state: { starts: { 'b/': { state: {} } } } } } },
    { starts: { a: { state: 5 } } },
    { starts: { a: { state: { on: 5 } } } },
    { starts: { a: { state: { data: { n: 0 } }, each: 1 } } },
    { starts: { a: { state: {}, args: 'no' } } },
    { starts: { a: { state: {}, from: 'n' } } },
    { data: { n: 0 }, starts: { a: { state: {}, from: ['n', 'zzz'] } } },
    { initial: 'a', states: { a: { data: { ax: 1 } } }, loads: { rows: { from: ['ax'], work, done } } },
    { starts: { a: { state: { starts: { b: { state: { run: { done } } } } } } } },
    { starts: { a: { state: { initial: 'x', states: {} } } } },
    { follows: { a: { view: 'v', updated } } },
    { follows: { a: { feature: 'f', view: 'v' } } },
    { follows: { a: { feature: 'f', view: 7, updated } } },
    { follows: 7 },
    { loads: { a: { work } } },
    { loads: { a: { done } } },
    { loads: { a: { work, done, progress: 1 } } },
    { loads: { a: 'rows' } },
    { initial: 'a', states: { a: { loads: { a: { work, done, from: [1] } } } } },
    // A name a state above declares, and one a sibling declares as another kind
    { arms: { t: { expired } }, initial: 'a', states: { a: { arms: { t: { expired } } } } },
    { calls: { c: { kind: 'single', work } }, initial: 'a', states: { a: { loads: { c: { work, done } } } } },
    {
      initial: 'a',
      states: { a: { calls: { c: { kind: 'single', work } } }, b: { calls: { c: { kind: 'many', work } } } },
    },
    { calls: { c: { kind: 'some', work } } },
    { calls: { c: { kind: 'single' } } },
    { calls: { c: { kind: 'single', work, concurrency: 2 } } },
    { calls: { c: { kind: 'many', work, whenPending: 'restart' } } },
    { calls: { c: { kind: 'each', work, concurrency: 0 } } },
    { calls: { c: { kind: 'each', work, whenPending: 'never' } } },
    { calls: { c: { kind: 'each', work, done: 1 } } },
    { loads: { r: { work, done, concurrency: 2 } } },
    { loads: { r: { work, done, each: () => [], concurrency: 1.5 } } },
    { loads: { r: { work, done, every: 0 } } },
    { loads: { r: { work, done, every: { ms: 5, first: 'later' } } } },
    { arms: { t: { expired, each: 1 } } },
    // A field named __proto__, on what is started and on what that starts
    { data: { ['__proto__']: 0 } },
    { starts: { a: { state: { data: { ['__proto__']: 0 } } } } },
  ]
    .map(built)
    .filter((def) => def !== undefined),
  define({ data: { n: 0 }, initial: 'a', states: { a: { data: { n: 1 } } } }),
  // A field a state two above declares
  define({ data: { n: 0 }, initial: 'a', states: { a: { initial: 'b', states: { b: { data: { n: 1 } } } } } }),
  define({ initial: 'nope', states: { a: {} } }),
  define({ states: { a: {} } }),
  define({ initial: 'a', states: { a: {}, 'b.c': {} } }),
  define({ initial: 'a', states: { a: {}, '': {} } }),
  define({ data: { must: given }, initial: 'a', states: { a: {} } }),
  define({
    write: { work, done },
    initial: 'a',
    states: { a: { initial: 'b', states: { b: { write: { work, done } } } } },
  }),
  define({ run: { done } }),
  define({ write: { work } }),
  define({ initial: 'a', states: { a: { holds: { h: { acquire } } } } }),
  define({ holds: { h: { acquire, release, failed: 1 } } }),
  define({ answers: { GET: { work } } }),
  define({ answers: { GET: { work, done, prepare: 1 } } }),
  define({ initial: 'a', states: { a: { on: { GO: 1 } } } }),
  define({ internal: { GO: null } }),
  define({ arms: { t1: { after: 1 } } }),
  define({ setup: 1 }),
  define({ initial: 'a', states: { a: { exit: 1 } } }),
  define({ postpones: 'GO' }),
  define({ initial: 'a', states: { a: { postpones: ['GO', 1] } } }),
]

// What a change may name on each definition: the paths it has, and the fields declared on the way to each
const ROOT = ['n', 'plan', 'bad']
const SHAPES = new Map([
  [
    tree,
    {
      fields: [...ROOT, 'first', 'ax', 'yy'],
      paths: [
        ['a', [...ROOT, 'first', 'ax']],
        ['a.x', [...ROOT, 'first', 'ax']],
        ['a.y', [...ROOT, 'first', 'ax', 'yy']],
        ['a.y', [...ROOT, 'first', 'ax', 'yy']],
        ['b', [...ROOT, 'first', 'must'], 'must'],
        ['b', [...ROOT, 'first', 'must'], 'must'],
        ['c', [...ROOT, 'first']],
        ['c.w', [...ROOT, 'first']],
        ['c.v', [...ROOT, 'first']],
      ],
      starts: [undefined, {}, { first: 'b', must: 1 }, { first: 'c' }, { first: 'a', n: 2 }],
    },
  ],
  [flat, { fields: ROOT, paths: [], starts: [undefined, {}, { n: 3 }] }],
  [hidden, { fields: ROOT, paths: [], starts: [undefined, {}] }],
  [
    writer,
    {
      fields: ['n', 'plan', 'bad', 'must'],
      paths: [
        ['idle', ['n', 'plan', 'bad']],
        ['busy', ['n', 'plan', 'bad', 'must']],
        ['busy', ['n', 'plan', 'bad', 'must']],
        ['after', ['n', 'plan', 'bad']],
      ],
      starts: [undefined, {}, { n: 1 }],
    },
  ],
])

const WANTS = ['n', 'plan', 'want', 'bad']
for (const [state, shape] of [
  [
    host,
    {
      fields: [...WANTS, 'iw'],
      paths: [
        ['out', WANTS],
        ['in', [...WANTS, 'iw']],
        ['in', [...WANTS, 'iw']],
      ],
      declares: ['kid', 'solo', 'always', 'rows', 'rows', 'once', 'inner', 'deep'],
    },
  ],
  [kid, { fields: WANTS, paths: [], declares: ['grand', 'sub'] }],
  [
    twice,
    {
      fields: WANTS,
      paths: [
        ['in', WANTS],
        ['out', WANTS],
      ],
      declares: ['kid'],
    },
  ],
  [leaf, { fields: ['n', 'plan'], paths: [] }],
  [
    caller,
    {
      fields: [...WANTS, 'iw'],
      paths: [
        ['idle', WANTS],
        ['busy', [...WANTS, 'iw']],
        ['busy', [...WANTS, 'iw']],
      ],
      declares: ['rows', 'rows', 'sub', 'inner'],
      calls: ['one', 'one', 'one', 'again', 'again', 'each', 'each', 'most', 'most', 'many', 'many', 'side', 'side'],
      timers: ['t1', 'k1', 'k1', 'k2', 'near'],
      keyed: ['each', 'most', 'k1', 'k2'],
    },
  ],
  [again, { fields: ['n', 'plan', 'want'], paths: [], declares: ['me', 'sub'] }],
]) {
  SHAPES.set(state, { ...shape, starts: [undefined, {}, { n: 1 }], wants: state !== leaf })
}

const DEFS = [tree, flat, writer, host, host, host, kid, again, hidden, twice, caller, caller]
// One sequence in four starts nothing else at its two addresses, so that calls meet calls still in flight
const CALLERS = [caller]
const REFS = ['s', '1', '__proto__']
// Where the states that states start run, and what each is, were its starter a `host` or an `again`
const UNDER = [
  ['s/kid', leaf],
  ['s/kid/k1', kid],
  ['s/kid/k2', kid],
  ['s/solo', kid],
  ['s/always', leaf],
  ['s/deep', leaf],
  ['s/kid/k1/grand', leaf],
  ['s/solo/grand', leaf],
  ['s/me', again],
  ['s/me/me', again],
  ['1/kid/k1', kid],
  ['1/solo', kid],
  ['1/me', again],
]
/** What a state at an address a state started is, by the name it was started under. */
const under = (ref) => (/\/(grand|always|deep|kid)$/.test(ref) ? leaf : ref.endsWith('/me') ? again : kid)
const KEYS = ['k1', 'k2', 'k3']
// What is declared, and what is not; a key, none, and what is no key
const DECLARED = ['kid', 'solo', 'always', 'rows', 'rows', 'once', 'inner', 'sub', 'deep', 'me', 'nope']
// What cannot be written as JSON, and what writes itself as a key, are no key either
const NO_KEY = [5, null, Symbol('no key'), 10n, { toJSON: () => 'k1' }]
const KEYED = [undefined, undefined, 'k1', 'k2', 'k3', 'k4', 'k1', 'k2', '5', 'k/2', '%', ...NO_KEY]
const OWNERS = [undefined, undefined, 'o1', 'o1', 'o2']
const ASKERS = ['q1', 'q2', 'q3']
const TYPES = ['GO', 'GO', 'GO', 'PING', 'PING', 'TICK', 'KEEPME', 'ROOTKEEP', 'WHAT', 'toString']
const NAMES = ['GET', 'GET', 'SLOW', 'SLOW', 'QUICK', 'KEEPME', 'WHAT', 'constructor']
const PATHS = ['a', 'a.x', 'a.y', 'b', 'c', 'c.w', 'c.v', 'idle', 'busy', 'after', 'nope', 'a.nope', '']
const FIELDS = ['n', 'first', 'plan', 'bad', 'ax', 'yy', 'must', 'zzz']
const TIMERS = ['t1', 't1', 't1', 't2', 't2', 't3', 't4', 'nope']
// The keys a timer or a call is named with: mostly none, and now and then what is no key
const NAMED_KEYS = [undefined, undefined, undefined, 'k1', 'k1', 'k2', 'k3', 5]
const CALLS = ['one', 'each', 'many', 'side', 'nope']
// What a call is given: values, what its args throws for or gives that could be awaited, and what is not one value
const INPUTS = [undefined, 1, 'two', { three: 3 }, [1], 'throw', 'thenable', 'reads']
const WAITS = [undefined, undefined, 3, 3, 0, 7, -1, Number.NaN, Number.POSITIVE_INFINITY]
const HOWS = [undefined, undefined, 'answered', 'declined', 'refusal', 'overriding', 'prepared', 'prepared', 'thenable']
// How an answer may forward to another, alone or beside a change
// holds: answer.forward
// holds: answer.forward-progress
const FORWARDING = ['forward', 'forward', 'forward beside']
// The work every forward launches, by which a launch is known to be one
const FORWARD = FORWARD_WORK
// Whom an answer is forwarded to: a state, one under it, a peer, a root, and by its place what is neither
// holds: handle.root-is-a-root
const FORWARDS = [
  's',
  '1',
  's/kid/k1',
  's/solo',
  'nope',
  { peer: 'window' },
  { root: 's' },
  { root: 's/kid/k1' },
  0,
  2,
  6,
]
// Where a handler reads, from its own address: itself, under it, above it, beside it, and what is no address
const READS = [
  '',
  '',
  'snapshot',
  'snapshot',
  '/kid/k1',
  '/kid/k2',
  '/solo',
  '/always',
  '/deep',
  '/kid/k1/grand',
  '/me',
  '/nope',
  'up',
  'other',
  'nothing',
]
// What an event or an ask may say it came from, made anew for each
// holds: log.origin
const ORIGINS = [() => 'tie', () => ({ system: 'window', step: 3 }), () => [1, { two: 2 }], () => null, () => new Map()]
// What a refusal's data may say of itself, which is not what the refusal says
const OVERRIDING = { kind: 'said by its data', message: 'and not by the refusal' }
const LATE = [
  'raise',
  'tell',
  'arm',
  'disarm',
  'refuse',
  'report',
  'child',
  'reload',
  'call',
  'cancel',
  'read',
  'forward',
]
// What a handler that was not synchronous would return
const thenable = Promise.resolve()
// And a record with a field named `then` that holds data, which nothing could await: a value like any other
const THEN = ['th', 'en'].join('')
const plan = (value) => ({ first: 'a', [THEN]: value })
// A function that could be awaited is a promise as much as an object that could
const callable = Object.assign(() => {}, { [THEN]: (resolve) => resolve(1) })
// A key that is no text, and values a kernel neither reads nor freezes. Nothing here changes them
const SYM = Symbol('under a symbol')
class Box {}
const OPAQUE = [new Map([['k', 1]]), new Date(0), new Box(), new Set([1]), new Uint8Array([1]), () => 1]
/** The values made that are not one value. A kernel takes none, and leaves each as it was: none is ever frozen. */
let unsound = []
/** Counts of plainness/liar spoiling shapes drawn across the random differential run. */
const drawnCounts = { nonPlain: 0, lieProto: 0, lieOwnKeys: 0, lieDesc: 0 }
/** A plain value that reads a key through a getter, at its top or below it: not one value, and taken nowhere. */
const reads = (deep) => {
  const top = Object.defineProperty({ first: 1 }, 'second', { get: () => 2, enumerable: !deep })
  const value = deep ? { deep: [0, { under: top }] } : top
  unsound.push(value)
  return value
}
/**
 * A value made to lie: it says a key is a field the first time it is looked at, and reads it through a getter
 * after. Once frozen it can no longer say so, which is when a kernel finds it, so it is left partly frozen.
 */
const liar = () => {
  let looks = 0
  const told = { value: 1, writable: true, enumerable: true, configurable: true }
  const target = Object.defineProperty({ first: 1 }, 'second', { get: () => 2, enumerable: true, configurable: true })
  return new Proxy(target, {
    getOwnPropertyDescriptor: (held, key) =>
      key === 'second' && looks++ === 0 ? told : Reflect.getOwnPropertyDescriptor(held, key),
  })
}
/** A Proxy over a Map that lies about its prototype before freezing, or once before freezing. */
const lieProto = () => new Proxy(new Map(), { getPrototypeOf: () => Object.prototype })
const lieProtoOnce = () => {
  let lied = false
  return new Proxy(new Map(), {
    getPrototypeOf: (target) => {
      if (!lied) {
        lied = true
        return Object.prototype
      }
      return Reflect.getPrototypeOf(target)
    },
  })
}
/** A Proxy that hides a non-plain key on its first ownKeys trap and reveals it on the second. */
const lieOwnKeysOnce = () => {
  let lied = false
  return new Proxy(
    { ok: 1, hidden: new Map([['k', 1]]) },
    {
      ownKeys: (target) => {
        if (!lied) {
          lied = true
          return ['ok']
        }
        return Reflect.ownKeys(target)
      },
    },
  )
}
/** Draws a non-plain or cyclic spoiling factory from `rng` so each kernel gets its own fresh instance tracked in `unsound`. */
const drawNonPlainFactory = (rng) => {
  const roll = rng.next()
  if (roll < 0.25) {
    return () => {
      const cyc = makeCycle()
      unsound.push(cyc)
      return cyc
    }
  }
  const kind = rng.below(OPAQUE.length + 3)
  const wrapIt = rng.chance(0.5)
  const makeInner = () => {
    if (kind < OPAQUE.length) return OPAQUE[kind]
    if (kind === OPAQUE.length) return new WeakMap()
    if (kind === OPAQUE.length + 1) return new Error('x')
    return Promise.resolve(1)
  }
  return () => {
    const inner = makeInner()
    if (wrapIt) {
      const wrap = { bad: [inner] }
      unsound.push(wrap)
      return wrap
    }
    return inner
  }
}
/** What is not one value, made where it is used: `how` is whether it lies, or else how deep its getter is. */
const unsoundOf = (how) => (how === 'lies' ? liar() : reads(how))
/** A change's data with a field that is not listed, which is no field of it. */
const unlisted = () => Object.defineProperty({}, 'n', { value: 5, enumerable: false })

// ---- What a sequence is drawn from ----

/** What one declaration is given: the fields of a state, what asks for nothing, and what cannot be asked for. */
const drawArgs = (rng) => {
  const roll = rng.next()
  if (roll < 0.5) return { n: rng.below(2) }
  if (roll < 0.62) return {}
  if (roll < 0.78) return rng.pick([null, false, undefined])
  if (roll < 0.81) return 'whenBad'
  if (roll < 0.85) return { n: 1, want: { sub: { n: rng.below(2) }, grand: rng.chance(0.6) ? {} : null, me: {} } }
  if (roll < 0.89) return { n: { deep: [rng.below(2)] } }
  if (roll < 0.93) return { zzz: 1 }
  // A list, and a table that holds what the list does under the same keys: they are not the same
  if (roll < 0.97) return rng.pick([[1], { 0: 1, length: 1 }])
  return rng.pick([7, 'text', [1], 'throw', 'reads', 'thenable', { n: given }])
}

/** The keys a declaration is asked under, and what it is given under each. */
const drawKeyed = (rng) => {
  const roll = rng.next()
  const keys =
    roll < 0.06
      ? rng.pick([
          'throw',
          'k1',
          7,
          null,
          ['k1', 'k1'],
          [1],
          ['k1', undefined],
          // A list with a place that holds nothing, which no key is read from
          Object.assign(Array(2), { 1: 'k2' }),
          // A key is any text, and its / and its % are written apart in the address
          ['k1', 'k/2'],
          ['k/2', 'k%2F2', '%', '/'],
          ['/', '/'],
          'thenable',
          'thenable list',
        ])
      : roll < 0.14
        ? 'whenBad'
        : KEYS.filter(() => rng.chance(0.5)).sort(() => rng.next() - 0.5)
  if (rng.chance(0.05)) return { keys, args: rng.pick(['throw', undefined, null, 7]) }
  const args = {}
  for (const key of KEYS) args[key] = drawArgs(rng)
  return { keys, args }
}

/** What a state's data asks for: each declaration's keys and what it is given, by its name. */
const drawWant = (rng) => {
  if (rng.chance(0.12)) return rng.pick([null, null, 7, {}])
  const want = {}
  for (const name of ['kid', 'feed', 'rows']) if (rng.chance(0.75)) want[name] = drawKeyed(rng)
  for (const name of ['solo', 'grand', 'sub', 'me', 'deep', 'near', 'inner']) {
    if (rng.chance(0.6)) want[name] = drawArgs(rng)
  }
  return want
}

const drawValue = (rng, field, depth, shape) => {
  if (field === 'want' || field === 'iw') return drawWant(rng)
  if (field === 'first') return rng.pick(['a', 'a', 'b', 'c', 'c', 'nope', 7])
  if (field === 'bad') return rng.chance(0.2)
  if (field === 'plan') {
    if (rng.chance(0.2)) return null
    const [setup, expired, acquired, exit] = [0, 1, 2, 3].map(() => drawProgram(rng, depth, shape))
    return { setup, expired, acquired, exit }
  }
  if (rng.chance(0.03)) return given
  if (rng.chance(0.1)) return Object.freeze({ deep: [rng.below(3)] })
  if (rng.chance(0.04)) return { [SYM]: { deep: [rng.below(3)] } }
  if (rng.chance(0.03)) return Object.assign(Object.create(null), { bare: rng.below(3) })
  return rng.pick([0, 1, 7, 9, 'text', { deep: [rng.below(3)] }])
}

/** A change: mostly one the definition at hand could take, now and then one no definition could. */
// holds: handler.returns-a-change
// holds: data.frozen
// holds: data.plain-values
const drawNext = (rng, depth, shape) => {
  const roll = rng.next()
  if (roll < 0.3) return undefined
  if (roll < 0.34) {
    const odd = [7, null, [1], { nope: 1 }, { at: 3 }, { data: 4 }, '__thenable__', { at: 'a', data: [] }, plan(1)]
    const data = [
      { data: null },
      '__data_map__',
      '__data_thenable__',
      '__nonplain_map__',
      '__nonplain_date__',
      '__nonplain_box__',
      '__nonplain_fn__',
      '__nonplain_cycle__',
      { data: unlisted() },
    ]
    return rng.pick([...odd, ...data, '__callable__', { at: 'a', data: unlisted() }, { data: { n: plan(null) } }])
  }
  const next = {}
  const wild = shape === undefined || rng.chance(0.12)
  const data = (fields, needed) => {
    next.data = {}
    for (let count = rng.below(3); count > 0; count--) {
      const field = rng.pick(fields)
      next.data[field] = drawValue(rng, field, depth, shape)
    }
    if (needed !== undefined && rng.chance(0.9)) next.data[needed] = rng.below(5)
  }
  if (wild) {
    if (rng.chance(0.55)) next.at = rng.pick(PATHS)
    if (rng.chance(0.7)) data(FIELDS)
  } else if (shape.paths.length > 0 && rng.chance(0.55)) {
    const [at, fields, needed] = rng.pick(shape.paths)
    next.at = at
    if (needed !== undefined || rng.chance(0.6)) data(fields, needed)
  } else data(rng.chance(0.85) ? shape.fields.slice(0, 3) : shape.fields)
  return next
}

const drawEvent = (rng, depth, shape) => {
  if (rng.chance(0.02)) return rng.pick([null, {}, { type: 3 }])
  return { type: rng.pick(TYPES), program: drawProgram(rng, depth - 1, shape) }
}

/** Something a scope may refuse to do, for a handler that catches what that throws. */
const drawMisuse = (rng) => {
  const event = rng.chance(0.5) ? {} : drawEvent(rng, 1, undefined)
  return rng.pick([
    ['raise', event],
    ['tell', rng.pick(REFS), event],
    ['arm', rng.pick(TIMERS), rng.pick(WAITS), rng.pick(NAMED_KEYS)],
    ['disarm', rng.pick(TIMERS), rng.pick(NAMED_KEYS)],
    ['call', rng.pick(CALLS), rng.pick(INPUTS), rng.pick(NAMED_KEYS)],
    ['cancel', rng.pick(CALLS), rng.pick(NAMED_KEYS)],
    ['report', rng.pick([null, {}, 5])],
    ['child', 'nope', 'k1'],
    ['reload', 'nope'],
    ['throw', 'caught by the handler'],
  ])
}

/** A call, a cancel, or a timer for a key, mostly of what the state at hand declares. */
const drawCalling = (rng, shape) => {
  const roll = rng.next()
  // Mostly the key its declaration takes: one for what is for each key, none for the rest, and now and then not
  const key = (name, every) => {
    if (rng.chance(0.04)) return rng.pick([5, null, undefined, 'k1'])
    return shape.keyed.includes(name) && !(every && rng.chance(0.3)) ? rng.pick(KEYS) : undefined
  }
  if (roll < 0.5) {
    const name = rng.chance(0.95) ? rng.pick(shape.calls) : rng.pick(CALLS)
    return ['call', name, rng.chance(0.9) ? rng.pick([1, 'two', { three: 3 }]) : rng.pick(INPUTS), key(name, false)]
  }
  if (roll < 0.65) {
    const name = rng.chance(0.95) ? rng.pick(shape.calls) : rng.pick(CALLS)
    return ['cancel', name, key(name, true)]
  }
  const timer = rng.chance(0.95) ? rng.pick(shape.timers) : rng.pick(TIMERS)
  if (roll < 0.88) return ['arm', timer, rng.pick([undefined, undefined, 1, 4, 9]), key(timer, false)]
  return ['disarm', timer, key(timer, true)]
}

/**
 * A handler that reloads all of a read and one key of it, and leaves that key with args that cannot be asked: the
 * read is asked once, however many reloads name it, so it is one defect and not one for each.
 */
const drawReloads = (rng) => {
  const key = rng.pick(KEYS)
  const ops = [
    ['reload', 'rows', undefined],
    ['reload', 'rows', key],
  ]
  const rows = drawKeyed(rng)
  if (typeof rows.args === 'object' && rows.args !== null) rows.args[key] = rng.pick(['throw', 'thenable', { n: 1 }])
  return { ops: rng.chance(0.7) ? ops : ops.reverse(), next: { data: { want: { rows } } }, bag: { n: 0 } }
}

// holds: handler.said-in-order
// holds: step.whole-or-none
// holds: handler.later-failure-keeps-earlier
// holds: handler.scope-ends-with-it
// holds: timer.declared
// holds: timer.taken-back-with-its-handler
function drawProgram(rng, depth, shape) {
  if (depth <= 0 || rng.chance(0.15)) return undefined
  if (shape?.wants === true && rng.chance(0.02)) return drawReloads(rng)
  // Flip a field outside `from: ['want']` and reload `rows` so `again` can reveal an unbegun key while ending nothing live
  if (shape?.wants === true && rng.chance(0.03)) {
    return { ops: [['reload', 'rows', undefined]], next: { data: { bad: true } }, bag: { n: 0 } }
  }
  const ops = []
  for (let count = rng.below(4); count > 0; count--) {
    // A state that declares calls mostly calls them, cancels them and sets its timers for each key
    if (shape?.calls !== undefined && rng.chance(0.6)) {
      ops.push(drawCalling(rng, shape))
      continue
    }
    // A read of what runs
    if (rng.chance(0.05)) {
      ops.push(['read', rng.pick(READS)])
      continue
    }
    const roll = rng.next()
    if (roll < 0.25) ops.push(['raise', drawEvent(rng, depth, shape)])
    else if (roll < 0.4) {
      const to = rng.chance(0.2)
        ? { peer: 'window' }
        : rng.chance(0.12)
          ? { root: rng.chance(0.5) ? rng.pick(REFS) : rng.pick(UNDER)[0] }
          : rng.chance(0.15)
            ? rng.pick(UNDER)[0]
            : rng.chance(0.06)
              ? rng.below(NOBODY.length)
              : rng.pick(REFS)
      ops.push(['tell', to, drawEvent(rng, depth, undefined)])
    } else if (roll < 0.64) ops.push(['arm', rng.pick(TIMERS), rng.pick(WAITS)])
    else if (roll < 0.76) ops.push(['disarm', rng.pick(TIMERS)])
    else if (roll < 0.87) ops.push(['put', `row ${rng.below(4)}`, rng.below(9)])
    else if (roll < 0.905) ops.push(['report', drawEvent(rng, depth, undefined)])
    else if (roll < 0.95) {
      // Mostly of what the state at hand declares: a name nothing declares fails the handler
      const names = shape?.declares
      if (names === undefined && rng.chance(0.85)) ops.push(['put', `row ${rng.below(4)}`, rng.below(9)])
      else {
        const name = names !== undefined && rng.chance(0.85) ? rng.pick(names) : rng.pick(DECLARED)
        const key = rng.pick(KEYED)
        ops.push([roll < 0.935 ? 'reload' : 'child', name, key])
        // Now and then two keys of one read, which are launched again in the order they are asked for
        if (roll < 0.935 && key !== undefined && rng.chance(0.4)) ops.push(['reload', name, rng.pick(KEYS)])
      }
    } else if (roll < 0.97) ops.push(['throw', 'the handler was asked to throw'])
    else if (roll < 0.98) ops.push(['refuse', 'the handler was asked to refuse', rng.below(3)])
    else if (roll < 0.985) ops.push([rng.pick(['poke', 'pokeData', 'tamper'])])
    else if (roll < 0.99) ops.push(['fresh', rng.pick(shape?.fields ?? FIELDS), rng.below(3)])
    else if (roll < 0.995) ops.push(['stash', rng.pick(LATE)])
    else if (roll < 0.998) {
      // One misuse or two, since the first that was refused is what the handler failed with
      for (let misuses = 1 + rng.below(2); misuses > 0; misuses--) ops.push(['caught', drawMisuse(rng)])
    } else ops.push(['reads', rng.pick(['data', 'data', 'raise', 'tell']), rng.pick([true, false, 'lies'])])
  }
  // Now and then frozen at its top and not below, as a careless caller would hand it over
  const program = { ops, next: drawNext(rng, depth, shape), bag: { n: 0 } }
  // A handler that reloads one key often changes what is asked for under the others too
  if (shape?.wants === true && ops.some((op) => op[0] === 'reload' && op[2] !== undefined) && rng.chance(0.6))
    program.next = { data: { want: drawWant(rng) } }
  return rng.chance(0.1) ? Object.freeze(program) : program
}

const drawTold = (rng, shape) => {
  const told = {
    program: drawProgram(rng, 2, shape),
    how: rng.chance(0.2) ? rng.pick(FORWARDING) : rng.pick(HOWS),
    value: rng.chance(0.08)
      ? rng.pick(['__thenable__', '__callable__', '__map__', '__date__', '__box__', '__fn__', '__cycle__'])
      : rng.pick([1, 'two', { three: 3 }, plan('b'), plan(null)]),
  }
  if (told.how === 'forward' || told.how === 'forward beside') told.value = rng.pick(FORWARDS)
  return told
}

const failed = (rng, shape) => ({
  ok: false,
  failure: { kind: 'failed', message: 'it broke', ...(rng.chance(0.6) ? { error: drawTold(rng, shape) } : {}) },
})

const drawStart = (rng, flight, ref, state) => {
  const shape = SHAPES.get(state)
  const start = { kind: 'start', ref, state }
  const owner = rng.pick(OWNERS)
  if (owner !== undefined) start.owner = owner
  const give = shape === undefined || rng.chance(0.15) ? undefined : rng.pick(shape.starts)
  if (rng.chance(0.03)) start.given = rng.pick([null, 5, [1], new Map([['n', 1]]), unlisted()])
  // A state whose data asks for something is mostly started asking for it
  else if (shape?.wants === true && rng.chance(0.75)) start.given = { ...give, want: drawWant(rng) }
  else if (give !== undefined) start.given = give
  else if (rng.chance(0.3)) {
    start.given = {}
    for (let count = rng.below(3); count > 0; count--) {
      const field = rng.pick(FIELDS)
      start.given[field] = drawValue(rng, field, 2, shape)
    }
  }
  if (shape !== undefined && !flight.shapes.has(ref)) flight.shapes.set(ref, shape)
  return start
}

/** One input, drawn from what the outputs so far say is on its way, and now and then from what is not. */
const drawInput = (rng, flight, index) => {
  const some = (list, used) => {
    if (rng.chance(0.05) || list.length === 0)
      return used.length > 0 && rng.chance(0.7) ? rng.pick(used) : rng.below(60)
    const [id] = list.splice(rng.below(list.length), 1)
    used.push(id)
    return id
  }
  // Mostly the two addresses a sequence starts something at, and now and then where what they start runs
  const ref = () => {
    const roll = rng.next()
    // Of the two, mostly one where something runs, so that most of what is sent finds a state to handle it
    if (roll < 0.7) return flight.tops.size > 0 && rng.chance(0.8) ? rng.pick([...flight.tops]) : REFS[rng.below(2)]
    if (roll < 0.9 && flight.under.size > 0) return rng.pick([...flight.under])
    return roll < 0.95 ? rng.pick(UNDER)[0] : rng.pick(REFS)
  }
  const shapeAt = (to) => flight.shapes.get(to) ?? (to.includes('/') ? SHAPES.get(under(to)) : undefined)
  // What comes back belongs to one address or the other, and which is not known here
  const either = () => flight.shapes.get(REFS[rng.below(2)])
  const starting = () => {
    // Now and then at an address a state would start one at, which is then taken
    const under = rng.chance(0.1) ? rng.pick(UNDER) : undefined
    const to = under?.[0] ?? rng.pick(REFS)
    flight.shapes.delete(to)
    return drawStart(rng, flight, to, rng.chance(0.12) ? rng.pick(broken) : (under?.[1] ?? rng.pick(flight.defs)))
  }
  const event = () => {
    // Where nothing runs at all, mostly something is started, so that a sequence does not end at its first stop
    if (flight.tops.size === 0 && rng.chance(0.6)) return starting()
    const to = ref()
    const sent = { kind: 'event', to, event: drawEvent(rng, 3, shapeAt(to)) }
    if (rng.chance(0.15)) sent.origin = rng.pick(ORIGINS)()
    return sent
  }
  if (index < 2) return drawStart(rng, flight, REFS[index], rng.pick(flight.defs))
  const roll = rng.next()
  // Something that comes back is drawn where something is on its way, and now and then where nothing is
  const nothing = (list) => list.length === 0 && rng.chance(0.85)
  if (roll < 0.24) return event()
  if (roll < 0.285) {
    // The rows of a view: mostly of one that is followed, now and then of one that never was or is no longer
    const follow = flight.follows.length > 0 && rng.chance(0.9) ? rng.pick(flight.follows) : rng.below(60)
    return { kind: 'view', follow, rows: rng.chance(0.1) ? rng.pick([null, 7, [1]]) : drawTold(rng, either()) }
  }
  // holds: drain.waits-for-everything
  // holds: drain.launches-nothing
  if (roll < 0.3) return { kind: 'drain', owner: rng.pick(['o1', 'o1', 'o2', 'nobody']) }
  // holds: work.ask-ends-with-it
  // holds: answer.ends-once
  // holds: handle.is-an-address
  if (roll < 0.44) {
    const to = ref()
    const ask = {
      kind: 'ask',
      to,
      name: rng.pick(NAMES),
      from: rng.pick(ASKERS),
      args: drawTold(rng, shapeAt(to)),
    }
    if (rng.chance(0.15)) ask.origin = rng.pick(ORIGINS)()
    // holds: handle.root-is-a-root
    if (rng.chance(0.15)) ask.root = rng.chance(0.9) ? true : rng.pick([false, 'yes', 1, null])
    // Now and then work asks: mostly work that is on its way, and often the last launched, which is likely the
    // work of an answer, so that asks nest under the asks that work answers
    if (rng.chance(0.4)) {
      const last = flight.work[flight.work.length - 1]
      const known = rng.chance(0.6) ? last : rng.pick(flight.work)
      ask.by = known !== undefined && rng.chance(0.9) ? known : rng.below(60)
      if (rng.chance(0.7)) ask.name = rng.pick(['SLOW', 'SLOW', 'QUICK'])
    }
    return ask
  }
  // holds: work.progress-in-order
  if (roll < 0.5) {
    const work = flight.work.length > 0 && rng.chance(0.9) ? rng.pick(flight.work) : rng.below(60)
    const updates = []
    for (let count = rng.below(5); count > 0; count--) updates.push(drawTold(rng, either()))
    // What the one a forwarded ask was asked of reports, handed on by the work the forward launched, as a runtime would
    const forward = flight.forwards.get(work)
    if (forward !== undefined && rng.chance(0.7)) {
      const reported = []
      forward.fn(forward.input, {
        signal: { aborted: false },
        progress: (update) => void reported.push(update),
        ask: (_to, _name, _args, progress) => (progress?.(updates), new Promise(() => {})),
      })
      return { kind: 'progress', work, updates: reported }
    }
    return { kind: 'progress', work, updates: rng.chance(0.2) ? Object.freeze(updates) : updates }
  }
  // holds: work.unhandled-failure-is-a-defect
  // holds: work.dropped-is-awaited
  if (roll < 0.62) {
    if (nothing(flight.work)) return event()
    const outcome = rng.chance(0.75) ? { ok: true, value: drawTold(rng, either()) } : failed(rng, either())
    return { kind: 'settled', work: some(flight.work, flight.used), outcome }
  }
  // holds: step.stale-takes-none
  if (roll < 0.68) {
    // Now and then a timer that was taken back, which expires into nothing
    if (flight.untimed.length > 0 && rng.chance(0.2)) return { kind: 'expired', timer: rng.pick(flight.untimed) }
    return nothing(flight.timers) ? event() : { kind: 'expired', timer: some(flight.timers, flight.used) }
  }
  if (roll < 0.76) {
    if (nothing(flight.acquiring)) return event()
    const hold = some(flight.acquiring, flight.used)
    const outcome = rng.chance(0.7) ? { ok: true } : failed(rng, either())
    if (outcome.ok) flight.held.push(hold)
    return { kind: 'acquired', hold, outcome }
  }
  // holds: held.reports-while-held
  if (roll < 0.8) {
    const from = rng.chance(0.5) ? flight.held : flight.acquiring
    const hold = from.length > 0 && rng.chance(0.9) ? rng.pick(from) : rng.below(60)
    return { kind: 'reported', hold, event: drawEvent(rng, 2, either()) }
  }
  // holds: held.release-is-awaited
  if (roll < 0.86) {
    if (nothing(flight.releasing)) return event()
    const outcome = rng.chance(0.8) ? { ok: true } : failed(rng, undefined)
    return { kind: 'released', hold: some(flight.releasing, flight.used), outcome }
  }
  if (roll < 0.92) return starting()
  // holds: handle.stop-is-its-own
  // holds: handle.stop-leaves-in-order
  if (roll < 0.96) {
    if (rng.chance(0.25)) {
      flight.shapes.clear()
      return { kind: 'stop' }
    }
    // Now and then a state another started, which is its starter's to stop
    const to = rng.chance(0.15) ? rng.pick(UNDER)[0] : rng.pick(REFS)
    flight.shapes.delete(to)
    return { kind: 'stop', ref: to }
  }
  // holds: answer.done-while-active
  return { kind: 'asker-gone', from: rng.pick(ASKERS) }
}

/**
 * Puts a value that is not one value somewhere in what an input carries: at its top where `top`, or under it. No
 * handler is to see such an input: an event, an ask or a start is not taken, and work that ended with one failed.
 */
const spoil = (input, top, bad, onOrigin = false) => {
  if (onOrigin && (input.kind === 'event' || input.kind === 'ask')) {
    return { ...input, origin: top ? bad : { nested: bad } }
  }
  if (input.kind === 'event' || input.kind === 'reported') {
    if (input.event === null || typeof input.event !== 'object') return input
    return { ...input, event: { ...input.event, held: bad } }
  }
  if (input.kind === 'ask') return { ...input, args: top ? bad : { ...input.args, held: bad } }
  if (input.kind === 'start') return { ...input, given: top ? bad : { n: 1, held: [bad] } }
  if (input.kind === 'progress') return { ...input, updates: [...input.updates, bad] }
  if (input.kind === 'view') return { ...input, rows: top ? bad : { ...input.rows, held: bad } }
  if (input.kind === 'settled' || input.kind === 'acquired' || input.kind === 'released') {
    return { ...input, outcome: top ? { ok: true, value: bad } : { ...input.outcome, held: bad } }
  }
  return input
}

/** What is no input: nothing a kernel could read, or an input that reads one of its own fields through a getter. */
// holds: step.function
const unreadable = (rng, input) => {
  if (rng.chance(0.3)) {
    // The last cannot even be looked at: asking what it is throws
    const hidden = new Proxy({}, { getPrototypeOf: () => void raise('it was not to be looked at') })
    return rng.pick([null, 5, 'stop', [input], new Map(), Object.assign(new Box(), input), () => input, hidden])
  }
  const field = rng.pick(['kind', 'at', 'event', 'outcome', 'more'])
  return Object.defineProperty({ ...input }, field, { get: () => 'stop', enumerable: rng.chance(0.8) })
}
const raise = (message) => {
  throw new Error(message)
}

// How something ended, said badly: not at all, not whether it went well, or that it failed and not how
const ENDED = [
  undefined,
  null,
  7,
  {},
  { ok: 'yes' },
  { ok: 1, value: 2 },
  { ok: false },
  { ok: false, failure: null },
  { ok: false, failure: { kind: 'failed' } },
  { ok: false, failure: { kind: 1, message: 'it broke' } },
  { ok: false, failure: new Map() },
  { ok: true },
  [true],
  // What is no table says nothing, whatever fields it has
  Object.assign([], { ok: true, value: 1 }),
  Object.assign(new Box(), { ok: false, failure: { kind: 'failed', message: 'it broke' } }),
  // A failure that is no table, though it has the fields one would; and one of a kind work does not fail with
  { ok: false, failure: Object.assign(new Box(), { kind: 'failed', message: 'it broke' }) },
  { ok: false, failure: Object.assign(['x'], { kind: 'failed', message: 'it broke' }) },
  { ok: false, failure: { kind: 'timeout', message: 'late' } },
]
// What a field that must be text or a number may hold instead
const WRONG = [undefined, null, 7, 'x', {}, [], true]

/** An input of no kind, or one that does not say what its kind must. */
const malformed = (rng, input) => {
  const roll = rng.next()
  if (roll < 0.2) return { ...input, kind: rng.pick(['nope', 7, undefined, 'toString', 'constructor', null]) }
  if (roll < 0.5 && 'outcome' in input) return { ...input, outcome: rng.pick(ENDED) }
  const fields = Object.keys(input).filter((field) => field !== 'at' && field !== 'kind')
  if (fields.length === 0) return { ...input, ref: rng.pick(WRONG) }
  const field = rng.pick(fields)
  const other = { ...input, [field]: rng.pick(WRONG) }
  if (rng.chance(0.3)) delete other[field]
  return other
}

// holds: step.runaway-halts
// holds: postpone.bounded
// holds: answer.depth-bounded
// holds: host.step-limit
// holds: drain.stop-is-never-refused
const drawLimits = (rng) => {
  const roll = rng.next()
  if (roll < 0.45) return {}
  if (roll < 0.6) return { limits: { asks: 1 + rng.below(3) } }
  if (roll < 0.76) return { limits: { budget: 1 + rng.below(6), asks: 1 + rng.below(4) } }
  if (roll < 0.9) return { limits: { keep: rng.below(3) } }
  if (roll < 0.93) return { limits: { steps: 8 + rng.below(30) } }
  // Few steps, so that much of a sequence comes past the limit
  if (roll < 0.96) return { limits: { steps: 3 + rng.below(8) } }
  return { limits: { budget: 2 + rng.below(4), keep: 1, steps: 12 + rng.below(30) } }
}

// ---- Stepping two kernels side by side ----

/** Whether a value is a plain object or a list, without asking anything that could throw or tell a lie. */
const plainish = (value) => {
  try {
    if (typeof value !== 'object' || value === null) return false
    const proto = Object.getPrototypeOf(value)
    return Array.isArray(value) || proto === Object.prototype || proto === null
  } catch {
    return false
  }
}

/**
 * A copy of what an input carries, for one kernel: its plain objects and lists made anew, and anything else as it is.
 * A definition is not copied, since a kernel knows one `define` built by which it is. Nor is what is frozen already,
 * nor what reads a key through a getter: those are what a kernel must leave as they are, and the copy would read the
 * getter.
 */
const copy = (value, made = new Map()) => {
  if (!plainish(value) || Object.isFrozen(value) || defined(value)) return value
  if (made.has(value)) return made.get(value)
  const keys = Reflect.ownKeys(value)
  const held = keys.map((key) => [key, Object.getOwnPropertyDescriptor(value, key)])
  if (held.some(([, descriptor]) => !('value' in descriptor))) return value
  const into = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value))
  made.set(value, into)
  for (const [key, descriptor] of held) {
    if (Array.isArray(value) && key === 'length') continue
    Object.defineProperty(into, key, { ...descriptor, value: copy(descriptor.value, made) })
  }
  if (Array.isArray(value)) into.length = value.length
  return into
}

/** Whether each plain object and list a value holds is frozen, in the order a walk into each field meets them. */
const frozenness = (value) => {
  const said = []
  const seen = new Set()
  const walk = (at) => {
    if (!plainish(at) || seen.has(at)) return
    seen.add(at)
    said.push(Object.isFrozen(at))
    for (const key of Reflect.ownKeys(at)) {
      const descriptor = Object.getOwnPropertyDescriptor(at, key)
      if (descriptor !== undefined && 'value' in descriptor) walk(descriptor.value)
    }
  }
  walk(value)
  return said
}

// What a step may not touch: the clock, a timer, chance. Each is taken over while a kernel steps, and what touched
// one is named
// holds: step.nothing-outside
// holds: step.takes-only-its-input
const TOUCHED = [
  [globalThis, 'setTimeout'],
  [globalThis, 'setInterval'],
  [globalThis, 'setImmediate'],
  [globalThis, 'queueMicrotask'],
  [Date, 'now'],
  [Math, 'random'],
  [performance, 'now'],
]
const untouched = (body) => {
  const touched = []
  const kept = TOUCHED.map(([owner, name]) => owner[name])
  TOUCHED.forEach(([owner, name], at) => {
    owner[name] = function (...given) {
      touched.push(name)
      return Reflect.apply(kept[at], this, given)
    }
  })
  const before = called
  try {
    return body()
  } finally {
    TOUCHED.forEach(([owner, name], at) => (owner[name] = kept[at]))
    if (called !== before) touched.push('work')
    called = before
    ok(touched.length === 0, `a step touched ${touched.join(', ')}`)
  }
}

const note = (flight, outputs) => {
  for (const output of outputs) {
    if (output.kind === 'launch') {
      flight.work.push(output.work)
      if (output.fn === FORWARD) flight.forwards.set(output.work, output)
    } else if (output.kind === 'acquire') flight.acquiring.push(output.hold)
    else if (output.kind === 'release') flight.releasing.push(output.hold)
    else if (output.kind === 'timer') flight.timers.push(output.timer)
    else if (output.kind === 'untimer') {
      flight.timers = flight.timers.filter((timer) => timer !== output.timer)
      flight.untimed.push(output.timer)
    } else if (output.kind === 'follow') flight.follows.push(output.follow)
    else if (output.kind === 'unfollow') flight.follows = flight.follows.filter((follow) => follow !== output.follow)
    else if (output.kind === 'log') {
      // The states that states started, which run for as long as the log says they are somewhere
      for (const [ref, changed] of Object.entries(output.step.changed)) {
        const running = ref.includes('/') ? flight.under : flight.tops
        if (changed.at === undefined) running.delete(ref)
        else running.add(ref)
      }
    }
  }
}

/** An input as text, for a failure to name. A definition is not written out: one may start its own kind. */
const show = (input) => {
  const seen = new Set()
  return JSON.stringify(input, (key, value) => {
    if (key === 'state') return '[definition]'
    if (typeof value === 'function') return '[function]'
    if (typeof value === 'symbol') return String(value)
    if (typeof value === 'bigint') return `${value}n`
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) return '[cycle]'
      seen.add(value)
    }
    return value
  })
}

/** Counts what the sequences reached, for `STATS=1`: each kind of output, each handler by how it ended. */
const tally = (seen, outputs, began) => {
  const count = (key) => seen.set(key, (seen.get(key) ?? 0) + 1)
  for (const output of outputs) {
    if (output.kind === 'drained' && began !== 'drain') count('drained, once what it waited for had settled')
    if (output.kind === 'stopped' && began !== 'stop') count('stopped, later than the step that stopped it')
    if (output.kind === 'ended') {
      const log = outputs.find((other) => other.kind === 'log')
      const now = log?.step.handled.some((handled) => handled.kind === 'stop' && handled.ref === output.ref)
      count(now ? 'ended, in the step that stopped it' : 'ended, later than the step that stopped it')
    }
    count(output.kind === 'trace' ? `trace ${output.about}` : output.kind)
    if (output.kind === 'trace' && output.line.includes('no longer holds')) count('trace dropped: a kept report')
    if (output.kind === 'trace' && output.about === 'ignored') {
      const why = ['nothing runs there', 'does not handle', 'reported to nobody', 'not called again'].find((why) =>
        output.line.includes(why),
      )
      count(`trace ignored: ${why}`)
    }
    if (output.kind === 'trace' && output.line.includes('said was dropped')) count('trace dropped: the rest of a batch')
    if (output.kind === 'trace' && output.line.includes('its handler left'))
      count('trace dropped: a call its handler left')
    if (output.kind === 'publish' && !outputs.some((other) => other.kind === 'log'))
      count('publish, of what is in flight alone, with no step')
    if (output.kind === 'answer' && !output.outcome.ok && output.outcome.failure.message.includes('has ended'))
      count('answer abandoned: the work that asked ended')
    if (output.kind === 'answer') count(`answer ${output.outcome.ok ? 'ok' : output.outcome.failure.kind}`)
    if (output.kind === 'stopped' || output.kind === 'drained' || output.kind === 'ended')
      count(`${output.kind}, gave up ${Math.min(output.gaveUp.length, 3)}`)
    if (output.kind === 'answer' && output.outcome.ok && show(output.outcome.value)?.includes(`"${THEN}"`))
      count('answer ok, with a field named then')
    // An answer forwarded, by the work it launches
    if (output.kind === 'launch' && output.fn === FORWARD) count('launch FORWARD')
    if (output.kind === 'launch' && show(output.input)?.includes(`"${THEN}"`)) count('launch, with a field named then')
    if (output.kind === 'defect')
      count(
        `defect: ${output.message
          .replace(/^\S+: /, '')
          .split(' ')
          .slice(0, 5)
          .join(' ')}`,
      )
    // And why a handler failed, which is where a refusal says what it refused
    if (output.kind === 'defect' && output.message.includes('was kept: '))
      count(`why: ${output.message.split('was kept: ')[1].slice(0, 56)}`)
    if (output.kind !== 'log') continue
    count(`step ${output.step.status}`)
    for (const changed of Object.values(output.step.changed)) {
      if (changed.pending) count('changed: pending')
      if (changed.armed) count('changed: armed')
      if (changed.fields.length === 0 && !changed.moved) count('changed: what is in flight alone')
    }
    for (const { kind, outcome } of output.step.handled) count(`handled ${kind} ${outcome}`)
  }
}

/**
 * The unit a side's handlers run in. A kernel sees for itself whether a handler threw, so one that takes back its
 * rows and says nothing, and one that throws by itself after a handler that did not, are units like any other.
 */
const unitOf = (side, mode, every) => {
  if (mode === 'none') return undefined
  if (mode === 'rows') return side.rows.unit
  if (mode === 'swallows') {
    return (run) => {
      try {
        return side.rows.unit(run)
      } catch {
        return undefined
      }
    }
  }
  return (run) =>
    side.rows.unit(() => {
      const got = run()
      if (++side.calls % every === 0) throw new Error('the unit threw by itself')
      return got
    })
}
const UNITS = ['none', 'rows', 'rows', 'rows', 'rows', 'rows', 'swallows', 'swallows', 'throws']

const sequence = (seed, seen) => {
  const rng = seeded(seed)
  const setup = drawLimits(rng)
  const mode = rng.pick(UNITS)
  const every = 2 + rng.below(6)
  const sides = [reference, core].map((kernel) => ({
    kernel,
    config: kernel.create(setup),
    rows: store(),
    calls: 0,
    stashed: undefined,
  }))
  const flight = {
    work: [],
    acquiring: [],
    held: [],
    releasing: [],
    timers: [],
    untimed: [],
    follows: [],
    forwards: new Map(),
    under: new Set(),
    tops: new Set(),
    used: [],
    shapes: new Map(),
    defs: seed % 4 === 0 ? CALLERS : DEFS,
  }
  let now = 0
  let steps = 0

  for (let index = 0; index < LENGTH; index++) {
    now += rng.chance(0.1) ? -rng.below(4) : rng.below(3)
    // holds: host.time-never-goes-back
    // Now and then a time that is no time, which gives the step the time of the one before
    const at = rng.chance(0.03) ? rng.pick([Number.NaN, undefined, '5', Number.POSITIVE_INFINITY, -1 / 0]) : now
    const drawn = { ...drawInput(rng, flight, index), at }
    // An origin on an input of a kind that takes none is no field of it, and is left as it is
    if (drawn.kind !== 'event' && drawn.kind !== 'ask' && rng.chance(0.03)) drawn.origin = { deep: [rng.below(2)] }
    unsound = []
    const odd = rng.next()
    const top = rng.chance(0.5)
    // A value made to lie is used up by the first look at it, so each kernel is handed one of its own;
    // non-liar spoiled values (`reads` / `drawNonPlainFactory`) also build fresh copies per kernel so `unsound`
    // checks the exact objects passed to `ours.step` and `theirs.step`, not discarded pre-copy originals.
    let lies
    let fresh
    let input = drawn
    if (odd < 0.012) {
      const deep = rng.chance(0.5)
      const onOrigin = rng.chance(0.25)
      fresh = () => spoil(copy(drawn), top, reads(deep), onOrigin)
    } else if (odd < 0.016) {
      const onOrigin = rng.chance(0.25)
      drawnCounts.lieDesc += 1
      lies = () => spoil(copy(drawn), top, liar(), onOrigin)
    } else if (odd < 0.02) {
      const onOrigin = rng.chance(0.25)
      const makeLieProto = rng.chance(0.5) ? lieProto : lieProtoOnce
      drawnCounts.lieProto += 1
      lies = () => spoil(copy(drawn), top, makeLieProto(), onOrigin)
    } else if (odd < 0.024) {
      const onOrigin = rng.chance(0.25)
      drawnCounts.lieOwnKeys += 1
      lies = () => spoil(copy(drawn), top, lieOwnKeysOnce(), onOrigin)
    } else if (odd < 0.036) {
      const makeNonPlain = drawNonPlainFactory(rng)
      const onOrigin = rng.chance(0.25)
      drawnCounts.nonPlain += 1
      fresh = () => spoil(copy(drawn), top, makeNonPlain(), onOrigin)
    } else if (odd < 0.044) {
      input = unreadable(rng, drawn)
    } else if (odd < 0.06) {
      input = malformed(rng, drawn)
    }
    // holds: step.input-frozen
    // One copy for each kernel and one for a step taken again, all made before either kernel freezes its own
    const [forOurs, forTheirs, forAgain] = [0, 1, 2].map(() => lies?.() ?? fresh?.() ?? copy(input))
    // Format from `drawn` when `lies`/`fresh` is active so no Proxy trap or getter on `forOurs` is touched before `step`.
    const where = `seed ${seed}, input ${index}: ${show(lies === undefined && fresh === undefined ? input : drawn)}`
    const [ours, theirs] = [
      [sides[1], forOurs],
      [sides[0], forTheirs],
    ].map(([side, given]) => {
      rows = side.rows
      stashed = side.stashed
      made = []
      const before = side.config
      const [calls, kept] = [side.calls, side.stashed]
      try {
        const stepped = untouched(() => side.kernel.step(before, given, unitOf(side, mode, every)))
        side.config = stepped.config
        return { ...stepped, before, calls, kept, made }
      } catch (error) {
        return { threw: String(error) }
      } finally {
        side.stashed = stashed
        // What was not taken is left as it was, whichever kernel did not take it
        ok(!unsound.some(Object.isFrozen), `what was not taken was frozen: ${where}`)
      }
    })
    // A step throws for nothing it is handed
    ok(ours.threw === undefined, `the kernel threw out of a step (${ours.threw}): ${where}`)
    ok(theirs.threw === undefined, `the reference threw out of a step (${theirs.threw}): ${where}`)

    // holds: log.one-for-each-step
    // holds: log.cause
    // holds: log.since
    // holds: log.sent
    deepStrictEqual(ours.outputs, theirs.outputs, `the outputs differ: ${where}`)
    const states = [core.snapshot(ours.config), reference.snapshot(theirs.config)]
    deepStrictEqual(states[0], states[1], `the states differ: ${where}`)
    // What each handed out, and what each was handed, is as frozen as the other's
    const same = (one, other, what) => deepStrictEqual(frozenness(one), frozenness(other), `${what}: ${where}`)
    same(ours.outputs, theirs.outputs, 'what the outputs hold is not as frozen')
    same(states[0], states[1], 'the states are not as frozen')
    if (lies === undefined) same(forOurs, forTheirs, 'what each was handed is not left as frozen')
    same(ours.made, theirs.made, 'what handlers made is not as frozen')
    for (const ref of [...REFS, ...UNDER.map(([at]) => at)]) {
      const [one, other] = [core.read(ours.config, ref), reference.read(theirs.config, ref)]
      deepStrictEqual(one, other, `${ref} differs: ${where}`)
      if (one !== undefined)
        ok(flightShown(one) === flightShown(other), `${ref} shows its keys in another order: ${where}`)
      same(one, other, `${ref} is not as frozen`)
    }
    ok(core.idle(ours.config) === reference.idle(theirs.config), `whether anything is in flight differs: ${where}`)
    deepStrictEqual(sides[1].rows.all(), sides[0].rows.all(), `the rows differ: ${where}`)
    // An input that changes nothing gives back the configuration it was given, and no other does
    ok(
      (theirs.config === theirs.before) === (ours.config === ours.before),
      `one gave back the configuration it was given and the other did not: ${where}`,
    )

    // holds: publish.coherent
    // The configuration a step was given is as it was: the same input on it gives the same again
    if (rng.chance(0.12)) {
      const replay = { rows: store(), calls: ours.calls }
      rows = replay.rows
      stashed = ours.kept
      const again = core.step(ours.before, forAgain, unitOf(replay, mode, every))
      deepStrictEqual(again.outputs, ours.outputs, `a configuration was written to: ${where}`)
      deepStrictEqual(
        core.snapshot(again.config),
        core.snapshot(ours.config),
        `a configuration was written to: ${where}`,
      )
    }

    // holds: step.no-runtime-functions
    if (seed < FIRST + 25) assertNoRuntimeFunctions(where, sides[0].config, sides[1].config)

    note(flight, theirs.outputs)
    if (theirs.outputs.some((output) => output.kind === 'log')) steps++
    if (seen !== undefined) tally(seen, theirs.outputs, drawn.kind)
  }
  return steps
}

const functionsIn = (root) => {
  const fns = new Set()
  const seen = new Set()
  const walk = (value) => {
    if (typeof value === 'function') {
      fns.add(value)
      return
    }
    if (typeof value !== 'object' || value === null || seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (value instanceof Map) {
      for (const [k, v] of value) {
        walk(k)
        walk(v)
      }
      return
    }
    if (value instanceof Set) {
      for (const item of value) walk(item)
      return
    }
    for (const key of Reflect.ownKeys(value)) walk(value[key])
  }
  walk(root)
  return fns
}
let declaredFns
const assertNoRuntimeFunctions = (where, refConfig, coreConfig) => {
  if (declaredFns === undefined) {
    declaredFns = new Set()
    for (const def of [...DEFS, ...CALLERS]) for (const fn of functionsIn(def)) declaredFns.add(fn)
  }
  for (const [label, config] of [
    ['reference', refConfig],
    ['core', coreConfig],
  ]) {
    const extra = [...functionsIn(config)].filter((fn) => !declaredFns.has(fn))
    deepStrictEqual(extra.length, 0, `${label}: runtime-created function stored in configuration (${where})`)
  }
}

test(`the kernel and the reference agree over ${SEQUENCES} sequences drawn from a seed`, () => {
  ok(SEQUENCES >= 1)
  let steps = 0
  const seen = process.env.STATS === undefined ? undefined : new Map()
  for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) steps += sequence(seed, seen)
  if (seen !== undefined)
    console.log(
      [...seen]
        .sort()
        .map(([key, count]) => `${count}\t${key}`)
        .join('\n'),
    )
  // A sequence that takes no step compares nothing: most inputs here must be steps
  ok(steps > SEQUENCES * (LENGTH / 3), `only ${steps} steps were taken in ${SEQUENCES * LENGTH} inputs`)
  // Non-plain values and call-counting liars for every trap must actually be drawn across the sequences
  ok(drawnCounts.nonPlain > 0, `expected non-plain draws > 0, got ${drawnCounts.nonPlain}`)
  ok(drawnCounts.lieProto > 0, `expected getPrototypeOf liar draws > 0, got ${drawnCounts.lieProto}`)
  ok(drawnCounts.lieOwnKeys > 0, `expected ownKeys liar draws > 0, got ${drawnCounts.lieOwnKeys}`)
  ok(drawnCounts.lieDesc > 0, `expected getOwnPropertyDescriptor liar draws > 0, got ${drawnCounts.lieDesc}`)
})

// ---- Sequences written by hand, for what a seed rarely draws ----

/**
 * Steps both kernels through the same inputs, each with a copy of its own, and holds every output and every state to
 * be the same and as frozen. An input may be a function of the reference's outputs so far. Gives the reference's.
 */
const both = (name, inputs, setup) => {
  const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create(setup) }))
  const all = []
  for (const [index, given] of inputs.entries()) {
    const input = { at: index, ...(typeof given === 'function' ? given(all) : given) }
    const where = `${name}, input ${index}: ${show(input)}`
    const [theirs, ours] = sides.map((side) => {
      const stepped = untouched(() => side.kernel.step(side.config, copy(input)))
      side.config = stepped.config
      return stepped.outputs
    })
    deepStrictEqual(ours, theirs, `the outputs differ: ${where}`)
    deepStrictEqual(frozenness(ours), frozenness(theirs), `what the outputs hold is not as frozen: ${where}`)
    const states = [core.snapshot(sides[1].config), reference.snapshot(sides[0].config)]
    deepStrictEqual(states[0], states[1], `the states differ: ${where}`)
    deepStrictEqual(frozenness(states[0]), frozenness(states[1]), `the states are not as frozen: ${where}`)
    all.push(theirs)
  }
  return all
}
/** The work the last launch of these outputs launched. */
const launched = (outputs) => outputs.findLast((output) => output.kind === 'launch')?.work
const kinds = (outputs, kind) => outputs.filter((output) => output.kind === kind)

test('the kernel and the reference agree on sequences written for what a seed rarely draws', () => {
  const read = (input) => input
  const nothing = () => {}

  // What one step launched again, and then no longer asks for, is ended in the order it was launched. The state
  // it starts anew reports as it is set up, which is the one way a handler runs after a step has launched again.
  const reporter = define({
    data: { v: 0 },
    setup: (scope) => {
      if (scope.data.v > 0) scope.report({ type: 'OFF' })
    },
  })
  for (const keys of [
    ['a', 'b'],
    ['b', 'a'],
    ['b', 'c', 'a'],
  ]) {
    const again = (scope) => {
      for (const key of ['a', 'b', 'c']) scope.reload('rows', key)
    }
    const reader = define({
      data: { keys, v: 0, off: false },
      starts: { kid: { from: ['v'], args: (data) => ({ v: data.v }), state: reporter } },
      loads: {
        rows: {
          from: ['keys'],
          each: (data) => data.keys,
          args: (data, key) => (data.off ? undefined : { key }),
          work: read,
          done: nothing,
        },
      },
      on: {
        AGAIN: (_event, scope) => (again(scope), { data: { v: 1 } }),
        OFF: (_event, scope) => (again(scope), { data: { off: true } }),
      },
    })
    const [, outputs] = both(`reloads of ${keys}`, [
      { kind: 'start', ref: 'p', state: reader },
      { kind: 'event', to: 'p', event: { type: 'AGAIN' } },
    ])
    // Each read is dropped, launched again in the order its keys are asked for, and dropped again
    const launched = kinds(outputs, 'launch')
    deepStrictEqual(
      launched.map((output) => output.input.key),
      keys,
    )
    deepStrictEqual(
      kinds(outputs, 'abort')
        .slice(keys.length)
        .map((output) => output.id),
      launched.map((output) => output.work),
    )
  }

  // A reload of one key leaves what the same step no longer asks for under another key to be ended
  const narrowed = define({
    data: { keys: ['a', 'b'] },
    loads: {
      rows: { from: ['keys'], each: (data) => data.keys, args: (_data, key) => key, work: read, done: nothing },
    },
    on: { DROP: (_event, scope) => (scope.reload('rows', 'a'), { data: { keys: ['a'] } }) },
  })
  const [, dropped] = both('a reload of one key and a key dropped', [
    { kind: 'start', ref: 'p', state: narrowed },
    { kind: 'event', to: 'p', event: { type: 'DROP' } },
  ])
  ok(kinds(dropped, 'abort').length === 2 && kinds(dropped, 'launch').length === 1)

  // A list and a table that holds what the list does under the same keys are not the same args
  const shaped = define({
    data: { shape: [1] },
    loads: { rows: { from: ['shape'], args: (data) => data.shape, work: read, done: nothing } },
    on: { TABLE: () => ({ data: { shape: { 0: 1, length: 1 } } }) },
  })
  const [, reshaped] = both('args that are a list, then a table', [
    { kind: 'start', ref: 'p', state: shaped },
    { kind: 'event', to: 'p', event: { type: 'TABLE' } },
  ])
  ok(kinds(reshaped, 'abort').length === 1 && kinds(reshaped, 'launch').length === 1)

  // A read that cannot be asked again is one defect however many reloads name it, and goes on as it was
  const failing = define({
    data: { keys: ['a', 'b'], bad: false },
    loads: {
      rows: {
        from: ['keys'],
        each: (data) => data.keys,
        args: (data, key) => {
          if (data.bad) throw new Error('the args were asked to throw')
          return key
        },
        work: read,
        done: nothing,
      },
    },
    on: {
      BAD: () => ({ data: { bad: true } }),
      ALL: (_event, scope) => (scope.reload('rows'), scope.reload('rows', 'a')),
      ONE: (_event, scope) => (scope.reload('rows', 'a'), scope.reload('rows', 'b'), scope.reload('rows', 'a')),
    },
  })
  const [, , all, one] = both('reloads of a read whose args throw', [
    { kind: 'start', ref: 'p', state: failing },
    { kind: 'event', to: 'p', event: { type: 'BAD' } },
    { kind: 'event', to: 'p', event: { type: 'ALL' } },
    { kind: 'event', to: 'p', event: { type: 'ONE' } },
  ])
  ok(kinds(all, 'defect').length === 1 && kinds(all, 'abort').length === 0)
  ok(kinds(one, 'defect').length === 2 && kinds(one, 'abort').length === 0)

  // A move a prepare makes out of the state that answers is refused, and the stop of what that state started is
  // taken back with it, its line in the log too
  const child = { data: { id: given } }
  const moving = define({
    initial: 'open',
    states: {
      open: {
        starts: { kid: { args: () => ({ id: 'k' }), state: child } },
        answers: { SAVE: { prepare: () => prepared(1, { at: 'shut' }), work: read, done: () => 1 } },
      },
      shut: {},
    },
  })
  const [, taken] = both('a move taken back with what it stopped', [
    { kind: 'start', ref: 's', state: moving },
    { kind: 'ask', to: 's', name: 'SAVE', from: 'me' },
  ])
  ok(kinds(taken, 'answer').length === 1 && kinds(taken, 'stopped').length === 0)

  // An answer's done is the one its own state declares, though a state above answers by that name
  const nested = define({
    answers: { SLOW: { work: read, done: () => 'outer' } },
    initial: 'in',
    states: { in: { answers: { SLOW: { work: read, done: () => 'inner' } } } },
  })
  const [, , answered] = both("an answer's own done", [
    { kind: 'start', ref: 's', state: nested },
    { kind: 'ask', to: 's', name: 'SLOW', from: 'me' },
    (all) => ({ kind: 'settled', work: launched(all[1]), outcome: { ok: true, value: 1 } }),
  ])
  deepStrictEqual(kinds(answered, 'answer')[0]?.outcome, { ok: true, value: 'inner' })

  // A reload a halted step did not get to is done by the next step, and only by a step
  const loading = define({
    loads: { r: { work: read, done: nothing } },
    on: {
      R: (_event, { reload, raise }) => {
        reload('r')
        for (let times = 0; times < 3; times++) raise({ type: 'X' })
      },
      X: nothing,
      NOTHING: nothing,
    },
  })
  const [, , halted, none, next, after] = both(
    'a reload kept across a halted step',
    [
      { kind: 'start', ref: 's', state: loading },
      (all) => ({ kind: 'settled', work: launched(all[0]), outcome: { ok: true, value: 1 } }),
      { kind: 'event', to: 's', event: { type: 'R' } },
      { kind: 'expired', timer: 999 },
      { kind: 'event', to: 's', event: { type: 'NOTHING' } },
      { kind: 'event', to: 's', event: { type: 'NOTHING' } },
    ],
    { limits: { budget: 3 } },
  )
  deepStrictEqual(
    [halted, none, next, after].map((outputs) => kinds(outputs, 'launch').length),
    [0, 0, 1, 0],
  )

  // Past the limit on steps, a stop is taken and begins nothing that a halted step left to start
  const owing = define({
    data: { keys: ['a', 'b'] },
    starts: { kid: { from: ['keys'], each: (data) => data.keys, args: (_data, id) => ({ id }), state: child } },
  })
  const [, , stopped] = both(
    'a stop past the limit',
    [
      { kind: 'start', ref: 'z', state: define({}) },
      { kind: 'start', ref: 's', state: owing },
      { kind: 'stop', ref: 'z' },
    ],
    { limits: { budget: 2, steps: 2 } },
  )
  ok(kinds(stopped, 'stopped').length === 1 && kinds(stopped, 'log')[0]?.step.handled.length === 1)

  // Past the limit on steps, work that answers an ask still settles, and its asker is told the answer is unavailable
  const saving = define({ answers: { SAVE: { work: read, done: () => 'saved' } } })
  const [, , late] = both(
    'an answer settled past the limit',
    [
      { kind: 'start', ref: 's', state: saving },
      { kind: 'ask', to: 's', name: 'SAVE', from: 'asker' },
      (all) => ({ kind: 'settled', work: launched(all[1]), outcome: { ok: true, value: 1 } }),
    ],
    { limits: { steps: 2 } },
  )
  deepStrictEqual(kinds(late, 'answer')[0]?.outcome.failure?.kind, 'unavailable')

  // A delivery that sets the field its declaration is asked from, and leaves the state that declares it, is no
  // circle: nothing is asked again
  const paging = define({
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
  const [, left] = both('a delivery that leaves its state', [
    { kind: 'start', ref: 'm', state: paging },
    (all) => ({ kind: 'view', follow: kinds(all[0], 'follow')[0]?.follow, rows: [] }),
  ])
  deepStrictEqual(
    kinds(left, 'log')[0]?.step.handled.map((handled) => handled.outcome),
    ['ok'],
  )
})

// holds: host.limits-are-counts
test('a limit that is no count is refused by both, in the same words', () => {
  const said = (kernel, limits) => {
    try {
      kernel.create({ limits })
      return 'made'
    } catch (error) {
      return `${error.constructor.name}: ${error.message}`
    }
  }
  const odd = [0, 1, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '3', null, undefined, 2 ** 53]
  let refused = 0
  for (const name of ['budget', 'keep', 'steps', 'asks']) {
    for (const limit of odd) {
      const ours = said(core, { [name]: limit })
      ok(ours === said(reference, { [name]: limit }), `${name}: ${String(limit)} is ${ours} to the kernel`)
      if (ours !== 'made') refused++
    }
  }
  // Some of these are counts and some are not: a list that refused none, or all, would compare nothing
  ok(refused > 8 && refused < 4 * odd.length - 8, `${refused} were refused`)
})

// holds: answer.done-optional
test('a two-phase answer with no done behaves identically on reference and core', () => {
  const noDone = define({
    initial: 'live',
    on: { LEAVE: () => ({ at: 'gone' }) },
    states: {
      live: {
        answers: {
          GET: { work },
          PREPPED: { prepare: (args) => ({ wrapped: args }), work },
        },
      },
      gone: {},
    },
  })
  const bad = define({ answers: { BAD: { work, done: 123 } } })
  const [, , okStep, , failStep, , leftStep, badStart] = both('two-phase answer with optional done', [
    { kind: 'start', ref: 's', state: noDone },
    { kind: 'ask', to: 's', name: 'GET', args: { x: 1 }, from: 'a1' },
    (all) => ({ kind: 'settled', work: launched(all[1]), outcome: { ok: true, value: 99 } }),
    { kind: 'ask', to: 's', name: 'PREPPED', args: { y: 2 }, from: 'a2' },
    (all) => ({ kind: 'settled', work: launched(all[3]), outcome: { ok: false, failure: { message: 'nope' } } }),
    { kind: 'ask', to: 's', name: 'GET', args: {}, from: 'a3' },
    { kind: 'event', to: 's', event: { type: 'LEAVE' } },
    { kind: 'start', ref: 'bad', state: bad },
  ])
  deepStrictEqual(kinds(okStep, 'answer')[0]?.outcome, { ok: true, value: 99 })
  deepStrictEqual(kinds(failStep, 'answer')[0]?.outcome.failure?.kind, 'failed')
  deepStrictEqual(kinds(leftStep, 'answer')[0]?.outcome.failure?.kind, 'abandoned')
  ok(kinds(badStart, 'defect').length > 0)
})

// holds: data.plain-values
test('reference and core refuse every non-plain kind and cycle identically with the same path, and keep shared plain values and null-prototype objects', () => {
  let bad = null
  const plain = define({
    data: { v: null },
    on: {
      SET: (event) => ({ data: { v: event.v } }),
      CHANGE: () => ({ data: { v: { deep: [0, bad] } } }),
    },
    answers: {
      ECHO: (args) => args,
      MAKE: () => ({ out: bad }),
    },
  })
  const shared = { x: 1 }
  const bare = Object.assign(Object.create(null), { k: 2 })
  const badValues = [
    ...OPAQUE,
    new WeakMap(),
    new WeakSet(),
    /re/,
    new ArrayBuffer(4),
    new Error('err'),
    Promise.resolve(1),
    makeCycle(),
  ]
  const inputs = [
    { kind: 'start', ref: 's', state: plain },
    { kind: 'event', to: 's', event: { type: 'SET', v: { a: shared, b: shared } } },
    { kind: 'event', to: 's', event: { type: 'SET', v: bare } },
  ]
  for (const [i, value] of badValues.entries()) {
    inputs.push({ kind: 'event', to: 's', event: { type: 'SET', v: { nested: [value] } } })
    inputs.push({ kind: 'ask', to: 's', name: 'ECHO', from: `a-${i}`, args: { nested: value } })
    inputs.push(() => {
      bad = value
      return { kind: 'event', to: 's', event: { type: 'CHANGE' } }
    })
    inputs.push(() => {
      bad = value
      return { kind: 'ask', to: 's', name: 'MAKE', from: `m-${i}`, args: {} }
    })
  }
  const results = both('plain values and cycles', inputs)
  for (let idx = 3; idx < results.length; idx++) {
    ok(kinds(results[idx], 'defect').length === 1, `input ${idx} produced one defect on both kernels`)
  }

  // holds: data.checked-once
  // Lying Proxies across all 3 traps (getPrototypeOf, ownKeys, getOwnPropertyDescriptor) get identical verdicts in reference and core at every entry point
  for (const [label, makeProxy] of [
    ['always-lies prototype Proxy', lieProto],
    ['lies-once prototype Proxy', lieProtoOnce],
    ['lies-once ownKeys Proxy', lieOwnKeysOnce],
    ['lies-once getOwnPropertyDescriptor Proxy', liar],
  ]) {
    let makeForHandler = makeProxy
    const proxyDef = define({
      data: { n: 0, kept: null },
      on: {
        SET: (event) => ({ data: { kept: event.value, n: 1 } }),
        CHANGE: () => ({ data: { kept: makeForHandler(), n: 2 } }),
        RAISE: (_event, { raise }) => {
          raise({ type: 'SIDE', bad: makeForHandler() })
          return { data: { n: 3 } }
        },
        SIDE: () => ({ data: { n: 4 } }),
      },
      answers: {
        ECHO: (args) => args,
        ANS: () => ({ bad: makeForHandler() }),
        WORK: { work: () => 1, done: () => 1 },
      },
      run: {
        work: () => 1,
        progress: (u) => ({ data: { kept: u } }),
        done: (outcome) => ({ data: { kept: outcome.ok ? outcome.value : outcome.failure } }),
      },
    })
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput) => {
      at += 1
      const [theirs, ours] = sides.map((side) => {
        const stepped = untouched(() => side.kernel.step(side.config, { at, ...makeInput() }))
        side.config = stepped.config
        return stepped
      })
      deepStrictEqual(ours.outputs, theirs.outputs, `${label} / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `${label} / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    const started = stepBoth('start', () => ({ kind: 'start', ref: 's', state: proxyDef }))
    const runWork = launched(started)
    const cases = [
      ['event', () => ({ kind: 'event', to: 's', event: { type: 'SET', value: makeProxy() } })],
      ['change', () => ({ kind: 'event', to: 's', event: { type: 'CHANGE' } })],
      ['given', () => ({ kind: 'start', ref: 'g', state: proxyDef, given: { kept: makeProxy() } })],
      ['ask args', () => ({ kind: 'ask', to: 's', name: 'ECHO', from: 'a1', args: { v: makeProxy() } })],
      ['answer', () => ({ kind: 'ask', to: 's', name: 'ANS', from: 'a2', args: {} })],
      ['origin', () => ({ kind: 'event', to: 's', event: { type: 'SIDE' }, origin: { v: makeProxy() } })],
      ['progress', () => ({ kind: 'progress', work: runWork, updates: [makeProxy()] })],
      ['raise', () => ({ kind: 'event', to: 's', event: { type: 'RAISE' } })],
    ]
    const refusedMsg = /is not plain data|reads .* through a getter/
    for (const [tag, makeInput] of cases) {
      const out = stepBoth(tag, makeInput)
      ok(
        kinds(out, 'defect').length === 1 && refusedMsg.test(kinds(out, 'defect')[0].message),
        `${label} / ${tag}: refused with plain-data/getter defect`,
      )
    }
    const w1 = launched(stepBoth('launch w1', () => ({ kind: 'ask', to: 's', name: 'WORK', from: 'w1', args: {} })))
    const w1Out = stepBoth('work result', () => ({
      kind: 'settled',
      work: w1,
      outcome: { ok: true, value: makeProxy() },
    }))
    ok(
      kinds(w1Out, 'defect').length === 1 && refusedMsg.test(kinds(w1Out, 'defect')[0].message),
      `${label} / work result: refused with plain-data/getter defect`,
    )
    const w2 = launched(stepBoth('launch w2', () => ({ kind: 'ask', to: 's', name: 'WORK', from: 'w2', args: {} })))
    const w2Out = stepBoth('work error', () => ({
      kind: 'settled',
      work: w2,
      outcome: { ok: false, failure: { kind: 'failed', message: 'err', error: makeProxy() } },
    }))
    ok(
      kinds(w2Out, 'defect').length === 1 && refusedMsg.test(kinds(w2Out, 'defect')[0].message),
      `${label} / work error: refused with plain-data/getter defect`,
    )
    deepStrictEqual(core.read(sides[1].config, 's')?.data.n, 0, `${label}: state data was never mutated`)
  }
})

// holds: step.named-run
test('named-run event, ask, postponement, invalid runs, and kernel.run match across reference and core', () => {
  const childDef = define({
    data: { n: 0, tag: '' },
    initial: 'a',
    states: {
      a: {
        postpones: ['KEEP'],
        on: { MOVE: () => ({ at: 'b' }) },
      },
      b: {
        on: { KEEP: (_event, { data }) => ({ data: { n: data.n + 10 } }) },
      },
    },
    on: { INC: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
    answers: { GET: (_args, { data }) => data.n },
  })
  const parentDef = define({
    data: { tag: 'one' },
    starts: {
      kid: {
        from: ['tag'],
        args: (data) => ({ tag: data.tag }),
        state: childDef,
      },
    },
    on: { RETAG: (event) => ({ data: { tag: event.tag } }) },
  })

  const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
  let at = 0
  const stepBoth = (label, input) => {
    at += 1
    const [theirs, ours] = sides.map((side) => {
      const stepped = untouched(() => side.kernel.step(side.config, { at, ...input }))
      side.config = stepped.config
      return stepped
    })
    deepStrictEqual(ours.outputs, theirs.outputs, `${label}: outputs differ`)
    deepStrictEqual(core.snapshot(ours.config), reference.snapshot(theirs.config), `${label}: snapshots differ`)
    for (const ref of ['s', 'p', 'p/kid', 'missing']) {
      deepStrictEqual(
        core.run(ours.config, ref),
        reference.run(theirs.config, ref),
        `${label}: kernel.run(${ref}) differs`,
      )
    }
    return ours.outputs
  }

  deepStrictEqual(core.run(sides[1].config, 's'), undefined)
  deepStrictEqual(reference.run(sides[0].config, 's'), undefined)

  stepBoth('start s', { kind: 'start', ref: 's', state: childDef })
  const run1 = core.run(sides[1].config, 's')
  ok(typeof run1 === 'number' && run1 > 0)

  // Postpone with run1, move within run1 -> handled; matching event & ask taken
  stepBoth('postpone KEEP run1', { kind: 'event', to: 's', event: { type: 'KEEP' }, run: run1 })
  stepBoth('move s', { kind: 'event', to: 's', event: { type: 'MOVE' }, run: run1 })
  deepStrictEqual(core.read(sides[1].config, 's')?.data.n, 10)
  stepBoth('inc run1 after move', { kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
  stepBoth('ask run1 after move', { kind: 'ask', to: 's', name: 'GET', args: {}, from: 'q1', run: run1 })
  deepStrictEqual(core.read(sides[1].config, 's')?.data.n, 11)

  // Stop s: naming run1 emits ended-run trace / unavailable, never "nothing runs there"
  stepBoth('stop s', { kind: 'stop', ref: 's' })
  deepStrictEqual(core.run(sides[1].config, 's'), undefined)
  stepBoth('event run1 while stopped', { kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
  stepBoth('ask run1 while stopped', { kind: 'ask', to: 's', name: 'GET', args: {}, from: 'q2', run: run1 })

  // Restart s: run2 differs; run1 ignored; by-place hits run2; invalid runs ignored with no defect
  stepBoth('restart s', { kind: 'start', ref: 's', state: childDef })
  const run2 = core.run(sides[1].config, 's')
  ok(typeof run2 === 'number' && run2 !== run1)
  stepBoth('stale run1 event', { kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
  stepBoth('stale run1 ask', { kind: 'ask', to: 's', name: 'GET', args: {}, from: 'q3', run: run1 })
  stepBoth('by-place event', { kind: 'event', to: 's', event: { type: 'INC' } })
  stepBoth('by-place ask', { kind: 'ask', to: 's', name: 'GET', args: {}, from: 'q4' })

  const hostile = {
    [Symbol.toPrimitive]() {
      throw new Error('must not coerce')
    },
  }
  const badRuns = [Number.NaN, -1, '1', null, {}, Symbol('r'), hostile]
  for (let i = 0; i < badRuns.length; i++) {
    stepBoth(`bad run event #${i}`, { kind: 'event', to: 's', event: { type: 'INC' }, run: badRuns[i] })
    stepBoth(`bad run ask #${i}`, { kind: 'ask', to: 's', name: 'GET', args: {}, from: `qb-${i}`, run: badRuns[i] })
  }
  deepStrictEqual(core.read(sides[1].config, 's')?.data.n, 1)

  // Child restart with new args gets a new run
  stepBoth('start parent', { kind: 'start', ref: 'p', state: parentDef })
  const kid1 = core.run(sides[1].config, 'p/kid')
  ok(typeof kid1 === 'number' && kid1 > 0)
  stepBoth('retag parent', { kind: 'event', to: 'p', event: { type: 'RETAG', tag: 'two' } })
  const kid2 = core.run(sides[1].config, 'p/kid')
  ok(typeof kid2 === 'number' && kid2 !== kid1)
  stepBoth('stale kid1 event', { kind: 'event', to: 'p/kid', event: { type: 'INC' }, run: kid1 })
  stepBoth('fresh kid2 event', { kind: 'event', to: 'p/kid', event: { type: 'INC' }, run: kid2 })
  deepStrictEqual(core.read(sides[1].config, 'p/kid')?.data.n, 1)
})

// holds: data.plain-values
test('C-1: definition with Proxy data throwing on Nth ownKeys (N=1..12) agrees across reference and core', () => {
  for (let N = 1; N <= 12; N++) {
    const makeDef = () => {
      let calls = 0
      const data = new Proxy(
        { n: 0 },
        {
          ownKeys(t) {
            calls += 1
            if (calls >= N) throw new Error('TRAP')
            return Reflect.ownKeys(t)
          },
        },
      )
      return define({
        data,
        on: { PING: (_e, { data: d }) => ({ data: { n: d.n + 1 } }) },
      })
    }
    const defs = []
    const errs = []
    for (let i = 0; i < 2; i++) {
      try {
        defs.push(makeDef())
        errs.push(undefined)
      } catch (err) {
        defs.push(undefined)
        errs.push(err)
      }
    }
    deepStrictEqual(
      errs.map((e) => (e === undefined ? undefined : [e.constructor.name, e.message])),
      [
        errs[0] === undefined ? undefined : ['TypeError', errs[0].message],
        errs[0] === undefined ? undefined : ['TypeError', errs[0].message],
      ],
      `C-1 N=${N}: both define calls match and throw TypeError if refused`,
    )
    if (errs[0] !== undefined) continue

    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    const startRes = sides.map((side, idx) => {
      const s = untouched(() => side.kernel.step(side.config, { at: 1, kind: 'start', ref: 's', state: defs[idx] }))
      side.config = s.config
      return s
    })
    deepStrictEqual(startRes[1].outputs, startRes[0].outputs, `C-1 N=${N}: start outputs match`)
    deepStrictEqual(
      core.snapshot(sides[1].config),
      reference.snapshot(sides[0].config),
      `C-1 N=${N}: start snapshots match`,
    )

    const pingRes = sides.map((side) => {
      const s = untouched(() =>
        side.kernel.step(side.config, { at: 2, kind: 'event', to: 's', event: { type: 'PING' } }),
      )
      side.config = s.config
      return s
    })
    deepStrictEqual(pingRes[1].outputs, pingRes[0].outputs, `C-1 N=${N}: PING outputs match`)
    deepStrictEqual(
      core.snapshot(sides[1].config),
      reference.snapshot(sides[0].config),
      `C-1 N=${N}: PING snapshots match`,
    )
  }
})

// holds: data.plain-values
test('C-2: loads, follows, and starts do not re-compare args on steps where no from field changed', () => {
  for (const kind of ['loads', 'follows', 'starts']) {
    const childDef = define({ data: { a: 0 } })
    const sharedWork = () => 1
    const sharedDone = () => {}
    const sharedUpdated = () => {}
    const makePair = () => {
      const armed = new Set()
      const created = []
      const makeArgs = () => {
        let id
        const p = new Proxy(
          { a: 1 },
          {
            get(t, k, r) {
              if (armed.has(id) && k === 'a') throw new Error('TRAP')
              return Reflect.get(t, k, r)
            },
          },
        )
        id = created.length
        created.push(id)
        return p
      }
      const def = define({
        data: { k: 0, ping: 0 },
        on: {
          K: (_e, { data }) => ({ data: { k: data.k + 1 } }),
          PING: (_e, { data }) => ({ data: { ping: data.ping + 1 } }),
        },
        ...(kind === 'loads'
          ? { loads: { l: { from: ['k'], args: () => makeArgs(), work: sharedWork, done: sharedDone } } }
          : kind === 'follows'
            ? {
                follows: {
                  f: { from: ['k'], feature: 'feat', view: 'v', args: () => makeArgs(), updated: sharedUpdated },
                },
              }
            : { starts: { c: { from: ['k'], args: () => makeArgs(), state: childDef } } }),
      })
      return {
        def,
        arm: () => {
          for (const id of created) armed.add(id)
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 ${kind} / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 ${kind} / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    // K changes `from: ['k']`, returning a new Proxy with equal `{ a: 1 }` so live.held stays P1 while wanted holds P2
    stepBoth('K (equal new Proxy)', () => ({ kind: 'event', to: 's', event: { type: 'K' } }))
    for (const p of pairs) p.arm()
    // PING does NOT change `from: ['k']`: neither kernel may re-compare P2 vs P1
    const pingOut = stepBoth('PING (no from changed)', () => ({ kind: 'event', to: 's', event: { type: 'PING' } }))
    deepStrictEqual(kinds(pingOut, 'defect'), [], `C-2 ${kind}: PING with unchanged from emits zero defects`)
    // K again DOES change `from: ['k']`: both kernels re-compare and emit the exact same defect
    const k2Out = stepBoth('K2 (from changed)', () => ({ kind: 'event', to: 's', event: { type: 'K' } }))
    deepStrictEqual(kinds(k2Out, 'defect').length, 1, `C-2 ${kind}: K2 emits comparing-threw defect on both kernels`)
    ok(kinds(k2Out, 'defect')[0].message.includes('TRAP'), `C-2 ${kind}: K2 defect includes TRAP`)
  }

  // R1 Finding 2a: reload whose evaluate throws still marks dirty identically on both kernels
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      const armed = new Set()
      const created = []
      let throwArgs = false
      const makeArgs = () => {
        if (throwArgs) throw new Error('BOOM')
        let id
        const p = new Proxy(
          { a: 1 },
          {
            get(t, k, r) {
              if (armed.has(id) && k === 'a') throw new Error('TRAP')
              return Reflect.get(t, k, r)
            },
          },
        )
        id = created.length
        created.push(id)
        return p
      }
      const def = define({
        data: { k: 0 },
        on: {
          K: (_e, { data }) => ({ data: { k: data.k + 1 } }),
          REL: (_e, { reload }) => void reload('l'),
        },
        loads: { l: { from: ['k'], args: () => makeArgs(), work: sharedWork, done: sharedDone } },
      })
      return {
        def,
        armAndBoom: () => {
          for (const id of created) armed.add(id)
          throwArgs = true
        },
        disarm: () => void armed.clear(),
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput, disarmAfter = false) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      if (disarmAfter) for (const p of pairs) p.disarm()
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 reload-throw / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 reload-throw / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('K', () => ({ kind: 'event', to: 's', event: { type: 'K' } }))
    for (const p of pairs) p.armAndBoom()
    const relOut = stepBoth('REL (evaluate throws)', () => ({ kind: 'event', to: 's', event: { type: 'REL' } }), true)
    deepStrictEqual(
      kinds(relOut, 'defect').length,
      2,
      'C-2 reload-throw: both kernels emit unasked + comparing defects',
    )
  }

  // R1 Finding 2b: reload in `again` that leaves an unbegun key with `!endedAny` carries deferredDirty to next step on both kernels
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      let eachCalls = 0
      const armed = new Set()
      const created = []
      const makeArgs = (key) => {
        let id
        const p = new Proxy(
          { a: key },
          {
            get(t, k, r) {
              if (armed.has(id) && k === 'a') throw new Error(`TRAP_${key}`)
              return Reflect.get(t, k, r)
            },
          },
        )
        id = created.length
        created.push(id)
        return p
      }
      const def = define({
        data: { k: 0, ping: 0 },
        initial: 'x',
        on: { PING: (_e, { data }) => ({ data: { ping: data.ping + 1 } }) },
        states: {
          x: {
            on: {
              GO: (_e, { raise }) => {
                raise({ type: 'ENTER_AND_REL' })
                return { at: 'y' }
              },
            },
          },
          y: {
            internal: {
              ENTER_AND_REL: (_e, { reload }) => void reload('l'),
            },
            loads: {
              l: {
                from: ['k'],
                each: () => (++eachCalls === 1 ? ['a'] : ['a', 'b']),
                args: (_d, key) => makeArgs(key),
                work: sharedWork,
                done: sharedDone,
              },
            },
          },
        },
      })
      return {
        def,
        arm: () => {
          for (const id of created) armed.add(id)
        },
        disarm: () => {
          armed.clear()
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput, disarmAfter = false) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      if (disarmAfter) for (const p of pairs) p.disarm()
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 deferredDirty / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 deferredDirty / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('GO', () => ({ kind: 'event', to: 's', event: { type: 'GO' } }))
    for (const p of pairs) p.arm()
    const pingOut = stepBoth(
      'PING (carries deferredDirty)',
      () => ({
        kind: 'event',
        to: 's',
        event: { type: 'PING' },
      }),
      true,
    )
    deepStrictEqual(
      kinds(pingOut, 'defect').length,
      1,
      'C-2 deferredDirty: both kernels re-compare on next step after unbegun reload',
    )
    ok(kinds(pingOut, 'defect')[0].message.includes('TRAP_a'), 'C-2 deferredDirty: defect names TRAP_a')
  }

  // E-7: pure-data reload during reconcile that ends nothing live and leaves an unbegun wanted key
  for (const [label, loads] of [
    [
      'keyed each',
      {
        rows: {
          from: ['a'],
          each: ({ b }) => (b === 0 ? [] : ['k1']),
          args: ({ a, b }, key) => ({ a, b, key }),
          work: () => 1,
          done: () => {},
        },
      },
    ],
    [
      'single load',
      {
        rows: {
          from: ['a'],
          args: ({ a, b }) => (b === 0 ? null : { a, b }),
          work: () => 1,
          done: () => {},
        },
      },
    ],
  ]) {
    const def = define({
      data: { a: 0, b: 0 },
      on: {
        REVEAL: (_e, { reload }) => {
          reload('rows')
          return { data: { b: 1 } }
        },
        PING: () => {},
      },
      loads,
    })
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, input) => {
      at += 1
      const [theirs, ours] = sides.map((side) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...input }))
        side.config = s.config
        return s
      })
      deepStrictEqual(ours.outputs, theirs.outputs, `E-7 deferredDirty (${label}) / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `E-7 deferredDirty (${label}) / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    const startOut = stepBoth('start', { kind: 'start', ref: 's', state: def })
    deepStrictEqual(kinds(startOut, 'launch').length, 0, `E-7 (${label}): nothing launched when b === 0`)
    const revealOut = stepBoth('REVEAL', { kind: 'event', to: 's', event: { type: 'REVEAL' } })
    deepStrictEqual(
      kinds(revealOut, 'launch').length,
      0,
      `E-7 (${label}): reload in again ends nothing live, deferring launch to next step`,
    )
    const pingOut = stepBoth('PING', { kind: 'event', to: 's', event: { type: 'PING' } })
    deepStrictEqual(
      kinds(pingOut, 'launch').length,
      1,
      `E-7 (${label}): next step launches the unbegun key preserved by deferredDirty`,
    )
  }

  // R2 Finding 2a (kills askAgain setting dirty = true instead of [key]):
  // per-key reload('l', 'a') re-compares only 'a' and leaves sibling key 'b' uncompared on both kernels
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      let armedB = false
      const def = define({
        data: { k: 0 },
        on: {
          K: () => ({ data: { k: 1 } }),
          REL_A: (_e, { reload }) => void reload('l', 'a'),
        },
        loads: {
          l: {
            from: ['k'],
            each: () => ['a', 'b'],
            args: (_d, key) =>
              key === 'b'
                ? new Proxy(
                    { v: 0 },
                    {
                      get(t, k, r) {
                        if (armedB && k === 'v') throw new Error('TRAP_b')
                        return Reflect.get(t, k, r)
                      },
                    },
                  )
                : { v: 0 },
            work: sharedWork,
            done: sharedDone,
          },
        },
      })
      return {
        def,
        armB: () => {
          armedB = true
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 per-key reload / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 per-key reload / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('K', () => ({ kind: 'event', to: 's', event: { type: 'K' } }))
    for (const p of pairs) p.armB()
    const relOut = stepBoth('REL_A', () => ({ kind: 'event', to: 's', event: { type: 'REL_A' } }))
    deepStrictEqual(kinds(relOut, 'defect').length, 0, 'C-2 per-key reload: sibling key b is not re-compared')
  }

  // R2 Finding 2b (kills dropping dirtyDecls in place):
  // moving a -> b while writing a kept ancestor's `from` field to the same value re-compares that decl on both kernels
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      const armed = new Set()
      const created = []
      const makeArgs = () => {
        let id
        const p = new Proxy(
          { v: 0 },
          {
            get(t, k, r) {
              if (armed.has(id) && k === 'v') throw new Error('TRAP_PLACE')
              return Reflect.get(t, k, r)
            },
          },
        )
        id = created.length
        created.push(id)
        return p
      }
      const def = define({
        data: { k: 0 },
        initial: 'a',
        loads: {
          l: {
            from: ['k'],
            args: () => makeArgs(),
            work: sharedWork,
            done: sharedDone,
          },
        },
        states: {
          a: {
            on: {
              K: () => ({ data: { k: 1 } }),
              MOVE: (_e, { data }) => ({ at: 'b', data: { k: data.k } }),
            },
          },
          b: {},
        },
      })
      return {
        def,
        arm: () => {
          for (const id of created) armed.add(id)
        },
        disarm: () => {
          armed.clear()
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput, disarmAfter = false) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      if (disarmAfter) for (const p of pairs) p.disarm()
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 place dirtyDecls / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 place dirtyDecls / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('K', () => ({ kind: 'event', to: 's', event: { type: 'K' } }))
    for (const p of pairs) p.arm()
    const moveOut = stepBoth(
      'MOVE (same-value write on ancestor from field)',
      () => ({
        kind: 'event',
        to: 's',
        event: { type: 'MOVE' },
      }),
      true,
    )
    deepStrictEqual(
      kinds(moveOut, 'defect').length,
      1,
      'C-2 place dirtyDecls: both kernels re-compare ancestor decl after place writes its from field',
    )
    ok(kinds(moveOut, 'defect')[0].message.includes('TRAP_PLACE'), 'C-2 place dirtyDecls: defect names TRAP_PLACE')
  }

  // R4 Finding 1a (kills dropping dirtyDecls in make):
  // writing a `from` field to its own current value in-place still marks that decl dirty on both kernels
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      const armed = new Set()
      const created = []
      const makeArgs = () => {
        let id
        const p = new Proxy(
          { v: 0 },
          {
            get(t, k, r) {
              if (armed.has(id) && k === 'v') throw new Error('TRAP_MAKE')
              return Reflect.get(t, k, r)
            },
          },
        )
        id = created.length
        created.push(id)
        return p
      }
      const def = define({
        data: { k: 0 },
        on: {
          K: () => ({ data: { k: 1 } }),
          SAME: (_e, { data }) => ({ data: { k: data.k } }),
        },
        loads: {
          l: {
            from: ['k'],
            args: () => makeArgs(),
            work: sharedWork,
            done: sharedDone,
          },
        },
      })
      return {
        def,
        arm: () => {
          for (const id of created) armed.add(id)
        },
        disarm: () => {
          armed.clear()
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput, disarmAfter = false) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      if (disarmAfter) for (const p of pairs) p.disarm()
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 make dirtyDecls / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 make dirtyDecls / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('K', () => ({ kind: 'event', to: 's', event: { type: 'K' } }))
    for (const p of pairs) p.arm()
    const sameOut = stepBoth(
      'SAME (in-place same-value write on from field)',
      () => ({
        kind: 'event',
        to: 's',
        event: { type: 'SAME' },
      }),
      true,
    )
    deepStrictEqual(
      kinds(sameOut, 'defect').length,
      1,
      'C-2 make dirtyDecls: both kernels re-compare decl after in-place write on its from field',
    )
    ok(kinds(sameOut, 'defect')[0].message.includes('TRAP_MAKE'), 'C-2 make dirtyDecls: defect names TRAP_MAKE')
  }

  // R4 Finding 1b (kills dropping `if (phase === 'begin') w.deferredDirty.clear()`):
  // when one step reloads l1 (leaving unbegun key -> deferredDirty) AND l2 (ending live load -> did=true -> loops back to begin),
  // deferredDirty is cleared on the re-entered begin phase so the next PING step does NOT re-compare l1
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      let eachCalls = 0
      const armed = new Set()
      const created = []
      const makeArgs = (key) => {
        let id
        const p = new Proxy(
          { a: key },
          {
            get(t, k, r) {
              if (armed.has(id) && k === 'a') throw new Error(`TRAP_CLR_${key}`)
              return Reflect.get(t, k, r)
            },
          },
        )
        id = created.length
        created.push(id)
        return p
      }
      const def = define({
        data: { k: 0, ping: 0 },
        initial: 'x',
        on: { PING: (_e, { data }) => ({ data: { ping: data.ping + 1 } }) },
        loads: {
          l2: {
            from: ['k'],
            args: () => ({ v: 1 }),
            work: sharedWork,
            done: sharedDone,
          },
        },
        states: {
          x: {
            on: {
              GO: (_e, { raise }) => {
                raise({ type: 'REL_BOTH' })
                return { at: 'y' }
              },
            },
          },
          y: {
            internal: {
              REL_BOTH: (_e, { reload }) => {
                reload('l1')
                reload('l2')
              },
            },
            loads: {
              l1: {
                from: ['k'],
                each: () => (++eachCalls === 1 ? ['a'] : ['a', 'b']),
                args: (_d, key) => makeArgs(key),
                work: sharedWork,
                done: sharedDone,
              },
            },
          },
        },
      })
      return {
        def,
        arm: () => {
          for (const id of created) armed.add(id)
        },
        disarm: () => {
          armed.clear()
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput, disarmAfter = false) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      if (disarmAfter) for (const p of pairs) p.disarm()
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 deferredDirty clear / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 deferredDirty clear / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('GO', () => ({ kind: 'event', to: 's', event: { type: 'GO' } }))
    for (const p of pairs) p.arm()
    const pingOut = stepBoth(
      'PING (deferredDirty was cleared when begin ran again)',
      () => ({ kind: 'event', to: 's', event: { type: 'PING' } }),
      true,
    )
    deepStrictEqual(
      kinds(pingOut, 'defect').length,
      0,
      'C-2 deferredDirty clear: next PING step emits no defect on either kernel',
    )
  }

  // R6 Finding 3a & 3b (kills askAgain dirty merge mutants: dropping earlier per-key reload, or overwriting dirty: true with [key]):
  // concurrency=1 with keys ['run', 'a', 'b'] keeps 'a' and 'b' waiting so reload does not end them and asks them again
  for (const mode of ['two-per-key', 'from-plus-per-key']) {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      const armed = { a: false, b: false }
      const makeArgs = (key) =>
        new Proxy(
          { k: 0 },
          {
            get(t, prop, r) {
              if (armed[key] && prop === 'k') throw new Error(`${key.toUpperCase()}_SAME`)
              return Reflect.get(t, prop, r)
            },
          },
        )
      const def = define({
        data: { k: 0 },
        on: {
          BUMP: () => ({ data: { k: 1 } }),
          TWO_REL: (_e, { reload }) => {
            reload('l', 'a')
            reload('l', 'b')
          },
          FROM_AND_REL: (_e, { reload }) => {
            reload('l', 'a')
            return { data: { k: 2 } }
          },
        },
        loads: {
          l: {
            from: ['k'],
            concurrency: 1,
            each: () => ['run', 'a', 'b'],
            args: (_d, key) => (key === 'a' || key === 'b' ? makeArgs(key) : { k: 0 }),
            work: sharedWork,
            done: sharedDone,
          },
        },
      })
      return {
        def,
        arm: (k) => {
          armed[k] = true
        },
        disarm: () => {
          armed.a = false
          armed.b = false
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput, disarmAfter = false) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      if (disarmAfter) for (const p of pairs) p.disarm()
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 askAgain ${mode} / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 askAgain ${mode} / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start', (i) => ({ kind: 'start', ref: 's', state: pairs[i].def }))
    stepBoth('BUMP', () => ({ kind: 'event', to: 's', event: { type: 'BUMP' } }))
    const targetKey = mode === 'two-per-key' ? 'a' : 'b'
    for (const p of pairs) p.arm(targetKey)
    const out = stepBoth(
      mode,
      () => ({ kind: 'event', to: 's', event: { type: mode === 'two-per-key' ? 'TWO_REL' : 'FROM_AND_REL' } }),
      true,
    )
    deepStrictEqual(kinds(out, 'defect').length, 1, `C-2 askAgain ${mode}: both kernels emit 1 defect`)
    ok(
      kinds(out, 'defect')[0].message.includes(`${targetKey.toUpperCase()}_SAME`),
      `C-2 askAgain ${mode}: defect names ${targetKey.toUpperCase()}_SAME`,
    )
  }

  // R8 Finding 1 (kills dropping `d.ref !== ref` in dirtyDecls):
  // sibling state 'a' writing field 'k' does not mark 'b''s loads (from: ['k']) dirty on either kernel
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      let armedB = false
      const defA = define({
        data: { k: 0 },
        on: { TOUCH_K: () => ({ data: { k: 1 } }) },
      })
      const defB = define({
        data: { k: 0 },
        on: { K: () => ({ data: { k: 1 } }) },
        loads: {
          l: {
            from: ['k'],
            args: () =>
              new Proxy(
                { v: 0 },
                {
                  get(t, prop, r) {
                    if (armedB && prop === 'v') throw new Error('TRAP_SIBLING_B')
                    return Reflect.get(t, prop, r)
                  },
                },
              ),
            work: sharedWork,
            done: sharedDone,
          },
        },
      })
      return {
        defA,
        defB,
        armB: () => {
          armedB = true
        },
      }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 sibling dirtyDecls / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 sibling dirtyDecls / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start a', (i) => ({ kind: 'start', ref: 'a', state: pairs[i].defA }))
    stepBoth('start b', (i) => ({ kind: 'start', ref: 'b', state: pairs[i].defB }))
    stepBoth('K on b', () => ({ kind: 'event', to: 'b', event: { type: 'K' } }))
    for (const p of pairs) p.armB()
    const touchOut = stepBoth('TOUCH_K on a', () => ({ kind: 'event', to: 'a', event: { type: 'TOUCH_K' } }))
    deepStrictEqual(kinds(touchOut, 'defect').length, 0, 'C-2 sibling dirtyDecls: a writing k does not re-compare b')
  }

  // R11 Finding 1 (kills dropping `dirty: true` on evaluate's success path at reference/index.ts:2848):
  // double-reload('l') in one step where child.setup queues RELOAD_AGAIN after l re-begins with live.id > w.since
  {
    const sharedWork = () => 1
    const sharedDone = () => {}
    const makePair = () => {
      let version = 1
      const child = define({
        data: { k: 0 },
        setup: ({ data, tell }) => {
          if (data.k === 1) tell('p', { type: 'RELOAD_AGAIN' })
        },
      })
      const parent = define({
        data: { k: 0 },
        on: {
          GO: (_e, { reload }) => {
            reload('l')
            return { data: { k: 1 } }
          },
          RELOAD_AGAIN: (_e, { reload }) => {
            version = 2
            reload('l')
          },
        },
        loads: {
          l: {
            args: () => ({ v: version }),
            work: sharedWork,
            done: sharedDone,
          },
        },
        starts: {
          c: {
            from: ['k'],
            args: (d) => ({ k: d.k }),
            state: child,
          },
        },
      })
      return { parent }
    }
    const pairs = [makePair(), makePair()]
    const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
    let at = 0
    const stepBoth = (tag, makeInput) => {
      at += 1
      const [theirs, ours] = sides.map((side, i) => {
        const s = untouched(() => side.kernel.step(side.config, { at, ...makeInput(i) }))
        side.config = s.config
        return s
      })
      deepStrictEqual(ours.outputs, theirs.outputs, `C-2 double-reload evaluate dirty / ${tag}: outputs differ`)
      deepStrictEqual(
        core.snapshot(ours.config),
        reference.snapshot(theirs.config),
        `C-2 double-reload evaluate dirty / ${tag}: snapshots differ`,
      )
      return ours.outputs
    }
    stepBoth('start p', (i) => ({ kind: 'start', ref: 'p', state: pairs[i].parent }))
    const goOut = stepBoth('GO (re-begins l then RELOAD_AGAIN)', () => ({
      kind: 'event',
      to: 'p',
      event: { type: 'GO' },
    }))
    const launches = kinds(goOut, 'launch').map((o) => o.input)
    deepStrictEqual(launches, [{ v: 1 }, { v: 2 }], 'C-2 double-reload evaluate dirty: both kernels launch v:1 and v:2')
  }
})

// holds: data.plain-values
test('C-1: late-throwing Proxies on def, states, arms, calls, and loads never throw out of step and agree across kernels', () => {
  const sharedPing = (_e, { data }) => ({ data: { n: data.n + 1 } })
  const sharedWork = () => 1
  const sharedDone = () => {}
  const sharedExpired = () => {}
  const builders = [
    [
      'states ownKeys',
      (N) => {
        let calls = 0
        const states = new Proxy(
          { a: { data: { n: 0 }, on: { PING: sharedPing } } },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`STATES_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({ initial: 'a', states })
      },
    ],
    [
      'arms ownKeys',
      (N) => {
        let calls = 0
        const arms = new Proxy(
          { t: { after: 10, expired: sharedExpired } },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`ARMS_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({ data: { n: 0 }, arms, on: { PING: sharedPing } })
      },
    ],
    [
      'calls ownKeys',
      (N) => {
        let calls = 0
        const callsTbl = new Proxy(
          { c: { kind: 'single', work: sharedWork, done: sharedDone } },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`CALLS_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({ data: { n: 0 }, calls: callsTbl, on: { PING: sharedPing } })
      },
    ],
    [
      'loads ownKeys',
      (N) => {
        let calls = 0
        const loads = new Proxy(
          { l: { work: sharedWork, done: sharedDone } },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`LOADS_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({ data: { n: 0 }, loads, on: { PING: sharedPing } })
      },
    ],
    [
      'def get(states)',
      (N) => {
        let calls = 0
        const raw = new Proxy(
          { initial: 'a', states: { a: { data: { n: 0 }, on: { PING: sharedPing } } } },
          {
            get(t, k, r) {
              if (k === 'states' && ++calls >= N) throw new Error(`DEF_GET_${N}`)
              return Reflect.get(t, k, r)
            },
          },
        )
        return define(raw)
      },
    ],
    [
      'loads.l.every get(ms/first)',
      (N) => {
        let calls = 0
        const every = new Proxy(
          { ms: 100, first: 'after' },
          {
            get(t, k, r) {
              if ((k === 'ms' || k === 'first') && ++calls >= N) throw new Error(`EVERY_GET_${N}`)
              return Reflect.get(t, k, r)
            },
          },
        )
        return define({
          data: { n: 0 },
          loads: { l: { every, work: sharedWork, done: sharedDone } },
          on: { PING: sharedPing },
        })
      },
    ],
    [
      'loads.l.every ownKeys',
      (N) => {
        let calls = 0
        const every = new Proxy(
          { ms: 100, first: 'after' },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`EVERY_KEYS_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({
          data: { n: 0 },
          loads: { l: { every, work: sharedWork, done: sharedDone } },
          on: { PING: sharedPing },
        })
      },
    ],
    [
      'on ownKeys',
      (N) => {
        let calls = 0
        const on = new Proxy(
          { PING: sharedPing },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`ON_KEYS_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({ data: { n: 0 }, on })
      },
    ],
    [
      'internal ownKeys',
      (N) => {
        let calls = 0
        const internal = new Proxy(
          { IN: sharedPing },
          {
            ownKeys(t) {
              if (++calls >= N) throw new Error(`INT_KEYS_${N}`)
              return Reflect.ownKeys(t)
            },
          },
        )
        return define({ data: { n: 0 }, on: { PING: sharedPing }, internal })
      },
    ],
    [
      'postpones get(0)',
      (N) => {
        let calls = 0
        const postpones = new Proxy(['EV'], {
          get(t, k, r) {
            if (k === '0' && ++calls >= N) throw new Error(`POST_GET_${N}`)
            return Reflect.get(t, k, r)
          },
        })
        return define({ data: { n: 0 }, postpones, on: { PING: sharedPing } })
      },
    ],
  ]

  for (const [label, makeDef] of builders) {
    for (let N = 1; N <= 15; N++) {
      const defs = []
      const errs = []
      for (let i = 0; i < 2; i++) {
        try {
          defs.push(makeDef(N))
          errs.push(undefined)
        } catch (err) {
          defs.push(undefined)
          errs.push(err)
        }
      }
      if (errs[0] !== undefined) {
        ok(errs[0] instanceof TypeError, `C-1 ${label} N=${N}: define threw TypeError`)
        deepStrictEqual(errs[1]?.message, errs[0].message)
        continue
      }
      const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
      const startRes = sides.map((side, idx) => {
        const s = untouched(() => side.kernel.step(side.config, { at: 1, kind: 'start', ref: 's', state: defs[idx] }))
        side.config = s.config
        return s
      })
      deepStrictEqual(startRes[1].outputs, startRes[0].outputs, `C-1 ${label} N=${N}: start outputs differ`)
      deepStrictEqual(
        core.snapshot(sides[1].config),
        reference.snapshot(sides[0].config),
        `C-1 ${label} N=${N}: start snapshots differ`,
      )
      ok(typeof reference.size(sides[0].config) === 'number', `C-1 ${label} N=${N}: reference.size did not throw`)
      ok(typeof core.size(sides[1].config) === 'number', `C-1 ${label} N=${N}: core.size did not throw`)
      const pingRes = sides.map((side) => {
        const s = untouched(() =>
          side.kernel.step(side.config, { at: 2, kind: 'event', to: 's', event: { type: 'PING' } }),
        )
        side.config = s.config
        return s
      })
      deepStrictEqual(pingRes[1].outputs, pingRes[0].outputs, `C-1 ${label} N=${N}: PING outputs differ`)
    }
  }

  // R3 Finding 1 + R4 Finding 3: late-throwing Proxies on postpones, loads.l.from, starts.c.state, and all copyDef tables
  {
    const sharedRaiseIn = (_e, { raise }) => void raise({ type: 'IN' })
    const sharedMoveB = () => ({ at: 'b' })
    const sharedAnswer = () => 42
    const sharedAcquire = () => 1
    const sharedRelease = () => {}
    const sharedUpdated = () => {}
    const lateCases = [
      [
        'postpones',
        () => {
          let armed = false
          const postpones = new Proxy(['PING'], {
            get(t, k, r) {
              if (armed && (k === '0' || k === 'length' || k === Symbol.iterator)) throw new Error('POST_LATE')
              return Reflect.get(t, k, r)
            },
          })
          return {
            def: define({ data: { n: 0 }, postpones, on: { PING: sharedPing } }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'loads.l.from',
        () => {
          let armed = false
          const from = new Proxy(['n'], {
            get(t, k, r) {
              if (armed && (k === '0' || k === 'length' || k === Symbol.iterator)) throw new Error('FROM_LATE')
              return Reflect.get(t, k, r)
            },
          })
          return {
            def: define({
              data: { n: 0 },
              on: { PING: sharedPing },
              loads: { l: { from, args: (d) => ({ n: d.n }), work: sharedWork, done: sharedDone } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'starts.c.state',
        () => {
          let armed = false
          const child = define(
            new Proxy(
              { data: { x: 0 }, on: { PING: sharedPing } },
              {
                ownKeys(t) {
                  if (armed) throw new Error('CHILD_LATE')
                  return Reflect.ownKeys(t)
                },
                get(t, k, r) {
                  if (armed && k === 'data') throw new Error('CHILD_LATE_GET')
                  return Reflect.get(t, k, r)
                },
              },
            ),
          )
          return {
            def: define({
              data: { n: 0 },
              on: { PING: sharedPing },
              starts: {
                c: {
                  from: ['n'],
                  args: (d) => (d.n > 0 ? {} : undefined),
                  state: child,
                },
              },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'on',
        () => {
          let armed = false
          const on = new Proxy(
            { PING: sharedPing },
            {
              get(t, k, r) {
                if (armed) throw new Error('ON_LATE')
                return Reflect.get(t, k, r)
              },
              getOwnPropertyDescriptor(t, k) {
                if (armed) throw new Error('ON_LATE_DESC')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
            },
          )
          return {
            def: define({ data: { n: 0 }, on }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'internal',
        () => {
          let armed = false
          const internal = new Proxy(
            { IN: sharedPing },
            {
              get(t, k, r) {
                if (armed) throw new Error('INTERNAL_LATE')
                return Reflect.get(t, k, r)
              },
              getOwnPropertyDescriptor(t, k) {
                if (armed) throw new Error('INTERNAL_LATE_DESC')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              on: { PING: sharedRaiseIn },
              internal,
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'write',
        () => {
          let armed = false
          const write = new Proxy(
            { work: sharedWork, done: sharedDone },
            {
              get(t, k, r) {
                if (armed) throw new Error('WRITE_LATE')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              initial: 'a',
              states: { a: { on: { PING: sharedMoveB } }, b: { write } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'run',
        () => {
          let armed = false
          const runTbl = new Proxy(
            { work: sharedWork, done: sharedDone },
            {
              get(t, k, r) {
                if (armed) throw new Error('RUN_LATE')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              initial: 'a',
              states: { a: { on: { PING: sharedMoveB } }, b: { run: runTbl } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'answers',
        () => {
          let armed = false
          const answers = new Proxy(
            { Q: sharedAnswer },
            {
              get(t, k, r) {
                if (armed) throw new Error('ANSWERS_LATE')
                return Reflect.get(t, k, r)
              },
              getOwnPropertyDescriptor(t, k) {
                if (armed) throw new Error('ANSWERS_LATE_DESC')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
            },
          )
          return {
            def: define({ data: { n: 0 }, on: { PING: sharedPing }, answers }),
            arm: () => {
              armed = true
            },
            askAfter: true,
          }
        },
      ],
      [
        'holds',
        () => {
          let armed = false
          const holds = new Proxy(
            { h: { acquire: sharedAcquire, release: sharedRelease } },
            {
              ownKeys(t) {
                if (armed) throw new Error('HOLDS_LATE')
                return Reflect.ownKeys(t)
              },
              get(t, k, r) {
                if (armed) throw new Error('HOLDS_LATE_GET')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              initial: 'a',
              states: { a: { on: { PING: sharedMoveB } }, b: { holds } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'follows',
        () => {
          let armed = false
          const follows = new Proxy(
            { f: { feature: 'feat', view: 'v', updated: sharedUpdated } },
            {
              ownKeys(t) {
                if (armed) throw new Error('FOLLOWS_LATE')
                return Reflect.ownKeys(t)
              },
              get(t, k, r) {
                if (armed) throw new Error('FOLLOWS_LATE_GET')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              initial: 'a',
              states: { a: { on: { PING: sharedMoveB } }, b: { follows } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'holds.h inner entry',
        () => {
          let armed = false
          const hEntry = new Proxy(
            { acquire: sharedAcquire, release: sharedRelease },
            {
              get(t, k, r) {
                if (armed) throw new Error('HOLD_INNER_LATE')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              initial: 'a',
              states: { a: { on: { PING: sharedMoveB } }, b: { holds: { h: hEntry } } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'follows.f inner entry',
        () => {
          let armed = false
          const fEntry = new Proxy(
            { feature: 'feat', view: 'v', updated: sharedUpdated },
            {
              get(t, k, r) {
                if (armed) throw new Error('FOLLOW_INNER_LATE')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({
              data: { n: 0 },
              initial: 'a',
              states: { a: { on: { PING: sharedMoveB } }, b: { follows: { f: fEntry } } },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'starts.c.state.data inner',
        () => {
          let armed = false
          const childData = new Proxy(
            { x: 0 },
            {
              ownKeys(t) {
                if (armed) throw new Error('CHILD_DATA_LATE_KEYS')
                return Reflect.ownKeys(t)
              },
              get(t, k, r) {
                if (armed) throw new Error('CHILD_DATA_LATE_GET')
                return Reflect.get(t, k, r)
              },
            },
          )
          const child = define({ data: childData, on: { PING: sharedPing } })
          return {
            def: define({
              data: { n: 0 },
              on: { PING: sharedPing },
              starts: {
                c: {
                  from: ['n'],
                  args: (d) => (d.n > 0 ? {} : undefined),
                  state: child,
                },
              },
            }),
            arm: () => {
              armed = true
            },
          }
        },
      ],
      [
        'answers.Q TwoPhase inner entry',
        () => {
          let armed = false
          const tp = new Proxy(
            { work: sharedWork, done: sharedDone },
            {
              get(t, k, r) {
                if (armed) throw new Error('ANS_TWOPHASE_LATE')
                return Reflect.get(t, k, r)
              },
            },
          )
          return {
            def: define({ data: { n: 0 }, on: { PING: sharedPing }, answers: { Q: tp } }),
            arm: () => {
              armed = true
            },
            askAfter: true,
          }
        },
      ],
    ]
    for (const [label, make] of lateCases) {
      const pairs = [make(), make()]
      const sides = [reference, core].map((kernel) => ({ kernel, config: kernel.create() }))
      const s1 = sides.map((side, idx) => {
        const s = untouched(() =>
          side.kernel.step(side.config, { at: 1, kind: 'start', ref: 's', state: pairs[idx].def }),
        )
        side.config = s.config
        return s
      })
      deepStrictEqual(s1[1].outputs, s1[0].outputs, `C-1 late ${label}: start outputs differ`)
      for (const p of pairs) p.arm()
      const s2 = sides.map((side) => {
        const input = pairs[0].askAfter
          ? { at: 2, kind: 'ask', to: 's', name: 'Q', from: 'q-1', args: {} }
          : { at: 2, kind: 'event', to: 's', event: { type: 'PING' } }
        const s = untouched(() => side.kernel.step(side.config, input))
        side.config = s.config
        return s
      })
      deepStrictEqual(s2[1].outputs, s2[0].outputs, `C-1 late ${label}: step 2 outputs differ`)
      deepStrictEqual(
        core.snapshot(sides[1].config),
        reference.snapshot(sides[0].config),
        `C-1 late ${label}: step 2 snapshots differ`,
      )
      ok(typeof reference.size(sides[0].config) === 'number', `C-1 late ${label}: reference.size did not throw`)
      ok(typeof core.size(sides[1].config) === 'number', `C-1 late ${label}: core.size did not throw`)
    }
  }
})
