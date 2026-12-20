# State System Programming

*Independent State Ownership, Transactional Evolution, and Declarative Resource Lifetimes*

**Angel J. Santiago**

5 December 2026

**Working technical report · Version 0.1 · Not peer-reviewed**

# Abstract

Interactive applications coordinate concerns that should own their data separately but whose changes must sometimes become visible together. They must also keep running components, subscriptions and asynchronous work consistent with the state that requires them. State System Programming (SSP) is a proposed application programming model that makes these relationships explicit. A state is a unit of ownership, a step is a unit of atomicity, and a system is a bounded consistency domain. Within a system, synchronous reactions across state owners can participate in one commit; declarations determine which managed resources should exist; and asynchronous results are admitted only while their owning lifetimes remain valid. This report defines the model, gives an operational account and distinguishes coherent publication from successful completion, application invariants and durable delivery. It examines apack-state as a reference implementation at a pinned revision and supplies independently executed traces, including counterexamples to overly broad interpretations of its guarantees. SSP has substantial precedents in synchronous languages, composed state machines, transactional computation, E vats, reactive programming and Syndicate. The contribution proposed here is an explicit combination of contracts for application behavior, together with an inspectable implementation and a research agenda; historical priority, empirical superiority and a new model of computation are not claimed.

# 1. Introduction

Consider a workspace containing open documents, a selected document, an editor for each document and background reads. Closing a document should update the workspace, remove its editor and invalidate work that can no longer contribute. Saving may involve a database change and a notification to another window. These concerns are related, but making one component own all their data weakens modularity. Giving each component an independent execution and publication boundary instead creates intermediate configurations and protocols for interpreting them. Neither arrangement is universally wrong. The difficulty is that a choice about ownership often silently determines unrelated choices about coordination.

Four questions should be separated. **Ownership** determines who may change a value. **Execution** determines when behavior runs and whether other inputs may interleave. **Atomicity** determines which accepted changes become visible together. **Existence** determines which components and resources should remain active. An application can have a clear answer to the first question while leaving the other three distributed across callbacks, lifecycle code and conventions. The resulting coordination code is not incidental: it implements an unstated programming model.

SSP proposes making that model explicit. States own data and behavior. A system serializes synchronous phases into steps, coordinates local consequences and publishes accepted changes at a commit boundary. Resource declarations relate the application’s state to the components and work it requires. The central proposition is that **independent ownership does not require independent execution, and coordinated execution does not require shared ownership**. States are independent in what they own, not necessarily in how they execute.

This proposition is not historically new by itself. Composed hierarchical machines, E vats and transactional systems already separate these concerns in important ways [1], [2], [3]. The question investigated here is whether a particular integration of path-dependent state, local transactional propagation, declarative existence and lifetime-checked work provides a useful application programming contract. The TypeScript library apack-state supplies a concrete implementation to examine; it does not delimit the model’s possible implementation languages [4].

# 2. Scope and contributions

SSP is a **proposed application programming model**: a vocabulary and execution contract through which programs express behavior. It does not add computational expressiveness to a general-purpose language or establish a new model of computation. Nor does the label imply that actor or reactive implementations cannot satisfy the same contract.

This report contributes a language-independent core, a parameterized account of failure and observation, a mapping to an inspected implementation, and a comparison with close prior work. Three evidence labels apply throughout. **Defined** means required by the proposed core or stated by an identified implementation contract. **Demonstrated** means observed in an executable check reproduced for this report, within that check’s scope. **Hypothesized** means an expected advantage or research proposition awaiting evaluation. Repository-reported results are identified separately; their existence demonstrates a report, not its reproduction.

The evidence target is apack-state revision `69b8978d417a764acb05fd9c2013138dd4e6b092`, inspected on 5 December 2026. The core below is a proposed specification, not a mechanically verified extraction of that implementation. Where the kernel’s policies are narrower, unusual or implementation-specific, they are stated explicitly. The report concerns local application consistency. Distributed commit, durable workflow recovery, real-time deadlines, termination of arbitrary user code and proof of arbitrary business invariants are outside the core.

# 3. Architectural principles

**Ownership and coordinated execution.** Each state component has an identity, private writable data and declared behavior. Another component can communicate with it or observe committed values, but cannot directly edit its owned data through the model. The system schedules the synchronous parts of those interactions. Shared execution is therefore a coordination service, not permission to share writable ownership. The three central boundaries are:

**Table 1.** Responsibilities of the three central boundaries.

| Boundary | Responsibility                                 | Does not imply                               |
|:---------|:-----------------------------------------------|:---------------------------------------------|
| State    | Ownership of data and behavior                 | A thread or an independent commit            |
| Step     | Atomic publication of accepted managed effects | Success of every handler or external effect  |
| System   | Scope of scheduling and consistency guarantees | Global application consistency or durability |

```mermaid
flowchart TD
  subgraph S["System: local execution and consistency"]
    A["State A: owned path and data"]
    B["State B: owned path and data"]
    C["State C: owned path and data"]
    D["Participating database"]
    T["Step t: staged changes and one commit decision"]
    A --> T
    B --> T
    C --> T
    D --> T
  end
  T --> P["Publish committed configuration"]
```

**Figure 1.** State identities and owned data persist across steps. A step coordinates staged updates across those owners and a participating database transaction; the system bounds local execution and publication.

**Transactional evolution and committed observation.** A step separates speculative managed changes from the configuration exposed to observers. Participating storage writes use a compatible host transaction, while outgoing operations are held until commit. This gives several owners a common visibility boundary. It does not turn the causal history of an asynchronous operation into one transaction, nor make message delivery atomic with storage. Transactional publication must be distinguished from successful completion of all work requested by an input.

**Declarative existence.** The application declares what should exist; the kernel reconciles what exists with that declaration. A keyed collection of document identifiers can determine the set of editor instances. Within a surviving owner incarnation, retaining a key retains the child identity; removing it revokes that lifetime. This avoids maintaining both a collection of desired documents and an independently updated collection of started editors. The rule concerns managed logical existence. A remote resource may still take time to start or stop, and a declaration can fail to evaluate.

**State-dependent representation.** A component has one active hierarchical path. The path determines its available fields, handlers and work scopes. An editor in `loading` need not pretend to contain loaded text; in `ready`, text is required. This is a representation discipline, with substantial typestate precedent, rather than simply a naming convention for status flags [5], [6].

**Communication and managed work.** Messages describe dependencies without giving away ownership. A synchronous local message may contribute to the current step; a completion from asynchronous work starts a later step. Work carries an owner and an incarnation token. Revoking that owner prevents obsolete results from changing state. A cancellation request may additionally ask the underlying operation to stop, but the admission check remains necessary when it does not.

These principles reinforce one another. Ownership identifies who may accept a change; a path identifies the data and lifetime to which it applies; a step identifies what is published together; reconciliation derives the required resources from the accepted state; and work tokens connect future arrivals to those resources. Bounded consistency keeps that contract implementable without pretending that a whole distributed application is one transaction.

# 4. The state system model

## 4.1. Components and configurations

A **state definition** is a tree of behavioral nodes. A **state component**, or simply a **state**, is an instantiated definition with an identity and its own data. A component identity includes its incarnation: recreating a reusable address creates a different owner for admission purposes. A **node** is one location within that definition; it is not another independently owned component. An **active path** is a root-to-node chain. Ancestor and descendant behavior may both be active, but independent sibling paths are not simultaneously active in the core.

For component $i$, let $p_i$ be its active path and $d_i$ the disjoint union of fields declared along that path. The component’s observable value is $v_i=(p_i,d_i)$. A language can express the family of legal values as

$$
V_i=\sum_{p\in P_i}\{p\}\times D_i(p),
$$

where $D_i(p)$ is the data schema for path $p$. This notation requires path-dependent representation; it does not require dependent types in the implementation language. Dynamic validation or a sufficiently expressive tagged union can enforce parts of the same contract.

A **system** owns an admission queue, a set of component instances, a resource registry and its scheduling policy. Its committed configuration at revision $n$ is modeled as

$$
K_n=(V_n,B_n,L_n),
$$

where $V_n$ maps identities to component values, $B_n$ denotes participating storage state, and $L_n$ records logical resource identities, owners, generations and status. $B_n$ may be empty. $L_n$ records authority over resources, not the complete physical state of external processes. A system can contain multiple roots and children with different ownership boundaries.

## 4.2. Behavior, declarations and work

A **message** is a typed or dynamically validated input addressed to a component or a declared communication endpoint. A **handler** is a synchronous reaction that reads its owner’s current working data through supplied capabilities and proposes an owned-data update, a path transition and managed consequences. Request handlers may perform asynchronous work, but each synchronous application of a result is a separate handler phase.

The selected SSP transition profile uses innermost-first handler lookup. These dispatch and re-entry rules are explicit choices, not consequences of the boundary thesis. A transition retains the common ancestors that remain active, exits the removed suffix and enters the new suffix. The selected target is re-entered when explicitly targeted, including a self-transition; required entering data must be supplied before lifecycle changes are applied. Another implementation may expose a different transition notation, but must state its entry, exit and data-retention rules.

A **declaration** describes a resource family and the fields or keys on which it depends. A **resource** is a managed child component, view subscription, read, timer or other activity with a registered lifetime. **Work** is an executing activity with a scope that may await external completion. Work can end while its state remains active; resources owned by the state can therefore outlive a particular work invocation. Lifetime containment and transaction participation are distinct relations.

For an evaluable declaration function $\mathcal D$, desired logical resources are

$$
L^{\ast}=\mathcal D(V),\qquad
(L',A)=\mathrm{reconcile}(L,L^{\ast}),
$$

where $A$ is an ordered sequence of activation, revocation or replacement actions. The runtime specifies this order because entry, exit and resulting local messages can interact. Identity includes the owner, declaration name and optional key. A retained identity with unchanged dependencies preserves its generation. Replacement allocates a fresh one. For a failed declaration, $\mathcal D$ is partial: an implementation must specify whether to retain the previous resource, remove it, reject an update or stop. Total convergence cannot be promised while declarations fail.

```mermaid
flowchart TD
  O["Existing keys: a, b"] --> R["Compare identity and dependencies"]
  D["Declared keys: b, c"] --> R
  R --> A["a: revoke lifetime and remove ownership"]
  R --> B["b: retain identity and lifetime"]
  R --> C["c: allocate identity and plan activation"]
```

**Figure 2.** Reconciling existing keys {a, b} with declared keys {b, c} revokes a, preserves b, and creates a lifetime for c. The managed resource plan is distinct from external operations that realize or release resources.

# 5. Operational semantics

## 5.1. Admission and reaction

A step begins when the system admits an external message, a host operation or a current asynchronous delivery. It must not suspend while holding its transaction. Inputs arriving during a step or its publication flush are queued. A completion carries a token $\tau=(i,o,k,g)$ identifying owner incarnation, operation, key and generation. A managed delivery is eligible only if its exact registration still exists:

$$
\mathrm{admit}(\tau,K)\iff
\mathrm{ownerLive}(i,K)\land L[i,o,k].generation=g.
$$

This test is made when delivery is taken, not merely when it arrives. Closing an editor while a result waits in the input queue must invalidate it. apack-state drops stale view, load, call, progress, timer and poll deliveries before opening a step. A late answer arriving across a link is a documented exception: it can take an answer step even when no asker remains [7].

During evaluation, use working configuration $W$, local FIFO queue $Q$ and held normal output $O$. Protocol failure answers and terminal teardown notifications are accounted for separately. A handler contributes an accepted update and queued consequences, or rejects locally:

$$
\langle W,Q,O\rangle
\xrightarrow{h}
\begin{cases}
\langle W\oplus\delta_h,Q\mathbin{+}q_h,O\mathbin{+}o_h\rangle&\text{accepted},\\
\langle W,Q,O\rangle&\text{rejected at its savepoint}.
\end{cases}
$$

The equation abstracts only managed effects in the handler’s rollback unit. Diagnostics and arbitrary external actions are excluded. Validation precedes destructive lifecycle transitions where possible. A failed dependent handler does not automatically undo an earlier successful handler that sent it a message. Such cascading rollback would be a stronger, different policy.

Local messages are drained and standing resources are reconciled against the resulting data. Reconciliation can start components whose entry behavior queues more work, so evaluation alternates between draining and reconciliation until quiescence. Matching against the final demand of a phase avoids stopping and restarting a keyed child merely because its key was temporarily removed and restored within one step. apack-state also holds local messages for children not yet created until the reconciliation that may create them [4], [8].

## 5.2. Step algorithm and publication

The following pseudocode specifies the principal phases, not the kernel’s internal data structures. `evaluate_unit` includes handler-specific savepoint rules; `policy` makes abnormal termination explicit.

**Listing 1.** Abstract step protocol, parameterized by failure policy.

```text
step(input):
  if obsolete(input): return no_step
  W := working_copy(committed); Q := [input]; O := []
  begin host transaction
  repeat:
    while Q is not empty and budget permits:
      x := pop_front(Q)
      evaluate_unit(x, W, Q, O)  // reject only its managed unit
    if budget exhausted: apply declared halt policy; break
    reconcile declarations against W
    enqueue resulting local work
  until no local work or reconciliation remains
  try host commit
  on commit failure: discard publication; fail/stop by policy
  on success:
    install committed managed values
    flush held output and observer notifications
    defer reentrant inputs until this flush finishes
```

For normal successful termination, evaluation produces $\widehat K,O$, and host commit determines publication:

$$
\mathrm{step}(K_n,e)=
\begin{cases}
(K_{n+1}=\widehat K,O,\text{committed})&\text{commit succeeds},\\
(\text{no publication of }\widehat K,\varnothing,\text{lost})&\text{commit fails}.
\end{cases}
$$

The second branch is not an assertion that the previous live system continues. The reference implementation stops the system after a lost outer transaction. Equally, the first branch guarantees no durable delivery of $O$: it permits release after commit. A transport can fail or the process can die before release.

Committed observation is defined over revision-consistent reads. An observer handling one publication may read all affected components at the installed revision; it does not see their successive working updates. A subscriber that triggers another input must not cause a nested step to overtake the current flush. An application that combines cached snapshots from different revisions can still construct an inconsistent view. Likewise, an unrelated database reader does not acquire an atomic read of in-memory state merely by sharing the same database.

```mermaid
flowchart TD
  I["Admit input"] --> H["Evaluate event handler in savepoint"]
  H -->|"Accepted"| R["Drain queue and reconcile plans"]
  H -->|"Rejected"| J["Restore savepoint"]
  J --> R
  R -->|"Pending work"| H
  R -->|"Quiescent"| C["Commit participating host transaction"]
  R -->|"Budget exhausted"| B["Halt: preserve accepted prefix"]
  B --> C
  C -->|"Success"| P["Install publication; release output; notify"]
  C -->|"Failure"| L["Lost commit: stop system"]
```

**Figure 3.** A compact account of the reference implementation’s step lifecycle. Handler-local rejection restores a savepoint; a budget halt preserves an accepted prefix; an outer host commit failure loses the candidate publication and stops the system. Successful publication defers reentrant inputs until output and subscriber processing complete.

## 5.3. Failure is not one outcome

The reference implementation’s policies prevent the shorthand “one event and everything it causes either succeeds or disappears” from serving as an adequate specification [4], [7].

**Table 2.** Failure outcomes in the reference implementation.

> **Erratum, 2026-12-10.** This table is of the pinned revision `69b8978`, on `legacy`. On `master` at `5e1a62d` an outer commit that throws does not stop the system: see section 2 of [the RFC](../rfcs/held-at-the-edge-where-next.md). The row holds again once that RFC's first step is merged.

| Event                                             | apack-state policy at the inspected revision                              | Consequence                                                |
|:--------------------------------------------------|:--------------------------------------------------------------------------|:-----------------------------------------------------------|
| Synchronous event-handler throw or refused update | Revert its managed edits, nested transaction/savepoint and queued sayings | Other accepted units can still commit                      |
| Synchronous `run` body throws                     | Revert that body’s managed unit; route failure                            | Distinct from refusing a returned change                   |
| A `run` return is later refused                   | Reject that application of the returned value                             | Earlier writes and sayings from the body remain            |
| Internal queue exceeds runaway budget             | Log `halted`; commit the processed prefix                                 | Publication is atomic, but requested closure is incomplete |
| Outer host commit throws                          | Log `lost`; suppress held normal output; settle asks and stop             | No continuation from speculative state                     |
| Output, subscriber or cleanup fails after commit  | Isolate and report a defect                                               | Already committed changes are not undone                   |

The runaway guard limits queued processing; it cannot preempt a handler containing an infinite loop. A halted step is a degraded outcome, not a successful reconciliation fixed point. An independent SSP implementation could choose whole-step abort instead, but must expose the policy because programs can distinguish the two. A robust application requiring all-or-nothing business success across several handlers must validate or coordinate that success explicitly. The kernel’s optional state `invariants` are post-commit observations, not transaction vetoes.

Previously obtained frozen snapshot objects remain unchanged after a lost commit, but the inspected kernel clears its live committed map during shutdown. Thus “the old snapshot was unchanged” and “the system still serves the previous state” are different claims. The reproduced lost-commit trace shows the former and disproves the latter. This fail-stop policy is needed because the implementation does not restore every running lifecycle structure for continued execution [9].

An unexpected kernel or trusted-host exception before reaction closure is not an ordinary handler rejection. At this revision it can escape without a normal `StepLog` while consuming a step number. The ordinary `lost` path applies after reaction closure when the outer transaction fails [4], [7].

## 5.4. Host transactions, external effects and asynchronous work

A storage adapter must supply synchronous outer commit and nested handler isolation, with failures propagated at the correct boundary. An in-memory savepoint host can demonstrate the kernel’s sequencing contract; it cannot establish a production database’s durability. If a host reports an error after an indeterminate commit, SSP cannot infer whether durable rows changed. Adapter contracts must distinguish a definite abort from an uncertain outcome. Automatic replay is unsafe for arbitrary external effects and is not provided by the inspected kernel.

Not all execution waits for publication. State entry invokes `setup` and `run` during evaluation, and a local view host may acquire its subscription then. Declared own-work loads and calls defer launch until commit. Participating writes and managed output are protected; arbitrary effects in entry code and resource acquisition are not.

An asynchronous operation spans multiple steps: launching or scheduling, intermediate progress and eventual result application. No transaction remains open across an `await`. An earlier check can become false while work waits, so a result handler must revalidate business preconditions against current state. Cancellation revokes the result’s authority and requests cooperative termination. It neither undoes an HTTP request nor guarantees that external code has stopped.

apack-state distinguishes state-lifetime `setup`/`onExit` from work-lifetime `run`/`defer`. Cleanup is invoked synchronously in reverse registration order, but a returned promise is not awaited before subsequent entry. Its `outside` helper delays completion to a later turn; an already answered `ask` does not provide exactly the same continuation boundary. Closed-scope sends and returns are suppressed, but arbitrary code between awaits may still execute. An owned-execution RFC in the repository proposes stronger teardown behavior; that proposal is not a current guarantee [4], [7].

## 5.5. Between systems

Each system has its own steps. A sender commits before releasing a managed cross-system message; the receiver admits it into its own step. There is no joint transaction and no global snapshot. Requests that cross this boundary need protocol-specific handling of lost answers, retries, duplicates and uncertain outcomes. The implementation’s in-memory output queue leaves a crash interval between database commit and transport delivery. Its durable outbox is explicitly deferred [10].

```mermaid
flowchart TD
  subgraph A["System A"]
    A1["Local owners A1 and A2"] --> A2["Commit A step"]
  end
  A2 --> Q["Release asynchronous output"]
  A2 -.-> X["Crash window before transmission"]
  Q --> B1
  subgraph B["System B"]
    B1["Admit message in independent B step"] --> B2["Commit B step"]
  end
```

**Figure 4.** A committed step in system A can release an outgoing message that later starts a step in system B. A crash between commit and transmission remains possible without additional durable delivery infrastructure; the two systems do not share one atomic commit.

# 6. Properties and guarantees

The core is designed to provide the following properties. They are conditional contracts, not proofs of the entire reference implementation.

**Table 3.** Conditional guarantees and their limits.

| Property                     | Required assumption                                             | Boundary                                                      |
|:-----------------------------|:----------------------------------------------------------------|:--------------------------------------------------------------|
| Encapsulated mutation        | Writes use the owning state’s handlers                          | Shared mutable foreign objects can bypass it                  |
| Path-valid representation    | Definitions and transitions are checked                         | Unsafe casts or unvalidated input can defeat static checking  |
| Coherent committed reads     | Reads use one published revision; no nested flush interleaving  | Mixed caches and independent storage readers are outside it   |
| Stale-result exclusion       | All result application uses current lifetime tokens             | External side effects can still occur                         |
| Reconciled logical resources | Declarations terminate and evaluate; the host cooperates        | Physical resources and failed declarations can lag            |
| Transaction participation    | The adapter provides appropriate savepoints and commit outcomes | Another store or remote service is not enlisted automatically |
| Handler failure isolation    | The failure is inside a defined rollback unit                   | Downstream failure does not revoke earlier successful units   |

Under these assumptions, atomic observation follows from a short implementation argument: handlers edit the working configuration; external observation reads the committed configuration; installation occurs after host commit; and reentrant inputs wait until publication finishes. Consequently, a supported observer sees the old or installed configuration, not a mixture created by this step’s intermediate mutations. This is an argument about the specified protocol, not a mechanized proof, hardware atomicity across stores, or the serializability of arbitrary external readers.

Likewise, token validation establishes that a revoked generation cannot apply a managed result. It does not establish termination of the computation that produced the result. A state transition that cancels a network request protects future state updates even if the request reaches its server. The two properties should be tested separately.

Publication coherence does not imply an application invariant $I$. Even if $I(K_n)$ holds, an accepted handler can intentionally or accidentally propose $\widehat K$ for which $I(\widehat K)$ is false. A failed sibling can also leave a valid individual update without its intended companion. Maintaining $I$ requires suitable handlers, validation or an explicit all-or-nothing coordinator. Observational invariant checks can reveal violations; they do not retroactively prevent them.

# 7. Architectural consequences

**One active path, composition for concurrency.** SSP’s core expresses simultaneous independent concerns as separate component instances. This makes representation and work ownership follow one path per owner. It also avoids introducing a second interaction calculus for parallel regions. This restriction is a design choice, not a theorem derived from atomicity: region syntax could be translated into components. Fixed concurrent branches with common completion are often concise as a parallel statechart, and an SSP coordinator may require more code. Samek’s composed machines provide direct precedent for the alternative [1], [11].

**States need not all be actors.** An actor is a useful abstraction for addressed behavior and autonomous message handling. SSP makes a different default commitment: multiple owners share a local publication boundary. It does not require separate mailboxes, threads or placements for each owner, and it distinguishes work from state. However, actors also need not have dedicated threads, and transactional actor systems can share atomicity. Calling SSP a “state system” identifies its organizing contract, not an incompatibility with actor-based realization [12], [13].

**Standing existence is derived; commands remain commands.** If a component’s lifetime is determined by data, an imperative registry duplicates that data’s meaning. Reconciliation removes the duplication. That does not prohibit root creation, explicit shutdown, cancellation, timers or one-shot operations. apack-state exposes host `start`/`stop`, `call`/`cancel`, `arm`/`disarm` and `reload`. Declarative lifetime management should be justified by a real dependency, not imposed on every action [4].

**Reads, writes and standing resources have different contracts.** A standing read can be replaced when its inputs change. A subscription keeps delivering while its owner exists. A write is requested because an event calls for a mutation; recreating a declaration must not silently repeat that mutation. Distinguishing these contracts helps express refresh, cancellation and restart policies. It is not a purity proof: an implementation cannot guarantee that a developer’s function called a “read” has no external side effects.

**Atomicity belongs to a step, not automatically to an owner.** A common commit allows independently owned updates to become observable together. That is useful when the costs of local coupling are acceptable. It also increases the scope of a fatal commit failure and makes long synchronous handlers delay unrelated states in the same system. Choosing separate systems deliberately trades that coordination for independent scheduling and failure boundaries. The boundary should follow required consistency, not simply the fact that a concern has its own data.

# 8. Programming in SSP

## 8.1. A document workspace

Use a workspace with an `open` set of document identifiers and one editor per identifier. The workspace owns membership and an edit indicator; an editor owns its identifier, text and load status. An editor has `loading(error)` and `ready(text)` paths. Its load belongs to `loading`; leaving that path invalidates the load’s generation. Closing an identifier removes the child declaration, independently of whether the underlying I/O honors cancellation.

The following is **language-independent pseudocode**, not an apack-state API. A save coordinator is an application behavior within the same system. The database capability participates in that system’s transaction.

**Listing 2.** Document workspace in language-independent pseudocode.

```text
Workspace:
  data open, lastEdited
  declare Editor(id) for each id in open
  on OPEN(id): add id to open
  on CLOSE(id): remove id from open
  on EDITED(id): set lastEdited = id

Editor(id):
  loading: declare read(id) -> result
    on result(value): enter ready(text = value)
  ready(text):
    on EDIT(value): replace text; report EDITED(id)
    on SAVE: send local SAVE_DOCUMENT(id, text)

SaveCoordinator:
  on SAVE_DOCUMENT(id, text):
    validate current document eligibility
    write document row through participating transaction
    send local SAVED(id); hold remote DOCUMENT_SAVED(id)
```

On `OPEN`, the workspace changes its set; reconciliation creates the editor; the committed configuration includes both membership and the new child’s `loading` value. Own read work can then start after commit. The completion enters a later step and moves the editor to `ready`. On `EDIT`, the editor changes its text and reports to the workspace; the two successful reactions can publish together.

On `SAVE`, a synchronous coordinator can validate and write database rows in its managed unit. If validation or the write throws within that handler, its own update and notification are rejected. The editor’s preceding change is not automatically rolled back. A product requiring a saved indicator to change only after confirmed acceptance should update it in the successful `SAVED` handler, rather than optimistically infer success from sending the request. A remote save would require an asynchronous pending state and reconciliation of its eventual outcome; it would not share this transaction.

```mermaid
sequenceDiagram
  participant I as Input
  participant W as Workspace owner
  participant D as Document d
  participant O as Observer
  Note over W,D: Committed open set contains d, work generation g is live
  I->>W: CLOSE(d)
  W->>D: Reconcile removal, revoke g
  Note over W,D: Commit: empty open set and no d
  W->>O: Publish committed configuration
  I->>D: Late completion for g
  Note over D: Discard: no new step
```

**Figure 5.** Illustrative document lifecycle: CLOSE removes the declaration and revokes generation g. After commit, a late completion for g cannot re-enter the state. The independently reproduced lifetime trace reports that a stale result adds no step.

## 8.2. Comparison with conventional actor coordination

With separate asynchronous actor publication, the workspace may send `STOP` to an editor and remove the identifier while the editor still exists. A protocol can handle this correctly: acknowledgements, a `closing` state, a coordinator publishing an aggregate snapshot, or a transaction layer are legitimate solutions. Statecharts can also invoke children with state-governed lifetimes. The comparison is therefore about which coordination obligations are built into the chosen contract, not what actors can theoretically express [14].

```mermaid
flowchart TD
  subgraph A["Illustrative asynchronous actor baseline"]
    A0["Public: x = 0, y = 0"] -->|"A handles input"| A1["Public: x = 1, y = 0"]
    A1 -->|"B handles message"| A2["Public: x = 1, y = 1"]
  end
  subgraph S["Coordinated SSP step"]
    S0["Public: x = 0, y = 0"] -->|"Local consequences"| S1["Private staging: x = 1, y = 1"]
    S1 -->|"Commit"| S2["Public: x = 1, y = 1"]
  end
```

**Figure 6.** An illustrative asynchronous actor baseline may expose the intermediate pair (1, 0). An SSP step stages both owners’ changes before publishing (1, 1). This comparison does not exclude transactional actor runtimes.

SSP makes coherent local publication and keyed resource matching default obligations of the kernel. The actor architecture makes independent execution easier to preserve. To compare them fairly, an experiment must require the same observable behavior: an actor program permitted to expose intermediate states is not an equivalent baseline for measuring SSP’s overhead. Conversely, an SSP program does not deserve credit for “fixing” intermediate states that the application never prohibited.

# 9. Reference implementation: apack-state

## 9.1. Mapping and real APIs

At the inspected revision, `src/types.ts` defines typed values and scopes; `src/kernel.ts` implements steps, queues, lifetimes, transitions and commit flushing; `src/draft.ts` implements restricted data edits. Definitions use `state`, path-required inputs use `given`, and `forNet` supplies communication contracts. `starts`, `follows` and `loads` describe standing relationships; `calls` and `arms` describe operations requested imperatively. `system` supplies the execution boundary and accepts the host transaction, clock and diagnostics, with transport connected through ports and peers [4].

The following excerpt is from the independently typechecked and executed editor example included with this report. `editor` is a real definition in that file; this excerpt is not intended as a standalone program.

**Listing 3.** Keyed child declaration in the checked reference example.

```typescript
type Workspace = {
  data: { open: string[]; lastEdited: string | null };
  starts: { editor: Each<typeof editor> };
};
export const workspace = state<Workspace, Event>()({
  data: { open: [], lastEdited: null },
  starts: start => ({ editor: start(editor, {
    each: 'open', given: id => ({ id }),
  }) }),
  on: {
    OPEN: ({ id }, { data }) =>
      ({ data: { open: [...data.open, id] } }),
    CLOSE: ({ id }, { data }) =>
      ({ data: { open: data.open.filter(x => x !== id) } }),
    EDITED: ({ id }) => ({ data: { lastEdited: id } }),
  },
});
```

The child’s real `loads` entry reads through a deterministic mock and enters a path whose text is required. The full source includes types, imports, handlers and assertions [9].

**Listing 4.** State-owned read from the same checked example.

```typescript
content: load({
  from: ['id'], args: ({ id }) => id,
  work: (id, { signal }) => readDocument(id, signal),
  done: result => result.ok
    ? { at: 'ready', data: { text: result.value } }
    : { data: { error: result.failure.message } },
})
```

The reference implementation freezes plain data and definitions, but leaves some non-plain values and aliasing cases outside that protection. Its graph tooling uses declared TypeScript types and runtime inspection; completeness is conditional on runtime values respecting those types. Neither facility is a soundness proof for arbitrary JavaScript [7].

## 9.2. Reproduced and historical evidence

Twelve selected Node test suites were run with Node.js v24.22.3 against the pinned checkout. Of 357 cases attempted, 332 passed. The remaining 25 failed during native elmdb process initialization with `Operation not permitted`, before their kernel assertions. Memory-host transaction cases ran; production elmdb behavior remains unverified in this environment. The full suite, browser checks and mutation testing were not reproduced [9].

Seven additional asserted probes exercised the semantic boundaries below. The source archive includes exact scripts, captured JSON, commands and the repository test report. These are scoped behavioral demonstrations, not statistical experiments.

**Table 4.** Independently reproduced semantic observations.

| Probe                               | Reproduced observation                                                                    |
|:------------------------------------|:------------------------------------------------------------------------------------------|
| Two owners, one step                | One subscriber observation of `(1,1)`                                                     |
| Handler-local rollback              | Good row and `GOOD` output retained; failing sibling’s row/output absent                  |
| Lost outer commit                   | No outgoing normal message; live states removed; old snapshot unchanged                   |
| Runaway halt                        | Original input plus 10,000 queued handlers retained; next input accepted                  |
| Flush and reentrancy                | Invariant check, peer output, subscriber; reentrant event in a subsequent step            |
| Keyed reconciliation and stale work | Same-step remove/re-add retains child; cancelled load adds zero steps                     |
| Refused result application          | Refused `run` return retains earlier body effects; refused event return retracts its unit |

The typed editor harness separately asserted one observation containing the child’s edited text and the parent’s corresponding `lastEdited` value. Its read service is a mock. It does not establish persistence or production I/O behavior.

The repository’s plan reports a survey of 49 XState machines at application revision `7a09f823e8`: 33 had one state or none, and 1,175 transitions only ran a handler. Those figures motivate the originating project; the application checkout was not available for reproduction. The plan also describes an earlier actor-versus-step observation experiment whose artifact is explicitly absent. Neither is used here as comparative evidence. The same pinned plan says that no apack application runs on this kernel. Thus this report claims no completed application migration, deployment validation or measured reduction in defects [8].

# 10. Related work and historical precedents

## 10.1. Close integrations: Argus, E and Syndicate

Argus already separated **guardians**, which encapsulate data and processing, from **actions**, which supply atomicity and recovery across module interactions. Liskov and Scheifler’s 1983 account is direct precedent for refusing to equate an ownership boundary with a transaction boundary [15]. SSP applies that separation to a different application contract, including path-dependent representation and declared lifetimes. It does not originate the separation.

E’s vats are an equally important execution precedent. Multiple objects share a vat’s serial event loop; a turn runs synchronously across accessible objects, while inter-vat communication is asynchronous. The original documentation calls turns micro-transactions but explicitly excludes automatic undo of side effects and does not checkpoint every turn [2], [16]. SSP’s stronger claim concerns its managed rollback and publication rules, not the invention of a local synchronous execution domain. This also demonstrates why contrasting SSP with “independently threaded actors” would be misleading.

**Among the systems examined here, Syndicate is especially close to the integration of ownership, reactivity and lifetimes.** Its dataspaces combine scoped communication with published, owner-associated assertions. Actors can contain networks of other actors. Its early account includes a word processor whose document components are created in response to demand [17]. Facets organize ongoing behavior and cleanup; `during` activates behavior while matching assertions exist. The dissertation describes non-preempted reactions and coalescing assertion patches to hide transient glitches [18]. The later journal account develops these ideas as conversational concurrency [19].

Accordingly, declaring component existence from state while maintaining owned behavior is already a substantial integrated programming approach. SSP’s distinguishing proposal is the specific local contract for path-indexed state, participating database transactions, handler savepoints, abnormal step outcomes and gated publication. The cited Syndicate model organizes these concerns through actors, assertions, networks and facets. This difference in emphasis is not proof of inexpressibility or priority. A translation preserving observable traces and failure behavior would be needed to establish whether SSP adds a useful semantic distinction or packages an existing one for a particular application domain.

## 10.2. Synchronous reactions and reactive consistency

Esterel and Lustre coordinate reactive behavior through logical instants and synchronous composition [20], [21]. They supply major precedents for treating a reaction as a coordinated computation rather than unrelated callback executions. Logical synchrony is not a database transaction: causality, signal values and timing are different concerns from savepoint rollback and durable rows. SSP also does not inherit deterministic behavior or a causality analysis merely by calling a step synchronous.

Communicating Reactive Processes combines Esterel-like nodes with CSP rendezvous [22]. It anticipates the separation of local reaction semantics from inter-node coordination. The broader Globally Asynchronous, Locally Synchronous (GALS) perspective is a useful architectural analogy [23], but CRP’s rendezvous and SSP’s asynchronous transport are not interchangeable. The comparison establishes local/global boundary precedent, not semantic equivalence.

Lingua Franca’s reactor model coordinates stateful components through tagged events and dependency-aware reactions, emphasizing deterministic concurrency [24]. Céu integrates synchronous reactions with bounded memory, termination analysis and resource finalization [25]. Both weaken any claim that component composition plus coordinated execution and managed lifetime is unprecedented. SSP emphasizes transaction participation and committed observation; neither deterministic timing nor Céu’s termination properties are established by its current contract.

Functional reactive programming makes evolving values and dependencies central [26]. REScala’s work on thread-safe reactive programming explicitly addresses consistent propagation under concurrency, including strict serializability [27]. SSP shares the goal of avoiding externally visible partial propagation, but treats behavioral owners and resource existence as explicit elements alongside values. Its sequential local scheduler is also a different implementation problem from concurrent reactive evaluation. It should not borrow REScala’s stronger concurrency guarantees without an equivalent analysis.

## 10.3. States, actors and transactional composition

Harel statecharts supply hierarchy, orthogonality and communication; a statechart’s coordinated reaction already offers more than independent flat transitions [28]. Samek’s Orthogonal Component pattern composes separately defined machines within the containing active object’s thread, with synchronous downward dispatch and queued upward communication [1]. It is particularly close precedent for SSP’s chosen composition discipline. Neither source proves parallel regions inferior in practice. SSP’s one-path core trades some concise fork/join expression for uniform ownership and lifetime rules.

Typestate-oriented programming and Plaid make representation and available behavior depend on state, with language-level mechanisms richer than a status field [5], [6]. SSP adopts a related representation discipline and connects it to system steps and resource generations. Its TypeScript implementation is not a replacement for Plaid’s type-system results.

The actor tradition establishes modular communicating participants [12]. XState combines statecharts with actors, supports observable snapshots and provides invoked-actor lifetimes as well as spawning [11], [14]. These features are relevant alternatives, not absences for SSP to invent. The difference considered here is a default common transaction/publication boundary across separately owned components.

Composable STM demonstrates atomic composition across abstraction boundaries, including retry and choice [3]. Orleans supplies opt-in distributed ACID transactions over participating grain state [13]. Transactors combines actors with dependency-aware checkpoints and recovery, but its original paper explicitly excludes isolation and some forms of atomicity from its immediate concern [29]. These are distinct consistency contracts. SSP neither invents multi-owner transactions nor provides the distributed recovery semantics of these systems.

P and P# are close methodological precedents: interacting state machines are both programming units and objects of systematic concurrency analysis [30], [31]. Their machines communicate asynchronously; SSP’s particular step boundary changes which interleavings exist. Systematic testing is therefore established prior art, while the relevant question for SSP is which defects its semantics removes, exposes or shifts into its kernel.

## 10.4. Lifetimes and reconciliation

Structured concurrency attaches work to lexical or dynamic scopes and makes cleanup and error propagation tractable. Nursery-style designs wait for children before leaving a scope [32]. SSP’s owner-scoped work shares the organizing motivation. The current implementation’s cancellation and stale-result suppression are weaker than that join guarantee, particularly for arbitrary promises and asynchronous cleanup.

React already reconciles component existence and manages synchronization effects according to dependencies [33], [34]. Kubernetes controllers reconcile desired and actual resource state through ongoing control loops [35]. These are substantive existence-management precedents. React commit does not make arbitrary database or effect operations transactional, and Kubernetes reconciliation does not generally complete within one local step. SSP selects a bounded local reconciliation and observation contract while acknowledging that physical external effects remain outside it.

This review finds established precedents for every individual mechanism and several close integrations. It does not establish an exact historical equivalent, but absence from a targeted review cannot establish novelty. The defensible contribution is the explicit proposed contract and the evidence enabling it to be compared, implemented and challenged.

# 11. Evaluation and limitations

## 11.1. Claim ledger

**Table 5.** Evidence status of the principal claims.

| Consequential claim                                     | Status in this report | Evidence or next requirement                           |
|:--------------------------------------------------------|:----------------------|:-------------------------------------------------------|
| One owner/path; managed local steps; declared resources | Defined               | Sections 3–5 and pinned contract                       |
| Selected observations and failure distinctions occur    | Demonstrated          | Seven asserted traces and typed editor harness         |
| Selected repository checks pass                         | Demonstrated, bounded | 332 passes; 25 host-blocked cases; no full-suite claim |
| Original app has the reported XState usage              | Repository-reported   | Input checkout needed to reproduce survey              |
| Production database durability and crash recovery       | Not demonstrated      | Real-adapter and fault-injection experiments           |
| Less lifecycle code, fewer bugs, better comprehension   | Hypothesized          | Equivalent implementations and human evaluation        |
| Historically unique integrated model                    | Not established       | Broader prior-art analysis and semantic translations   |

## 11.2. Costs and limits

Serialization can simplify reasoning while limiting throughput. A step containing many messages or reconciliation actions delays other inputs; synchronous storage writes extend that delay. Work that blocks inside a handler defeats the scheduler’s ability to intervene. Generation tracking, freezing, draft construction, dependency indexes and snapshot publication all have overhead, and the report supplies no measurements establishing whether that overhead is acceptable for a particular workload.

Sharing a transaction also shares part of a failure domain. Handler isolation is narrower than outer commit failure, and halted-prefix publication requires application-specific interpretation. External services, files and nonparticipating databases require separate recovery protocols. In-memory state and output are not a durable workflow log. A successful sender commit followed by a lost message can leave another system behind indefinitely without a repair mechanism.

The abstraction surface is substantial. Developers must understand component versus path lifetime, work versus state lifetime, read versus command, and local rollback versus lost commit. Advanced static types can improve representation while making errors harder to diagnose. The kernel’s graph and step log can aid debugging, but their usefulness for unfamiliar developers is a hypothesis. Logs intentionally omit payloads, and runtime observation covers only executed paths [4], [7].

Generalizability remains open. A library designed for one database-backed application can encode valuable local assumptions that do not fit a server cluster, a real-time controller or a distributed workflow. The reference implementation’s unavailable full application migration cannot answer that question. The unexecuted real-database cases also limit conclusions about the transaction adapter, even though memory-host checks isolate several kernel rules.

## 11.3. A comparative research program

A credible evaluation should implement the same document-workspace specification in SSP, a conventional actor/statechart architecture and the closest feasible reactive alternative. The baselines must provide the same required observations, cancellation behavior and failure outcomes. Library experts should review each version to avoid comparing an idiomatic SSP design with a deliberately naive competitor.

Publish input traces, schedules, seeds, host adapters and assertion oracles. Include rapid selection changes, close-during-load, duplicate requests, same-step key removal/re-addition, savepoint failure, outer commit failure, reentrant observers, invalid declarations, runaway messaging and crashes before and after output release. Compare externally observable traces first. Record which scenarios require application protocols and which are enforced by the runtime. Bounded exploration finds counterexamples; it does not establish correctness over every schedule.

Measure end-to-end input latency and its tail, throughput, allocation, retained memory, dependency fan-out, storage time and reconciliation cost. Vary component count and workload shape; report hardware, warm-up, repetition, uncertainty and semantic equivalence. Separate runtime costs from I/O latency. Measure application coordination code using a published classification, with independent review, rather than relying solely on line counts. Developer studies should test maintenance tasks and failure diagnosis with counterbalanced assignment and disclosed experience. A second application with substantially different ownership and persistence needs would test transferability.

Finally, formalize small executable semantics for the normal and abnormal outcomes and test refinement of the implementation against them. Translations to E-like turns, Syndicate and transactional actors should preserve observations, failure scope and lifetime revocation. This is a stronger research direction than arguing about labels: it can reveal whether SSP is a useful restriction, a convenient embedding, or a meaningfully different contract.

# 12. Conclusion

SSP proposes that independently owned application states can share transactional evolution while their managed resources are derived from state. The state is the unit of ownership; the step is the unit of atomicity; the system is the boundary of consistency. These boundaries are useful precisely because they answer different questions.

Hierarchy expresses which behavior is the case. Composition expresses which concerns exist alongside one another. Communication expresses their dependencies. Reconciliation expresses what should exist. Steps express which accepted changes are committed together. The reference implementation makes this contract concrete, including limitations that a purely philosophical account would conceal.

The mechanisms and several integrations have substantial precedent. The remaining intellectual task is to specify their combination carefully and determine what it changes for application programmers. SSP’s proposed value is a boundary of responsibility: the application defines behavior and invariants, while the kernel maintains declared relationships, manages admission and publishes coordinated evolution within a stated consistency domain.

# References

1. M. Samek, *Practical UML statecharts in C/C++: Event-driven programming for embedded systems*, 2nd ed. Newnes, 2008. Available: <https://www.state-machine.com/doc/Pattern_Orthogonal.pdf>
2. E language project, “The vat.” Accessed: Dec. 05, 2026. [Online]. Available: <https://www.erights.org/elib/concurrency/vat.html>
3. T. Harris, S. Marlow, S. Peyton Jones, and M. Herlihy, “Composable memory transactions,” in *Proceedings of the tenth ACM SIGPLAN symposium on principles and practice of parallel programming (PPoPP)*, ACM, 2005, pp. 48–60. doi: [10.1145/1065944.1065952](https://doi.org/10.1145/1065944.1065952).
4. apack-state contributors, “Apack-state: Source, documentation, examples, and checks.” 2026. Accessed: Dec. 05, 2026. [Online]. Available: <https://github.com/spankyed/apack-state/tree/69b8978d417a764acb05fd9c2013138dd4e6b092>
5. J. Aldrich, J. Sunshine, D. Saini, and Z. Sparks, “Typestate-oriented programming,” in *Companion to the 24th ACM SIGPLAN conference on object-oriented programming, systems, languages, and applications (onward!)*, ACM, 2009, pp. 1015–1022. doi: [10.1145/1639950.1640073](https://doi.org/10.1145/1639950.1640073).
6. J. Sunshine, K. Naden, S. Stork, J. Aldrich, and É. Tanter, “First-class state change in Plaid,” in *Proceedings of the ACM international conference on object oriented programming systems languages and applications (OOPSLA)*, ACM, 2011, pp. 713–732. doi: [10.1145/2048066.2048122](https://doi.org/10.1145/2048066.2048122).
7. apack-state contributors, “Guarantees and boundaries.” 2026. Accessed: Dec. 05, 2026. [Online]. Available: <https://github.com/spankyed/apack-state/blob/69b8978d417a764acb05fd9c2013138dd4e6b092/docs/guarantees.md>
8. apack-state contributors, “Apack-state: One state primitive in place of XState.” 2026. Accessed: Dec. 05, 2026. [Online]. Available: <https://github.com/spankyed/apack-state/blob/69b8978d417a764acb05fd9c2013138dd4e6b092/docs/plan.md>
9. “SSP v0.1 reproduction artifacts: Accompanying source archive, evidence/ directory.” 2026.
10. apack-state contributors, “An outbox kept on disk.” 2026. Accessed: Dec. 05, 2026. [Online]. Available: <https://github.com/spankyed/apack-state/blob/69b8978d417a764acb05fd9c2013138dd4e6b092/docs/deferred/durable-outbox.md>
11. Stately, “Parallel states.” Accessed: Dec. 05, 2026. [Online]. Available: <https://stately.ai/docs/xstate/v5/parallel-states>
12. C. Hewitt, P. Bishop, and R. Steiger, “A universal modular ACTOR formalism for artificial intelligence,” in *Proceedings of the third international joint conference on artificial intelligence*, 1973, pp. 235–244. Available: <https://ijcai.org/proceedings/1973/31>
13. Microsoft, “Orleans transactions.” 2025. Accessed: Dec. 05, 2026. [Online]. Available: <https://learn.microsoft.com/en-us/dotnet/orleans/grains/transactions>
14. Stately, “Actors.” Accessed: Dec. 05, 2026. [Online]. Available: <https://stately.ai/docs/xstate/v5/actors>
15. B. Liskov and R. Scheifler, “Guardians and actions: Linguistic support for robust, distributed programs,” *ACM Transactions on Programming Languages and Systems*, vol. 5, no. 3, pp. 381–404, 1983, doi: [10.1145/2166.357215](https://doi.org/10.1145/2166.357215).
16. E language project, “Game turns as MicroTransactions.” Accessed: Dec. 05, 2026. [Online]. Available: <https://www.erights.org/elib/concurrency/turns.html>
17. T. Garnock-Jones and M. Felleisen, “Coordinated concurrent programming in Syndicate,” in *Programming languages and systems (ESOP 2016)*, in Lecture notes in computer science, vol. 9632. Springer, 2016, pp. 310–336. doi: [10.1007/978-3-662-49498-1_13](https://doi.org/10.1007/978-3-662-49498-1_13).
18. T. Garnock-Jones, “Conversational concurrency,” PhD thesis, Northeastern University, 2017. Available: <https://syndicate-lang.org/tonyg-dissertation/html/>
19. S. Caldwell, T. Garnock-Jones, and M. Felleisen, “Conversational concurrency with dataspaces and facets,” *The Art, Science, and Engineering of Programming*, vol. 10, no. 1, pp. 2:1–2:37, 2025, doi: [10.22152/programming-journal.org/2025/10/2](https://doi.org/10.22152/programming-journal.org/2025/10/2).
20. G. Berry and G. Gonthier, “The Esterel synchronous programming language: Design, semantics, implementation,” *Science of Computer Programming*, vol. 19, no. 2, pp. 87–152, 1992, doi: [10.1016/0167-6423(92)90005-V](https://doi.org/10.1016/0167-6423(92)90005-V).
21. N. Halbwachs, P. Caspi, P. Raymond, and D. Pilaud, “The synchronous data flow programming language LUSTRE,” *Proceedings of the IEEE*, vol. 79, no. 9, pp. 1305–1320, 1991, doi: [10.1109/5.97300](https://doi.org/10.1109/5.97300).
22. G. Berry, S. Ramesh, and R. K. Shyamasundar, “Communicating reactive processes,” in *Proceedings of the 20th ACM SIGPLAN-SIGACT symposium on principles of programming languages*, ACM, 1993, pp. 85–98. doi: [10.1145/158511.158526](https://doi.org/10.1145/158511.158526).
23. F. Jebali, F. Lang, and R. Mateescu, “GRL: A specification language for globally asynchronous locally synchronous systems,” in *Formal methods and software engineering (ICFEM 2014)*, in Lecture notes in computer science, vol. 8829. Springer, 2014, pp. 219–234. doi: [10.1007/978-3-319-11737-9_15](https://doi.org/10.1007/978-3-319-11737-9_15).
24. M. Lohstroh, C. Menard, S. Bateni, and E. A. Lee, “Toward a lingua franca for deterministic concurrent systems,” *ACM Transactions on Embedded Computing Systems*, vol. 20, no. 4, pp. 36:1–36:27, 2021, doi: [10.1145/3448128](https://doi.org/10.1145/3448128).
25. R. C. M. Santos, G. F. Lima, F. Sant’Anna, R. Ierusalimschy, and E. H. Haeusler, “A memory-bounded, deterministic and terminating semantics for the synchronous programming language Céu,” in *Proceedings of the 19th ACM SIGPLAN/SIGBED conference on languages, compilers, and tools for embedded systems*, ACM, 2018, pp. 1–18. doi: [10.1145/3211332.3211334](https://doi.org/10.1145/3211332.3211334).
26. C. Elliott and P. Hudak, “Functional reactive animation,” in *Proceedings of the second ACM SIGPLAN international conference on functional programming*, ACM, 1997, pp. 263–273. doi: [10.1145/258948.258973](https://doi.org/10.1145/258948.258973).
27. J. Drechsler, R. Mogk, G. Salvaneschi, and M. Mezini, “Thread-safe reactive programming,” *Proceedings of the ACM on Programming Languages*, vol. 2, no. OOPSLA, pp. 107:1–107:30, 2018, doi: [10.1145/3276477](https://doi.org/10.1145/3276477).
28. D. Harel, “Statecharts: A visual formalism for complex systems,” *Science of Computer Programming*, vol. 8, no. 3, pp. 231–274, 1987, doi: [10.1016/0167-6423(87)90035-9](https://doi.org/10.1016/0167-6423(87)90035-9).
29. J. Field and C. A. Varela, “Transactors: A programming model for maintaining globally consistent distributed state in unreliable environments,” in *Proceedings of the 32nd ACM SIGPLAN-SIGACT symposium on principles of programming languages (POPL)*, ACM, 2005, pp. 195–208. doi: [10.1145/1040305.1040322](https://doi.org/10.1145/1040305.1040322).
30. A. Desai, V. Gupta, E. Jackson, S. Qadeer, S. Rajamani, and D. Zufferey, “P: Safe asynchronous event-driven programming,” in *Proceedings of the 34th ACM SIGPLAN conference on programming language design and implementation (PLDI)*, ACM, 2013. doi: [10.1145/2491956.2462184](https://doi.org/10.1145/2491956.2462184).
31. P. Deligiannis, A. F. Donaldson, J. Ketema, A. Lal, and P. Thomson, “Asynchronous programming, analysis and testing with state machines,” in *Proceedings of the 36th ACM SIGPLAN conference on programming language design and implementation (PLDI)*, ACM, 2015, pp. 154–164. doi: [10.1145/2737924.2737996](https://doi.org/10.1145/2737924.2737996).
32. N. J. Smith, “Notes on structured concurrency, or: Go statement considered harmful.” 2018. Accessed: Dec. 05, 2026. [Online]. Available: <https://vorpus.org/blog/notes-on-structured-concurrency-or-go-statement-considered-harmful/>
33. React team, “Render and commit.” Accessed: Dec. 05, 2026. [Online]. Available: <https://react.dev/learn/render-and-commit>
34. React team, “Lifecycle of reactive effects.” Accessed: Dec. 05, 2026. [Online]. Available: <https://react.dev/learn/lifecycle-of-reactive-effects>
35. Kubernetes authors, “Controllers.” 2024. Accessed: Dec. 05, 2026. [Online]. Available: <https://kubernetes.io/docs/concepts/architecture/controller/>
