# apack-state

`README.md` says what this branch is. This is what to know before changing it.

## Two branches, two kernels

- Target `master` for the redesigned kernel.
- Target `legacy` only for defect fixes to the earlier kernel.

The package workflow on the default branch handles both branches. It checks out the commit with passing CI,
uses that commit's own `package:smoke` script and publishes the checked tarball as `pkg-<commit>`.

Never merge one into the other.

## What may be read

**Anything that gets the kernel right sooner**: `legacy`'s kernel, the reference, the models, earlier designs. The
kernel was begun in a clean room, from the claims and the contract alone, and the owner lifted that on 2026-12-07:
what matters is that it is right and held by evidence, not where an idea came from.

What `legacy` says of itself (`docs/guarantees.md`, `docs/api.md`, `docs/rfcs/`) is rewritten here as claims and
never copied. What is brought across from `legacy` and not rewritten (the inspector, the Vue binding, the testing
kit, the type tests) arrives in a commit of its own that names the `legacy` commit it came from.

## Who writes what

Whoever writes a part does not review it: every pull request is reviewed by someone who did not write it, to break
it, and a defect is a finding with a failing input, sent to whoever wrote the part.

## Claims

Everything the kernel says of itself that could be false is a claim in `tools/claims.mjs`. What holds a claim is
never written down: it is a `// holds: <id>` line in a file of the kind of evidence the claim needs, found by
`tools/ledger.mjs`. So a claim is not called held when nothing holds it, and deleting the mark reopens it.

**A conformance or exemplar mark counts only over an entry of the list its suite exports.** The mark sits above the
case, an object whose first property is `name` and a quoted string, and that very object has to be an entry of the
list the suite's index exports: `cases` of `conformance/index.ts`, `exemplars` of `exemplars/index.ts`. It is one when
it is written in that list, or in an array the list spreads, wherever that array is declared. A mark over anything
else fails `npm run check` and holds nothing: over a case in a file the index does not import, over one left out of
the list, or over an object that only has the name of a case that runs. The list is read as it is written, so one
built by a call or a loop has no entry a mark can be over.

**A types mark counts only in a file its project names.** That is what `files`, `include` and `exclude` of
`type-tests/tsconfig.json` say, so a mark in a file nothing compiles fails `npm run check` and holds nothing, and so
does every types mark while there is no such config.

- **A new guarantee is a claim first**, with where it is from and what evidence it needs by which stage.
- **A claim that turns out false is withdrawn with why, never deleted.**
- **`docs/claims.md` is generated.** Run `npm run claims:update` after changing the ledger or a mark.
- **`docs/design.md` is what the kernel is**, and its Open section is what nobody has decided.

## Layers

Each layer is a TypeScript project in a folder of its own. `tools/layers.mjs` is the table: what each layer may
import, and which a step runs in. The compiler refuses an import the table does not allow, and no layer sees a
library but the language's own, so there is no `setTimeout` or `process` to call. In a layer a step runs in, the
linter also refuses `Promise`, `async`, `Date` and `Math.random` (`.oxlintrc.json`).

- **A new layer is a row of the table first**, then a folder with a `tsconfig.json` that references what the row
  lists. `npm run check` fails where the two differ.
- **The reference is written to be read**: every lookup a scan, every change a copy. A line of it that no case can
  tell from its absence is removed, not kept for safety.
- **A case in `conformance/` takes a kernel and throws where it does not do what the contract says.** It uses no
  library, and is marked `// holds: <id>` with the claim it holds.
- **A program in `type-tests/` must not compile where it is marked `@ts-expect-error`**, and sits beside one that
  must. Check that the error a new one expects is the one meant: remove the mark and read what the compiler says.
- **An exemplar in `exemplars/` is something apack does today**, written on the door and run on the kernel it is
  given by `exemplars/host.ts`. One that is awkward to write is a finding for `docs/design.md`, not a reason to
  widen the door.
- **Mutate a copy.** To ask whether the cases would notice a change to the reference, change a copy of the tree
  outside the checkout and run `node --test 'checks/**/*.test.mjs'` there. A case earns its mark when a mutant of
  what it claims fails it.

## Versions

**Every version is 1 until a release has users**: the keys under which installations in one process find each other
(`Symbol.for('@apackdev/state/…')`) and what the graph prints. A change to what one of them holds is made in place and
raises no number. Nothing is named for a generation: say what tells two things apart.

## Commands

```bash
npm ci                    # the compiler, the formatter and the linter, which the checks run
npm run check             # everything a change must pass; a change to documents alone skips the two long parts
npm run check -- --all    # every part whatever changed, which is what CI runs
npm run conformance       # the cases and the exemplars against the reference
npm run typecheck         # every layer, by the compiler
npm run format            # rewrite what the formatter would
npm run gate -- <stage>   # what a stage's gate still needs; exits 1 while anything is open
npm run claims:update     # write docs/claims.md from the ledger and the tree
```

The ledger and the gate under `tools/` have no dependency, so `npm run gate` and `npm run claims:update` run with
nothing installed.
