# apack-state

The state primitive [apack](https://github.com/apackdev/apack) is built on, as the package `@apackdev/state`.

**`master` runs the redesigned kernel in `core/`.** The independent reference checks its behavior input by input.
[Legacy](https://github.com/apackdev/apack-state/tree/legacy) maintains the earlier kernel for existing users.
Each branch can publish its own tested tarball as a GitHub prerelease named `pkg-<commit>`.
The pinned commit determines which kernel an application installs.

## What is being built

A kernel that keeps three rules, which the settled writes RFC on `legacy` (`docs/rfcs/settled-writes.md`, section
11) takes to their end. They are this implementation's way of keeping the model of
[the paper](docs/paper/state-system-programming.md), which does not name them:

1. **A step is a function.** It takes the configuration and one input, and gives back a new configuration and a list
   of outputs. Nothing reaches outside while it runs.
2. **Everything outside is declared on a state and reconciled by the kernel**, after the commit and once the commit is
   durable.
3. **Work is a function.** A value in, a value out.

## How the design is checked

The [contract](docs/design.md) defines what states and steps mean. The reference implements that contract
directly. The production kernel has its own execution and storage. Conformance cases run against both,
and differential tests compare them step by step. Models check small protocols exhaustively. The simulated
host varies schedules and the runtime tests cover real ports, including SQLite.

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
| `exemplars/` | What apack does today, written on the door and run by the system's host |
| `checks/` | What runs them: `checks/reference/` the cases and `checks/exemplars/` the exemplars, on the reference, and `checks/core/` both, on the kernel installed |
| `core/` | The kernel installed by the package |
| `host/`, `sim/`, `runtime/` | The host, simulated ports and runtime systems |
| `package/`, `explore/`, `graph/` | Public API, Vue bindings, schedule exploration and static analysis |
| `models/` | Exhaustive checks of small protocols |
| `tools/` | The ledger of claims and the checks on the tree |

## Verification

```bash
npm ci
npm run check -- --all
npm run package:smoke
```

CI checks every stage through stage 6. For a local documentation-only change, `npm run check` skips
conformance and graph tests. The separate package check installs the actual tarball in clean consumers.
See [the migration notes](docs/handoff.md#current-authoring-api) for current type names and child handles.
