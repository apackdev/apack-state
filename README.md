# apack-state

The state primitive [apack](https://github.com/spankyed/apack) is built on, as the package `@apackdev/state`.

**`master` holds the new kernel, `core/`, and the package runs it.** The reference beside it is what `core/` is held
to, input by input. The kernel apack installs today is on
the [`legacy`](https://github.com/spankyed/apack-state/tree/legacy) branch, which takes fixes for defects and is what
each `pkg-<commit>` release is packed from.

## What is being built

A kernel that keeps three rules, which the settled writes RFC on `legacy` (`docs/rfcs/settled-writes.md`, section
11) takes to their end. They are this implementation's way of keeping the model of
[the paper](docs/paper/state-system-programming.md), which does not name them:

1. **A step is a function.** It takes the configuration and one input, and gives back a new configuration and a list
   of outputs. Nothing reaches outside while it runs.
2. **Everything outside is declared on a state and reconciled by the kernel**, after the commit and once the commit is
   durable.
3. **Work is a function.** A value in, a value out.

## It is built without the old kernel's source

Nothing of `legacy`'s `src/kernel.ts` is read, copied or imported here. The kernel is written from what it has to
hold, in this order:

1. The claims, what a step takes from outside, and a reference: the contract as the simplest program that meets it.
2. Exemplars: each thing apack needs of it, written the way apack would write it and run on the reference.
3. Models of each protocol, small enough that every state is visited.
4. The kernel, and a simulated host to run it on from a seed.
5. The runtime that drives it over a real store, clock and transport.
6. apack moves in one change.

The old kernel is compared from its own branch: `legacy` installs what `master` publishes of its contract and runs it
against itself, and keeps the list of where the two differ. `master` never holds the old kernel, as source or as a
dependency.

| Read | For |
|---|---|
| [docs/design.md](docs/design.md) | What the kernel is, what a step takes from outside, and what is still open |
| [Snapshot ownership decisions](docs/plans/row-18/decisions.md) | Why the runtime copies outside data, preserves identity and checks editable results again, with costs and regression cases |
| [docs/claims.md](docs/claims.md) | Everything it claims, and what holds each so far |
| [docs/paper/state-system-programming.md](docs/paper/state-system-programming.md) | The model it implements |

## What is here

Each layer is a TypeScript project in a folder of its own, and imports only the layers `tools/layers.mjs` lists for
it.

| Folder | Is |
|---|---|
| `contract/` | What a definition is, what a kernel is given and what it gives back |
| `reference/` | The contract as the simplest program that meets it |
| `conformance/` | The contract as cases, run against every kernel |
| `door/` | What a state is written through: the contract, typed by the state's shape, events and asks |
| `type-tests/` | Programs that must not compile through the door, each beside one that must |
| `exemplars/` | What apack does today, written on the door and run by a small host |
| `checks/` | What runs them: `checks/reference/` the cases and `checks/exemplars/` the exemplars, on the reference |
| `tools/` | The ledger of claims, and the checks on the tree |

```bash
npm ci
```

```bash
npm run check
```

runs everything CI runs.

```bash
npm run gate -- 1
```

says what a stage's gate still needs.

What is not rewritten, the inspector, the Vue binding and the testing kit, is brought across from `legacy` once the
contract it sits on exists, each in a commit that names the commit it came from. The graph analyser,
`@apackdev/state/graph`, reads the rewrite's definitions ([design](docs/design.md#the-graph-analyser)).
