// holds: door.define-net
// `defineNet`: declaring a net once and reusing `net.define(name)` and `net.state` without repeating `<N>` or `{ peers }`. Nothing here runs.
import {
  defineNet,
  givenOf,
  system,
  type AnyNet,
  type DefinedNet,
  type Handle,
  type NetDefineBuilder,
  type NetDefiner,
  type NetNamedBuilder,
  type NetStateBuilder,
  type State,
} from '../package/index.ts'

type AppNet = {
  here: {
    editor: {
      events: { type: 'SAVE'; text: string } | { type: 'CLEAR' }
      asks: { WORD_COUNT: { args: { strip?: boolean }; answer: number }; PING: { answer: string } }
    }
    log: { events: { type: 'LINE'; text: string } }
  }
  peers: {
    git: { events: { type: 'SYNC' }; asks: { STATUS: { answer: string } } }
  }
  views: {
    files: { all: { rows: readonly string[] } }
  }
}

export const appNet = defineNet<AppNet>({ peers: { git: true } })
appNet satisfies DefinedNet<AppNet>
appNet.peers satisfies readonly string[]
appNet.resolve('editor') satisfies string

// Missing, wrong, or extra peers are refused at `defineNet`
// @ts-expect-error AppNet declares a peer so options with peers are required
export const missingPeers = defineNet<AppNet>()
// @ts-expect-error missing declared peer `git`
export const wrongPeers = defineNet<AppNet>({ peers: {} })
// @ts-expect-error wrong peer name not declared in AppNet
export const extraPeer = defineNet<AppNet>({ peers: { git: true, unknownPeer: true } })

// A net with no peers needs no options
type PeerlessNet = {
  here: { counter: { events: { type: 'INC' } } }
  views: {}
}
export const peerlessNet = defineNet<PeerlessNet>()

// Heterogeneous metadata is read-only. Only an explicit erasure exposes builders for an unspecified net.
export const metadata: Record<string, AnyNet> = { appNet, peerlessNet }
const names = (net: AnyNet) => net.peers.map(net.resolve)
names(appNet)
// @ts-expect-error metadata does not allow a state to be built against the wrong net
metadata['appNet']!.state()
// @ts-expect-error the peer list is read-only
metadata['appNet']!.peers.push('extra')
// oxlint-disable-next-line typescript/no-explicit-any -- deliberate erasure
export const erased: DefinedNet<any>[] = [appNet, peerlessNet]
export const extended = { ...appNet, name: 'app' }

// Overlapping here/peer name is refused at `defineNet`
type OverlapNet = {
  here: { git: { events: { type: 'A' } } }
  peers: { git: { events: { type: 'B' } } }
  views: {}
}
// @ts-expect-error overlapping state and peer name
export const overlapNet = defineNet<OverlapNet>({ peers: { git: true } })

// Bad ask (`args: undefined`) in a net is refused directly on `defineNet` (both non-resolving and resolving overloads)
type BadNet = {
  here: { bad: { events: never; asks: { GET: { args: undefined; answer: number } } } }
  views: {}
}
// @ts-expect-error ask declaring args: undefined is refused at defineNet
export const badNet = defineNet<BadNet>()
// @ts-expect-error ask declaring args: undefined is refused on resolving defineNet overload too
export const badResolvingNet = defineNet<BadNet>({ resolve: (name) => name })

// `net.define('editor')` inherits `events` and `asks` from `AppNet['here']['editor']`
type EditorShape = { data: { text: string }; states: { idle: {}; saving: {} }; initial: 'idle' }
type EditorInternal = { type: 'FLUSHED' }

export const editor = appNet.define('editor')<EditorShape, EditorInternal>()({
  data: { text: '' },
  initial: 'idle',
  on: {
    SAVE: (event, { tell, raise }) => {
      tell('log', { type: 'LINE', text: event.text })
      tell('git', { type: 'SYNC' })
      raise({ type: 'FLUSHED' })
      // @ts-expect-error unknown state in net
      tell('missing', { type: 'SYNC' })
      // @ts-expect-error wrong event for peer
      tell('git', { type: 'LINE', text: '' })
      return { data: { text: event.text } }
    },
    CLEAR: () => ({ data: { text: '' } }),
    // @ts-expect-error event not in editor's declared events has no contextual type
    UNKNOWN: (event) => void event,
  },
  internal: {
    FLUSHED: () => undefined,
  },
  answers: {
    WORD_COUNT: (args, { data }) => (args.strip ? data.text.trim().length : data.text.length),
    PING: () => 'pong',
    // @ts-expect-error ask not declared on editor has no contextual type
    EXTRA: (args) => args,
  },
  loads: (load) => ({
    status: load('git', 'STATUS', { done: () => {} }),
    // @ts-expect-error wrong ask name on peer git
    badAsk: load('git', 'NO_SUCH_ASK', { done: () => {} }),
    // @ts-expect-error wrong peer name in load
    badPeer: load('nobody', 'STATUS', { done: () => {} }),
  }),
  run: (run) =>
    run({
      work: async (_input, { ask }) => {
        await ask('git', 'STATUS')
        // @ts-expect-error wrong ask name on peer in work.ask
        await ask('git', 'NO_SUCH_ASK')
        // @ts-expect-error wrong peer name in work.ask
        await ask('nobody', 'STATUS')
      },
    }),
  states: { idle: {}, saving: {} },
})

editor satisfies State<EditorShape, AppNet['here']['editor']['events'], AppNet['here']['editor']['asks']>

// Undeclared ask in `answers: (answer) => ...` (even returned via a variable, bypassing excess property checks)
// is refused by `OnlyAnswers` in `net.define`
export const extraAskInBuilder = appNet.define('editor')<EditorShape>()({
  data: { text: '' },
  initial: 'idle',
  // @ts-expect-error answers what its asks do not declare: EXTRA
  answers: (answer) => {
    const table = {
      PING: answer({ work: async () => 'pong' }),
      EXTRA: answer({ work: async () => 1 }),
    }
    return table
  },
  states: { idle: {}, saving: {} },
})

// Non-plain data is refused in `net.define(...)` just as in `state` and `net.state`
export const nonPlainInDefine = appNet.define('log')<{ data: { when: Date } }>()({
  // @ts-expect-error Date is not plain data in net.define
  data: { when: new Date() },
})

// `net.define('log')` works for a state with no asks and default shape/internal
export const log = appNet.define('log')<{ data: { lines: readonly string[] } }>()({
  data: { lines: [] },
  on: {
    LINE: (event, { data }) => ({ data: { lines: [...data.lines, event.text] } }),
  },
})

// Unknown name or union of names in `net.define(...)` is refused
// @ts-expect-error unknown state name in here
export const unknownState = appNet.define('nobody')<EditorShape>()({
  data: { text: '' },
  initial: 'idle',
  states: { idle: {}, saving: {} },
})
declare const either: 'editor' | 'log'
// @ts-expect-error union of state names is refused
export const unionState = appNet.define(either)<{}>()({})

// `net.state<S, E, A, I>()(def)` defines any state in the net without repeating <AppNet> or { peers }
export const helperChild = appNet.state<{ data: { n: number } }, { type: 'BUMP' }>()({
  data: { n: 0 },
  on: {
    BUMP: (_event, { data, tell }) => {
      tell('log', { type: 'LINE', text: String(data.n) })
      return { data: { n: data.n + 1 } }
    },
  },
})

// `system<AppNet>()` runs states defined through `appNet.define` and `appNet.state`
const sys = system<AppNet>()
const editorHandle: Handle<EditorShape, AppNet['here']['editor']['events'], AppNet['here']['editor']['asks']> =
  sys.start('editor', editor)
void sys.send(editorHandle, { type: 'CLEAR' })
void sys.ask(editorHandle, 'PING')
sys.peer('git', { tell: () => {} })
// @ts-expect-error undeclared peer name
sys.peer('unknown', { tell: () => {} })

// `defineNet` accepts a custom `resolve` alongside `peers`
export const packNet = defineNet<AppNet>({ peers: { git: true }, resolve: (name) => `pack/${name}` })
packNet satisfies DefinedNet<AppNet>

// A hand-typed `DefinedNet<BadNet>` declaring `args: undefined`
declare const handBadNet: DefinedNet<BadNet>

// `net.state` enforces `OnlyAnswers` even when answers are returned through a variable
export const extraAskInNetState = appNet.state<EditorShape, never, { PING: { answer: string } }>()({
  data: { text: '' },
  initial: 'idle',
  // @ts-expect-error answers what its asks do not declare: EXTRA
  answers: (answer) => {
    const table = {
      PING: answer({ work: async () => 'pong' }),
      EXTRA: answer({ work: async () => 1 }),
    }
    return table
  },
  states: { idle: {}, saving: {} },
})

// `net.define` enforces `PlainDeclared` on inherited events/asks/internal and `ArgsDeclared` on its net
export const nonPlainInternalInDefine = appNet.define('log')<{}, { type: 'BAD'; when: Date }>()(
  // @ts-expect-error Date is not plain data in net.define internal events
  {},
)
type BadPlainNet = { here: { bad: { events: { type: 'BAD'; when: Date } } }; peers: {}; views: {} }
declare const badPlainNet: DefinedNet<BadPlainNet>
export const nonPlainInheritedInDefine = badPlainNet.define('bad')<{}>()(
  // @ts-expect-error Date in inherited net events is refused by PlainDeclared in net.define
  {},
)
export const badNetDefine = handBadNet.define('bad')<{}>()(
  // @ts-expect-error net declaring args: undefined is refused by net.define
  {},
)

// `net.define` enforces `OnlyStarts`, `Unshadowed`, and `EnteredUndoesNothing`
type KidShape = { data: { k: number } }
const kid = appNet.state<KidShape>()({ data: { k: 1 } })
export const defineExtraStart = appNet.define('log')<{ starts: { a: typeof kid } }>()({
  // @ts-expect-error undeclared start `b` is refused by OnlyStarts in net.define
  starts: (start) => {
    const table = { a: start({ state: kid }), b: start({ state: kid }) }
    return table
  },
})
export const defineShadowed = appNet.define('log')<{
  data: { n: number }
  initial: 'a'
  states: { a: { data: { n: number } } }
}>()({
  data: { n: 0 },
  initial: 'a',
  states: {
    a: {
      // @ts-expect-error field `n` shadowed in child state is refused by Unshadowed in net.define
      data: { n: 1 },
    },
  },
})
export const defineEnteredCleanup = appNet.define('log')<{}>()({
  // @ts-expect-error entered returning a cleanup function is refused by EnteredUndoesNothing in net.define
  entered: () => () => {},
})

// D-1: `DefinedNet<N>` and its builders/definers are invariant in `N`
type WithPeer = {
  here: { box: { events: { type: 'GO' } } }
  views: {}
  peers: { target: { events: { type: 'X' } } }
}
type NoPeers = {
  here: { box: { events: { type: 'GO' } } }
  views: {}
  peers: {}
}
const withPeerNet = defineNet<WithPeer>({ peers: { target: true } })
const noPeersNet = defineNet<NoPeers>()

// @ts-expect-error DefinedNet<WithPeer> is not assignable to DefinedNet<NoPeers>
export const liedNet: DefinedNet<NoPeers> = withPeerNet
// @ts-expect-error DefinedNet<NoPeers> is not assignable to DefinedNet<WithPeer>
export const liedNetRev: DefinedNet<WithPeer> = noPeersNet
// @ts-expect-error NetDefiner<WithPeer, ...> is not assignable to NetDefiner<NoPeers, ...>
export const liedDefiner: NetDefiner<NoPeers, { data: { n: number } }, { type: 'GO' }, {}, never> = withPeerNet.state<
  { data: { n: number } },
  { type: 'GO' }
>()
// @ts-expect-error NetDefiner<NoPeers, ...> is not assignable to NetDefiner<WithPeer, ...>
export const liedDefinerRev: NetDefiner<WithPeer, { data: { n: number } }, { type: 'GO' }, {}, never> =
  noPeersNet.state<{ data: { n: number } }, { type: 'GO' }>()
// @ts-expect-error NetStateBuilder<WithPeer> is not assignable to NetStateBuilder<NoPeers>
export const liedStateBuilder: NetStateBuilder<NoPeers> = withPeerNet.state
// @ts-expect-error NetStateBuilder<NoPeers> is not assignable to NetStateBuilder<WithPeer>
export const liedStateBuilderRev: NetStateBuilder<WithPeer> = noPeersNet.state
// @ts-expect-error NetDefineBuilder<WithPeer> is not assignable to NetDefineBuilder<NoPeers>
export const liedDefineBuilder: NetDefineBuilder<NoPeers> = withPeerNet.define
// @ts-expect-error NetDefineBuilder<NoPeers> is not assignable to NetDefineBuilder<WithPeer>
export const liedDefineBuilderRev: NetDefineBuilder<WithPeer> = noPeersNet.define
// @ts-expect-error NetNamedBuilder<WithPeer, 'box'> is not assignable to NetNamedBuilder<NoPeers, 'box'>
export const liedNamedBuilder: NetNamedBuilder<NoPeers, 'box'> = withPeerNet.define('box')
// @ts-expect-error NetNamedBuilder<NoPeers, 'box'> is not assignable to NetNamedBuilder<WithPeer, 'box'>
export const liedNamedBuilderRev: NetNamedBuilder<WithPeer, 'box'> = noPeersNet.define('box')

declare const cond: boolean
const condDefiner = (cond ? withPeerNet : noPeersNet).state<{ data: { n: number } }, { type: 'GO' }>()
// @ts-expect-error union of distinct nets' definers cannot be called to build a state
export const fromConditional = condDefiner({ data: { n: 0 } })
const arrayDefiner = [noPeersNet, withPeerNet][0]!.state<{ data: { n: number } }, { type: 'GO' }>()
// @ts-expect-error array of distinct nets stays a union and its definer cannot be called
export const fromArray = arrayDefiner({ data: { n: 0 } })

// R16: invariance holds even when `peers` or an individual peer key is optional (structurally mutually assignable in TS)
type OptPeers = {
  here: { box: { events: { type: 'GO' } } }
  views: {}
  peers?: { target: { events: { type: 'X' } } }
}
type OmittedPeers = {
  here: { box: { events: { type: 'GO' } } }
  views: {}
}
type OptPeerKey = {
  here: { box: { events: { type: 'GO' } } }
  views: {}
  peers: { target?: { events: { type: 'X' } } }
}
const optPeersNet = defineNet<OptPeers>({ peers: { target: true } })
const omittedPeersNet = defineNet<OmittedPeers>()
const optPeerKeyNet = defineNet<OptPeerKey>({ peers: { target: true } })

// @ts-expect-error DefinedNet<OptPeers> is not assignable to DefinedNet<OmittedPeers>
export const liedOptToOmitted: DefinedNet<OmittedPeers> = optPeersNet
// @ts-expect-error DefinedNet<OmittedPeers> is not assignable to DefinedNet<OptPeers>
export const liedOmittedToOpt: DefinedNet<OptPeers> = omittedPeersNet
// @ts-expect-error NetDefiner<OptPeers, ...> is not assignable to NetDefiner<OmittedPeers, ...>
export const liedOptDef: NetDefiner<OmittedPeers, { data: { n: number } }, { type: 'GO' }, {}, never> =
  optPeersNet.state<{ data: { n: number } }, { type: 'GO' }>()
// @ts-expect-error NetDefiner<OmittedPeers, ...> is not assignable to NetDefiner<OptPeers, ...>
export const liedOptDefRev: NetDefiner<OptPeers, { data: { n: number } }, { type: 'GO' }, {}, never> =
  omittedPeersNet.state<{ data: { n: number } }, { type: 'GO' }>()
// @ts-expect-error NetStateBuilder<OptPeers> is not assignable to NetStateBuilder<OmittedPeers>
export const liedOptState: NetStateBuilder<OmittedPeers> = optPeersNet.state
// @ts-expect-error NetStateBuilder<OmittedPeers> is not assignable to NetStateBuilder<OptPeers>
export const liedOptStateRev: NetStateBuilder<OptPeers> = omittedPeersNet.state
// @ts-expect-error NetDefineBuilder<OptPeers> is not assignable to NetDefineBuilder<OmittedPeers>
export const liedOptDefine: NetDefineBuilder<OmittedPeers> = optPeersNet.define
// @ts-expect-error NetDefineBuilder<OmittedPeers> is not assignable to NetDefineBuilder<OptPeers>
export const liedOptDefineRev: NetDefineBuilder<OptPeers> = omittedPeersNet.define
// @ts-expect-error NetNamedBuilder<OptPeers, 'box'> is not assignable to NetNamedBuilder<OmittedPeers, 'box'>
export const liedOptNamed: NetNamedBuilder<OmittedPeers, 'box'> = optPeersNet.define('box')
// @ts-expect-error NetNamedBuilder<OmittedPeers, 'box'> is not assignable to NetNamedBuilder<OptPeers, 'box'>
export const liedOptNamedRev: NetNamedBuilder<OptPeers, 'box'> = omittedPeersNet.define('box')
// @ts-expect-error DefinedNet<OptPeerKey> is not assignable to DefinedNet<NoPeers>
export const liedOptKeyToEmpty: DefinedNet<NoPeers> = optPeerKeyNet
// @ts-expect-error DefinedNet<NoPeers> is not assignable to DefinedNet<OptPeerKey>
export const liedEmptyToOptKey: DefinedNet<OptPeerKey> = noPeersNet
// @ts-expect-error conditional of OmittedPeers and OptPeers is not assignable to DefinedNet<OptPeers>
export const liedOptCond: DefinedNet<OptPeers> = cond ? omittedPeersNet : optPeersNet
// @ts-expect-error array of OptPeers and OmittedPeers is not assignable to DefinedNet<OptPeers>[]
export const liedOptArr: readonly DefinedNet<OptPeers>[] = [optPeersNet, omittedPeersNet]

// D-5: exporting `net.define(name)`, `net.state<S>()`, net builders, and `{ x: givenOf<T>() }` compiles under `declaration: true`
export const exportedDefine = appNet.define('editor')
export const exportedState = appNet.state<EditorShape>()
export const exportedShape = { x: givenOf<string>() }
export const exportedNetState = appNet.state
export const exportedNetDefine = appNet.define
