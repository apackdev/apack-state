// Everything the kernel says of itself that could be false, as data. A claim says one thing, where it comes from, and
// what kinds of evidence it needs by which stage's gate. What a claim has is never written here: it is found in the
// tree, as `// holds: <id>` lines (tools/ledger.mjs). docs/claims.md is this file and the tree, rendered.
//
// A claim that turns out false is not deleted. It is given `withdrawn` with why, so what was once believed stays on
// the record. A `proposed` claim is one nobody has decided to build yet: it needs nothing and gates nothing.

/** The stages the kernel is built in. A gate is every need of its stage and the stages before it. */
export const STAGES = [
  [1, 'The contract and the reference'],
  [2, 'Exemplars and the typed door'],
  [3, 'Models'],
  [4, 'The kernel and the simulated host'],
  [5, 'The runtime'],
  [6, 'apack moves'],
]

/**
 * Each kind of evidence: what it is, and the one directory a mark of that kind may sit in. A kind with a `suite` is run
 * from one module, `index`, which exports as `list` the cases that are run, each with a `name`: a mark of that kind
 * counts only over an entry written in that list or in an array it spreads. A kind with a `project` is compiled, and
 * `project` is its tsconfig.json: a mark of that kind counts only in a file that project names (tools/ledger.mjs).
 */
export const KINDS = {
  conformance: {
    is: 'A case of the suite every kernel is run against, the reference first',
    dir: 'conformance',
    suite: { index: 'conformance/index.ts', list: 'cases' },
  },
  types: { is: 'A program that must not compile, or must', dir: 'type-tests', project: 'type-tests/tsconfig.json' },
  exemplar: {
    is: 'Something apack needs, written the way apack would write it',
    dir: 'exemplars',
    suite: { index: 'exemplars/index.ts', list: 'exemplars' },
  },
  model: {
    is: 'A small system on a model host, run under every order its parts can land in',
    dir: 'models',
    suite: { index: 'models/index.ts', list: 'models' },
  },
  differential: {
    is: 'The host on simulated ports under every order, and the kernel held to the reference on programs drawn from a seed',
    dir: 'checks/differential',
  },
  real: { is: 'The runtime on a real store, clock or transport', dir: 'checks/real' },
  graph: {
    is: 'The graph analyser reading a definition without running it, set beside the reference running it where that says more',
    dir: 'checks/graph',
  },
  package: { is: 'What a program imports, used as a program uses it', dir: 'checks/package' },
}

/** A family is the part of an id before its first dot. */
export const FAMILIES = {
  step: 'A step',
  handler: 'Handlers',
  path: 'Moving',
  data: 'Data and definitions',
  publish: 'What is observed',
  work: 'Work',
  write: 'A write of a state’s own',
  answer: 'Asks and answers',
  postpone: 'Postponement',
  reconcile: 'What exists follows from data',
  held: 'What a state holds',
  timer: 'Timers',
  call: 'Calls',
  gate: 'The durability gate',
  drain: 'Drain and stop',
  handle: 'Handles',
  host: 'The host',
  log: 'The log',
  start: 'Starting from rows',
  pause: 'Pausing',
  schedule: 'Schedules',
  door: 'The door',
  graph: 'The graph analyser',
  package: 'What a program imports',
}

// What most claims need: a case on every kernel from stage 1, and the kernel held to the reference at stage 4.
const BEHAVIOUR = { conformance: 1, differential: 4 }
// A protocol: also a model, with every ordering visited, before there is code.
const PROTOCOL = { conformance: 1, model: 3, differential: 4 }
const TYPES = { types: 2 }
// What only a host can do: queue an input, call back, reach another system. A kernel is a function and has none of
// these, so no case of the suite could hold it: it is held on the simulated host and then on the real one.
const HOSTED = { differential: 4, real: 5 }
// What the graph analyser says of a program it reads: a case of its own checks, by the time apack moves onto it.
const ANALYSED = { graph: 6 }
// What a program imports and what it is checked by: its behaviour run as a program runs it, and its types compiled.
const PACKAGE = { package: 5 }
const PACKAGE_TYPES = { types: 5 }
const PARITY = 'parity with legacy, docs/design.md, The runtime'

const PAPER = 'paper'
const RFC = 'settled-writes RFC'
const GUARANTEES = 'legacy guarantees'
const API = 'legacy docs/api.md'
const GRAPH = 'docs/design.md, The graph analyser'
const LEGACY_TYPES = 'legacy type-tests'

export const CLAIMS = [
  // ---- A step ----
  {
    id: 'step.input-frozen',
    says: 'What an input hands a handler, an event, an ask’s arguments, what a start gives, what work gave or reported and how an acquire, update or release ended, what a handler raises or tells, and what an ask answers, is plain data with no cycle and is frozen through before anything sees it, so no handler makes the input it was given another input. Freezing reaches plain objects (including null-prototype objects) and plain arrays through every own key, listed or not, text or symbol, and calls no getter. A value that reads a key through a getter, holds a non-plain object or function (such as a Map, Set, Date, bytes, Error, RegExp, Promise, or class instance), or holds itself in a cycle, at any depth, is taken nowhere and the refusal names the path: a definition holding one in its data is not defined, a change or answer holding one is refused, an event, an ask or a start holding one is a defect that runs no handler, the ask answered that it failed, and work that ended with one has failed, while a malformed acquisition that does not say it failed preserves the obligation to return a possible handle. A malformed outcome cannot authorize a changing hold or confirm handoff. The first observed descriptors decide what the snapshot holds. The caller keeps the source unchanged on success and failure. An input’s own fields are each read once and through no getter, and an input that reads one through a getter is a defect and nothing else.',
    from: 'review of pull request 192; held-at-the-edge RFC §5.3',
    needs: BEHAVIOUR,
  },
  {
    id: 'step.function',
    says: 'A step is a function of the configuration and one input: given the same two, it gives the same new configuration and the same list of outputs with the same sharing relationships. The private execution input includes its capture history version. The step returns its successor, leaving the original available for replay. The step never throws, whatever it is handed, however much of it there is and however deep states have started states: what is no input, one that is not a plain object, is of no kind or does not say what its kind must, is a defect and gives back the configuration it was given, and work that ended without saying how has failed.',
    from: `${RFC} §11 rule 1; held-at-the-edge RFC §5.3`,
    needs: BEHAVIOUR,
  },
  {
    id: 'step.input-names-its-state',
    says: 'A kernel says which state an input is for, from the configuration it is given to: the one a start, a stop, an event or an ask names, and for what comes back from outside the one whose work, timer, view or hold it is, still so once that state has left what it is owed. Whatever else the step runs, and whether it runs a handler or logs anything, does not change it. The input is read as a step reads it, so a field its kind does not have, or one no step would read, says nothing. A stop of everything, a drain, an asker that is gone, what is no input and what is not there are for none, and a hold that failed to be acquired is not there.',
    from: 'review of pull request 298',
    needs: BEHAVIOUR,
  },
  {
    id: 'step.nothing-outside',
    says: 'While a step is worked out nothing outside the kernel happens: no work is launched, nothing is sent or answered, no timer is set and nothing is acquired. Each of those is an output.',
    from: `${RFC} §11 rule 1`,
    needs: BEHAVIOUR,
  },
  {
    id: 'step.takes-only-its-input',
    says: 'A step reads no clock, makes no identifier from outside and draws no random number. The time and the capture history at execution are in its input, and every identifier it makes follows from the configuration.',
    from: `${RFC} §11.2 rule 1; docs/design.md, What a step takes from outside`,
    needs: BEHAVIOUR,
  },
  {
    id: 'step.keeps-what-is-live',
    says: 'What a configuration keeps is bounded by what is live. Capture history stays outside configurations and published values. A state entered and left any number of times, with the timers it set, the work it launched, what it kept, held and started, and the asks it answered, all settled, keeps no more once it is left than after it was left once, and no more than before it was entered. Each kernel says how much a configuration keeps (`size`).',
    from: 'review of pull request 217',
    needs: { conformance: 1 },
  },
  {
    id: 'step.no-runtime-functions',
    says: 'A configuration holds no function made at run time: every function reachable from a configuration is a definition’s own, read by name. Every work entry carries what its work was launched with, and a forwarded ask’s entry carries data (`{ to, ask, args }`) rather than functions.',
    from: 'held-at-the-edge RFC §6.1, decision 1',
    needs: BEHAVIOUR,
  },
  {
    id: 'step.whole-or-none',
    says: 'A handler that throws, or returns a change that is refused, leaves nothing of itself: not its change to data, not the rows it wrote, not what it said. What other handlers of the same step did is kept. The store’s unit is not believed: a handler fails as one that threw where the unit throws by itself, where it keeps the handler’s throw to itself, where it returns without running the handler, and where it runs the handler twice, the second run refused. A call after the unit has returned runs nothing and throws to the store. A store that retries calls its unit afresh, from a new step.',
    from: `${GUARANTEES}, Atomicity and delivery; ${PAPER} §5.1`,
    needs: BEHAVIOUR,
  },
  {
    id: 'step.stale-takes-none',
    says: 'A delivery that belongs to something its state no longer holds takes no step: no handler runs, nothing is logged and no step number is used. It is judged when its turn comes, not when it arrives.',
    from: `${GUARANTEES}, Atomicity and delivery; ${PAPER} §5.1`,
    needs: PROTOCOL,
  },
  {
    id: 'step.named-run',
    says: 'An event or an ask that names a run is taken only where the state running at its address has that run, compared by `===` against the committed configuration with nothing validated first and before checking whether anything runs there; otherwise no handler runs, an event gives one `ignored` trace saying the run it named has ended, and an ask ends `unavailable` with that reason. An input naming no run is taken by place. Through the Vue binding, each binding’s `Bound.send` names the run last shown to it at its address, including during a log callback (updating for every published address before any watcher or subscriber runs) and keeps naming it while shown nothing, sending by place only where that binding was never shown a run there; nothing `package/index.ts` exports can name a run.',
    from: 'held-at-the-edge RFC §5.7, decision 9',
    needs: { ...BEHAVIOUR, real: 5, package: 5, types: 5 },
  },
  {
    id: 'step.runaway-halts',
    says: 'The budget is looked at before each handler a step begins, and a move’s exits run whole. A step that has a handler to begin once it has run its budget is reported as a defect, once, saying how many handlers it ran, and ends as halted: what it had accepted is committed, the rest of what it had to handle is dropped, and later inputs are still taken. What it begins handlers for is its own queue and each update of a batch of progress. The exits a move runs are handlers inside the one that moved: they count against the budget, but a move is not halted partway, so what a step runs past its budget is bounded by what the handler it began last leaves and the exit of each state it leaves.',
    from: `${GUARANTEES}, Atomicity and delivery; ${PAPER} §5.3`,
    needs: BEHAVIOUR,
  },
  {
    id: 'step.withdraws-what-it-ends',
    says: 'A step never begins outside what it ends itself, and so nothing runs for it. Work it launches and then drops, by leaving the state of an answer, a `run`, a call or a read, by a cancel or a restart, by asking anew or no longer for a read, or by ending the work that asked for an answer with no `done`, is not launched; a timer it sets and then takes back, by leaving its state, setting it again, taking it back or no longer asking for the read it polls, is not set; a view it follows and then asks for anew or no longer, or whose state it leaves, is not followed; and what a state it enters and then leaves holds is not acquired. Neither the beginning of any of these nor its end is sent, and nothing is owed for it: an asker whose answer’s work it was is answered `abandoned`, which is no defect, since nothing of the answer is left in flight, and no `done`, expiry or acquire is ever handled for it. The work of an answer whose `done` waits still is no such work: where the step that launches it ends whoever asked, it is launched and told to end.',
    from: 'review of pull request 220',
    needs: { ...BEHAVIOUR, real: 5 },
  },
  {
    id: 'step.replays-on-conflict',
    says: 'A step whose commit is refused for a write conflict is run again from the same configuration and input, and nothing of the refused run is observed.',
    from: `${RFC} §11.1`,
    proposed: 'Follows from the three rules; nobody has decided it is in the first build.',
  },

  // ---- Handlers ----
  {
    id: 'handler.synchronous',
    says: 'A handler is synchronous and is one step. An `async` function where a handler goes does not compile.',
    from: `${RFC} §2.6 rule 1`,
    needs: TYPES,
  },
  {
    id: 'handler.called-unbound',
    says: 'Every function a definition gives is called unbound, with `this` undefined, by either kernel and by the host: a handler, an answer or its phases, an `exit`, what is held (including a short hold and its cleanup), work and its `args`, `done` and `progress`, what is started, followed or loaded with its `args`, `updated`, `done`, `progress` and `each`, `initial`, `setup`, and a timer’s `expired`; and at the door a step on entry, an edit of a draft, what work defers, and a load that asks with its `args`, `done` and `progress`. One that declares a `this` does not compile, wherever it goes, nor does the function a table of them is built in.',
    from: 'legacy types, `this: void` on every callback',
    needs: { types: 2, conformance: 1, differential: 4 },
  },
  {
    id: 'handler.innermost-first',
    says: 'Of the states on the active path that handle an event or an ask, the innermost handles it.',
    from: `${PAPER} §4.2`,
    needs: BEHAVIOUR,
  },
  {
    id: 'handler.later-failure-keeps-earlier',
    says: 'A handler that fails does not undo an earlier handler of the same step that told it something.',
    from: `${PAPER} §5.1`,
    needs: BEHAVIOUR,
  },

  {
    id: 'handler.said-in-order',
    says: 'What a handler raises, and what it tells states of its own system, is handled in the same step, after the handler returns and in the order it was said. What it says is an event, a plain object whose `type` is text, and whom it tells is a state by its address, which is text, or a peer as `{ peer }` whose name is text; a handler that says what is none, or tells what is neither, has failed, and nothing it did is kept. Whatever a handler’s scope refuses to do fails the handler, whether or not the handler catches what was thrown.',
    from: `${PAPER} §5.2; ${API}, Handler & work scopes`,
    needs: BEHAVIOUR,
  },
  {
    id: 'handler.internal-is-inside-only',
    says: 'An event a state declares as internal is handled when that state raises it, and ignored when it comes from outside.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'handler.scope-ends-with-it',
    says: 'What a handler was given to raise, tell, set timers and refuse with throws once the handler has returned, and does nothing. It is dead before the change the handler returned is made, so nothing that change calls can use it.',
    from: 'docs/design.md, A step',
    needs: BEHAVIOUR,
  },
  {
    id: 'handler.returns-a-change',
    says: 'What a handler returns is a change, `{ at?, data? }`, or nothing. Anything else is refused and nothing the handler did is kept: another key, a path that is not text, data that is not a plain table of fields, a field no state on the path declares, and what could be awaited, an object or a function whose `then` is a function, as a change, an answer or what `prepare` gives. The fields of a change are the ones its data lists as its own.',
    from: 'docs/design.md, A step',
    needs: BEHAVIOUR,
  },
  {
    id: 'handler.scope-reads-under',
    says: 'A handler reads its own running state, or one running under its address, as the step has it at that moment: what the reader would be shown, or `undefined` where nothing runs there. What `child` gave is read as the value of the state the shape that started it says runs there, in a net or outside one: where it is, as a path that shape has, and the fields that shape gives each. Its `snapshot` is its own state as the handler was given it. Any other address is refused, which fails the handler. What it reads is in the configuration, so a step is still a function of that and its input.',
    from: 'core-kernel parity, item 4',
    needs: { ...BEHAVIOUR, ...TYPES },
  },
  {
    id: 'handler.exit-as-left',
    says: 'A state’s `exit` runs in the step that leaves it, as it is left: innermost first, after the states it started have been stopped and their exits run, and before its timers, work and holds are taken down; in a move, before what the move enters is entered; in a stop, the root’s last. Each sees its state as it was while it was there. Past the limit on steps none runs.',
    from: 'core-kernel parity, item 5',
    needs: BEHAVIOUR,
  },
  {
    id: 'handler.exit-changes-nothing',
    says: 'An exit is a handler of its own, logged as `exit`, in a unit inside the unit of whatever left its state. It may tell, raise, report, read, call and write rows; what it returns is not looked at, and it is refused setting or taking back a timer and reloading. One that fails is a defect and is taken back alone: the leaving goes on, and so do the exits after it. A leaving that is taken back, a move whose entering fails, has run its exits, and what they did is taken back with it: an exit does nothing outside the system.',
    from: 'core-kernel parity, item 5',
    needs: { ...BEHAVIOUR, ...TYPES },
  },
  {
    id: 'handler.no-waiting',
    says: 'A step’s scope, a handler’s, an `entered`’s and an exit’s, has no `ask`, `sleep`, `outside`, `defer`, `signal` or `rootSignal`: a step does not wait, so nothing in it could use one before the step has left. What waits is work, whose own signal is aborted when what launched it is dropped and when its system closes.',
    from: 'core-kernel parity, item 15',
    needs: TYPES,
  },
  {
    id: 'handler.events-apart',
    says: 'A state takes under `on` only the events others may send it, and under `internal` only the ones it raises for itself. `raise` takes either and nothing else, wherever it is given, and so does what a hold reports to its state; and a system’s `send` takes none of what a state only raises. Any other does not compile.',
    from: `${LEGACY_TYPES}/internal.ts; ${LEGACY_TYPES}/setup-and-stop.ts`,
    needs: TYPES,
  },
  {
    id: 'handler.net-checked',
    says: 'Where a definition says what it can reach, what its handlers tell and what its work asks are held to that: a state of the system or a peer it does not name, an event the one told does not take or one without a field it carries, an ask not answered there or with arguments other than those declared, and any peer of a net that names none, do not compile. What it follows is a view the net names, with the arguments the view declares, and the rows the view declares. An ask or a view that takes nothing declares no arguments, and its answer is handed `{}`, typed `{}`, so it reads no field; arguments of `undefined` or `void` alone, or of both, are refused wherever they are declared, the asks a state answers, those of a state its shape says it starts, and those of a state or a peer of its net and its views, and where an ask whose type was declared outside a definition is asked by name, each refusal naming the fix, to declare none. Arguments, to an ask or a view, by every form that asks, may be left out where `{}` is a value of them, as of none declared, and not where one field must be given or `undefined` or `void` is one of several; left out, what is handed is `{}`, `undefined` is written only where they take it, and `void` is written as `undefined`. Work written for one net is not work of another.',
    from: `${LEGACY_TYPES}/peers.ts; ${LEGACY_TYPES}/answers.ts; ${LEGACY_TYPES}/follows.ts`,
    needs: TYPES,
  },

  // ---- Moving ----
  {
    id: 'path.leaves-then-enters',
    says: 'A move leaves the states its new path does not share, innermost first, then enters the rest, outermost first, on to the state each one with states starts in. Naming a state the path is in or under leaves and enters it again, and a move to no state, or to the root, is refused.',
    from: `${PAPER} §4.2; ${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'path.setup-changes',
    says: 'A `setup` runs inside the move that enters its state, once what the state holds, writes and runs is begun and before the states inside it are entered, so what it arms, calls and tells is part of that move and is not halted. It may return a change. One of the fields alone is made at once, so what is entered after it sees it, and a compound state starts in the state its `initial` names from its fields as its `setup` left them. A move is made once the move that entered the state has entered everything, the states inside it and their setups included, the outermost state’s first; one whose state a move made so before it has left is not made, and a trace says so.',
    from: 'docs/design.md, The forms the door expands',
    needs: BEHAVIOUR,
  },
  {
    id: 'path.setup-moves-bounded',
    says: 'Each move a `setup` gives counts against the step’s budget as a handler run does. A move is not halted partway, so the moves its setups give are made whole, up to the budget in one move; a move whose setups would move more times than that is refused, and the handler that made it fails, a defect that names the budget. No state is kept entered with a move its setup gave left unmade. The budget bounds them however deep the kernel is called, and the stack never does.',
    from: 'docs/design.md, The forms the door expands',
    needs: BEHAVIOUR,
  },
  {
    id: 'path.enters-in-order',
    says: 'Entering a state acquires what it holds, launches its write and then its standing work, and runs its setup, in that order. Leaving it takes back its timers, drops its work, releases what it holds and ends what was kept under it.',
    from: 'docs/design.md, A step',
    needs: BEHAVIOUR,
  },

  // ---- Data and definitions ----
  {
    id: 'data.goes-with-its-state',
    says: 'A field belongs to the state that declares it: it starts as declared each time the state is entered, is gone when the state is left, and is read only by handlers of that state and of the states inside it.',
    from: `${PAPER} §4.1`,
    needs: BEHAVIOUR,
  },
  {
    id: 'data.given-is-given',
    says: 'A state is not entered, nor started, while a field it marks as given has not been given: the change is refused.',
    from: `${API}, Defining states`,
    needs: BEHAVIOUR,
  },
  {
    id: 'data.definition-checked',
    says: 'A definition is not started, and that is a defect, where a state declares a field that a state above it declares or one named `__proto__`, has states and no state to start in, has a state whose name is empty or holds a dot, declares a write under a state that declares one, postpones what is not a list of names, declares work, a hold, an answer, a handler or a timer without the functions it is called by, declares a table that is not one, a timer for what is not a time to wait, or is given what is not a table of fields. A start of one is a step that says it was refused, and nothing throws.',
    from: `${API}, Defining states`,
    needs: BEHAVIOUR,
  },
  {
    id: 'data.names-shared-alike',
    says: 'A state declares no call, read or timer whose name a state above it declares, and no call named as a read of its own: calls and reads are shown under one `pending`, and timers apart under `armed`, so a call and a timer may share a name. States that share a name declare it alike: a call of one kind, a timer that is one or one for each key, and a read, which may be one in one state and one for each key in a state beside it. A definition that does otherwise is not started, and a reader of a name sees the declaration of the state that is active. A read of such a name is shown as the state that has it in flight declares it, and with nothing in flight as the first state to declare it does.',
    from: 'review of the calls parity design',
    needs: BEHAVIOUR,
  },
  {
    id: 'data.names-checked-by-door',
    says: 'The door refuses at the declaration what the kernel would not start: a call, read or timer whose name a state above declares, and a name states declare in more than one way, each refused on the state that declares it. A read that is one in one state and one for each key in a state beside it is not refused. A read on a state whose shape names none is checked against the shape all the same: it is refused under a name the shape gives a call anywhere, or a read above or below it. Two reads no shape names are not checked against each other; the kernel refuses those as it starts the definition.',
    from: 'legacy type-tests, calls.ts, arms.ts and loads.ts',
    needs: TYPES,
  },
  {
    id: 'data.owned',
    says: 'At handover the kernel takes an immutable snapshot or a refusal with its path and reason. Neither changes with the source, which stays the caller’s. Each system reuses the last snapshot of the same unchanged source while that snapshot remains strongly reachable. An edited node replaces the changed path and preserves unchanged children. Separate equal sources stay distinct. Every successful capture counts, even if discarded. A refusal changes no history. Owned values pass through by identity.',
    from: 'held-at-the-edge RFC §5.8, decision 10',
    needs: { conformance: 1, package: 1 },
  },
  {
    id: 'data.frozen',
    says: 'Every plain object and array in a state’s data is frozen through, from before anything sees it, whether or not its top was frozen already. The kernel freezes its snapshot of a handler result even when it discards the change. The handler keeps its original. A refused change is never made.',
    from: `${GUARANTEES}, Cycle and deadlock boundaries`,
    needs: BEHAVIOUR,
  },
  {
    id: 'data.follows-the-path',
    says: 'The fields a handler may read and write are those of the states on its active path, and a move that leaves a required field ungiven does not compile.',
    from: `${PAPER} §4.1`,
    needs: TYPES,
  },
  {
    id: 'data.plain-values',
    says: 'A value kept by a kernel is plain data with no cycle: null, undefined, booleans, numbers, text, plain arrays and plain objects (including null-prototype objects). A Map, a Set, a Date, bytes, an Error, a function, an instance of a class or a cycle is refused at any depth in state data, events, ask arguments, answers and work results, naming the path and leaving the step unkept (and a definition holding one in its data is not defined). A plain value reached twice without holding itself is kept as the same frozen object. At every handover, a throwing inspection or invalid descriptor is refused at its first observation. A definition throws a TypeError and a step reports a defect. A proxy that would change only on a second inspection or on freezing contributes only its observed plain fields. The door’s types refuse concrete non-plain kinds on string/number-keyed properties up to depth 16 (depth 0 = declared root, depth 16 = 16 nested property/array hops; deeper positions, symbol-keyed properties, unresolved type parameters, and unions or intersections of an unconstrained type parameter with a non-plain type such as `T | Date`, `T | Map<string, number> | null`, `(T | Date)[]`, `T & { d: Date }`, and ask `args: T | Date` are checked at run time). Under the required `lib: es2022` floor, strict identity refuses `Error` and built-ins with the exact `Error` shape (`TypeError`, `RangeError`, `EvalError`, `SyntaxError`, `ReferenceError`, `URIError`, and mutable `{ name: string; message: string; stack?: string; cause?: unknown }`), leaving `AggregateError`, `DOMException`, subclasses with extra fields, `Error & { ... }`, `Readonly<Error>`, `Partial<Error>`, and `{ name; message; stack? }` records to compile (with runtime prototype checks refusing actual Error instances). Handles stay outside the data boundary. The host observes actual adapter settlement and requires a matching scheduler receipt. A malformed acknowledgement cannot manufacture success or discard an obtained handle. The host normalises whatever work threw into plain data. It clones acyclic plain values into fresh plain objects so no lying Proxy enters the kernel and makes at most one direct host read of each error field per normalised error. It captures the summary, name, message, code and normalised cause before trying the stack at each level. Native formatting may invoke getters again, causing side effects or a different stack header.',
    from: 'held-at-the-edge RFC §5.3, decisions 3 and 4',
    needs: { ...BEHAVIOUR, ...TYPES, ...PACKAGE },
  },
  {
    id: 'data.checked-once',
    says: 'Each handover inspects each outside object once, even on a repeat send. It takes the prototype, the own keys, then each descriptor, descending as it goes. Shared occurrences reuse the completed result, including a change also present in the answer or prepared input. An owned subtree needs only an identity check, even at the root. No source accessor, iterator or then probe runs to inspect data, and later reads cannot reach the source.',
    from: 'held-at-the-edge RFC §5.3',
    needs: { ...BEHAVIOUR, ...PACKAGE },
  },
  {
    id: 'data.read-only-through',
    says: 'State data is read-only in handlers, scopes, snapshots, initializers, input selectors, readers and components. Object fields cannot be assigned at any depth. A list or table held directly in a field cannot be changed in place. Deeper lists retain their declared type. A generic handler can return its own rows as a change. A one-step answer receives the declared arguments. In `done`, the arguments, input and successful work result keep their declared or inferred types. All these values are frozen at runtime. Copy before editing or passing a read-only list to a `call` or `refuse` that requires a mutable one.',
    from: 'legacy types, `Read`; held-at-the-edge RFC §5.3',
    needs: TYPES,
  },
  {
    id: 'data.field-one-owner',
    says: 'A state does not declare a field, with a value or as given, that a state around it declares, however far in it is and however the value written for it is typed, and the refusal names each such field. States beside each other may each declare a field of one name.',
    from: 'legacy types, `NoShadowed`',
    needs: TYPES,
  },
  {
    id: 'data.given-typed',
    says: 'A field a shape marks as given is given wherever its state is entered, by a move, by the state that starts it and by whoever starts it in a system, whether or not the shape writes it as one that may be left out, and is given a value of its type: `undefined` only where its type says it may be.',
    from: 'legacy type-tests, starts.ts',
    needs: TYPES,
  },
  {
    id: 'data.not-assigned',
    says: 'A field of the data a handler or `initial` is given, and of what a reader is shown of a state, cannot be assigned: the program does not compile.',
    from: `${LEGACY_TYPES}/data.ts; ${LEGACY_TYPES}/starts.ts`,
    needs: TYPES,
  },
  {
    id: 'data.read-handed-on',
    says: 'What is read of a state, by a handler, a reader or a component, is handed on as the type its shape declares: to a helper typed for that shape, raised, told, sent, answered, handed to work and reported as its progress, or given back as a change, and a value whose type marks it as a kind of text is still marked. Handed on where another type is wanted, it does not compile.',
    from: `${LEGACY_TYPES}/data.ts; ${LEGACY_TYPES}/vue.ts`,
    needs: TYPES,
  },
  {
    id: 'data.change-typed',
    says: 'A change a step gives, from a handler, a `done`, a timer’s `expired` or beside an answer, is held to the types of the fields it names. One of another type does not compile. Nor does one that the compiler can see names nothing but fields its state does not have, unless the state has none or the step may give another that names one it has. One of those may compile from a handler, from `entered` or beside an answer in a helper that is generic in the shape of its state, in its events, internal ones too, or in its asks, and beside an answer where the asks are `any`. States beside each other may each have a field of one name and a type of its own.',
    from: `${LEGACY_TYPES}/starts.ts; ${LEGACY_TYPES}/arms.ts; ${LEGACY_TYPES}/answers.ts`,
    needs: TYPES,
  },
  {
    id: 'data.values-typed',
    says: 'A field’s value in a definition is of the type its shape declares, and a value typed `any` is taken as any other is.',
    from: `${LEGACY_TYPES}/starts.ts`,
    needs: TYPES,
  },
  {
    id: 'data.initial-names-a-state',
    says: 'A state’s `initial` names one of its states, written as a name or given by a function, at the top or inside: a function gives one of those names and no other text, and is given the fields of its own state and of the states above it, and no other.',
    from: `${LEGACY_TYPES}/starts.ts`,
    needs: TYPES,
  },
  {
    id: 'data.definition-frozen',
    says: 'A built definition and its detached defaults are immutable. A getter, invalid declaration table, non-plain default or cycle in data refuses the definition with a TypeError. Building it leaves the caller’s data alone. Starting it does not revisit that data. A kernel starts only what `define` built.',
    from: `${GUARANTEES}, Cycle and deadlock boundaries; held-at-the-edge RFC §5.3`,
    needs: { ...BEHAVIOUR, ...PACKAGE },
  },
  {
    id: 'data.own-keys-only',
    says: 'Only a definition’s own enumerable keys are declarations, and every map keyed by a name from outside has no prototype.',
    from: `${GUARANTEES}, Cycle and deadlock boundaries`,
    needs: BEHAVIOUR,
  },

  // ---- What is observed ----
  {
    id: 'publish.coherent',
    says: 'Whoever reads the system sees the configuration before a step or after it, never a mixture, and every read made while one notification is handled is of one revision.',
    from: `${PAPER} §5.2, §6`,
    needs: PROTOCOL,
  },
  {
    id: 'publish.reentry-waits',
    says: 'An input sent while a step’s outputs are leaving is queued and taken as a later step.',
    from: `${GUARANTEES}, Atomicity and delivery`,
    needs: { model: 3, ...HOSTED },
  },
  {
    id: 'publish.reads-are-stable',
    says: 'A state whose place, data and what it has in flight no step changed reads as the same value, from a read and from a snapshot alike, and one that changed reads as another. A snapshot lists its states by name, whatever order they were started in: the names that are array indices, whole numbers below 4294967295 written with no leading zero, first and in their order, and the rest in code-unit order. That is the order an object keeps its keys in once they are entered in code-unit order. Both are so whichever kernel runs them.',
    from: 'review of pull request 211',
    needs: HOSTED,
  },
  {
    id: 'publish.in-flight',
    says: 'A reader sees, by name, every call and read a state’s definition declares, in any of its states, under `pending`, and every timer under `armed`: whether a single call, a read that is one or a timer that is one has one in flight, the keys that have for one for each key, and how many a `many` call has, those waiting for a slot included. A read that states beside each other declare as one and for each key is shown as `data.names-shared-alike` says: as the state that has it in flight declares it, and with nothing in flight as the first state to declare it does. Keys are listed in the order they were called, asked or set, one called or set anew counting from then, and those that are array indices first, smallest first; both kernels list them so. One whose state is not active has nothing in flight. A step that changes only what is in flight, or only the order of its keys, names the state as changed, and work that settles with no handler to run is shown to readers in a step that logs nothing.',
    from: `${API}, Value`,
    needs: BEHAVIOUR,
  },
  {
    id: 'publish.in-flight-typed',
    says: 'What a reader is shown in flight is typed by the shape: `boolean` for a single call, a read that is one and a timer that is one, the keys for one for each key, and a number for a `many` call, read-only. A read states beside each other declare as one and for each key is typed as either. A shape that names no call or read has no `pending`, and one that names no timer no `armed`.',
    from: 'legacy type-tests, calls.ts and arms.ts',
    needs: TYPES,
  },
  {
    id: 'publish.rows-before-messages',
    says: 'A window is not sent a step’s message before it has been sent the rows of the views that step changed.',
    from: `${GUARANTEES}, Atomicity and delivery`,
    needs: { ...PROTOCOL, real: 5 },
  },

  // ---- Work ----
  {
    id: 'work.declared',
    says: 'Whatever waits is declared work. The kernel launches it after the step that asks for it commits, unless that step has also dropped it, and what it gives is applied in a step of its own.',
    from: `${RFC} §2.6 rule 2`,
    needs: BEHAVIOUR,
  },
  {
    id: 'work.value-in-value-out',
    says: 'Work is given a value, a signal, a way to report progress and a way to ask another system, and gives a value back. Reading or changing its state from work does not compile.',
    from: `${RFC} §2.4, §2.6 rule 4, §11 rule 3`,
    needs: TYPES,
  },
  {
    id: 'work.handed-fits',
    says: 'What an `args` makes is held to what takes it, which is work, an ask, a view or what a hold acquires: it does not compile where a field is missing or of another type, or where it has nothing of what is asked for, also in a table within it. A promise does not compile either, since nothing waits for one there. Each of several things that it may make is held to that, whether one function makes them or either of two does, and one that is right does not hide one that is wrong. What passes is what the compiler does not tell: of two functions, one that it has dropped since it passes for the other; of two tables that one function makes, a field that is misspelt in one and right in the other; in a field that only one of two functions makes, for own work and a hold, a type that it did not find or that says nothing, as an `unknown` or one with no fields, a function that asks for more fields than it is handed, as a method may, or that gives less than one with a `T` of its own has to, any text for a literal one, any number or flag for one, and any list for a pair; and in a helper, what the limit of a `T` of its own does not say.',
    from: 'reviews of pull requests 300 and 302',
    needs: TYPES,
  },
  {
    id: 'work.result-is-awaited',
    says: 'A promise work gives is followed to what it settles with, and so is one a borrow’s callback gives, as both are when they run. The value of an outcome, wherever a `done` is handed one, and of what `use` gives is typed so, never as a promise, and in generic code as `Awaited` of its type. Of work with several signatures it is what comes of the one that a call with its input picks, or of each that the call may pick where a type does not tell which.',
    from: 'second review of pull request 300',
    needs: TYPES,
  },
  {
    id: 'work.progress-typed',
    says: 'What work reports is of the type its state or its ask declares, or that its own scope or the handler of what it reports is written with, and the handler of what a write or a run reports takes what its state declares. Work that has none of these reports nothing, and has no value to hand on in its place. The handler of what a load for each key reports is given that key, and one with no key is given none.',
    from: `${LEGACY_TYPES}/own-work.ts; ${LEGACY_TYPES}/answers.ts`,
    needs: TYPES,
  },
  {
    id: 'work.dropped-is-awaited',
    says: 'Work that is dropped has its signal aborted and what it gives ignored, and is not counted as ended before its promise settles.',
    from: `${RFC} §2.6`,
    needs: PROTOCOL,
  },
  {
    id: 'work.standing-or-settled',
    says: 'Standing work, a state’s reads and its `run`, is dropped when its state is left. Settled work, an answer and a write, has its `done` run for as long as its state is active.',
    from: `${RFC} §2.6 rule 3`,
    needs: PROTOCOL,
  },
  {
    id: 'work.ask-ends-with-it',
    says: 'When work lands or is dropped, each unanswered ask it made ends as abandoned, whether queued, postponed or started, and so does one whose answer waits for work and is begun by a change that ends the work that asked. One answered at once is answered, though its answer ends that work. What was asked for an answer that nobody has a use for since ends with it, however long that goes on. An answer already committed still waits for durability. Work cannot keep asking through a saved scope, including while its own settlement waits for final progress, and from whoever is called outside as the step that dropped it leaves. Until that step leaves, it can still ask a peer.',
    from: `${RFC} §2.4`,
    needs: BEHAVIOUR,
  },
  {
    id: 'work.reports-a-defect',
    says: 'Work may report what went wrong that no outcome of it can carry, through the `defect` its scope is given, and the host makes it a defect of the state the work is of, with what was thrown: while the work runs, and once it is dropped, when nothing hears how it ends.',
    from: 'review of pull request 216',
    needs: HOSTED,
  },
  {
    id: 'work.asks-a-peer',
    says: 'What work asks of a peer is asked of what is outside, with the step that launched the work, and of the first system this one is joined to. It ends once: with the first answer it is told, or, where none came, given up once when the work ends, is dropped or its system closes. Work that is told to end while a `done` waits for it is not dropped. A peer nothing asks is unavailable.',
    from: 'apack: a window state asks a backend system',
    needs: HOSTED,
  },
  {
    id: 'work.unhandled-failure-is-a-defect',
    says: 'A failure nothing was declared to handle is a defect: standing work that fails with no `done`, an acquire that fails with no `failed`, and a release that fails. It is one past the limit on steps too, where no handler runs.',
    from: 'docs/design.md, A step',
    needs: BEHAVIOUR,
  },
  {
    id: 'work.progress-in-order',
    says: 'Progress from work is handed over in the order it was reported. The host waits for every progress step with outputs to leave and for any cancellation from its synchronous listeners to take effect before settling the work. Progress reported after the work settled, was dropped or was told to end is ignored, though a `done` waits for it.',
    from: `${GUARANTEES}, Atomicity and delivery`,
    needs: BEHAVIOUR,
  },
  {
    id: 'work.signal-aborts-on-close',
    says: 'The signal every piece of work is given, its state’s own, a read’s, a call’s and an answer’s, is aborted when its system closes as well as when what launched it is dropped, so no signal of the system’s is needed beside it.',
    from: 'core-kernel parity, item 15',
    needs: { real: 5 },
  },
  {
    id: 'work.no-progress-unneeded',
    says: 'Work that declares no progress is handed none: it is called with its signal and its way to ask alone, and what stands for progress in its scope is `undefined`, which cannot be called or used as a value. Work that declares progress is handed somewhere to report it.',
    from: 'legacy type-tests, own-work.ts',
    needs: TYPES,
  },

  // ---- A write of a state's own ----
  {
    id: 'write.is-a-state',
    says: 'A write a state makes of its own is work declared on a state: it is launched when that state is entered, and until it has settled no move leaves the state but the one its `done` makes. A `done` that fails is reported, and the write is then over: the state is left as any other is. A stop gives the write up, and says so when it has finished.',
    from: `${RFC} §11.2, what is left 2`,
    needs: { ...PROTOCOL, exemplar: 2 },
  },
  {
    id: 'write.not-cancelled-for-another',
    says: 'Nothing a state can write cancels a write in flight to start another.',
    from: `${RFC} §11.2, what is left 2`,
    needs: TYPES,
  },

  // ---- Asks and answers ----
  {
    id: 'answer.ends-once',
    says: 'Every ask ends exactly once: answered, refused, failed, abandoned because the work that made it ended or nobody has a use for that any more, given up with nothing sent because its asker left, or unavailable because nothing takes it.',
    from: `${RFC} §2.7; ${GUARANTEES}, Handle semantics`,
    needs: PROTOCOL,
  },
  {
    id: 'answer.prepare-is-a-step',
    says: 'An answer’s `prepare` runs in the step its ask arrives in, with all a step may do. What it writes and says is committed with that step, and one that throws or refuses launches no work. One that launches work may not leave the state that answers, and where a handler its step goes on to run leaves it, the work is taken back and never launched, and the asker is answered `abandoned`; one that answers at once may move as any answerer may.',
    from: `${RFC} §2.3`,
    needs: BEHAVIOUR,
  },
  {
    id: 'answer.launch-names-its-ask',
    says: 'The launch of an answer’s work names the ask it answers by its asker’s token, whichever input began the step that launched it, a kept ask released by another included. The launch of no other work names an ask.',
    from: 'docs/design.md, The runtime',
    needs: BEHAVIOUR,
  },
  {
    id: 'answer.done-while-active',
    says: 'Once `prepare` has committed, `done` runs exactly once for as long as the answering state is active, whether or not the asker is still there. An asker that leaves aborts the work’s signal and loses the answer. With a `done` to run, the work keeps what it asked, of a state or a peer, and may ask more; with none it is dropped, and what it asked ends with it.',
    from: `${RFC} §2.1`,
    needs: PROTOCOL,
  },
  {
    id: 'answer.unsettled-exit-is-a-defect',
    says: 'An answering state left while the work of its answer is in flight, launched by a step before the one that leaves, is reported as a defect that names the answer, and `done` does not run. Work the leaving step launched itself is taken back and never runs, and a leaving that leaves nothing of the answer in flight is no defect: work that ran before has settled, and its `done` may be what left.',
    from: `${RFC} §2.1`,
    needs: BEHAVIOUR,
  },
  {
    id: 'answer.kept-refusal',
    says: 'A refusal that is thrown takes back the step’s rows and what it said. One returned as `answered(refuse(...))` keeps them and answers no. A bare `return refuse(...)` is a thrown one.',
    from: `${RFC} §2.2`,
    needs: BEHAVIOUR,
  },
  {
    id: 'answer.kept-refusal-with-refused-change',
    says: 'A kept refusal returned beside a change that is itself refused keeps nothing: the step is taken back whole and the ask ends as failed.',
    from: `${GUARANTEES}, Four lifetimes`,
    needs: BEHAVIOUR,
  },
  {
    id: 'answer.typed',
    says: 'What an answer gives is checked against what its ask declares, given at once or by the `done` of its work, alone or through `answered`. `answered` is given an answer, and what it gives says the answer and the change beside it; an answer of another type, an error that is no refusal, a refusal of a kind the ask does not declare and a change of the wrong type do not compile. A refusal is kept through `answered` from a handler, `prepare` or `done`, with a change beside it or without, and a bare `return refuse(...)` is also accepted from a handler, `prepare` (with or without `done`, excluded from `work`’s input and `done`’s `scope.input`) or `done`. An answer by work is answered under its own name, and a handler of the ask and the `done` of its work are given the ask’s arguments as declared.',
    from: `${LEGACY_TYPES}/answers.ts`,
    needs: TYPES,
  },
  {
    id: 'answer.refusals-typed',
    says: 'A refusal is of a kind its ask declares and carries what that kind declares, and whoever asked reads a failure’s fields only once its kind is known. `isRefusal` narrows a value only to a refusal, and leaves what is not one with every type it had.',
    from: `${LEGACY_TYPES}/refusals.ts`,
    needs: TYPES,
  },
  {
    id: 'answer.lost-commit-says-so',
    says: 'An ask whose step’s commit is lost ends with a failure of its own kind, `lost`, whose words do not say nothing changed, and its work is never launched.',
    from: `${GUARANTEES}, Atomicity and delivery; ${RFC} §4`,
    needs: PROTOCOL,
  },
  {
    id: 'answer.depth-bounded',
    says: 'A chain of asks inside one system that reaches its depth limit ends the next ask as failed and is reported as a defect that names the cycle where there is one.',
    from: `${GUARANTEES}, Cycle and deadlock boundaries`,
    needs: BEHAVIOUR,
  },
  {
    id: 'answer.forward',
    says: '`forward(to)` asks a state of this system, a root or a peer the same ask, by name and arguments, and answers with its outcome: its value, or its refusal, with the kind it was refused as and what that carries. Its entry in the configuration is plain data (`{ to, ask, args }`), not functions. Beside a change in `answered`, a change that leaves the answering state is refused; leaving the state while forwarded ends the ask `abandoned`. A `done` that forwards once whoever asked has gone asks nobody, as its answer goes nowhere. What is neither an address, a root nor a peer is refused.',
    from: 'core-kernel parity, item 6; held-at-the-edge RFC §6.1',
    needs: { ...BEHAVIOUR, ...TYPES },
  },
  {
    id: 'answer.forward-progress',
    says: 'What is reported to an ask while it is forwarded is reported to whoever asked it, each update in the order it was reported, until the ask has ended, from a state of this system or a peer alike: `forward(to)` loses nothing that asking `to` from work with a `progress` would have given. Work’s `ask` takes that `progress`, typed by the ask it makes. Where the target’s asks are known, a state or a peer of the net, or a state this one started that the shape that started it says, in a net or outside one, `forward(to)` compiles only to an ask the target declares under this name whose progress is within this ask’s; one this one started that its shape says nothing of may be forwarded to whatever it answers.',
    from: 'core-kernel parity, item 6',
    needs: { ...BEHAVIOUR, ...TYPES, real: 5 },
  },
  {
    id: 'answer.two-phase-is-its-states',
    says: 'A two-phase answer the builder made is the answer of the state it was made for: it is no answer of a state of another shape, one it extends included, nor of another state of the same root, nor of a state that takes or raises other events, and a table of answers written as it is, not through the builder, takes steps and no two-phase answer.',
    from: 'legacy type-tests, answers.ts',
    needs: TYPES,
  },
  {
    id: 'answer.done-optional',
    says: 'In a two-phase answer, `done` may be left out: when the work gives a value that value is the answer, and when the work fails the ask ends `failed`, while the ask remains owed until settled (so leaving the state ends it `abandoned`). A `done` that is neither absent nor a function is refused when the definition starts. At the door, a two-phase answer omits the repeated ask name and infers its ask from the table key, requiring `work` to return the ask’s answer type when `done` is omitted.',
    from: 'held-at-the-edge RFC §6.1, §6.3',
    needs: { ...BEHAVIOUR, ...TYPES },
  },
  {
    id: 'answer.done-input',
    says: 'A two-phase answer’s `done` is handed what its work was given, as `scope.input`, from the work’s entry in the configuration: what `prepare` returned, or the ask’s arguments where there is no `prepare`. At the door, `scope.input` is typed as `prepare`’s result (or the ask’s arguments when `prepare` is omitted).',
    from: 'held-at-the-edge RFC §6.1',
    needs: { ...BEHAVIOUR, ...TYPES, exemplar: 2 },
  },
  {
    id: 'answer.refusal-is-an-error',
    says: '`isRefusal` takes only an `Error` that carries a refusal’s mark, so what it takes is narrowed to a refusal and so to an `Error`, and what it does not take is left as it was. A value that carries the mark and is no `Error` is no refusal: an answerer that returns one answers it as a value, and one that throws it has failed.',
    from: 'legacy type-tests, refusals.ts',
    needs: { types: 2, conformance: 1 },
  },

  // ---- Postponement ----
  {
    id: 'postpone.keeps',
    says: 'While a state that postpones a name is active, an ask or an event of that name is kept and no handler runs. A postponement on an inner state wins over a handler on an outer one.',
    from: `${RFC} §2.7`,
    needs: PROTOCOL,
  },
  {
    id: 'postpone.handled-in-order',
    says: 'When a step commits that changes the active path, what was kept is handled in the order it arrived and before anything that arrived after it. A change to data alone handles nothing again.',
    from: `${RFC} §2.7`,
    needs: PROTOCOL,
  },
  {
    id: 'postpone.ends-with-the-parent',
    says: 'What a state keeps is handled when the path moves to another state under the same parent, and ends when that parent is left: an ask as unavailable, an event dropped and traced.',
    from: `${RFC} §2.7`,
    needs: PROTOCOL,
  },
  {
    id: 'postpone.is-not-a-step',
    says: 'Postponing writes nothing and takes no step, and a system that only keeps something is idle.',
    from: `${RFC} §2.7`,
    needs: BEHAVIOUR,
  },
  {
    id: 'postpone.bounded',
    says: 'How many a state keeps is bounded. Past the bound an ask ends as unavailable and an event is dropped, and either is a defect.',
    from: `${RFC} §2.7`,
    needs: BEHAVIOUR,
  },
  {
    id: 'postpone.names-checked',
    says: 'A postponed name that is not one of the state’s events or asks does not compile.',
    from: `${RFC} §2.7`,
    needs: TYPES,
  },

  // ---- What exists follows from data ----
  {
    id: 'reconcile.follows-data',
    says: 'Which children run, which views are followed, which reads are under way and what is held follow from the configuration: after a step the kernel starts what the new configuration asks for and stops what it no longer does.',
    from: `${PAPER} §4.2; ${RFC} §11 rule 2`,
    needs: PROTOCOL,
  },
  {
    id: 'reconcile.kept-identity',
    says: 'Something declared under a key that is removed and restored within one step is not stopped and started again.',
    from: `${PAPER} §5.1`,
    needs: BEHAVIOUR,
  },
  {
    id: 'reconcile.args-that-throw',
    says: 'Where the `args` of a declaration throws, one defect is reported with what it threw, whose message is read once, what that declaration had live goes on as it was, and `args` is not called again for the same values.',
    from: `${GUARANTEES}, Atomicity and delivery`,
    needs: BEHAVIOUR,
  },
  {
    id: 'reconcile.loads-take-turns',
    says: 'A read for each key with a `concurrency` reads that many keys at once, and the rest wait for a slot in the order they were asked for, each counting as in flight. One no longer asked for while it waits is dropped unread. A read with no `each` takes no `concurrency`, and one is a whole number at least 1.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'reconcile.loads-poll',
    says: "A read with `every` is read again that long after each read settles, with what it was asked, for as long as it is asked for: a timer of its own for each key, set as the read’s `done` runs and taken back with its state. With `first: 'after'` it waits before its first read too, and is not in flight while it does. A reload, or args that change, take its timer back and read at once. It is polled at least 1 apart, by a number.",
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'reconcile.reload-named-by-shape',
    says: 'A handler launches again only a read its shape names on its state or one above it: one that is one with no key, and one for each key with a key or none. A name that may be either takes no key, a read whose shape does not name it is not launched again, and a read is built as the shape names it, with `concurrency` only on one for each key and `every` as a number or `{ ms, first }`. A name typed `any` is launched again with a key or none. Where the shape names its reads by an index signature, any text is one of them, of the kind it declares, and is launched again as that kind is.',
    from: 'legacy type-tests, loads.ts',
    needs: TYPES,
  },
  {
    id: 'reconcile.circle-refused',
    says: 'A step that hears a follow’s `updated`, or a load’s `done` or `progress`, and would ask that declaration again under the key it delivered for, while the state that declares it stays active, is a circle, one defect: what the step changed is kept, the declaration’s change and that of every event the step handles after it alike, what it has live goes on, and it is taken to be asked for what its `args` now gives, so it is asked again only when a later step gives something else. So is a step that would ask again a declaration whose asking led to the one delivered, through any number of declarations. It would ask again where a field the declaration is asked from changed, its `each` still gives that key, and its `args` gives something to ask for that is not what the key was asked with. The defect names the declaration, the fields the step changed against what the same run of its state held as the step began, the declaration whose delivery led to it where that is another, and the fix: set the field in the `done` of a call. Where the step changed none of them, it says that `args` gave something else for the same fields, and that it should read only them.',
    from: `${GUARANTEES}, Cycle and deadlock boundaries`,
    needs: BEHAVIOUR,
  },
  {
    id: 'reconcile.circle-kept',
    says: 'A delivery whose step asks its own declaration nothing again under that key is no circle, whatever field it sets: one after which `args` asks for nothing, `null`, `undefined` or `false`, and what the key has live is ended; one after which `args` gives what it gave, a declaration with no `args` among them; one that drops its own key; one that adds another key or asks another key again; and one after which `each` or `args` throws, which is the defect of asking it. A call’s `done` is heard by a step of its own, which hears no follow or load, so a field it sets asks again as any change does: the fix a circle names where the step changed a field the declaration is asked from. A started state’s report delivers nothing, so what its handler sets asks again too.',
    from: 'legacy src/kernel.ts, settle, as the owner approved for apack’s uses',
    needs: BEHAVIOUR,
  },
  {
    id: 'reconcile.from-narrows-args',
    says: 'What is followed or loaded, by a load that asks as by any, is asked from the fields its `from` names, which are fields its state has, and its `args` is given those fields and no other: an empty table for `from: []`. A state that is started is given what it starts with once, so its `args` reads its starter’s data, all of it, and its `from` names only what starts it again. One declared for each key of a field names that field, a list of text or a table, as `each`, is given its key first and then the fields named or its starter’s data, or its key alone where a view or a read names none, and is not also asked from that field. A `from` of `undefined` is none, one that may be `undefined` may give no fields, and one typed `any` gives none. Whether there is one or one for each key cannot go by a value, a misspelt option is refused, and the fields may be given outright as type arguments.',
    from: 'legacy type-tests, follows.ts, loads.ts and starts.ts',
    needs: TYPES,
  },
  {
    id: 'reconcile.entries-typed',
    says: 'What a state starts, follows and loads is declared against its data. What it is asked from are fields the state has, however the list of them is written. One for each key has an `each` that names a field holding a list of text or a table, and is given its key as text, first; an `each` names a field or is not there, never a value that may be either, and is no function. An `args` gives what is asked for, or `null`, `undefined` or `false` to ask for nothing. An option no entry has does not compile.',
    from: `${LEGACY_TYPES}/follows.ts; ${LEGACY_TYPES}/loads.ts; ${LEGACY_TYPES}/starts.ts; ${LEGACY_TYPES}/own-work.ts`,
    needs: TYPES,
  },
  {
    id: 'reconcile.reload-in-every-step',
    says: '`reload` is given to every step: `setup`, the handlers of events, of what a state raised, of asks and of timers, `prepare` and `done`, and the handlers of what a write, a run, a view or a read gave. Work is no step and has none. The key it is given is text.',
    from: `${LEGACY_TYPES}/loads.ts`,
    needs: TYPES,
  },

  // ---- What a state holds ----
  {
    id: 'held.follows-fields',
    says: 'A changing hold selects only from its named fields, once on entry and once per changed dependency tuple at the end of a publishing step, even a halted one. Equal arguments preserve a valid target. Invalid selections and causal cycles revoke readiness until independent recovery. Feedback through entry-only holds and child starts retains its initiating cause. So does what is let go of after its deadline.',
    from: 'docs/held-finished.md, Computing one decision per affected hold',
    needs: { ...BEHAVIOUR, types: 2, exemplar: 2, real: 5 },
  },
  {
    id: 'held.serial-updates',
    says: 'One generation has at most one acquire, update or release in progress. Supersession retains the latest target. A skipped update keeps its baseline. A started superseded update requires restoration, even back to the same arguments. If settlement cannot be observed, the host blocks the slot and abandons the handle without racing the update with release.',
    from: 'docs/held-finished.md, From desired state to effects',
    needs: PROTOCOL,
  },
  {
    id: 'held.confirmed-handoff',
    says: 'Replacement waits for published, confirmed release. Uncertain ownership blocks automatic replacement for this declaration until exit. Uncertain covers a teardown that was given up on. Late or repeated settlements cannot pay a different debt. A clean failure requires different valid arguments before retry.',
    from: 'docs/held-finished.md, Failure and recovery',
    needs: PROTOCOL,
  },
  {
    id: 'held.operation-owner',
    says: 'Each acquire, update and release invokes its adapter at most once and pays its debt once. Exit revokes queued acquisition, including a short hold. The host observes actual settlement independently of port acknowledgement and retains responsibility for late handles even after a port fault. A failed release or uncertain cleanup is reported even if its landing cannot publish or a store unit skips its handler.',
    from: 'held-at-the-edge RFC §6.4, docs/held-finished.md, Who can start and finish a call',
    needs: PROTOCOL,
  },
  {
    id: 'held.declared',
    says: 'What a state holds outside the kernel is declared on it as an acquire and a release. It is acquired after the step that enters the state commits, unless it has been left before invocation, and released on retirement or exit. Its `args`, where given, runs synchronously and returns plain data with no cycles and nothing that could be awaited: one that throws, returns a thenable, or returns a non-plain value or cycle is reported as a defect and the hold is not acquired.',
    from: `${RFC} §11.2, what is left 1`,
    needs: { ...PROTOCOL, exemplar: 2 },
  },
  {
    id: 'held.released-in-order',
    says: 'Leaving a state first aborts what it was still acquiring, in the order declared, then releases what it holds, in the order each came to be held. What is still being acquired is released as it lands, in no order of its own. An outstanding update delays later releases on the same exit until it settles, skips or is given up on, and a borrow delays them until it ends or its instance is given up on, as it does its own. Everything the exit lets go of is told so at once. The host preserves a published exit’s release order when the gate closes, independently of other exits.',
    from: 'review of pull request 195',
    needs: BEHAVIOUR,
  },
  {
    id: 'held.release-is-awaited',
    says: 'A release is awaited, and whatever waits for its state to be gone waits for it, until it has settled or was given up on.',
    from: `${RFC} §2.6, §11.1`,
    needs: PROTOCOL,
  },
  {
    id: 'held.reports-while-held',
    says: 'Only the live adapter may report. Its generation reports from acquisition until failure or retirement. An update reports only during that operation. A postponed update report remains valid only while its revision is current. Each is handled as an event the state raised, and is judged when its turn comes: one reported after the state was left takes no step, and one that was kept is dropped if the state has been left by the time it is handled.',
    from: 'docs/design.md, What the contract has so far',
    needs: BEHAVIOUR,
  },
  {
    id: 'held.borrow-scope',
    says: 'Only work borrows, with `use(name, callback)`. It names a full hold of the state that declared the work or of a state above it, whichever states are active below. A started state has its own scope. A short hold is private, whatever layer it is asked through. A private or unknown name rejects as `HOLD_UNKNOWN` and is a defect. One path cannot declare a hold name twice, a short or unlisted hold included, and states beside each other can. The typed door gives each handle the type its shape declares. No step, selector, lifecycle handler or adapter is given `use`.',
    from: 'docs/held-finished.md, Visibility and typing',
    needs: { ...BEHAVIOUR, ...TYPES, exemplar: 2 },
  },
  {
    id: 'held.borrow-target',
    says: 'Work can borrow only the selection its input was chosen with: by `prepare`, before its change; at dispatch, for an answer without one and for a call whose author wrote `args`; at issue, for a call without; and as they are selected, for a write, a run and a load, whose polls keep it while their input does. Taking it runs no selector. It is never moved to another selection. A borrow waits for that revision alone, is granted only once a published step made it ready, and rejects as `HOLD_SUPERSEDED`, `HOLD_FAILED` with the phase and cause, which for arguments that threw is what their defect says, or `HOLD_LEFT` where it cannot be. An intermediate selection of one step, and one whose arguments recur after another was selected, are superseded.',
    from: 'docs/held-finished.md, Binding the request and Grant or wait',
    needs: { ...PROTOCOL, real: 5 },
  },
  {
    id: 'held.borrow-lifetime',
    says: 'A borrow lasts from just before its callback is called until what it returned has settled, and ends before `use` settles with the same value or error. What it returned is followed as what work returns is: every link of it outside whatever handler settles the one before. A release waits for every borrow of its instance and an update for none. The callback’s signal aborts when its work is cancelled, dropped or lands, or when the instance retires, and only retirement aborts `retiring`, once, before any borrow is waited for. Landing takes back what still waits, even while progress delays its step. Once work is cancelled or has landed it borrows nothing, which wins over an exit in the same step. Work that holds a borrow never waits for another: that rejects as `HOLD_BUSY`. Borrowing takes no step and writes nothing.',
    from: 'docs/held-finished.md, Grant or wait and Two cancellation scopes',
    needs: { model: 3, ...HOSTED },
  },
  {
    id: 'held.teardown-budget',
    says: 'What a system told to end has one deadline to end by: 10,000 ms after it was told, or `teardown.timeoutMs`. That is work that was dropped, the work of an answer with no `done` once whoever asked has gone, an acquire that was aborted, an update that was superseded, a borrow whose work has ended or whose instance retires, and a release with all it waits for. A stop or a drain gives all it waits for the deadline counted from its own request, `withinMs` after it where that is sooner. Of the deadlines that apply to one thing the earliest holds, through every phase it goes through, and nothing extends it: no later request, no phase, no close. A borrower still there `teardown.borrowGraceMs` after its instance retired, 1,000 ms or less where less is left, is reported once with its count, and is still waited for. A deadline is measured on the clock’s elapsed time, not on its wall time. Waiting for the store to be durable spends it and is not cut short by it. Work not yet begun by its deadline or by a close never begins, nor do an acquire or an update once they are told to end.',
    from: 'docs/held-finished.md, One budget and When permission to start ends',
    needs: { conformance: 1, model: 3, ...HOSTED, ...PACKAGE, ...PACKAGE_TYPES },
  },
  {
    id: 'held.abandonment-visible',
    says: 'What has not ended by its deadline is given up on, and is never counted as ended. A defect names its owner, its state, what it is, the phase and why, once. Every stop and every drain that waited for it lists it once in `gaveUp`, apart from the answers and writes it dropped, as it does a release that failed or could not be confirmed. What of a state was in doubt before the stop it lists as it leaves that state: first what never came to be held, as declared, and then the rest in the order each came to be held. Nothing is acquired in place of a hold that was given up on for as long as its state is there. A handle is never released while a borrow or an update still uses it: the releases behind it on its exit go on in order, and it is released once when the last user returns. A handle that arrives late is released once. What fails late is reported once, apart from the first report, or told to the work that waits for it where that is waited for itself, and nothing that ends late settles anything a second time. Work that never ends keeps no error that was reported of it, nor what that carries. `settled()` resolves once everything has ended or was given up on, so a closed system reports the same as defects.',
    from: 'docs/held-finished.md, Accounting after the deadline',
    needs: { conformance: 1, model: 3, ...HOSTED },
  },

  // ---- Timers ----
  {
    id: 'timer.belongs-to-its-state',
    says: 'A timer belongs to the state that declares it, whichever handler on or under that state set it. It is gone when that state is left or entered again, and an expiry for one that was taken back or set again is never handled.',
    from: `${GUARANTEES}, Cancellation`,
    needs: PROTOCOL,
  },
  {
    id: 'timer.taken-back-with-its-handler',
    says: 'Setting and taking back a timer happen in the order the handler wrote them, and are undone with the handler if it throws. A timer a step sets and then takes back is neither set nor taken back.',
    from: `${GUARANTEES}, Cancellation`,
    needs: BEHAVIOUR,
  },
  {
    id: 'timer.declared',
    says: 'A handler sets only a timer its state or a state above it declares, for the time it gives or else the time declared: a number of milliseconds, not negative and not infinite. Anything else fails the handler.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },

  {
    id: 'timer.keyed',
    says: 'A timer declared for each key is one timer for each key it is set for, each restarted or ignored on its own when set again, and expiring with its key. Taking it back with a key takes back that one, and with none every one. A timer that is one is set and taken back with no key, and one for each key with one.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'timer.named-by-shape',
    says: 'A handler sets only a timer its shape names on its state or one above it: one for each key with its key first, and with how long only where its shape says each setting says, which it then must; and takes one back with a key only where it is one for each key. A name typed `any` is set with how long or none, or with a key and then how long or none, and taken back with a key or none. Where the shape names its timers by an index signature, any text is one of them, of the kind it declares, and is set and taken back as that kind is, typed as text or as `any`. What expires is given the key and a scope that sets timers.',
    from: 'legacy type-tests, arms.ts',
    needs: TYPES,
  },
  {
    id: 'timer.built-by-kind',
    says: 'A state whose shape names timers defines them, and one that names none defines none. Each is built as its shape names it: `single` or `each`, with an `after` where the shape declares how long and with none where each setting says. Options that may be `undefined`, an `after` that may be, and options of type `any` declare neither. A key that is no option, a `whenArmed` other than restart or ignore, and a bare number or function do not compile, written out or held in a constant.',
    from: 'legacy type-tests, arms.ts',
    needs: TYPES,
  },

  // ---- Calls ----
  {
    id: 'call.after-the-handler',
    says: 'A call is made once the handler that calls it has returned and its change is made: its `args` is given the data as the change left it, in the handler’s unit, so args that throw fail the handler; it is launched when the step leaves, and undone with a handler that fails. What the step itself takes back, by a cancel, a restart or leaving the state that declares it, is never launched, so no work runs for it; a call launched by a step before is aborted. An exit calls as a handler does: what a state that stays declares is launched once the exit has returned, what a state it leaves declares is never launched, and an exit that fails has called nothing.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'call.when-pending',
    says: "Calling a `single` call, or an `each` under a key, while one is in flight or waiting does nothing and says so in the trace, or with `whenPending: 'restart'` takes that one back and launches anew. A `many` call is launched each time it is called. A call taken back never runs its `done`.",
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'call.concurrency',
    says: 'An `each` or `many` call with a `concurrency` runs that many at once, and the rest wait for a slot in the order called. One waiting counts as in flight.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'call.cancel',
    says: 'A cancel takes back what is in flight and drops what waits, once the handler has returned, in the order written among its calls: for an `each` the key named or every key, and for a `many` every one. No `done` runs for what it took back.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'call.belongs-to-its-state',
    says: 'A call belongs to the state that declares it, whichever handler on or under it called it: its `progress` and `done` run as handlers of that state while it is active, and leaving it takes back what it has in flight and drops what waits, oldest first. A call with no `done` whose work fails is a defect.',
    from: `${GUARANTEES}, Cancellation`,
    needs: BEHAVIOUR,
  },
  {
    id: 'call.declared',
    says: 'A handler calls only a call its state or a state above it declares, with a key where it is one for each key and with none where it is not; anything else fails the handler. A call is declared with a kind, work, functions where it has handlers, a `whenPending` only where it is no `many`, and a `concurrency` of a whole number at least 1 only where it is no `single`; a definition that declares one otherwise is not started.',
    from: `${API}, Def keys`,
    needs: BEHAVIOUR,
  },
  {
    id: 'call.named-by-shape',
    says: 'A handler calls only a call its shape names on its state or one above it, with what its shape says it is called with and nothing else: for one for each key its key first, then its input where the shape names one. It takes one back with a key only where it is one for each key. A name typed `any` is called with an input or none, or with a key and then an input or none, and taken back with a key or none. Where the shape names its calls by an index signature, any text is one of them, of the kind it declares, and is called and taken back as that kind is, typed as text or as `any`.',
    from: 'legacy type-tests, calls.ts',
    needs: TYPES,
  },
  {
    id: 'call.built-by-kind',
    says: 'A state whose shape names calls defines them, and one that names none defines none. Each is built as its shape names it, `single`, `each` or `many`, as work of the state’s own or as an ask of a state its net names, or of one it works out as it is made (`door.call-to-worked-out`): `whenPending` restarts or ignores and is not on a `many`, `concurrency` is a number and not on a `single`, and `args` is given the key, the input and the data as the kind has them and is needed where the ask does not take the input as it is. Its handlers are given the key only for one for each key, and the input, read-only, only where the shape names one; an ask’s `done` is given how the ask ended, and its `progress` each update the ask reports, in the order reported, in one step for each batch the host hands on, so one step a frame under a frame; each is handed on as reported, `undefined` included; it is typed as the ask’s `progress` as `Required` reads it, so marking that optional adds no `undefined` and a type that includes `undefined` or is `unknown` or `any` is kept as declared, and it is refused where the ask names no progress or names only `undefined`; work with no `args` is given the input. A call is asked by its handler under the key it names, so it names no `from` and no field as `each`.',
    from: 'legacy type-tests, calls.ts and own-work.ts',
    needs: TYPES,
  },

  // ---- The durability gate ----
  {
    id: 'gate.nothing-leaves-above-the-watermark',
    says: 'With a store that says how far it is durable, nothing of a step leaves before the store is durable past that step’s commit: no work is launched, nothing is sent or answered, and no reader is shown it.',
    from: `${RFC} §4`,
    needs: { ...PROTOCOL, real: 5 },
  },
  {
    id: 'gate.in-commit-order',
    says: 'Steps are let go in the order they committed, and a step that is refused does not answer ahead of the step before it.',
    from: `${RFC} §4`,
    needs: PROTOCOL,
  },
  {
    id: 'gate.read-only-step-waits-for-what-it-read',
    says: 'A step that wrote nothing waits for the commit its snapshot was read at.',
    from: `${RFC} §4`,
    needs: PROTOCOL,
  },
  {
    id: 'gate.loss-is-reported',
    says: 'A commit the store says was lost has none of its outputs leave, has its asks end as failed with the reason, is reported as a defect, and stops the system.',
    from: `${RFC} §4`,
    needs: PROTOCOL,
  },
  {
    id: 'gate.stop-keeps-what-is-durable',
    says: 'A stop lets go every held step that is already durable, as it was, and drops the rest, each with why.',
    from: `${RFC} §4`,
    needs: PROTOCOL,
  },
  {
    id: 'gate.readers-see-what-left',
    says: 'A reader is given the configuration of the last step the gate let go, and never that of a step still held or dropped.',
    from: 'review of pull request 194',
    needs: { conformance: 1, differential: 4, real: 5 },
  },
  {
    id: 'gate.closed-gives-back',
    says: 'When the gate halts or is stopped, the runtime gives back what it has outside with no step: every signal is aborted, every remaining acquisition with a readable handle is released once it lands, and every timer is taken back, whether or not a step that was dropped had asked for it. A readable handle includes an explicit `undefined`. A missing or unreadable handle after a successful or ambiguous acquisition causes one defect naming the hold and the possible leak. The host skips user release and acknowledges any release requested by the kernel.',
    from: 'review of pull request 194',
    needs: { differential: 4, real: 5 },
  },
  {
    id: 'gate.closed-ends-asks',
    says: 'When the gate halts or is stopped, the runtime ends every ask it delivered that nothing has ended: as `lost` after a halt, and as `unconfirmed` after a stop. An ask has ended when an answer to it left, when a step that would have answered it was dropped, or when the runtime told the kernel its asker had gone, which ends it with nothing sent. If a loss reports a prefix beyond known commits, the open host may check `committed()` once. Without confirmation, held steps beyond prior durability are dropped as `unconfirmed` while the system closes as `lost`. So an ask ends once whether or not the kernel was stepped to a stop first, and whether its work was in flight or it was kept.',
    from: 'review of pull request 194',
    needs: { differential: 4, real: 5 },
  },
  {
    id: 'gate.loss-after-close',
    says: 'A store that says it kept less than a step that left on its word needed has lost what left, and that is a defect that says so whenever it is said: by a loss, by a stop, and after the gate has closed, where it halts a gate that had only stopped. How far that reaches is the last step that left, not what the store said after the gate closed: a step that was dropped never left, and losing it loses nothing.',
    from: 'review of pull request 194',
    needs: { conformance: 1 },
  },
  {
    id: 'gate.absent-without-a-watermark',
    says: 'With a store that only commits, a step’s outputs leave when its commit returns.',
    from: `${RFC} §4`,
    needs: BEHAVIOUR,
  },
  {
    id: 'gate.prefix-equivalence',
    says: 'For every schedule of syncs and every crash point, with the store coming back to R, every output that left came from a commit at or below R, and the outputs are an exact prefix of what a store durable on return gives on the same inputs taken in the same order for the steps that were kept.',
    from: 'held-at-the-edge RFC §5.5',
    needs: { model: 6, differential: 6, package: 6 },
  },
  {
    id: 'gate.watermark-order',
    says: 'On a store with a watermark, `left <= durable <= committed` holds at every point while the gate is open, and each of the three numbers only rises; non-finite commit or durable values never release unsynced steps. A deeper loss known before release supersedes an earlier queued confirmation or loss. Each interrupted replay accounts for exactly the steps just published, even at the same or a lower watermark. Closing preserves verified confirmations. An older read still depends on earlier steps of this host, including those that already left.',
    from: 'held-at-the-edge RFC §5.5',
    needs: { conformance: 6, model: 6, differential: 6, package: 6 },
  },
  {
    id: 'gate.host-asks-sync',
    says: 'A watermark store with `Store.sync` gets at most one outstanding request. The host asks for waiting outputs every `turnSteps` steps (default 64) in a long turn and for pending writes at a held-step bound, at `stop()` or when the input queue drains, even with work still pending. The target covers every earlier step blocking publication, including a higher commit before an older read snapshot. A partial report keeps the current wait. A full report allows the next flush before queued publication. Steps still leave in order.',
    from: 'held-at-the-edge RFC §5.5',
    needs: { model: 6, differential: 6, real: 6, package: 6 },
  },
  {
    id: 'gate.sync-bounds',
    says: 'A watermark store, including one without `sync`, has configurable time and held-step bounds. The defaults are 1,000 ms and 1,024 steps for a warning, 30,000 ms and 16,384 steps for shutdown. At a soft bound the host reports a defect and refuses new outside asks as `unavailable`, naming the bound. Sends continue and late confirmation can still succeed. When the soft timer fires, the host arms `hardMs - softMs` before calling `onDefect`. A late soft timer delays the hard deadline by the same amount. A slow callback consumes that interval. Wall clock jumps leave both timers unchanged. Equal time bounds use a single timer. A blocked thread cannot run timers. At a hard bound, or if `Store.sync` throws or rejects, the gate stops with one defect. A program `stop()` asks for a final sync and spends at most the soft time waiting for durability across successive targets. A clock that throws as it is read for a bound, or as its timer is set, costs that bound and is reported. Nothing that the store confirms waits for it, and a timer that it set all the same is heard by nobody.',
    from: 'held-at-the-edge RFC §5.5',
    needs: { differential: 6, package: 6, types: 6 },
  },
  {
    id: 'host.step-ended-lost',
    says: "A store’s `step` may end `{ kind: 'lost', durable, why }`; the host gives the gate `lost` at `durable` in the same turn (closing as a loss, not a stop), raises only the loss defect and not a failed-commit defect, ends open asks `lost`, rejects the step’s `send` with `CommitFailed` (`kind: 'lost'`), notifies `onClose` with a reason beginning `lost: `, and tells a failed `start`’s `taken(false)`.",
    from: 'held-at-the-edge RFC §5.5',
    needs: { differential: 6, package: 6 },
  },

  // ---- Drain and stop ----
  {
    id: 'drain.waits-for-everything',
    says: 'A drain of an owner ends only when every piece of work and every release under that owner has settled or was given up on, or the system has closed. It lists what was given up on while it waited. What was given up on before it was asked for is owed by nobody any longer: it was a defect then, and this drain does not wait for it. It lists it only where that is a hold of a state that this drain leaves, since such a hold is in doubt for as long as its state is there.',
    from: `${RFC} §5.1, §11.1`,
    needs: PROTOCOL,
  },
  {
    id: 'drain.launches-nothing',
    says: 'Nothing under an owner that is draining is launched.',
    from: `${RFC} §5.1`,
    needs: PROTOCOL,
  },
  {
    id: 'drain.stop-is-never-refused',
    says: 'A system that has taken every step its limit allows still takes a stop.',
    from: `${GUARANTEES}, Handle semantics`,
    needs: BEHAVIOUR,
  },

  // ---- Handles ----
  {
    id: 'handle.is-an-address',
    says: 'A handle names a place, not one run of it: read while nothing runs there it gives nothing, an ask to it ends as unavailable, and it reaches whatever is started there next.',
    from: `${GUARANTEES}, Handle semantics`,
    needs: BEHAVIOUR,
  },
  {
    id: 'handle.root-is-a-root',
    says: 'What is told, asked or forwarded to as `{ root }`, as a name of a net is, reaches only a state an input started that runs at that address. Where one another started runs there it reaches nothing: what is told it is a defect naming the address and its starter, and what is asked of it is `unavailable`, saying the same. Where nothing runs there it is as an address is: what is told it is ignored and what is asked of it is `unavailable`. Text reaches whatever runs at its address, as it always has. An ask given to the kernel says it is so with `root: true`, and any other value is no ask.',
    from: 'clean-room review 6249237549 on pull request 225, and the coordinator’s decision on it',
    needs: BEHAVIOUR,
  },
  {
    id: 'handle.stop-is-its-own',
    says: 'Stopping a top-level state stops it and everything it started, and nothing else.',
    from: `${GUARANTEES}, Handle semantics`,
    needs: BEHAVIOUR,
  },
  {
    id: 'handle.stop-leaves-in-order',
    says: 'A stop leaves every state on a path, innermost first, as a move out of them would, and a stop of everything stops what was started last first. It says once that it has finished, when nothing it left is still owed, naming what it gave up. A state its starter stopped is said to have ended as the step ends that gives back the last of it, after what that step takes back.',
    from: 'docs/design.md, A step',
    needs: BEHAVIOUR,
  },
  {
    id: 'handle.typed',
    says: 'A handle carries what its state is written against. A system starts it with the fields its shape marks as given, every one and of its type, and with nothing where it marks none; sends it only the events it takes; asks it only what it answers, with the arguments declared, and is told the declared answer and the declared progress; and reads it as its shape says, so that a field of one state is read once the reader knows, by `at` or `within`, that it is in that state or one inside it.',
    from: `${LEGACY_TYPES}/starts.ts; ${LEGACY_TYPES}/internal.ts; ${LEGACY_TYPES}/within.ts`,
    needs: TYPES,
  },
  {
    id: 'handle.component-reads-and-sends',
    says: 'A component reads a state the window runs by its name, and sends it the events it takes: a name the window does not run, an event the state does not take and a field of a state it may not be in do not compile, a state another started may not be running, and a component has no way to ask.',
    from: `${LEGACY_TYPES}/vue.ts`,
    needs: TYPES,
  },

  // ---- The host ----
  {
    id: 'host.callbacks-contained',
    says: 'A callback the host gave that throws, its trace, defect report, log, subscriber, peer or view host, never ends a step early and never keeps the outputs behind it from leaving.',
    from: `${GUARANTEES}, Trusted-host boundary`,
    needs: HOSTED,
  },
  {
    id: 'host.faults-bounded',
    says: 'The host tells `fault` of every callback that threw, and keeps what the latest hundred threw alone, so one that throws at every step does not grow it for as long as it runs.',
    from: 'review of master at 1a3ca389',
    needs: { differential: 4 },
  },
  {
    id: 'host.stop-settles-its-own',
    says: 'The promise a stop gives settles when that stop has finished, with what that stop gave up. A stop can carry a number as its token, and the kernel says it again when that stop has finished, so each settles as itself, with what it gave up alone. A stop asked for while cleanup of an earlier one is still under way waits for that too: a stop of everything for all that is owed as it is taken, whoever let it go, and a stop of an address where nothing runs now for what is still departing there. A stop of what does run at its address waits for that run and no earlier one. A stop with nothing owed settles at once. A drain settles as itself with its own token. A stop or a drain given as an input settles nobody’s promise, whatever token it gives, and leaves the time bound of a stop somebody waits for as it is. A stop of everything and a stop of one state are told apart whatever the state’s address is, the empty one included.',
    from: 'review of master at 1a3ca389; review of pull request 298; docs/held-finished.md, One budget',
    needs: BEHAVIOUR,
  },
  {
    id: 'host.time-never-goes-back',
    says: 'The time a step is given is never earlier than the time the step before it was given. An input whose time is no finite number is given the time of the step before it.',
    from: `${GUARANTEES}, Trusted-host boundary`,
    needs: BEHAVIOUR,
  },
  {
    id: 'host.limits-are-counts',
    says: 'Each limit is a whole number or no limit at all: a budget and a depth of asks of at least 1, a number kept and a number of steps of at least 0. A configuration is not made with one that is not, so a step that is halted has run a handler and is logged.',
    from: 'docs/design.md, What a step takes from outside',
    needs: BEHAVIOUR,
  },
  {
    id: 'host.step-limit',
    says: 'Past the limit on steps no handler runs and nothing but a stop is a step. A start, an event and an ask are refused with no log, the first of them as a defect, and an ask ends as unavailable. What was launched before still settles, with no handler and no step, and the asker of an answer it belonged to is told unavailable.',
    from: 'docs/design.md, What a step takes from outside',
    needs: BEHAVIOUR,
  },

  {
    id: 'host.delivery-wraps-its-steps',
    says: 'A step an ask given a delivery begins, and each step the settling of its answer’s work begins, is run inside that delivery by `deliver`, and run once whether `deliver` runs it, throws before or after it, runs it twice or never: what an answer reads of its delivery as it prepares is what it reads as its work is done. A step nothing delivered began is run in no delivery. The work of a kept ask is done in its own ask’s delivery, and its `prepare` in that of the input whose step released it.',
    from: PARITY,
    needs: HOSTED,
  },
  {
    id: 'host.keeps-nothing-for-what-ended',
    says: 'The host keeps nothing for what has ended: once an ask is answered and its work has settled, nothing of its delivery is kept, and once the system closes, no delivery, nothing gathered for a frame and no one it told it closed is, while the system itself is still held.',
    from: 'review of the runtime’s delivery and frames',
    needs: PACKAGE,
  },
  {
    id: 'host.progress-once-a-frame',
    says: 'Given a frame, one is asked for at a time, and what each piece of work reports before it comes is one input, its updates in the order reported, taken when the frame comes; what settles hands over what it reported first, and what is aborted reports nothing more, what it had reported for the frame included. A frame that cannot be asked for is a fault, and what was reported is handed over at once. Without a frame, each update is an input of its own. The final batch reaches the asker before settlement, including for asynchronous work. A stop or departure from that callback can still abort the work.',
    from: PARITY,
    needs: HOSTED,
  },
  {
    id: 'host.send-settles-when-its-step-left',
    says: 'What is sent settles once the step it began has left, so what is read then is what that step left or later; once it is taken where it begins no step; and once the system has closed, taken or not.',
    from: PARITY,
    needs: { ...HOSTED, ...PACKAGE },
  },

  // ---- The log ----
  {
    id: 'log.one-for-each-step',
    says: 'Every step taken is logged once, with what began it, what changed, what left and how it ended.',
    from: `${GUARANTEES}, Atomicity and delivery`,
    needs: BEHAVIOUR,
  },
  {
    id: 'log.carries-no-payload',
    says: 'What one system sends another to tie their logs together carries no event, no ask’s arguments and no answer.',
    from: `${GUARANTEES}, Cycle and deadlock boundaries`,
    needs: HOSTED,
  },
  {
    id: 'log.cause',
    says: 'Where an event a handler raised, told or reported is handled in the step that handler ran in, its entry in the log names that handler’s entry by its place, and an entry names no other.',
    from: 'core-kernel parity, item 7',
    needs: BEHAVIOUR,
  },
  {
    id: 'log.origin',
    says: 'An event or an ask may be given an `origin`, and the entry of the handler that takes it carries it, kept or not; the runtime gives one where it has one, for what arrives from another system its tie. An origin is plain data as an input is, frozen through with the input.',
    from: 'core-kernel parity, item 7; held-at-the-edge RFC §5.3',
    needs: BEHAVIOUR,
  },
  {
    id: 'log.since',
    says: 'The entry of a handler of what work gave or reported, own work, a read or an answer’s, says the step the work was launched in, and that of a timer’s expiry the step it was set in.',
    from: 'core-kernel parity, item 7',
    needs: BEHAVIOUR,
  },
  {
    id: 'log.sent',
    says: 'A step’s log lists what the step sends out of the system, in the order of its outputs: each tell of a peer with the peer and its event’s type, and each answer with its asker and `ok` or the kind it failed as, never a payload. Progress handed to an asker leaves the system too, but in no step, so no step’s log lists it.',
    from: 'core-kernel parity, item 7',
    needs: BEHAVIOUR,
  },

  // ---- The door ----
  {
    id: 'door.load-asks',
    says: 'A load may say what it asks and of whom, `load(to, ASK, { from?, each?, args?, progress?, done })`, and the door makes it the work that asks. What `args` makes is the ask’s arguments, and may be left out where `{}` is a value of them, as of an ask that declares none and of arguments whose every field may be left out, and is written everywhere else, a union with `undefined` or `void` included; left out, or written `undefined`, which is no function, the answer is handed `{}`, as by every form that asks, where `undefined` written as what work’s `ask` asks with is handed on as it is; `progress` is handed what the answer reports while it is worked out; `done` is handed how the ask ended, its answer or its refusal, typed by the ask. A name, or an ask, the net does not have is refused at compile time.',
    from: 'legacy docs/api.md, loads; apack’s 23 loads, each of which asks another state',
    needs: { ...TYPES, exemplar: 2 },
  },
  {
    id: 'door.call-to-worked-out',
    says: 'A call written as an ask may work out whom it asks as it is made, `kind((from) => to, ASK, { … })`: `from` gives the data as the change of the handler that called it left it, read-only, the key of one for each key, what it was called with where the shape names something, and `child(name, key)`, which gives a state this state or one above it starts as a handler’s `child` does, and fails the handler that called it for a name none starts. What it gives is asked as a fixed `to` would be: a child at the address it holds, in a net a name of it or `{ peer }` of one of its peers, and outside one text or a peer, held to nothing. One that names nothing running is answered `unavailable`, as every ask of nothing is. The ask, what it is given, how it ends and what it reports are held to every target `to` may give: an ask each of them answers, a value each takes, and an end and a report as any of them gives. What `child` gave beside text or a peer outside a net is refused, and so is text in a net that may be any text, as for every form held to one target’s types; `from` gives no key to a call that is no `each` and no input to one called with nothing.',
    from: 'apack’s editor saving a file by asking the tab that holds it, and a pack pushing to the remote its settings name',
    needs: { ...TYPES, exemplar: 2 },
  },
  {
    id: 'door.draft-edits',
    says: 'Wherever a handler gives a change it may give an edit of a draft instead, `{ data: (draft) => { … } }`, alone or with a move into a state that needs nothing given. The door presents the plain parts of the data as lazy per-path copy-on-write drafts, runs the edit and gives the kernel the fields it changed, each sharing every part the edit did not touch with the value it had, at any depth and without the stack. A value reached twice is a value, not a cell: an edit through one place changes that place alone and leaves the other place as it was (matching a tree-copied plain model by value). A directly called handler finishes its own draft before returning. Changed rows are plain and editable, including through explicit aliases. Unchanged branches stay frozen. A direct call can inspect a newly assigned container once, even if discarded. A literal move can skip discarded draft values. A computed destination runs once after capture of every changed field and filters only the assignments to state. A raw handler can forward a saved patch with its original destination. Caller-added fields are validated against the final destination. Capture validates the edited copy independently. Returning the original change reuses the draft result before those edits. An edit that gives something back or removes a field fails its handler. A draft’s fields are typed writable, so a list that was read, which is not, is not assigned into one, though it may be given as a field’s value beside it: a change takes what was read. An object that was read may be assigned, as a read-only object goes wherever a writable one does; it is frozen, so changing it in that edit fails the handler, and a later edit is handed a copy.',
    from: `${API}, data; held-at-the-edge RFC §7, decision 4`,
    needs: { ...TYPES, exemplar: 2, ...PACKAGE },
  },
  {
    id: 'door.draft-cost-follows-touched',
    says: 'A nested edit by draft finishes from the paths written and walks only touched nodes and freshly written values, never untouched subtrees: editing a nested field beside 100 and beside 100,000 untouched objects takes less than three times as long at the larger size and touches zero untouched sibling subtrees, while agreeing by value with a tree-copied plain model across seeded shared graphs.',
    from: 'held-at-the-edge RFC §7, appendix A.5, decision 4; execution plan, row 10',
    needs: { package: 5 },
  },
  {
    id: 'door.short-hold',
    says: 'A short hold (`holds: (hold) => ({ name: hold((data, { signal, report }) => cleanup) })`) is a contract hold whose `args` passes the state’s data, whose `acquire` receives `{ signal, report }` with no `tell` and returns a cleanup function or `undefined` (synchronously or via a promise; anything else is a defect). A signal lives as long as the call it was handed to: a contract hold’s acquire signal ends when `acquire` lands (held by `checks/differential/host.test.mjs`, where an acquired contract hold’s signal is not aborted on `close()`), while a short hold’s function is the whole hold so its signal lives until the hold is let go. Retirement or close aborts the short hold’s signal once, even when an earlier update delays its cleanup. The host waits for asynchronous cleanup. Failed setup revokes reports before abort listeners run. Exit during acquisition also aborts once. A hold that needs to tell a peer reports an event to an `internal` handler, which tells. The hold of a state left in the step that enters it is never acquired, and nothing of it is released.',
    from: 'held-at-the-edge RFC §6.3, decision 5',
    needs: { ...TYPES, exemplar: 2, real: 5 },
  },
  {
    id: 'door.define-net',
    says: '`defineNet<N>(options?)` declares a net once with its runtime `peers` and optional `resolve`, returning a frozen `DefinedNet<N>` invariant in `N` whose `net.define(name)` inherits the named state’s `events` and `asks` from `N` and whose `net.state` defines any state in `N`, sharing `peers` and `resolve` across both without repeating `<N>` or `{ peers }`. Unknown or union state names, wrong peer names, wrong asks, and assigning one net or net definer to another net type (including via conditionals or arrays) are refused at compile time. `AnyNet` exposes read-only metadata across nets. Explicit `DefinedNet<any>` permits erasure. The package exports `NetDefiner`, `NetStateBuilder`, `NetNamedBuilder`, `NetDefineBuilder`, and `GivenField` so downstream code exporting `net.define(name)`, `net.state<S>()`, destructured net builders, `{ ...net, name: "app" }`, or `{ x: givenOf<T>() }` compiles cleanly under `declaration: true`.',
    from: 'held-at-the-edge RFC §6.3, §11 (#237); execution plan, row 7',
    needs: { ...TYPES, exemplar: 2 },
  },
  {
    id: 'door.cleanup-waited',
    says: 'When a drain resolves with the system still open, and lists nothing as still running or not confirmed given back, every cleanup registered while work was running or draining has settled, but for what was given up on before that drain was asked for, which was a defect then: a short hold’s returned cleanup on release, and every cleanup work registered with `defer` before settling, run sequentially last-first with each awaited before the next, whether the work ended or was dropped. While any such cleanup is pending and has not been given up on at its deadline, a drain’s promise and `settled()` stay pending and `idle` stays `false`. A `defer` called after its work has already settled runs its cleanup at once, in order, with errors reported as defects and no unhandled rejection, and does not hold `settled()` or `idle`. A cleanup that rejects is never an unhandled rejection: a short hold’s cleanup or a dropped work’s `defer` raises a defect, and a finished work’s `defer` fails the work. If delivery loses its consumer, the host reports the cleanup failure once.',
    from: 'held-at-the-edge execution plan, row 7',
    needs: { real: 5 },
  },
  {
    id: 'door.work-defers',
    says: 'Work is given `defer(fn)`: what it defers runs one after another, last first, each awaited before the next, and once, when the work ends or is dropped, whichever is first, and `defer` gives a way to take it back. A failing cleanup fails the work once all cleanups settle, with the first failure where several fail. An active `done` can still receive that failure after `gone()` aborts the signal. If the outcome is dropped, each failure of the work that the host launched becomes one defect of the state, though a cleanup after it never ends, with no unhandled rejection. What that work calls by itself has its failures told by nobody then.',
    from: `${API}, work; held-at-the-edge execution plan, row 7`,
    needs: { ...TYPES, exemplar: 2 },
  },
  {
    id: 'door.entered-steps',
    says: '`entered` runs as its state is entered, inside the move that enters it, on every entry: it is the contract’s `setup` (logged as `entered`), and what it gives is a change, which may be an edit of a draft. It gives no function: the compiler refuses one, saying that what is undone as the state is left is given by its `holds`, and one given as it runs fails the step that entered the state. A state has no `setup`: the compiler refuses one, and the door refuses one as the definition is made, each naming `entered` and `holds`.',
    from: `${API}, setup; held-at-the-edge RFC §6.3`,
    needs: { ...TYPES, exemplar: 2 },
  },
  {
    id: 'door.children-typed',
    says: 'A shape may say what a state starts, `starts: { name: State | Each<State> }`, and a definition of that shape defines each of them and no other, as the state the shape says and one for each key where it says `Each`. Once any state of a shape says what it starts, one whose own shape says nothing starts nothing; only where no state of it says may any start any. A builder whose result is typed as the table the shape says, and holds another name besides, is not seen by the compiler, and starts that name too. `child(name, key)` then takes only a name started on this state or one above it, a key where it is one of many and none where it is one, and gives a `Started` typed as that state, by the shape alone, in a net and outside one alike: an address held apart from text, which is never put in its place, and whose text a program that means it reads as `started`. A name typed `any` may be any of them, so it takes a key or none, and gives an address typed as no state in particular. Where the shape names what it starts by an index signature, any text is one of them, of the kind it declares, and takes that kind’s key, typed as text or as `any`. What is told it, what work asks of it, with what and for what answer, and what `forward` hands it are held to what that state takes and answers, and what reading it gives to its value. What `child` gave beside text or a peer is refused, in a net or outside one, even where that state would take it. A system’s `sys.child(handle, name, key)` and a window’s `child(name, key)` are typed the same way, a name typed `any` included, and so is what each reads; each gives a handle that is its starter’s to stop, which a system’s `stop` refuses. A load, and a call whose `to` is written as a value, names whom it asks as the definition is built, where there is no `child`, so neither asks a state another started that way: in a net whom it asks is a name of the net or a peer, and outside one what `child` gave is refused there, as beside every address held to nothing; a call asks one by working out whom it asks (`door.call-to-worked-out`).',
    from: `${API}, starts`,
    needs: TYPES,
  },
  {
    id: 'door.names-one-way',
    says: 'In a net a peer is told and asked by its name, as a state of the system is, and the name is resolved the same way; `{ peer }` is taken as well. Every other name of the net names a state an input started, and is told and asked as a root, so a state another started at that address is never reached by it (`handle.root-is-a-root`). What a definition says it can reach names every peer of its net and nothing else, so in a net with no peers it names none, and a name that is both a state of the system and a peer of it is refused. The compiler holds what it sees of the record, a state of the net in it included; a value wider than it sees is held at run time, where a name is a peer only if it is listed as `true`. A system runs no name as both, the states that states start included. Where a caller starts a state it is refused, and the start throws: a definition naming a state of the system or its own address as a peer, a state under the name of a peer or of one a running state’s definition says is a peer, and a peer under the name of a running state. A state another started is held to the same in the step that started it, and in each that changed it, since a state may be started again at the address another ran at: as the host takes that step it tells the runtime what the step changed that runs, and the runtime finds its definition through the `starts` of the states on its starter’s path. Its start was the step’s, so it is a defect, and the state a caller started that it runs under is stopped, with everything under it, before the host takes anything else; where one step makes several such stops, they are taken in the order the step changed what was refused under each. A tell or an ask a state makes of a peer under the name of a running state, one made in that same step included, reaches neither: a tell is a defect and an ask is `unavailable`. A state told by its address in the very step that started it is told before the system knows of it.',
    from: 'apack’s 44 `tell({ peer }, …)` and 10 `broadcast` sites',
    needs: TYPES,
  },
  {
    id: 'door.resolved-once',
    says: 'In a net each name a definition hands on is resolved once, whatever its state declares: calls, timers for each key, both or neither. A `forward` to a peer, by its name or as `{ peer }`, asks that peer at the name `resolve` gave; one to any other name of the net asks it as `{ root }` at the name `resolve` gave; and so does a forward that a two-phase answer’s `done` gives. A `tell` and what work asks, of a peer by its name or as `{ peer }`, are handed on the same way, and `resolve` is called once for each name each of them is handed.',
    from: 'review 6252915042: a forward to a peer, from a state that declares calls or timers for each key, asked `pack/pack/svc`',
    needs: { exemplar: 2 },
  },
  {
    id: 'door.matches',
    says: '`Matches<T, C>` holds a state to a contract both ways: every event the contract names and no other but those it allows, with the same fields; every ask with the same arguments, answer, refusals and progress, and no other; and, where the contract says, what it reports and what it must be given. What does not match is said in a sentence naming each thing that differs, and an ask of either whose arguments are `undefined` or `void` alone in a sentence naming the fix, to declare none. What is no state, a state that takes any event or answers any ask, and a contract of `any` or `never` are each said to be so, and never match. What the states a state starts report is no event of its contract.',
    from: 'legacy type-tests/matches.ts',
    needs: TYPES,
  },
  {
    id: 'door.circle-at-compile',
    says: 'A follow’s `updated` and a load’s `done` and `progress`, written through the door, do not compile where their types prove the kernel reports them as a circle: the change they may return surely sets a field the declaration surely names in `from`, with no move or a move to a state inside the one that declares it, its `args` gives neither `null`, `undefined` nor `false`, and it is not declared for each key. What it says names the declaration, by its kind and the name it is written under, the field, and what to write instead: set the field in the done of a call, which a later step takes. The one change refused that the kernel takes with no defect sets the field to what it held, or leaves `args` giving what it gave. A field that may be left out, as a `Partial` helper gives, an `args` that may ask for nothing, a declaration with no `args`, a declaration for each key, the field `each` names, an edit of a draft, an internal event the delivery raises, a move that may leave the state and a `from` the types cannot read all compile, as they do without the rule, and excess fields and a draft’s types are checked as they are without it. Every follow and load apack declares compiles as it is written.',
    from: 'round 2, the circle rule caught before run time',
    needs: TYPES,
  },
  {
    id: 'door.package-types',
    says: 'The package gives the types a program reads a state by: `ShapeOf`, `EventsOf` and `AsksOf`, each exactly what the state declares, `AnyState`, `StateContract`, `Read`, `HandleOf`, `ChildOf` and `BoundTo`.',
    from: 'apack’s imports from the root entry',
    needs: TYPES,
  },

  // ---- The graph analyser ----
  {
    id: 'graph.found-by-type',
    says: 'A definition is found by its type, the `State` the door’s `state` and `defineNet` give, however the call that makes it is written: through an alias, a factory or a builder held in a variable. A call is not found by its name.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.definitions-found',
    says: 'The definitions `findStateDefinitions` lists in a file are those `analyseGraphs` reads a graph of, each where that graph is, and those it skips, each with the directive that skips it, in the order they are written. A call is one by what it makes and what it calls, whatever it is handed, and each is a call of the program it was found in.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.keys-said',
    says: '`STATE_KEYS` says every key of a definition the contract has and what it holds as the contract types it, where a step is handed its scope, and every option of each kind of entry in the group its type puts it in: run in a step, with where it is handed its scope, a function of the state’s data, run outside any step, or a value. It says each key the door takes that the contract has not, `entered`, as the door types it: a step, with where it is handed its scope. The analyser reads what each table hears with from it.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.builders-read',
    says: 'A builder is read written as an arrow that is its table, or for `write` and `run` its call, as an arrow with a body, as a method and as a function, wherever each value it returns is a table written out, or for `write` and `run` a call, and what is read of it is what is read of the arrow that is its table. What it returns in more than one place is each read, and an entry written the same way in two of them is listed once. A `return` no run of it ends at is not read, as `graph.runs-read` says. A builder that names its own `this` or `super`, is async or a generator, returns anything else, can reach the end of its body, or never returns, by looping for ever or always throwing, is not read, and that is said where it is.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.runs-read',
    says: 'A function read where it is written, a handler, an answer, a builder, an `entered`, an `exit`, a function `initial`, a helper it calls and a getter it returns, is read by where a run of it can end: a `return` no run ends at makes no move and names no state, and a statement no run reaches tells and arms nothing. No run reaches what follows a statement that always returns, throws, breaks, continues or calls what is typed `never` other than on one branch of a condition or past a `?.`, a branch whose condition is decided the other way, a loop body whose condition is always falsy, what follows a loop that never ends but by a `break` and has none, a `catch` around what cannot throw, a `case` neither switched to nor fallen into (one whose value an earlier `case` has is never switched to), any `case` of a `switch` one of whose labels every run works out calls what is typed `never` (the first, and in a switch decided by literals each up to the one that matches), nor a `return` that a `finally` always ending otherwise overrides. A condition is always truthy where its type is `true`, a number other than `0`, a string other than `""`, a bigint other than `0n` or an object type no falsy value is assignable to, and always falsy where it is `false`, `0`, `""`, `0n`, `null` or `undefined`; a name is read by the type it is declared with, and `!`, `&&`, `||`, `??`, `?:`, `,` and `=` from their operands. Without `strictNullChecks` a name of any type may hold `null` or `undefined`, so only a value written out is always truthy. Any other condition takes either branch. What is read whole where it is written moves only where it returns, whatever a type annotated wider allows; what is read there in part or not at all moves where its type says as well.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.sure-throw-makes-nothing',
    says: 'A function run in a step that no run of returns, every run throwing, calling what is typed `never` or never ending, makes nothing, what a run of it did before the throw included: a handler, an answer, its `prepare` and `done`, a timer’s `expired`, what a declaration hears with, an `entered` and an `exit` call, arm, tell, ask, forward, raise and move nowhere, as the kernel undoes a handler that throws, and an `entered` that throws fails the move that entered its state. So does an answer, its `prepare` or its `done` every run of which that returns gives a refusal bare, which the kernel throws, and one that gives it beside a change makes what it does. A move fails the handler that made it where a state it enters fails as it is entered: one whose `entered` never returns, or every move of whose `entered` fails where no `entered` around it may move first; such a state is never the case, so every move into it enters it, and a move enters its target and the states that starts in, failing where any of them fails, so a state that may start in more than one child fails only where each of them does. So a handler or an `entered` every run of which that returns moves where that fails makes nothing, its move included, and one that may stay, or may move elsewhere, makes what it does. A `prepare` that makes nothing, or answers the ask itself on every run that returns, refusing, with `answered` or with `forward`, launches no work, so neither what the work does nor the `done` that runs as it settles is made. An edit of a draft that no run of returns sets no field, since the change it is fails with it, and nor does one given beside a move that fails; a write in one that no run reaches sets none either. A throw that may not happen keeps what was done before it: one on a condition, one a `catch` swallows, and a call of a function whose type says it returns, whatever its body does. An async function throws nothing as it runs, so what it does before a throw is made.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.complete-names-every-move',
    says: 'A graph that says it is complete names every move the kernel makes of its definition, under what began it, where the program’s values are what their types say: a handler of an event, an answer, the handlers of each builder under their labels, a load that asks among them, a timer’s expired, an `entered` once its state is entered, a `setup`, which the door refuses, read as the `entered` it is, and the state each part starts at. A change that is an edit of a draft is read as the change it is, alone or beside where it moves. Each move it names can be made.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.unread-is-said',
    says: 'What the analyser cannot read it says it could not, as a finding where it is, and the graph is then not complete. What that hides is what it could do from where it is, and nothing else.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.dead-is-said',
    says: 'A state nothing can enter, a timer nothing arms and a call nothing calls are each said, once, by what makes them so, and what is dead only because of it is said with it: what a timer’s `expired` does, and what a call’s `args`, `progress` and `done` do, the ask it makes among them. A timer or a call that a step arms or calls and then takes back, by leaving the state that declares it, is not armed or called by it (`step.withdraws-what-it-ends`): an exit’s where the state it runs as it is left is that state, is inside it, or is left only by moves that leave it too; and a handler’s where every run leaves it by its own move. A move is made whole, its exits with it; what a step queued is taken only until its budget halts it, so a timer or a call that only what is queued takes back is armed or called, and said as uncertain. Where a complete graph says so, the kernel running the program does not enter the state, arm the timer or launch the call’s work.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.reaches',
    says: 'Who a definition reaches is read from its handlers and its work, an `exit` and a hold’s `report` among them: a tell to a system, to a peer or to a child, an ask that work makes, a `forward`, which asks the same ask of whom it is given, a reload, an arm and a disarm, a call and a cancel, each naming who or what it reaches, and an `entered` among them. A name a net’s `peers` lists is a peer’s, and what `child` gives is the address of a state this one started; a `read` of it reaches nothing. A call that works out whom it asks asks each target the type of what its function gives allows, a state this one starts by the name it starts it under among them, and one whose function may give what names none, as text that may be any text, asks a target that is not read, which is said as uncertain. What a hold reports, whether written as an options table or a short hold function, is its state’s own. An arm in an `exit`, which the kernel refuses, arms nothing. A call of something else is not one of them.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.ask-cycles',
    says: 'Composed, a cycle of asks between systems is a defect that names each ask in it, from the first in order of their names, and is said where that ask is written, however the cycle is come into. Asks that meet without a cycle are not one, and nor is a cycle through a state that cannot be entered.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.peers-resolve',
    says: 'Composed, a tell to a peer, by `{ peer }` or by a name its net’s `peers` lists, reaches the state of that name on the other side: from a backend the window state wired as `surface:<name>`, and from a window the backend wired as `<name>`. A peer that no state is wired as is not said to be missing.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.typescript-range',
    says: 'The analyser reads with the compiler API of a TypeScript from 5.7 up to 7: it passes over one that has none, refuses, naming what it found, where none it can use resolves, and refuses a program made by a TypeScript other than the one it loaded.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.exits',
    says: 'The command fails under `--check` only for a defect, and under `--strict` for a defect, what is uncertain, a graph that is not complete, a definition skipped and a file with none. An advisory fails neither.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.circle-said',
    says: 'Where a follow’s `updated` or a load’s `done` or `progress` may make its own declaration ask again, which the kernel reports as a circle, the analyser says so: a defect where it reads the change setting a field `from` surely names, with no move out of the state, the `args` it reads giving something whatever it is given, and, for a declaration for each key, the field `each` names surely left alone; uncertain where it cannot read the change, the move, the fields, whether `args` may ask for nothing, or whether a change of a declaration for each key drops the key it was delivered for. What it says names the declaration, the field and what to write instead. A change that sets another field, a move that leaves the state, a declaration with no `args`, the field `each` names alone and an `args` that may ask for nothing say nothing.',
    from: GRAPH,
    needs: ANALYSED,
  },
  {
    id: 'graph.skipped-is-said',
    says: 'A definition that a `@ts-expect-error` over it or over one of its fields leaves unchecked is not read, and is said to be skipped, to `onSkipped` and on the command’s standard error. One inside a handler’s body or in prose skips nothing.',
    from: GRAPH,
    needs: ANALYSED,
  },

  // ---- What a program imports ----
  {
    id: 'package.asking-is-awaited',
    says: 'An ask a system makes is a promise of how it ends, the same as its `outcome`, and keeps a way to give it up.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.binding-follows-its-address',
    says: 'What a component is bound to is an address, not one run of it: through a stop it keeps the last it read, and it shows whatever is started there next.',
    from: 'held-at-the-edge RFC, section 5.7',
    needs: PACKAGE,
  },
  {
    id: 'package.binding-per-field',
    says: 'Each Vue installation publishes running status, identity and data of changed addresses together before ordinary subscribers run. A projection or effect failure leaves the other installations free to publish. The host receives the first failure. The first projection checks for a change of snapshot or run before attaching a reader. Keyed pending and armed tables track `Object.hasOwn` and `in` for all IDs. Absent `__v_raw`, `__v_isReadonly` and `__v_isShallow` expose Vue flags. `toRaw(table)` returns the frozen table unless `__v_raw` is active. The parent snapshot always contains the frozen table. Deep watchers keep following application keys named `__v_skip` or `__v_isRef`. Reading a flag that stops Vue traversal can also track sibling changes. Otherwise a component reading a state tracks each field of its data, its path, and what it has pending or armed separately, so a step that replaces other fields does not re-run what read only unchanged ones; `Bound.send` returns the promise `System.send` gives, rejecting on failure of its own commit and resolving on closure even without confirmation. While preparing an event, the binding replaces live views with frozen snapshots without reading accessors or tracking dependencies in the sender. Direct sends, bound sends and handler results resolve mirrors in the same pass as capture. A direct or bound send uses the first revision it observes of each mirror across its root, data and keyed tables. Nested sends observe independently. A provider can transform or repeat a send synchronously, or forward the original handle later. A handle queued in state in the same realm keeps its system, address and displayed run. Only capture is isolated. Provider and subscriber reads remain reactive, even after a nested send or a throw. On the tested Vue 3.5 versions, a plain counter update needs no new tracking effects or scopes after warmup. An original runtime send from the same installation needs no forwarding key. Enumerable inherited snapshot fields participate in deep watches. A raw projection and a transparent wrapper of its display share one observation in either order. A transparent wrapper forwarding keys and descriptors follows the mirror even with a separate target. A wrapper that projects different fields keeps its own identity history in that system. A failed inspection is delivered in turn. Unchanged live values do not wake watchers or rerun child arguments.',
    from: 'held-at-the-edge RFC, section 7',
    needs: { package: 6, types: 6 },
  },
  {
    id: 'package.wait-ends',
    says: 'A wait settles with what the state shows once its test holds, and is otherwise given up, saying why, when the state is not running as it begins or stops, when the system closes, when its test throws, when its signal aborts, or once as many steps that changed that state as it is bounded by have left with the test not holding; steps that changed only other states do not count. Once it has settled it holds nothing of the system’s or the signal’s.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.real-clock',
    says: 'A system the package makes with no clock runs on the real one: a step is given the time of day, a timer runs no sooner than it was set for, one taken back never runs and keeps no program from ending, and one longer than a timer of the platform holds is waited in parts. One made with a clock runs on that clock.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.window-frame',
    says: 'A window frame runs what it is given once: at the next paint while the window shows, at the next turn while it is hidden, and at a turn for what still waits for a paint when the window is hidden.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.commit-hook-sends-in-turn',
    says: 'What a store runs once a step has committed, still inside the step, may send: what it sends is taken after that step and in the same turn, before the call that began the step returns, with no step entered inside another and nothing scheduled for later.',
    from: `${API}, afterTransact`,
    needs: PACKAGE,
  },
  {
    id: 'host.store-runs-step',
    says: 'The store runs each whole step through one `step` operation that gives back `committed` with its number, `aborted`, or `unknown`, while `committed()` only reads. A throw from any member of the store is `unknown`. Each field of what `step` gives back is read once, and one that cannot be read is a throw like any other, but for `why`: the step ended as the store says, and what reading it threw is why. `checkStore` reads it the same way, once, and gives its system what it judged. Both `aborted` and `unknown` leave the configuration as it was before the step with none of its outputs leaving, report one defect naming the step, the reason and the state the step was for, close the system through the gate’s `stop` input at the last known durable number so every open ask ends `unconfirmed` and `onClose` begins with `aborted: ` or `unknown: `, take no input afterwards, reject an awaited `send` with `CommitFailed` carrying `kind` and `cause`, notify a failed `start`’s `taken` callback with `false` while still returning its handle, and produce no unhandled rejection for unawaited steps. The state is the one `step.input-names-its-state` says, whether the step failed before the store ran it or after. A stop of everything and a drain are for no one state, so their defect names none.',
    from: 'held-at-the-edge RFC §5.1',
    needs: { ...HOSTED, ...PACKAGE },
  },
  {
    id: 'host.simulated-ports-fail',
    says: 'The host turns a synchronous calls port throw into a fault, delivers a failed landing if needed and accepts at most one landing per call. The simulated store, clock and calls ports can fail at every member each port allows (`aborted`, `unknown`, throws before and after commit, throws from `committed`, `durable` and `watch`, duplicate and out-of-order watcher notifications, late and duplicate timer expiries, throwing timer cancellation, and failing work, acquire or release), with every fault chosen by the schedule so any run replays from its seed or choices, and unchanged schedules when no fault is enabled.',
    from: 'held-at-the-edge RFC §5.2',
    needs: { model: 3, differential: 4 },
  },
  {
    id: 'package.transact-wraps-step',
    says: 'Under `Options.volatile` (which replaces `Options.transact`, refused both at construction and by the types even on shared options, declaring the runtime’s built-in store volatile), one outer call of `volatile` wraps each whole step and each handler runs in a nested call inside it, counting one commit per committed step that ran a handler. A handler that throws rolls back its own nested unit while leaving earlier handlers of the same step intact, matching the kernel’s configuration; where that nested rollback itself throws, the outer call is not committed and the step ends `unknown` rather than as a handler cleanly refused.',
    from: 'held-at-the-edge RFC §5.1, §5.5',
    needs: { ...PACKAGE, real: 5, types: 6 },
  },
  {
    id: 'package.peer-port',
    says: 'A peer is a function, told the event and the step that told it, or a port, told its name, the event and that step as `origin`, so the port of a transport is a peer as it is.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.typed-peers',
    says: 'A system held to a net takes as a peer only a name the net declares, and none where it declares none or says nothing of peers, whether its `peers` is written optional or not, and the peer of a name is told that peer’s events, narrowed by their type and read: nothing in them is written, at any depth, and a list a field holds is not changed in place. A system held to no net takes any name, as a function or a port.',
    from: PARITY,
    needs: PACKAGE_TYPES,
  },
  {
    id: 'package.called-unbound',
    says: 'Every function a program gives the system or the testing kit is called unbound and typed `this: void`, so one that declares a `this` does not compile: what a step is run inside and the frame, a peer that is a function, what is told the system closed, what a wait asks of a state, how a run makes its events, what it is set up with, what holds after each step, what defects `defectGuard` and `fromEvents` expect, and what a window gives a frame. What a run has sent is handed over read. A port is an object, and its members are called as its methods, by `peer` and `attach` alike, on either kernel: a port written as a class is a port to both.',
    from: 'the door’s rule for what a definition gives, held of what a program gives the system',
    needs: { ...PACKAGE, ...PACKAGE_TYPES, real: 5 },
  },
  {
    id: 'package.typed-system-is-a-system',
    says: 'A system held to a net is a system: whatever takes one, joining two included, takes it.',
    from: PARITY,
    needs: PACKAGE_TYPES,
  },
  {
    id: 'package.stop-takes-its-own',
    says: 'A system’s stop takes the handle of a state an input started, or none, and does not compile with the handle of a state another started: the one `at` gives for an address `address` made, and the one a component’s `child` gives. That handle is read, sent to and asked as any other.',
    from: PARITY,
    needs: PACKAGE_TYPES,
  },
  {
    id: 'package.undeliverable-is-reported',
    says: 'A system’s `send` or `stop` of an address no state could ever run at, one no input started and no state an input started declares among what it starts, is a defect naming that address, and goes no further. One of an address where a state ran or may run, while nothing runs there, is no defect: a send is ignored and a stop has finished. What may run is read from the definitions the kernel took: a start it refused changes none of it, and one it has yet to take counts as one that may run. A stop of a state another started stops nothing and is a defect naming it and its starter. What a state tells, asks or forwards to by a name of its net reaches only a state an input started there: where one another started runs, a tell is a defect naming the address and its starter, and an ask is `unavailable` saying the same (`handle.root-is-a-root`).',
    from: 'owner’s decision on pull request 225',
    needs: PACKAGE,
  },
  {
    id: 'package.from-events',
    says: 'A run of events sends what it draws from its seed one after another, each once the step the one before began has left, on a system of its own, and holds what must hold after each step that changed anything. A run where it does not hold, or a defect is reported, sends nothing more and fails naming its seed, what it sent and what failed first. Each run is drawn from a seed of its own, one more than the run before. A state that takes an event with no way to make it, or takes none, is refused. The same seed sends the same events.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.from-events-given',
    says: 'A run of events starts a state whose shape marks fields as given with what it is given, and does not compile without it, with it of another type, or with it for a state given nothing.',
    from: PARITY,
    needs: { ...PACKAGE, ...PACKAGE_TYPES },
  },
  {
    id: 'package.template-types',
    says: 'A component’s template reads a state it took apart without `.value`, reads the field of one state only inside a `v-if` that says the state is there, reads a state another started only inside a `v-if` on it or through `?.`, and sends only events the state takes, with what they carry. Every other such line does not compile.',
    from: PARITY,
    needs: PACKAGE,
  },
  {
    id: 'package.defects-are-loud',
    says: 'A system made through the package with no `onDefect` reports each defect with one `console.error` call carrying its message, its ref where it has one and its error where it has one, and with no `onFault` reports each fault with one `console.warn` call carrying what was called and the error; a given `onDefect` or `onFault` is the only thing called, and a sink that throws is itself reported. `send` settles when the step has left and does not reject because a handler threw. `defectGuard({ expects })` and `fromEvents({ expects })` ignore defects `expects` returns `true` for and fail on any other.',
    from: 'held-at-the-edge RFC §5.4',
    needs: PACKAGE,
  },
  {
    id: 'package.address-matched-by-depth',
    says: 'Matching a changed address against started roots and checking whether an address could ever have run look up prefixes by the address’s depth rather than scanning every root ever started, keeping what runs apart from what ran: sending beside 100 and beside 10,000 live roots or stopped roots takes less than three times as long at the larger size.',
    from: 'held-at-the-edge RFC §7, appendix A.4; execution plan, row 10',
    needs: PACKAGE,
  },
  {
    id: 'package.peer-check-by-name',
    says: 'Checking whether a state’s address collides with a peer declared by another running state looks up by peer name and cleans up its reverse index when states stop, rather than scanning every state ever listed: starting a child beside 100 and beside 10,000 other children takes less than three times as long at the larger size.',
    from: 'held-at-the-edge RFC §7; execution plan, row 10',
    needs: PACKAGE,
  },
  {
    id: 'package.explore-one-system',
    says: 'Exploring one system through `@apackdev/state/explore` drives `runtime(core)` over `sim/`’s ports (including Row 2 store, clock and calls faults) under `@apackdev/orderings` without folding equivalent orderings (`reduced: false`, `scope: "one-system"`). Each exploration reports `orderings`, `complete` (false on failure, limit or sampling) and the distinct clock `times` visited across the scheduled model. Repeated choice prefixes must have matching ready lanes and labels. For deterministic scenarios, `replay` reproduces a failure from its plain `choices`. An unscheduled async fake left pending at rest or a postcondition waiting on further scheduled steps fails loudly. Unexpected defects and faults fail the ordering even when reported during the postcondition.',
    from: 'held-at-the-edge RFC §8, item 1; execution plan, row 13',
    needs: { ...PACKAGE, ...PACKAGE_TYPES },
  },
  {
    id: 'package.vue-router-sync',
    says: 'Bidirectional route sync (`@apackdev/state/vue-router`) reconciles a reactive router with a bound state without importing `vue-router` at run time, requiring a `vue-router` peer, or altering the state’s definition: it awaits the promise `Bound.send` returns so a host that commits later converges once its commit becomes durable, puts the route back to what the state says when a route-driven commit fails unless the caller takes over recovery, detects route-driven state changes through the underlying snapshot identity (`toRaw`) even when per-field tracking keeps `bound.state.value` identical, calls every spec callback unbound (`this: void`), supersedes stale navigations and sends, and stops cleanly on `stop()` or scope disposal. A completed replacement cannot trigger rollback while a newer observed navigation is pending. A displaced normalization allows one final correction after queued redirects settle. A nested slice needs `equal`. With `equal`, sync tracks the bound snapshot before projection and checks direct fields for mirrors without walking through application objects. Without it, setup throws or a later invalid projection stops sync and reports once. Active navigation errors are reported without stopping sync. Read refs explicitly in `readState` and return plain values. A later state move in the same or a later flush gets its own recovery. A guard may defer a route correction but cannot hold a newer independent state move behind it. When that move supersedes a failed send’s deferred rollback, sync reports the error once before navigating. A move visible as the guard finishes keeps its own history and recovery even if the state watcher runs later. Stopping sync inside `equal` discards the pending error and navigation. A synchronous state change in the error handler selects the destination. Each redirect destination has its own precedence. A duplicate first seen before a failing guard cannot hide that error. Sync waits for guards that can still redirect before offering recovery. A new state move or successful click, including a redirected click, supersedes that wait while preserving the active error. A failed redirect can end a replacement even if the cancelled push returns later. A subscriber that keeps making blocked moves gets at most four route sends. If it stops within three moves, the stable result can still normalize and follow a redirect.',
    from: 'held-at-the-edge RFC §7; execution plan, row 14',
    needs: { ...PACKAGE, ...PACKAGE_TYPES },
  },

  // ---- Decided as the direction, and not yet as part of the first build ----
  {
    id: 'start.from-rows',
    says: 'A system started from the rows a crash left launches again what was in flight, by the same path a drain is recovered by.',
    from: `${RFC} §11.1`,
    proposed: 'Follows from the three rules; nobody has decided it is in the first build.',
  },
  {
    id: 'pause.holds-launches',
    says: 'While a state that pauses is active nothing under its parent is launched; what is in flight settles, and what the configuration has come to ask for is started when the state is left.',
    from: `${RFC} §11.3`,
    proposed: 'Decided as a rule and not scheduled.',
  },
  {
    id: 'schedule.owes-one-run',
    says: 'A schedule that is paused owes at most one run for each trigger when it resumes.',
    from: `${RFC} §11.4`,
    proposed: 'Decided as a rule and not scheduled.',
  },
]
