# core

The kernel: [the contract](../contract/index.ts) as a pure function over plain data that is never written to. It
does what [the reference](../reference/index.ts) does, output for output, and differs only in what a step costs.
It was written from the contract, the design, the claims, the cases and the reference, and from no other kernel.

| File | Holds |
|---|---|
| `index.ts` | The configuration, the step, and the functions of a kernel |
| `definition.ts` | A definition, checked whole and read into the tables a step looks names up in |
| `gate.ts` | The gate: the steps that committed, let go as the store says how far it is durable |
| `value.ts` | What is plain and so read and frozen, and what is refused (non-plain values, cycles, and getters) |
| `map.ts` | The map every index is: a hash trie that shares what it does not change |

## What each structure costs

`n` is how many states run, `d` how deep one state's path is, `f` how many fields are declared on that path, and
`s` how many states one was started under, each by the one before. A map
lookup or change walks at most seven nodes of at most 32 slots, and then, where `c` keys have the same hash, a
balanced tree of those `c` in the order of the keys, at most `1.45 log2(c + 2)` deep. That is `log n` below. An
address and an asker's token are whatever a host passes, so they can be chosen to hash alike; what that costs is
the log of how many do, never their count.

| Structure | Is | Costs |
|---|---|---|
| The configuration | Twenty-two bindings, frozen | A step copies the bindings, not what they hold |
| `running` | A map from address to running state | `log n` to read or change one state |
| A running state | Its path as levels, its data as one flat record, what a reader is given | `d` to change a level |
| A level | One entry of a state: its timers, holds, work in flight, write, and what was kept under it | By what it owns |
| A level's `armed` | The timers a handler set, by name and then by key, each with the id of its entry | `log` of its names, then of its keys |
| A level's `slots` | For each call or keyed load with anything in flight or waiting: how many fly, a line of what waits by its number, and each key's ids | `log` of its names, then of what waits |
| `work`, `holds`, `timers` | Maps from the number an output named to its entry, which holds its depth | `log n` |
| `askers` | A map from an asker's token to its work in flight and what is kept for it | `log n`, then what it is owed |
| `askedBy` | The same, from the id of work that asked: an ask made by work is under both | `log n`, then what it is owed |
| `bound` | For each hold on a running state's path that is not private, what it has selected: its slot and revision | `log` of how many are held there |
| A chain | The asks a piece of work answers at the end of, each link sharing the one above | One link for each launch |
| A line | A run and the runs it was started under, outermost first, held by what is owed under them | `s` a start |
| `under` | For each run, how much is owed under it: its own work and holds, and one for each owing state it started | `log n` |
| `waits`, `stopping` | The stop each stopped run is waited for by, and each stop with how many runs it waits for | `log n` |
| `owners` | For each owner, the states its starts began, how much they are owed, and the drains that wait | `log n` |
| `above` | For each address, the states an input started that run under it. One with no `/` adds nothing | `log n` for each `/` |
| `decls` | What states declare under `starts`, `follows` and `loads`, by the place each came to be at | `log n` |
| A declaration | What it was last asked from, what it asked for by key, and what it has live by id and by key | `log` of its keys |
| `dirty` | The declarations that may not be as their data asks, each whole or by the keys that may differ | `log n` |
| `follows` | The declaration each view that is followed belongs to, by the follow's id | `log n` |
| `reloads` | The reloads a halted step did not get to, for the next step | Their number |
| `busy` | A count of work not settled and holds being acquired, updated or released | Nothing: `idle` reads it |
| A definition | A tree of nodes with tables chained to the parent's, and the states it starts read with it | Its size, once for each `start` input |
| The gate | The steps held, as a map by their place in the order they committed | `log` of how many are held |

## What each input costs

| Input | Costs |
|---|---|
| `read`, `idle` | `log n`, and nothing |
| `snapshot` | `n` |
| `start` | The size of the definition, to check it and read it, then what entering its path costs |
| An event or an ask | Its size, to read it through and freeze it. `log n` to find the state, one lookup for what takes it |
| A handler | Its scope: nothing for the innermost state, the fields above it for an outer one. One entry of a list of where each handler of the step is logged, which a cause is looked up in by its number |
| A handler's `read` | `log n`: the running state's value is kept made |
| A change to data | `f`: the record is copied. The size of the data handed back, which is frozen through. `d + log n` |
| A move | What the states left own and the states entered declare, and `f`. It freezes nothing. Each exit a state left runs is a handler |
| An ask made by work | `log n` to find the work. Its chain is read only where the ask is refused for its depth |
| `progress` | `log n` for an answer's. A handler for each update of a state's own, and `log n` before each |
| `settled`, `expired`, `acquired`, `updated`, `reported`, `released` | `log n` to find the entry, `d` to cross it off its level |
| A kept event or ask | `log` of what its parent keeps, which `limits.keep` bounds |
| What was kept becoming due | What is kept under that run, sorted |
| `asker-gone` | What that asker is owed, sorted: no other asker is looked at |
| Work ending or being dropped | What that work asked and is owed, sorted: no other work is looked at |
| `stop` of one state | What it and the states it started own. A stop finishing is found by a count, not by looking |
| Work or a hold coming to be owed, or settling | One count, and `s` more only for the first or the last owed under a run |
| A `start` input's address | A lookup for each `/` in it, and one for what runs under it. No state is looked at |
| `drain` | What that owner's states own. No other owner's state is looked at, and its end is found by a count. Drains that wait together share what they keep, however many steps are held. `checks/core/cost.test.mjs` weighs it |
| A write to a field | A lookup for each field written, then one mark for each declaration that is asked from it, and one binding made for each hold that is |
| `binding` | One lookup by name, then `log` of how many are held |
| Reconciling | The declarations marked, sorted by place. One whose fields hold what they held is not asked |
| A declaration asked | Its `each`, and its `args` for each key, then `log` of its keys to begin or end each that differs |
| A state starting another | What entering its path costs: its definition was read with its starter's |
| `view` | `log n` to find the declaration by the follow's id, then its handler |
| A reload | `log n` to find the read, its `args` for the key named, and the one piece of work under that key |
| `call`, `cancel` | Kept on the step until the handler returns, then a lookup for its state's level and `log` of the slot's keys. A `cancel` with no key, every one of the name |
| A slot freeing | `log` of what waits to launch the next; what was taken back from the line is passed over once |
| `arm`, `disarm` with a key | `log` of the timer's keys. Without a key on a timer for each key, every key set |
| A polled read settling | One timer set, under its key |
| Taking back a timer, work or a hold | A lookup for whether this step began it. Each output is read once for that, however many are taken back. `checks/core/cost.test.mjs` counts it |
| What a reader is shown of what is in flight | Made anew as the step ends, for the names the step may have changed alone: their keys |
| `stop` of all | `n log n`: every state is stopped, newest first |
| A handler that fails | Nothing to undo the configuration: the bindings it began with are put back |
| Ending a step | Its outputs and the fields it changed: what it sent is read off its outputs |
| The gate: a step committing | `log h`, where `h` steps are held |
| The gate: the store durable further | `log h` for each step that leaves. The first that must wait ends it |
| The gate: a loss or a stop | `h`: every step held leaves or is dropped |

Nothing costs by how much is running besides `snapshot` and a stop of everything, which touch everything. A step
that changes no field a declaration is asked from, and enters no state, reconciles nothing.

## Why it is shaped so

- **Entries know their depth.** A state at a depth stays there for as long as that entry of it lasts, so work, a
  hold or a timer coming back finds its level without searching the path, and its handler without searching the
  definition: the entry holds the function to run.
- **An entry being in a map is what makes a delivery current.** Leaving a state takes its timers out and marks its
  work dropped, so a stale delivery finds nothing or finds it dropped, and takes no step.
- **Tables are chained, not copied.** A state's table of handlers holds its own and has its parent's as prototype.
  The innermost declaration wins, as the contract says, and a name from outside finds nothing inherited from the
  language, since every chain ends at no prototype.
- **Order is kept where it is read, not where it is stored.** The maps are unordered. Where the contract fixes an
  order (work aborted oldest first, what was kept handled oldest first, holds released in the order they came to be
  held) the few entries concerned are sorted by the number that orders them.
- **What is due again goes on a stack.** What was kept is handled before anything queued, so it is pushed where the
  next item is taken from, and nothing queued is moved to make room.
- **A value is walked without the stack.** Reading a value through and freezing it keep what is still to walk on a
  list, in the order a walk into each field as it met it would take, so how deep a value goes is no limit on it, and
  cycles are refused on the way. Comparing what a declaration was given does the same, and meets each pair of objects
  once, so shared plain subgraphs are compared without re-walking them.
- **What comes in is frozen once, where it comes in.** What a step is handed, and the data a handler hands back, is
  walked and frozen through there, whether or not its top is frozen and whether or not the change is made. A
  definition was frozen when it was defined. So a move, which only puts such values in their places, walks nothing.
  A walk before it finds a key read through a getter, at whatever depth, and the value is taken nowhere and left
  as it was: the change is refused, and the input is a defect that runs no handler, or work that failed. An
  input's own fields are read once, as it arrives, through no getter. One that is no input, of no kind or not
  saying what its kind must, is one defect and the configuration it came to: `step` throws for nothing it is handed.
- **A state is left while it is still on its path.** Work that is dropped gives up the asks it made, which may be
  kept under a state on the same path, so the path is put together again only once everything left is taken down.
- **An ask is under whoever is owed it.** Its work and where it is kept are noted under its asker and, where work
  made it, under that work. Either ending finds exactly its own, and strikes them from the other.
- **What is owed is counted where it is waited for.** A stop waits for the runs it stopped, and a run for what it
  and the states it started are owed. Each run holds one number, and a run owed anything counts as one under the
  run that started it, so work settling crosses off one number, and walks up the line only when it was the last
  owed under its run. A drain waits on one number for its owner. Neither looks at what else is in flight.
- **What a call asks waits for its handler.** A `call` or `cancel` is noted on the step, and done in the order
  written once the handler returns and its change is made, so a handler that fails drops its notes with the bindings
  it began with, and nothing has to be undone.
- **What is in flight is shown by name.** A step notes each name whose calls, loads or timers it touched, and makes
  what a reader is given anew for those names alone as it ends, so a step that touches none gives the value it had.
- **A declaration is looked at only when it may differ.** Entering a state marks what it declares, a write marks
  the declarations asked from the fields it wrote, found through a table chained like the others, a reload marks
  its own under the key it names, and a circle marks its own whole. A step reconciles the marked ones in the
  order they came to be, which is the order the reference finds them in by looking at all of them.
- **Changing holds share the field index.** Each affected slot is visited once in slot order, including
  at a handler budget halt. The cost is the readers of the written fields, sorting the affected slots,
  comparing their dependency tuples and, only for changed tuples, selecting and capturing arguments.
  An operation landing visits its own slot. Keep the applied input, the pending operation and the last
  requested input. Slot numbers survive replacement. A separate map routes subsequent generation ids
  to the slot so an old completion or postponed report cannot affect the new owner.
- **A launch shares what its work may borrow.** A running state keeps one map from name to what that hold has selected,
  its slot and its revision, and each launch keeps that map and the table of names its node was compiled with. Neither
  is copied or looked through for a launch, however many holds there are. A change binds anew only the holds that read a
  field it wrote. What is bound to fields the step has changed is one small record, which the step numbers as it ends,
  so everything that was bound to it meanwhile has the number and no selector is run for it.
  `checks/core/borrow-cost.test.mjs` counts this, and the host's grant and return, with 1, 100 and 1,000 holds and
  borrowers.
- **What a declaration has live is under its key and under its id.** What comes back names an id and what the
  data asks for names a key, so each finds its own without the declaration's other keys being looked at.
- **A state a state starts was read with it.** A definition and every definition it starts are checked and read
  once, at the `start` input, each once however often it is reached, so one that starts its own kind ends.
- **Rows are not here.** A handler runs inside the unit it is given, and the kernel never sees a row.

## What holds it

`checks/core/conformance.test.mjs` runs every case of `conformance/` and every exemplar on it.
`checks/differential/kernel.test.mjs` steps it beside the reference over sequences drawn from a seed, and compares
every output, every readable state, the rows, whether anything is in flight, and whether the configuration was
given back, after each input. It holds a few sequences written by hand too, for what a seed rarely draws: the
order reads are launched again and ended in, and a read that cannot be asked again.
`checks/differential/gate.test.mjs` steps the gate beside the reference's in the same way, and
`checks/core/map.test.mjs` holds the map to the language's own.
