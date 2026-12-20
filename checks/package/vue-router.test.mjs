// `@apackdev/state/vue-router` held to its contract on the clean-room kernel:
//   1. Real `vue-router` 4 (`createRouter` + `createMemoryHistory` + `useRouter` + `beforeEach` guards) proving
//      deep-link startup, atomic multi-field push, unmanaged query/hash preservation via `toLocation(slice, route)`,
//      default `shallowEqual` (omitting `equal`), `A -> B (slow) -> A` and `A -> B (slow) -> C` cancellation without
//      ghost history entries, guard aborts/redirects/throws, external navigations, 404 `replace` + Back, and teardown.
//   2. Deterministic race & edge-case checks over a controllable reactive router double: same-tick flush-order races
//      (A1/A2), duplicate-push prevention, `onError` recovery & `stop()` suppression, sync `toLocation` throw, ignored
//      `ROUTE_SYNCED` without `lastStateSlice` poisoning, mount-time / same-slice / cross-slice (`detail -> notFound`)
//      and flat-state normalizations (defaulting to `'replace'`), guard redirect-to-missing normalization, hostile-guard
//      1-step termination, stale superseded-nav non-interference, mount-time throw cleanup, and standalone/nullable
//      handles.
//   3. 500-seed randomized interleaving fuzz verifying bounded navigation counts, quiescent convergence, and zero
//      post-`stop()` side effects across arbitrary mixes of moves, external routes, slow/failing guards, and locks.
//
//   node --test checks/package/vue-router.test.mjs
import { deepStrictEqual, notStrictEqual, ok, strictEqual } from 'node:assert'
import { test } from 'node:test'
import { computed, createRenderer, defineComponent, effectScope, h, nextTick, ref, shallowRef, toRaw } from 'vue'
import { createMemoryHistory, createRouter, useRouter } from 'vue-router'
import { CommitFailed, given, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'

const node = (type, text = '') => ({ type, text, children: [], parent: undefined })
const { createApp } = createRenderer({
  createElement: (type) => node(type),
  createText: (text) => node('#text', text),
  createComment: (text) => node('#comment', text),
  setText: (of, text) => {
    of.text = text
  },
  setElementText: (of, text) => {
    of.children = [Object.assign(node('#text', text), { parent: of })]
  },
  insert: (child, parent, anchor) => {
    if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1)
    child.parent = parent
    const at = anchor ? parent.children.indexOf(anchor) : -1
    if (at < 0) parent.children.push(child)
    else parent.children.splice(at, 0, child)
  },
  remove: (child) => {
    if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1)
    child.parent = undefined
  },
  parentNode: (of) => of.parent ?? null,
  nextSibling: (of) => {
    const among = of.parent?.children ?? []
    return among[among.indexOf(of) + 1] ?? null
  },
  patchProp: () => {},
})
const shown = (of) =>
  of.type === '#text' ? of.text : of.type === '#comment' ? '' : of.children.map(shown).filter(Boolean).join('')

const syncRoute = ({ id, panel }) =>
  id === 'missing'
    ? { at: 'notFound', data: { selectedId: null, panel: 'chat' } }
    : { at: id ? 'detail' : 'list', data: { selectedId: id, panel } }

const threadsSurface = state()({
  data: { selectedId: given, panel: given, revision: 0 },
  initial: ({ selectedId }) => (selectedId ? 'detail' : 'list'),
  on: {
    OPEN: ({ id, panel }) => ({ at: 'detail', data: { selectedId: id, panel } }),
    BUMP_REV: (_event, { data }) => ({ data: { revision: data.revision + 1 } }),
    LOCK: () => ({ at: 'locked' }),
    NOT_FOUND: () => ({ at: 'notFound', data: { selectedId: null, panel: 'chat' } }),
  },
  states: {
    list: { on: { ROUTE_SYNCED: syncRoute } },
    detail: { on: { ROUTE_SYNCED: syncRoute } },
    locked: { on: { UNLOCK: (_event, { data }) => ({ at: data.selectedId ? 'detail' : 'list' }) } },
    notFound: { on: { ROUTE_SYNCED: syncRoute } },
  },
})

const readSingle = (value) => {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' && first ? first : null
}
const equalSlice = (a, b) => a.id === b.id && a.panel === b.panel

const flushMicrotasks = async (sys) => {
  await nextTick()
  await sys.settled()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

const makeWatchedSystem = (t) => {
  const base = system({ clock: manualClock() })
  t.after(() => base.close())
  let activeSubscriptions = 0
  const rawSubscribe = base.subscribe
  base.subscribe = (told) => {
    activeSubscriptions++
    const off = rawSubscribe(told)
    return () => {
      activeSubscriptions--
      off()
    }
  }
  return { sys: base, subscriptions: () => activeSubscriptions }
}

// holds: package.vue-router-sync
test('real vue-router 4: deep-link boot, atomic push, unmanaged query/hash preservation, A->B->A/C cancellation, guards, redirects, errors, 404 replace, and teardown', async (t) => {
  const history = createMemoryHistory()
  const Stub = defineComponent({ setup: () => () => h('div') })
  const router = createRouter({
    history,
    routes: [
      { name: 'thread-list', path: '/threads', component: Stub },
      { name: 'thread-detail', path: '/threads/:id', component: Stub },
    ],
  })

  let nextGuard = { kind: 'allow' }
  let gate
  const pauseNextGuard = () => {
    let release
    gate = new Promise((resolve) => {
      release = resolve
    })
    return release
  }

  router.beforeEach(async () => {
    const pending = gate
    gate = undefined
    const action = nextGuard
    nextGuard = { kind: 'allow' }
    if (pending) await pending
    if (action.kind === 'abort') return false
    if (action.kind === 'redirect') return action.to
    if (action.kind === 'throw') throw action.error
    return true
  })

  // Suppress vue-router's default console.error logging for intentional guard throws in tests.
  const routerErrorHookCalls = []
  router.onError((err) => {
    routerErrorHookCalls.push(err)
  })

  await router.push('/threads/t-42?utm=mail#top')
  await router.isReady()

  const { sys, subscriptions } = makeWatchedSystem(t)
  const readRealSlice = (r) => ({
    id: readSingle(r.params.id),
    panel: readSingle(r.query.panel) === 'diff' ? 'diff' : 'chat',
  })

  // 1. Deep-link boot via `given` + `initial(data)` after `router.isReady()`.
  const init = readRealSlice(router.currentRoute.value)
  const handle = sys.start('threads', threadsSurface, { selectedId: init.id, panel: init.panel })
  const binding = vueBinding()

  let pushCount = 0
  let replaceCount = 0
  const origPush = router.push.bind(router)
  const origReplace = router.replace.bind(router)
  router.push = (to) => {
    pushCount++
    return origPush(to)
  }
  router.replace = (to) => {
    replaceCount++
    return origReplace(to)
  }

  let send
  const syncErrors = []
  let routeSyncedCount = 0

  const Shell = defineComponent({
    setup() {
      const r = useRouter()
      const bound = binding.useState('threads')
      send = bound.send

      // Notice zero `useRoute()` and zero `equal` — built-in `shallowEqual` compares `{ id, panel }`.
      useRouteSync(r, bound, {
        readRoute: readRealSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => {
          routeSyncedCount++
          return { type: 'ROUTE_SYNCED', id, panel }
        },
        toLocation: ({ id, panel }, loc) => {
          const query = { ...loc.query }
          if (panel === 'diff') query.panel = 'diff'
          else delete query.panel
          return id
            ? { name: 'thread-detail', params: { id }, query, hash: loc.hash }
            : { name: 'thread-list', query, hash: loc.hash }
        },
        mode: (_next, _prev, v) => (v.at === 'notFound' ? 'replace' : 'push'),
        onError: (err) => {
          syncErrors.push(err)
        },
      })
      return () =>
        h(
          'div',
          `${bound.state.value.at}:${bound.state.value.data.selectedId ?? 'none'}:${bound.state.value.data.panel}`,
        )
    },
  })

  const host = node('root')
  const app = createApp(Shell)
  app.use(router)
  binding.provide(app, sys)
  app.mount(host)
  await flushMicrotasks(sys)

  strictEqual(shown(host), 'detail:t-42:chat')
  strictEqual(pushCount, 0)
  strictEqual(replaceCount, 0)
  strictEqual(routeSyncedCount, 0)

  // 2. Atomic multi-field move (id + panel) produces 1 push and preserves unmanaged `utm=mail#top`.
  send({ type: 'OPEN', id: 't-99', panel: 'diff' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-99:diff')
  strictEqual(router.currentRoute.value.fullPath, '/threads/t-99?utm=mail&panel=diff#top')
  strictEqual(pushCount, 1)
  strictEqual(replaceCount, 0)
  strictEqual(routeSyncedCount, 0)

  // 3. A -> B (slow beforeEach) -> A cancels B via vue-router's `pendingLocation` with 0 ghost history entry
  //    and preserves unmanaged query/hash.
  const pushesBeforeABA = pushCount
  const replacesBeforeABA = replaceCount
  const releaseB = pauseNextGuard()
  send({ type: 'OPEN', id: 't-slow-b', panel: 'chat' })
  await nextTick()
  strictEqual(pushCount, pushesBeforeABA + 1)

  send({ type: 'OPEN', id: 't-99', panel: 'diff' })
  await flushMicrotasks(sys)
  strictEqual(replaceCount, replacesBeforeABA + 1)
  releaseB()
  await flushMicrotasks(sys)

  strictEqual(shown(host), 'detail:t-99:diff')
  strictEqual(router.currentRoute.value.fullPath, '/threads/t-99?utm=mail&panel=diff#top')
  // Prove zero ghost `t-slow-b` entry in real vue-router history: Back lands directly on `t-42`.
  router.back()
  await flushMicrotasks(sys)
  strictEqual(router.currentRoute.value.fullPath, '/threads/t-42?utm=mail#top')
  strictEqual(shown(host), 'detail:t-42:chat')
  router.forward()
  await flushMicrotasks(sys)
  strictEqual(router.currentRoute.value.fullPath, '/threads/t-99?utm=mail&panel=diff#top')
  strictEqual(shown(host), 'detail:t-99:diff')

  // 4. A -> B (slow beforeEach) -> C commits C immediately without waiting for B.
  const releaseSlowB2 = pauseNextGuard()
  send({ type: 'OPEN', id: 't-slow-b2', panel: 'chat' })
  await nextTick()
  send({ type: 'OPEN', id: 't-fast-c', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-fast-c:chat')
  strictEqual(router.currentRoute.value.params.id, 't-fast-c')
  releaseSlowB2()
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-fast-c:chat')
  strictEqual(router.currentRoute.value.params.id, 't-fast-c')

  // 5. Real `beforeEach` abort rolls state back with exactly 1 ROUTE_SYNCED.
  const syncedBeforeAbort = routeSyncedCount
  nextGuard = { kind: 'abort' }
  send({ type: 'OPEN', id: 't-aborted', panel: 'diff' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-fast-c:chat')
  strictEqual(router.currentRoute.value.params.id, 't-fast-c')
  strictEqual(routeSyncedCount, syncedBeforeAbort + 1)

  // 6. Real `beforeEach` redirect to another route reconciles state once.
  const syncedBeforeRedirect = routeSyncedCount
  nextGuard = {
    kind: 'redirect',
    to: { name: 'thread-detail', params: { id: 't-redir' }, query: { panel: 'diff' } },
  }
  send({ type: 'OPEN', id: 't-want-redir', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-redir:diff')
  strictEqual(router.currentRoute.value.params.id, 't-redir')
  strictEqual(routeSyncedCount, syncedBeforeRedirect + 1)

  // 7. Real `beforeEach` redirect back to current route (`NavigationFailureType.duplicated`) reconciles state back.
  const syncedBeforeDup = routeSyncedCount
  nextGuard = {
    kind: 'redirect',
    to: { name: 'thread-detail', params: { id: 't-redir' }, query: { panel: 'diff' } },
  }
  send({ type: 'OPEN', id: 't-dup-target', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-redir:diff')
  strictEqual(router.currentRoute.value.params.id, 't-redir')
  strictEqual(routeSyncedCount, syncedBeforeDup + 1)

  // 8. Real `beforeEach` guard throw triggers `onError` and rolls state back;
  //    a superseded slow guard throw suppresses `onError`.
  const boom = new Error('real guard failure')
  nextGuard = { kind: 'throw', error: boom }
  send({ type: 'OPEN', id: 't-throw', panel: 'chat' })
  await flushMicrotasks(sys)
  deepStrictEqual(syncErrors, [boom])
  strictEqual(shown(host), 'detail:t-redir:diff')

  const releaseStaleThrow = pauseNextGuard()
  nextGuard = { kind: 'throw', error: new Error('stale guard throw') }
  send({ type: 'OPEN', id: 't-stale-throw', panel: 'chat' })
  await nextTick()
  send({ type: 'OPEN', id: 't-wins', panel: 'chat' })
  await flushMicrotasks(sys)
  releaseStaleThrow()
  await flushMicrotasks(sys)
  strictEqual(syncErrors.length, 1)
  strictEqual(shown(host), 'detail:t-wins:chat')
  strictEqual(router.currentRoute.value.params.id, 't-wins')
  ok(routerErrorHookCalls.length >= 1)

  // 9. External `router.push` during slow state push supersedes it immediately.
  const releaseSlowPush = pauseNextGuard()
  send({ type: 'OPEN', id: 't-state-slow', panel: 'diff' })
  await nextTick()
  await origPush({ name: 'thread-detail', params: { id: 't-ext' }, query: {} })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-ext:chat')
  releaseSlowPush()
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-ext:chat')
  strictEqual(router.currentRoute.value.params.id, 't-ext')

  // 10. Structural 404 normalization (`notFound`) uses `replace`, so `router.back()` skips the bad URL.
  const pushesBefore404 = pushCount
  const replacesBefore404 = replaceCount
  send({ type: 'NOT_FOUND' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'notFound:none:chat')
  strictEqual(router.currentRoute.value.name, 'thread-list')
  strictEqual(pushCount, pushesBefore404)
  strictEqual(replaceCount, replacesBefore404 + 1)

  router.back()
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-wins:chat')
  strictEqual(router.currentRoute.value.params.id, 't-wins')

  // 11. Synchronous `sys.stop()` + `router.back()` + `app.unmount()` are teardown-safe.
  await sys.stop(handle)
  await flushMicrotasks(sys)
  router.back()
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-wins:chat')
  app.unmount()
  strictEqual(subscriptions(), 0)
})

const makeFakeRouter = (initial = { id: 't-42', panel: 'chat' }) => {
  const readFakeSlice = (r) => ({
    id: readSingle(r.params.id),
    panel: readSingle(r.query.panel) === 'diff' ? 'diff' : 'chat',
  })
  const makeLoc = (slice) => ({
    params: slice.id ? { id: slice.id } : {},
    query: slice.panel === 'diff' ? { panel: 'diff' } : {},
  })
  const history = [initial]
  let index = 0
  const currentRoute = shallowRef(makeLoc(initial))
  const setRoute = (slice, redirectedFrom) => {
    currentRoute.value = redirectedFrom === undefined ? makeLoc(slice) : { ...makeLoc(slice), redirectedFrom }
  }
  const counts = { pushes: 0, replaces: 0 }
  let pendingToken = 0
  let nextDecision = { kind: 'allow' }
  let pauseGate
  const pauseNextNav = () => {
    let release
    pauseGate = new Promise((resolve) => {
      release = resolve
    })
    return release
  }
  const navigate = async (to, kind) => {
    const token = ++pendingToken
    if (kind === 'push') counts.pushes++
    else counts.replaces++
    const decision = nextDecision
    nextDecision = { kind: 'allow' }
    const gate = pauseGate
    pauseGate = undefined
    if (gate) await gate
    // Real vue-router runs guard throws BEFORE checking pendingLocation cancellation.
    if (decision.kind === 'throw') throw decision.error
    if (token !== pendingToken) return
    if (decision.kind === 'abort') return
    const target = decision.kind === 'redirect' ? decision.to : to
    if (equalSlice(target, readFakeSlice(currentRoute.value))) return
    if (kind === 'push') {
      history.splice(index + 1)
      history.push(target)
      index = history.length - 1
    } else {
      history[index] = target
    }
    setRoute(target, decision.kind === 'redirect' ? makeLoc(to) : undefined)
  }
  const router = {
    currentRoute,
    push: (to) => navigate(to, 'push'),
    replace: (to) => navigate(to, 'replace'),
    back: () => {
      if (index > 0) {
        pendingToken++
        index--
        setRoute(history[index])
      }
    },
  }
  return {
    router,
    history,
    getIndex: () => index,
    counts,
    readFakeSlice,
    setRoute,
    pauseNextNav,
    setNextDecision: (d) => {
      nextDecision = d
    },
  }
}

// holds: package.vue-router-sync
test('deterministic races: duplicate-push suppression, A1/A2 same-tick commit races, onError recovery & stop(), sync toLocation throw, locked substate, mount/same-slice/cross-slice normalizations, default mode, shallowEqual arrays, and standalone/nullable states', async (t) => {
  const fake = makeFakeRouter()
  const { router, counts, readFakeSlice, setRoute, pauseNextNav, setNextDecision } = fake

  const { sys, subscriptions } = makeWatchedSystem(t)
  const initial = readFakeSlice(router.currentRoute.value)
  const handle = sys.start('threads', threadsSurface, { selectedId: initial.id, panel: initial.panel })
  const binding = vueBinding()
  let send
  let stopSync
  let onErrorHook
  let throwInToLocation
  const routeErrors = []
  let toEventCount = 0

  const Shell = defineComponent({
    setup() {
      const bound = binding.useState('threads')
      send = bound.send
      stopSync = useRouteSync(router, bound, {
        readRoute: readFakeSlice,
        // Read `revision` so `BUMP_REV` re-evaluates the state watcher with a structurally equal slice.
        readState: (v) => {
          void v.data.revision
          return { id: v.data.selectedId, panel: v.data.panel }
        },
        toEvent: ({ id, panel }) => {
          toEventCount++
          return { type: 'ROUTE_SYNCED', id, panel }
        },
        toLocation: (slice) => {
          if (throwInToLocation) {
            const err = throwInToLocation
            throwInToLocation = undefined
            throw err
          }
          return slice
        },
        mode: (_next, _prev, v) => (v.at === 'notFound' ? 'replace' : 'push'),
        onError: (error) => {
          routeErrors.push(error)
          onErrorHook?.(error)
        },
      })
      return () =>
        h(
          'div',
          `${bound.state.value.at}:${bound.state.value.data.selectedId ?? 'none'}:${bound.state.value.data.panel}`,
        )
    },
  })

  const host = node('root')
  const app = createApp(Shell)
  binding.provide(app, sys)
  app.mount(host)
  await flushMicrotasks(sys)

  // 1. Unrelated data update (`BUMP_REV`) during idle AND during in-flight navigation never triggers duplicate pushes.
  send({ type: 'BUMP_REV' })
  await flushMicrotasks(sys)
  strictEqual(counts.pushes, 0)
  strictEqual(counts.replaces, 0)

  const releaseIdleCheck = pauseNextNav()
  send({ type: 'OPEN', id: 't-one', panel: 'diff' })
  await nextTick()
  strictEqual(counts.pushes, 1)
  send({ type: 'BUMP_REV' })
  await nextTick()
  strictEqual(counts.pushes, 1)
  releaseIdleCheck()
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-one:diff')

  // 2. Same-tick races between committing `B` and newer `OPEN(C)` intent:
  //    Variant A1: `B` commits `route = B`, then `OPEN(C)` runs before Vue pre-flush -> `C` is NOT clobbered.
  const releaseA1 = pauseNextNav()
  send({ type: 'OPEN', id: 't-a1-b', panel: 'chat' })
  await nextTick()
  releaseA1()
  await Promise.resolve()
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-a1-b', panel: 'chat' })
  send({ type: 'OPEN', id: 't-a1-c', panel: 'diff' })
  await flushMicrotasks(sys)
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-a1-c', panel: 'diff' })
  strictEqual(shown(host), 'detail:t-a1-c:diff')

  //    Variant A2: `OPEN(C2)` enqueues state watcher, then stale `B2` route commit runs before Vue pre-flush ->
  //    no rollback flicker and cancelling back to `B2` while `C2` is paused still cancels `C2`.
  const releaseC2 = pauseNextNav()
  send({ type: 'OPEN', id: 't-a2-c', panel: 'chat' })
  setRoute({ id: 't-a2-b', panel: 'chat' })
  await nextTick()
  strictEqual(shown(host), 'detail:t-a2-c:chat')
  send({ type: 'OPEN', id: 't-a2-b', panel: 'chat' })
  await flushMicrotasks(sys)
  releaseC2()
  await flushMicrotasks(sys)
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-a2-b', panel: 'chat' })
  strictEqual(shown(host), 'detail:t-a2-b:chat')

  // 3. `onError` synchronous recovery send is NOT clobbered by rollback.
  const boom = new Error('chunk failed')
  setNextDecision({ kind: 'throw', error: boom })
  onErrorHook = () => {
    onErrorHook = undefined
    send({ type: 'OPEN', id: 't-fallback', panel: 'diff' })
  }
  send({ type: 'OPEN', id: 't-crash', panel: 'diff' })
  await flushMicrotasks(sys)
  deepStrictEqual(routeErrors, [boom])
  strictEqual(shown(host), 'detail:t-fallback:diff')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-fallback', panel: 'diff' })

  // 4. Synchronous throw inside `toLocation` triggers `onError`, rolls state back, and clears `pendingNav`.
  const locErr = new Error('bad location')
  throwInToLocation = locErr
  const syncedBeforeLocErr = toEventCount
  send({ type: 'OPEN', id: 't-loc-err', panel: 'chat' })
  await flushMicrotasks(sys)
  deepStrictEqual(routeErrors, [boom, locErr])
  strictEqual(shown(host), 'detail:t-fallback:diff')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-fallback', panel: 'diff' })
  strictEqual(toEventCount, syncedBeforeLocErr + 1)

  // 5. Ignored `ROUTE_SYNCED` in `locked` substate NEVER poisons `lastStateSlice`;
  //    and moving state to a slice that ALREADY matches the committed route while idle (`pendingNav === undefined`)
  //    skips both `push` and `replace`.
  send({ type: 'LOCK' })
  await nextTick()
  await router.push({ id: 't-ignored', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'locked:t-fallback:diff')
  const pushesBeforeMatch = counts.pushes
  const replacesBeforeMatch = counts.replaces
  send({ type: 'UNLOCK' })
  await nextTick()
  send({ type: 'OPEN', id: 't-ignored', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-ignored:chat')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-ignored', panel: 'chat' })
  strictEqual(counts.pushes, pushesBeforeMatch)
  strictEqual(counts.replaces, replacesBeforeMatch)

  // 5b. Same-tick convergence (external `setRoute(X)` and `OPEN(X)` before Vue pre-flush):
  //     regardless of watcher flush order, `stopRoute` sees `same(next, current)` and `stopState` sees `sameAsRoute`,
  //     emitting 0 ROUTE_SYNCED and 0 navigations.
  const syncedBeforeSameTick = toEventCount
  setRoute({ id: 't-converged', panel: 'diff' })
  send({ type: 'OPEN', id: 't-converged', panel: 'diff' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-converged:diff')
  strictEqual(toEventCount, syncedBeforeSameTick)

  // 5c. External nav superseding a hung slow state nav clears `pendingNav`, so subsequent matching moves never
  //     emit a spurious `router.replace` while the superseded promise is still unsettled.
  const releaseHung = pauseNextNav()
  send({ type: 'OPEN', id: 't-hung', panel: 'chat' })
  await nextTick()
  setRoute({ id: 't-ext-override', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-ext-override:chat')
  send({ type: 'LOCK' })
  await nextTick()
  setRoute({ id: 't-ext-next', panel: 'chat' })
  await flushMicrotasks(sys)
  const replacesBeforeSuperseded = counts.replaces
  send({ type: 'UNLOCK' })
  await nextTick()
  send({ type: 'OPEN', id: 't-ext-next', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(counts.replaces, replacesBeforeSuperseded)
  releaseHung()
  await flushMicrotasks(sys)

  // 6. Post-mount `list -> notFound` normalization (same slice, different `at`) replaces URL cleanly,
  //    and a hostile guard aborting that replace terminates in 1 step with no loop.
  setRoute({ id: null, panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'list:none:chat')
  const replacesBefore404 = counts.replaces
  setRoute({ id: 'missing', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'notFound:none:chat')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
  strictEqual(counts.replaces, replacesBefore404 + 1)

  // Reset to list and abort the normalization replace to prove zero infinite loop.
  setRoute({ id: 't-ok', panel: 'chat' })
  await flushMicrotasks(sys)
  setRoute({ id: null, panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'list:none:chat')
  const replacesBeforeHostile = counts.replaces
  setNextDecision({ kind: 'abort' })
  setRoute({ id: 'missing', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'notFound:none:chat')
  strictEqual(counts.replaces, replacesBeforeHostile + 1)

  // 7. `onError` calling `stop()` suppresses post-error rollback (`applyRoute` must NOT fire).
  setRoute({ id: 't-stable', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host), 'detail:t-stable:chat')
  const syncedBeforeStopErr = toEventCount
  setNextDecision({ kind: 'throw', error: new Error('stop inside onError') })
  onErrorHook = () => {
    onErrorHook = undefined
    stopSync()
  }
  send({ type: 'OPEN', id: 't-stop-on-err', panel: 'diff' })
  await flushMicrotasks(sys)
  strictEqual(toEventCount, syncedBeforeStopErr)
  strictEqual(shown(host), 'detail:t-stop-on-err:diff')

  app.unmount()
  await sys.stop(handle)

  // 8. Mount-time self-healing + mount-time normalization (`detail('t-42')` + `route = 'missing'` -> `notFound`
  //    + URL replaced without poisoning `lastStateSlice`), plus unmount during in-flight rejection.
  setRoute({ id: 'missing', panel: 'chat' })
  const handle2 = sys.start('threads', threadsSurface, { selectedId: 't-42', panel: 'chat' })
  const host2 = node('root-2')
  const app2 = createApp(Shell)
  binding.provide(app2, sys)
  app2.mount(host2)
  await flushMicrotasks(sys)
  strictEqual(shown(host2), 'notFound:none:chat')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
  send({ type: 'OPEN', id: 't-42', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host2), 'detail:t-42:chat')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: 't-42', panel: 'chat' })

  const errorsBeforeUnmount = routeErrors.length
  const releaseLate = pauseNextNav()
  setNextDecision({ kind: 'throw', error: new Error('late rejection after unmount') })
  send({ type: 'OPEN', id: 't-late', panel: 'chat' })
  await nextTick()
  app2.unmount()
  releaseLate()
  await flushMicrotasks(sys)
  strictEqual(routeErrors.length, errorsBeforeUnmount)
  await sys.stop(handle2)

  // 9. Omitted `mode` option defaults to `'push'` on normal state moves and `'replace'` on ALL route-driven
  //    normalizations — both same-slice (`list -> notFound`) AND cross-slice (`detail -> notFound`), as well as a
  //    state-driven push redirected by a guard to `'missing'`.
  setRoute({ id: null, panel: 'chat' })
  const handle3 = sys.start('threads', threadsSurface, { selectedId: null, panel: 'chat' })
  const DefaultModeShell = defineComponent({
    setup() {
      const bound = binding.useState('threads')
      send = bound.send
      useRouteSync(router, bound, {
        readRoute: readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (slice) => slice,
      })
      return () => h('div', `${bound.state.value.at}:${bound.state.value.data.selectedId ?? 'none'}`)
    },
  })
  const host3 = node('root-3')
  const app3 = createApp(DefaultModeShell)
  binding.provide(app3, sys)
  app3.mount(host3)
  await flushMicrotasks(sys)

  const pushesBeforeDefault = counts.pushes
  const replacesBeforeDefault = counts.replaces
  setRoute({ id: 'missing', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host3), 'notFound:none')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
  strictEqual(counts.pushes, pushesBeforeDefault)
  strictEqual(counts.replaces, replacesBeforeDefault + 1)

  send({ type: 'OPEN', id: 't-default-push', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host3), 'detail:t-default-push')
  strictEqual(counts.pushes, pushesBeforeDefault + 1)
  strictEqual(counts.replaces, replacesBeforeDefault + 1)

  // Cross-slice route normalization (`detail('t-default-push')` -> `/missing` -> `notFound(null)`) also defaults to `'replace'`!
  const pushesBeforeCross = counts.pushes
  const replacesBeforeCross = counts.replaces
  setRoute({ id: 'missing', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host3), 'notFound:none')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
  strictEqual(counts.pushes, pushesBeforeCross)
  strictEqual(counts.replaces, replacesBeforeCross + 1)

  // Normal push redirected by guard to `'missing'` normalizes to `notFound(null)` and replaces `/missing` with `/threads`!
  send({ type: 'OPEN', id: 't-before-redir-missing', panel: 'chat' })
  await flushMicrotasks(sys)
  const replacesBeforeRedirMissing = counts.replaces
  setNextDecision({ kind: 'redirect', to: { id: 'missing', panel: 'chat' } })
  send({ type: 'OPEN', id: 't-will-redir-missing', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host3), 'notFound:none')
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
  strictEqual(counts.replaces, replacesBeforeRedirMissing + 1)

  // Omitted `onError` still rolls state back cleanly when a navigation throws.
  send({ type: 'OPEN', id: 't-default-push', panel: 'chat' })
  await flushMicrotasks(sys)
  setNextDecision({ kind: 'throw', error: new Error('throw with no onError handler') })
  send({ type: 'OPEN', id: 't-no-onerror', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host3), 'detail:t-default-push')
  app3.unmount()
  await sys.stop(handle3)

  // 9b. Explicit `mode: () => 'push'` on route normalization respects `'push'`.
  setRoute({ id: null, panel: 'chat' })
  const handle3b = sys.start('threads', threadsSurface, { selectedId: null, panel: 'chat' })
  const PushNormShell = defineComponent({
    setup() {
      const bound = binding.useState('threads')
      useRouteSync(router, bound, {
        readRoute: readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (slice) => slice,
        mode: () => 'push',
      })
      return () => h('div', `${bound.state.value.at}:${bound.state.value.data.selectedId ?? 'none'}`)
    },
  })
  const host3b = node('root-3b')
  const app3b = createApp(PushNormShell)
  binding.provide(app3b, sys)
  app3b.mount(host3b)
  await flushMicrotasks(sys)
  const pushesBeforePushNorm = counts.pushes
  const replacesBeforePushNorm = counts.replaces
  setRoute({ id: 'missing', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(shown(host3b), 'notFound:none')
  strictEqual(counts.pushes, pushesBeforePushNorm + 1)
  strictEqual(counts.replaces, replacesBeforePushNorm)
  app3b.unmount()
  await sys.stop(handle3b)

  // 10. Standalone (out-of-scope) `useRouteSync` handles flat objects, arrays (via default `shallowEqual`), `null`,
  //     `undefined`, and primitives cleanly, emits zero Vue `onScopeDispose` warnings, and returns a `stop()` handle.
  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => {
    warnings.push(args)
  }
  const nullableState = ref(null)
  const standaloneEvents = []
  const pushesBeforeStandalone = counts.pushes
  setRoute({ id: 't-start', panel: 'chat' })
  let stopNullable
  try {
    stopNullable = useRouteSync(
      router,
      {
        state: nullableState,
        send: (id) => {
          standaloneEvents.push(id)
          nullableState.value = id
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v ?? null,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
  } finally {
    console.warn = origWarn
  }
  strictEqual(warnings.length, 0)
  deepStrictEqual(standaloneEvents, ['t-start'])
  strictEqual(nullableState.value, 't-start')

  nullableState.value = undefined
  await flushMicrotasks(sys)
  strictEqual(counts.pushes, pushesBeforeStandalone + 1)
  deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })

  setRoute({ id: 't-undef', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(nullableState.value, 't-undef')

  stopNullable()
  const pushesAfterStop = counts.pushes
  nullableState.value = 't-after-stop-state'
  setRoute({ id: 't-after-stop-route', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(counts.pushes, pushesAfterStop)
  strictEqual(standaloneEvents.length, 2)

  // Built-in `shallowEqual` handles flat objects with 1-level array fields (e.g. multi-value query params) cleanly.
  const tagRoute = shallowRef({ tags: ['a', 'b'] })
  let tagPushes = 0
  const tagRouter = {
    currentRoute: tagRoute,
    push: async (tags) => {
      tagPushes++
      tagRoute.value = { tags: [...tags] }
    },
    replace: async (tags) => {
      tagRoute.value = { tags: [...tags] }
    },
  }
  const tagState = ref({ tags: ['a', 'b'], rev: 0 })
  const stopTags = useRouteSync(
    tagRouter,
    {
      state: tagState,
      send: (tags) => {
        tagState.value = { tags, rev: tagState.value.rev + 1 }
      },
    },
    {
      readRoute: (r) => ({ tags: r.tags }),
      readState: (v) => {
        void v.rev
        return { tags: v.tags }
      },
      toEvent: ({ tags }) => [...tags],
      toLocation: ({ tags }) => tags,
    },
  )
  // Structurally equal new array reference emits 0 pushes.
  tagState.value = { tags: ['a', 'b'], rev: 1 }
  await flushMicrotasks(sys)
  strictEqual(tagPushes, 0)
  // Different array element emits 1 push.
  tagState.value = { tags: ['a', 'c'], rev: 2 }
  await flushMicrotasks(sys)
  strictEqual(tagPushes, 1)
  deepStrictEqual(tagRoute.value.tags, ['a', 'c'])
  stopTags()

  // 11. Same-`at` data-updating normalization (`notFound -> notFound` with a new `missingId`) and flat-state
  //     (no `at` field) normalization both replace the invalid URL back to the normalized slice.
  {
    const missingAware = state()({
      data: { selectedId: null, missingId: null },
      initial: 'list',
      states: {
        list: {
          on: {
            ROUTE_SYNCED: ({ id }) =>
              id?.startsWith('missing')
                ? { at: 'notFound', data: { selectedId: null, missingId: id } }
                : { at: id ? 'detail' : 'list', data: { selectedId: id, missingId: null } },
          },
        },
        detail: {},
        notFound: {
          on: {
            ROUTE_SYNCED: ({ id }) =>
              id?.startsWith('missing')
                ? { at: 'notFound', data: { selectedId: null, missingId: id } }
                : { at: id ? 'detail' : 'list', data: { selectedId: id, missingId: null } },
          },
        },
      },
    })
    setRoute({ id: null, panel: 'chat' })
    const mh = sys.start('missingAware', missingAware)
    const mb = vueBinding()
    const mHost = node('root-missing')
    const mApp = createApp(
      defineComponent({
        setup() {
          const bound = mb.useState('missingAware')
          useRouteSync(router, bound, {
            readRoute: (r) => readSingle(r.params.id),
            readState: (v) => v.data.selectedId,
            toEvent: (id) => ({ type: 'ROUTE_SYNCED', id }),
            toLocation: (id) => ({ id, panel: 'chat' }),
          })
          return () => h('div', `${bound.state.value.at}:${bound.state.value.data.missingId ?? 'none'}`)
        },
      }),
    )
    mb.provide(mApp, sys)
    mApp.mount(mHost)
    await flushMicrotasks(sys)

    setRoute({ id: 'missing-1', panel: 'chat' })
    await flushMicrotasks(sys)
    strictEqual(shown(mHost), 'notFound:missing-1')
    deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })

    const replacesBeforeSecond = counts.replaces
    setRoute({ id: 'missing-2', panel: 'chat' })
    await flushMicrotasks(sys)
    strictEqual(shown(mHost), 'notFound:missing-2')
    deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
    strictEqual(counts.replaces, replacesBeforeSecond + 1)

    mApp.unmount()
    await sys.stop(mh)

    setRoute({ id: null, panel: 'chat' })
    const flatNorm = ref({ id: null, error: null })
    const replacesBeforeFlatNorm = counts.replaces
    const stopFlatNorm = useRouteSync(
      router,
      {
        state: flatNorm,
        send: (id) => {
          flatNorm.value = id === 'missing' ? { id: null, error: 'not found' } : { id, error: null }
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    setRoute({ id: 'missing', panel: 'chat' })
    await flushMicrotasks(sys)
    deepStrictEqual(flatNorm.value, { id: null, error: 'not found' })
    deepStrictEqual(readFakeSlice(router.currentRoute.value), { id: null, panel: 'chat' })
    strictEqual(counts.replaces, replacesBeforeFlatNorm + 1)
    stopFlatNorm()
  }

  // 12. Synchronous throw during mount-time `applyRoute` cleans up both watchers so standalone callers never leak.
  {
    setRoute({ id: 't-mount-throw', panel: 'chat' })
    const mountState = ref(null)
    let toEventCalls = 0
    let toLocationCalls = 0
    let caught
    try {
      useRouteSync(
        router,
        {
          state: mountState,
          send: () => {},
        },
        {
          readRoute: (r) => readSingle(r.params.id),
          readState: (v) => v,
          toEvent: () => {
            toEventCalls++
            throw new Error('mount toEvent boom')
          },
          toLocation: (id) => {
            toLocationCalls++
            return { id, panel: 'chat' }
          },
        },
      )
    } catch (error) {
      caught = error
    }
    ok(caught instanceof Error && caught.message === 'mount toEvent boom')
    strictEqual(toEventCalls, 1)
    mountState.value = 't-after-mount-throw'
    setRoute({ id: 't-after-mount-throw-route', panel: 'chat' })
    await flushMicrotasks(sys)
    strictEqual(toEventCalls, 1)
    strictEqual(toLocationCalls, 0)
  }

  strictEqual(subscriptions(), 0)
})

// holds: package.vue-router-sync
test('interleaving fuzz: 500 seeded random sequences converge with bounded navs and zero post-stop side effects', async (t) => {
  const mulberry32 = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const ids = [null, 'a', 'b', 'c', 'missing']
  const panels = ['chat', 'diff']

  const { sys } = makeWatchedSystem(t)
  const binding = vueBinding()

  for (let seed = 1; seed <= 500; seed++) {
    const rng = mulberry32(seed)
    const pick = (xs) => xs[Math.floor(rng() * xs.length)]
    const initSlice = { id: pick([null, 'a', 'b']), panel: pick(panels) }
    const fake = makeFakeRouter(initSlice)
    const { router, counts, readFakeSlice, setRoute, pauseNextNav, setNextDecision } = fake

    const name = `fuzz-${seed}`
    const hdl = sys.start(name, threadsSurface, { selectedId: initSlice.id, panel: initSlice.panel })
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState(name)))

    let stopped = false
    let postStopErrors = 0
    let postStopEvents = 0
    const pendingReleases = []
    const stop = scope.run(() =>
      useRouteSync(router, bound, {
        readRoute: readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => {
          if (stopped) postStopEvents++
          return { type: 'ROUTE_SYNCED', id, panel }
        },
        toLocation: (slice) => slice,
        onError: () => {
          if (stopped) postStopErrors++
        },
      }),
    )

    const steps = 4 + Math.floor(rng() * 8)
    let locked = false
    let hadLocked = false
    for (let s = 0; s < steps; s++) {
      const op = pick(['open', 'open', 'extRoute', 'back', 'bump', 'notFound', 'lock', 'pause', 'release', 'guard'])
      if (op === 'open') {
        bound.send({ type: 'OPEN', id: pick(['a', 'b', 'c']), panel: pick(panels) })
      } else if (op === 'extRoute') {
        setRoute({ id: pick(ids), panel: pick(panels) })
      } else if (op === 'back') {
        router.back()
      } else if (op === 'bump') {
        bound.send({ type: 'BUMP_REV' })
      } else if (op === 'notFound') {
        bound.send({ type: 'NOT_FOUND' })
      } else if (op === 'lock') {
        bound.send({ type: locked ? 'UNLOCK' : 'LOCK' })
        locked = !locked
        if (locked) hadLocked = true
      } else if (op === 'pause') {
        pendingReleases.push(pauseNextNav())
      } else if (op === 'release' && pendingReleases.length > 0) {
        const idx = Math.floor(rng() * pendingReleases.length)
        pendingReleases.splice(idx, 1)[0]()
      } else if (op === 'guard') {
        const g = pick(['abort', 'redirect', 'redirectMissing', 'throw'])
        if (g === 'abort') {
          setNextDecision({ kind: 'abort' })
        } else if (g === 'throw') {
          setNextDecision({ kind: 'throw', error: new Error('fuzz guard') })
        } else if (g === 'redirect') {
          setNextDecision({ kind: 'redirect', to: { id: pick(['a', 'b']), panel: pick(panels) } })
        } else {
          setNextDecision({ kind: 'redirect', to: { id: 'missing', panel: 'chat' } })
        }
      }
      if (rng() < 0.5) await nextTick()
    }

    // Drain every paused guard and settle cleanly.
    while (pendingReleases.length > 0) pendingReleases.shift()()
    await nextTick()
    await Promise.resolve()
    await nextTick()
    await Promise.resolve()
    await nextTick()
    await sys.settled()

    // Bounded navigation count (no infinite echo or normalization loop).
    ok(
      counts.pushes + counts.replaces <= steps * 4 + 4,
      `seed ${seed}: nav count runaway (${counts.pushes}+${counts.replaces})`,
    )

    // Quiescent convergence: whenever never locked and no hostile guard aborted a `/missing` normalization,
    // state and route agree once every navigation has settled — even after aborts, redirects, and throws.
    const rSlice = readFakeSlice(router.currentRoute.value)
    if (!hadLocked && rSlice.id !== 'missing') {
      const sSlice = { id: bound.state.value.data.selectedId, panel: bound.state.value.data.panel }
      deepStrictEqual(sSlice, rSlice, `seed ${seed}: state and route failed to converge`)
    }

    // Teardown: zero side effects after `stop()`.
    stopped = true
    stop()
    scope.stop()
    const navsAtStop = counts.pushes + counts.replaces
    bound.send({ type: 'OPEN', id: 'after-stop', panel: 'diff' })
    setRoute({ id: 'after-stop-route', panel: 'chat' })
    await nextTick()
    await Promise.resolve()
    strictEqual(counts.pushes + counts.replaces, navsAtStop, `seed ${seed}: nav fired after stop`)
    strictEqual(postStopErrors, 0, `seed ${seed}: onError fired after stop`)
    strictEqual(postStopEvents, 0, `seed ${seed}: toEvent fired after stop`)

    await sys.stop(hdl)
  }
})

// holds: package.vue-router-sync
test('per-field binding identity: bound.state.value stays identical across updates while toRaw changes, and field tracking stays intact', async (t) => {
  const { sys } = makeWatchedSystem(t)
  const hdl = sys.start('threads', threadsSurface, { selectedId: null, panel: 'chat' })
  const binding = vueBinding()
  const app = createApp({ render: () => null })
  binding.provide(app, sys)
  const scope = effectScope()
  const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))

  // 1. Directly observe what `bound.state.value !== beforeValue` sees once fields are tracked apart:
  //    `list -> notFound` changes `at` while keeping the projected slice `{ id: null, panel: 'chat' }`.
  //    `bound.state.value` is the same stable per-field proxy (`===`), while `toRaw(bound.state.value)` changes.
  const beforeValue = bound.state.value
  const beforeRaw = toRaw(bound.state.value)
  await bound.send({ type: 'ROUTE_SYNCED', id: 'missing', panel: 'chat' })
  strictEqual(bound.state.value.at, 'notFound')
  strictEqual(bound.state.value, beforeValue, 'per-field binding keeps bound.state.value proxy reference identical')
  notStrictEqual(toRaw(bound.state.value), beforeRaw, 'toRaw(bound.state.value) advances to the new frozen snapshot')

  // Ignored event in `locked` keeps BOTH `bound.state.value` and `toRaw(bound.state.value)` identical.
  await bound.send({ type: 'LOCK' })
  const lockedRaw = toRaw(bound.state.value)
  await bound.send({ type: 'ROUTE_SYNCED', id: 't-ignored', panel: 'diff' })
  strictEqual(toRaw(bound.state.value), lockedRaw, 'ignored event must not change toRaw snapshot')
  await bound.send({ type: 'UNLOCK' })

  // 2. Field-level isolation stays intact: `readState` reading only `{ selectedId, panel }` does NOT re-run on
  //    unrelated `BUMP_REV`, and a computed reading only `revision` does NOT re-run on route sync.
  const fake = makeFakeRouter({ id: null, panel: 'chat' })
  let readStateRuns = 0
  let revisionRuns = 0
  const rev = scope.run(() =>
    computed(() => {
      revisionRuns++
      return bound.state.value.data.revision
    }),
  )
  strictEqual(rev.value, 0)
  strictEqual(revisionRuns, 1)

  const stop = scope.run(() =>
    useRouteSync(fake.router, bound, {
      readRoute: fake.readFakeSlice,
      readState: (v) => {
        readStateRuns++
        return { id: v.data.selectedId, panel: v.data.panel }
      },
      toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
      toLocation: (slice) => slice,
    }),
  )
  await flushMicrotasks(sys)
  const readRunsAfterMount = readStateRuns

  await bound.send({ type: 'BUMP_REV' })
  await flushMicrotasks(sys)
  strictEqual(rev.value, 1)
  strictEqual(revisionRuns, 2)
  strictEqual(readStateRuns, readRunsAfterMount, 'unrelated BUMP_REV must not re-run useRouteSync readState')

  fake.setRoute({ id: 't-1', panel: 'diff' })
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-1')
  strictEqual(bound.state.value.data.panel, 'diff')
  strictEqual(rev.value, 1)
  strictEqual(revisionRuns, 2, 'route sync on selectedId/panel must not invalidate revision-only computed')

  stop()
  scope.stop()
  await sys.stop(hdl)
})

const makeControllableStore = ({ watermark = false, syncsLater = watermark } = {}) => {
  let commit = 0
  let durable = 0
  let told
  let nextFail
  const store = {
    watermark,
    step: (run) => {
      const fail = nextFail
      nextFail = undefined
      if (fail !== undefined) return fail
      run((fn) => fn())
      commit += 1
      if (!watermark || !syncsLater) durable = commit
      return { kind: 'committed', commit }
    },
    committed: () => commit,
    durable: () => durable,
    watch: (callbacks) => {
      told = callbacks
      return () => {
        told = undefined
      }
    },
  }
  const flushSync = (upTo = commit) => {
    durable = Math.max(durable, upTo)
    told?.durable(durable)
  }
  return {
    store,
    flushSync,
    failNext: (outcome) => {
      nextFail = outcome
    },
    counts: () => ({ commit, durable }),
  }
}

// holds: package.vue-router-sync
test('commit failure (Row 1 CommitFailed) puts the route back to what the state says, with and without onError, and terminates under hostile guards', async (t) => {
  // 1. Real system({ store }) returning `{ kind: 'aborted' }` rejects Bound.send with CommitFailed;
  //    useRouteSync reports it to onError and puts the route back via replace with zero unhandled rejections.
  {
    const ctrl = makeControllableStore({ watermark: false })
    const defects = []
    const sys = system({
      store: ctrl.store,
      clock: manualClock(),
      onDefect: (d) => defects.push(d),
    })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })

    const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))

    const errors = []
    const stop = scope.run(() =>
      useRouteSync(fake.router, bound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (slice) => slice,
        onError: (err) => errors.push(err),
      }),
    )
    await flushMicrotasks(sys)

    ctrl.failNext({ kind: 'aborted', why: new Error('disk full') })
    const pushesBefore = fake.counts.pushes
    const replacesBefore = fake.counts.replaces
    fake.setRoute({ id: 't-2', panel: 'diff' })
    await flushMicrotasks(sys)

    strictEqual(errors.length, 1)
    ok(errors[0] instanceof CommitFailed, 'onError receives Row 1 CommitFailed')
    strictEqual(errors[0].kind, 'aborted')
    strictEqual(bound.state.value.data.selectedId, 't-1')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-1', panel: 'chat' })
    strictEqual(fake.counts.pushes, pushesBefore)
    strictEqual(fake.counts.replaces, replacesBefore + 1)
    ok(defects.some((d) => d.message.includes('aborted')))

    stop()
    scope.stop()
  }

  // 2. Real system({ store }) returning `{ kind: 'unknown' }` with onError OMITTED still puts the route back cleanly.
  {
    const ctrl = makeControllableStore({ watermark: false })
    const sys = system({
      store: ctrl.store,
      clock: manualClock(),
      onDefect: () => {},
    })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: 't-10', panel: 'diff' })

    const fake = makeFakeRouter({ id: 't-10', panel: 'diff' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))

    const stop = scope.run(() =>
      useRouteSync(fake.router, bound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (slice) => slice,
      }),
    )
    await flushMicrotasks(sys)

    ctrl.failNext({ kind: 'unknown', why: new Error('io dropped') })
    fake.setRoute({ id: 't-11', panel: 'chat' })
    await flushMicrotasks(sys)

    strictEqual(bound.state.value.data.selectedId, 't-10')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-10', panel: 'diff' })
    strictEqual(fake.counts.replaces, 1)

    stop()
    scope.stop()
  }

  // 3. Recoverable async bound: hostile guard aborting revert stops in 1 step (no retry loop),
  //    onError calling stop() suppresses revert, onError recovery send drives router, and sync throw reverts.
  {
    const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const stateRef = ref({ id: 't-1', panel: 'chat' })
    let failMode = 'none'
    let sendCount = 0
    let onErrorHook
    const errors = []
    let stopSync
    stopSync = useRouteSync(
      fake.router,
      {
        state: stateRef,
        send: (ev) => {
          sendCount++
          if (failMode === 'reject') {
            failMode = 'none'
            return Promise.reject(new Error('transient reject'))
          }
          if (failMode === 'throw') {
            failMode = 'none'
            throw new Error('sync send throw')
          }
          stateRef.value = { id: ev.id, panel: ev.panel }
          return Promise.resolve()
        },
      },
      {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.id, panel: v.panel }),
        toEvent: (s) => s,
        toLocation: (s) => s,
        onError: (err) => {
          errors.push(err)
          onErrorHook?.()
        },
      },
    )

    // 3a. Hostile guard aborts the commit-failure revert -> 1 replace attempt, 0 second send, no infinite loop.
    failMode = 'reject'
    fake.setNextDecision({ kind: 'abort' })
    const sendsBeforeHostile = sendCount
    const replacesBeforeHostile = fake.counts.replaces
    fake.setRoute({ id: 't-bad', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(sendCount, sendsBeforeHostile + 1, 'hostile abort on revert must not re-send to failed store')
    strictEqual(fake.counts.replaces, replacesBeforeHostile + 1)
    strictEqual(errors.length, 1)

    // 3b. Synchronous throw from bound.send notifies onError and puts route back.
    fake.setRoute({ id: 't-1', panel: 'chat' })
    await nextTick()
    failMode = 'throw'
    const replacesBeforeSyncThrow = fake.counts.replaces
    fake.setRoute({ id: 't-sync-throw', panel: 'diff' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-1', panel: 'chat' })
    strictEqual(fake.counts.replaces, replacesBeforeSyncThrow + 1)
    strictEqual(errors.length, 2)

    // 3c. onError synchronously moving state ahead lets stopState drive the router (`push`) instead of reverting (`replace`).
    const pushesBeforeRecover = fake.counts.pushes
    const replacesBeforeRecover = fake.counts.replaces
    failMode = 'reject'
    onErrorHook = () => {
      onErrorHook = undefined
      stateRef.value = { id: 't-recovered', panel: 'diff' }
    }
    fake.setRoute({ id: 't-fail-recover', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-recovered', panel: 'diff' })
    strictEqual(fake.counts.pushes, pushesBeforeRecover + 1, 'onError recovery move uses stopState push')
    strictEqual(fake.counts.replaces, replacesBeforeRecover, 'onError recovery move skips revert replace')

    // 3d. onError calling stop() suppresses reverting the route.
    const replacesBeforeStop = fake.counts.replaces
    failMode = 'reject'
    onErrorHook = () => {
      onErrorHook = undefined
      stopSync()
    }
    fake.setRoute({ id: 't-stop-revert', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake.counts.replaces, replacesBeforeStop)
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-stop-revert', panel: 'chat' })
  }

  // 4. onError recovery through Row 9's per-field vueBinding (where bound.state.value stays identical while toRaw changes).
  {
    const { sys } = makeWatchedSystem(t)
    const hdl = sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
    const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const realBound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    let failOnce = true
    const wrappedBound = {
      state: realBound.state,
      send: (ev) => {
        if (failOnce) {
          failOnce = false
          return Promise.reject(new Error('one-shot reject'))
        }
        return realBound.send(ev)
      },
    }
    const stop = scope.run(() =>
      useRouteSync(fake.router, wrappedBound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
        onError: () => {
          void realBound.send({ type: 'OPEN', id: 't-vue-recovered', panel: 'diff' })
        },
      }),
    )
    await flushMicrotasks(sys)
    const pushesBefore = fake.counts.pushes
    const replacesBefore = fake.counts.replaces
    fake.setRoute({ id: 't-fail-vue', panel: 'chat' })
    await flushMicrotasks(sys)
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-vue-recovered', panel: 'diff' })
    strictEqual(fake.counts.pushes, pushesBefore + 1, 'vueBinding onError recovery must use stopState push')
    strictEqual(fake.counts.replaces, replacesBefore, 'vueBinding onError recovery must not revert replace')
    stop()
    scope.stop()
    await sys.stop(hdl)
  }

  // 5. Earlier commit lands while a route-driven send is pending, then that send rejects (onError does not change state):
  //    handleSendFailure must reconcile the route to the newly landed state instead of assuming onError moved state.
  {
    const { sys } = makeWatchedSystem(t)
    const hdl = sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
    const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const realBound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    let rejectPending
    const wrappedBound = {
      state: realBound.state,
      send: () =>
        new Promise((_resolve, reject) => {
          rejectPending = reject
        }),
    }
    const stop = scope.run(() =>
      useRouteSync(fake.router, wrappedBound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
        onError: () => {},
      }),
    )
    await flushMicrotasks(sys)

    fake.setRoute({ id: 't-doomed', panel: 'chat' })
    await nextTick()
    // An earlier state commit lands while `pendingSend` is active (stopState skips it while pendingSend is set).
    await realBound.send({ type: 'OPEN', id: 't-landed', panel: 'diff' })
    await nextTick()
    // Now the pending route send rejects without onError changing state: route must reconcile to `t-landed`.
    rejectPending(new Error('commit failed after earlier state landed'))
    await flushMicrotasks(sys)
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-landed', panel: 'diff' })

    stop()
    scope.stop()
    await sys.stop(hdl)
  }
})

// holds: package.vue-router-sync
test('host that commits later (watermark store): waits on Bound.send promise for push, accept, normalize, superseding back/next, and teardown', async (t) => {
  const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
  const sys = system({
    store: ctrl.store,
    clock: manualClock(),
    onDefect: () => {},
  })
  t.after(() => sys.close())

  sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
  ctrl.flushSync()
  await sys.settled()

  const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
  const binding = vueBinding()
  const app = createApp({ render: () => null })
  binding.provide(app, sys)
  const scope = effectScope()
  const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))

  const errors = []
  let stop = scope.run(() =>
    useRouteSync(fake.router, bound, {
      readRoute: fake.readFakeSlice,
      readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
      toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
      toLocation: (slice) => slice,
      onError: (err) => errors.push(err),
    }),
  )
  await flushMicrotasks(sys)

  // 1. State-driven move on a delayed watermark host does NOT push until durable sync releases the step.
  const openPromise = bound.send({ type: 'OPEN', id: 't-2', panel: 'diff' })
  await nextTick()
  strictEqual(bound.state.value.data.selectedId, 't-1', 'state stays at durable watermark before sync')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-1', panel: 'chat' })
  strictEqual(fake.counts.pushes, 0)

  ctrl.flushSync()
  await openPromise
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-2')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-2', panel: 'diff' })
  strictEqual(fake.counts.pushes, 1)
  strictEqual(fake.counts.replaces, 0)

  // 2. Route-driven move on a delayed host waits on Bound.send's promise without prematurely reverting,
  //    and converges cleanly with 0 extra navs once durable sync runs.
  fake.setRoute({ id: 't-3', panel: 'chat' })
  await nextTick()
  await new Promise((r) => setTimeout(r, 0))
  strictEqual(bound.state.value.data.selectedId, 't-2', 'route send still held before sync')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-3', panel: 'chat' })
  strictEqual(fake.counts.pushes, 1)
  strictEqual(fake.counts.replaces, 0)

  ctrl.flushSync()
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-3')
  strictEqual(bound.state.value.data.panel, 'chat')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-3', panel: 'chat' })
  strictEqual(fake.counts.pushes, 1)
  strictEqual(fake.counts.replaces, 0)

  // 3. Route-driven normalization (`detail -> notFound`, then `list -> notFound`) on a delayed host waits for sync,
  //    then replaces the bad URL cleanly in 1 step.
  const replacesBeforeNorm1 = fake.counts.replaces
  fake.setRoute({ id: 'missing', panel: 'chat' })
  await nextTick()
  strictEqual(bound.state.value.at, 'detail', 'normalization held before sync')
  strictEqual(fake.counts.replaces, replacesBeforeNorm1)

  ctrl.flushSync()
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.at, 'notFound')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: null, panel: 'chat' })
  strictEqual(fake.counts.replaces, replacesBeforeNorm1 + 1)

  // Move to list (`selectedId: null`) then normalize same-slice `list -> notFound` on delayed host.
  const toList = bound.send({ type: 'ROUTE_SYNCED', id: null, panel: 'chat' })
  ctrl.flushSync()
  await toList
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.at, 'list')

  const replacesBeforeNorm2 = fake.counts.replaces
  fake.setRoute({ id: 'missing', panel: 'chat' })
  await nextTick()
  strictEqual(fake.counts.replaces, replacesBeforeNorm2)
  ctrl.flushSync()
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.at, 'notFound')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: null, panel: 'chat' })
  strictEqual(fake.counts.replaces, replacesBeforeNorm2 + 1)

  // 4. Superseding Back (`A -> B -> A`) BEFORE sync: route moves `t-3 -> t-4` then back to `t-3` while `t-4` is held.
  //    Both commits land in order on sync and state + route converge to `t-3` (not overwritten by stale `t-4`).
  const toT3 = bound.send({ type: 'OPEN', id: 't-3', panel: 'chat' })
  ctrl.flushSync()
  await toT3
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-3')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-3', panel: 'chat' })

  fake.setRoute({ id: 't-4', panel: 'diff' })
  await nextTick()
  fake.setRoute({ id: 't-3', panel: 'chat' })
  await nextTick()
  ctrl.flushSync()
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-3')
  strictEqual(bound.state.value.data.panel, 'chat')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-3', panel: 'chat' })

  // 5. Superseding `A -> missing (commit 1) -> C (commit 2)` with commit 1 synced BEFORE commit 2:
  //    commit 1's stale normalization MUST be ignored while commit 2 is still pending, then commit 2 lands cleanly.
  const replacesBeforeSupersede = fake.counts.replaces
  fake.setRoute({ id: 'missing', panel: 'chat' })
  await nextTick()
  const missingCommit = ctrl.counts().commit
  fake.setRoute({ id: 't-6', panel: 'diff' })
  await nextTick()
  ctrl.flushSync(missingCommit)
  await nextTick()
  await new Promise((r) => setTimeout(r, 0))
  await nextTick()
  strictEqual(fake.counts.replaces, replacesBeforeSupersede, 'superseded route send must not normalize route')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-6', panel: 'diff' })

  ctrl.flushSync()
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-6')
  strictEqual(bound.state.value.data.panel, 'diff')
  deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-6', panel: 'diff' })
  strictEqual(fake.counts.replaces, replacesBeforeSupersede)

  // 5b. A superseded slow send that rejects later MUST NOT call onError or revert the newer route.
  {
    let rejectFirst
    const supState = ref('a')
    const supErrors = []
    const supFake = makeFakeRouter({ id: 'a', panel: 'chat' })
    let call = 0
    const stopSup = useRouteSync(
      supFake.router,
      {
        state: supState,
        send: (id) => {
          call++
          if (call === 1) {
            return new Promise((_resolve, reject) => {
              rejectFirst = reject
            })
          }
          supState.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: (err) => supErrors.push(err),
      },
    )
    supFake.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    supFake.setRoute({ id: 'c', panel: 'chat' })
    await nextTick()
    rejectFirst(new Error('stale send failure'))
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(supErrors.length, 0, 'superseded send rejection must not reach onError')
    strictEqual(supFake.counts.replaces, 0, 'superseded send rejection must not revert route')
    strictEqual(supState.value, 'c')
    strictEqual(supFake.readFakeSlice(supFake.router.currentRoute.value).id, 'c')
    stopSup()
  }

  // 6. Calling `stop()` while a route-driven send is pending suppresses post-stop normalization and onError.
  const replacesBeforeDispose = fake.counts.replaces
  fake.setRoute({ id: 'missing', panel: 'chat' })
  await nextTick()
  stop()
  ctrl.flushSync()
  await flushMicrotasks(sys)
  strictEqual(fake.counts.replaces, replacesBeforeDispose, 'stop() must suppress post-stop normalization')
  strictEqual(errors.length, 0)

  // Re-attach and verify `stop()` also suppresses `onError` on a pending failing send.
  let rejectPending
  const asyncState = ref('a')
  const asyncErrors = []
  const asyncFake = makeFakeRouter({ id: 'a', panel: 'chat' })
  stop = useRouteSync(
    asyncFake.router,
    {
      state: asyncState,
      send: () =>
        new Promise((_resolve, reject) => {
          rejectPending = reject
        }),
    },
    {
      readRoute: (r) => readSingle(r.params.id),
      readState: (v) => v,
      toEvent: (id) => id,
      toLocation: (id) => ({ id, panel: 'chat' }),
      onError: (err) => asyncErrors.push(err),
    },
  )
  asyncFake.setRoute({ id: 'b', panel: 'chat' })
  await nextTick()
  stop()
  rejectPending(new Error('late send rejection after stop'))
  await new Promise((r) => setTimeout(r, 0))
  strictEqual(asyncErrors.length, 0)
  strictEqual(asyncFake.counts.replaces, 0)

  scope.stop()
})

// holds: package.vue-router-sync
test('all RouteSyncSpec callbacks are invoked unbound (this === undefined) and accepted routes skip extra readRoute', async (t) => {
  const { sys } = makeWatchedSystem(t)
  const hdl = sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
  const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
  const binding = vueBinding()
  const app = createApp({ render: () => null })
  binding.provide(app, sys)
  const scope = effectScope()
  const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))

  const badThis = []
  const calls = { readRoute: 0, readState: 0, equal: 0, toEvent: 0, toLocation: 0, mode: 0, onError: 0 }
  const stop = scope.run(() =>
    useRouteSync(fake.router, bound, {
      readRoute: function (r) {
        calls.readRoute++
        if (this !== undefined) badThis.push('readRoute')
        return fake.readFakeSlice(r)
      },
      readState: function (v) {
        calls.readState++
        if (this !== undefined) badThis.push('readState')
        return { id: v.data.selectedId, panel: v.data.panel }
      },
      equal: function (a, b) {
        calls.equal++
        if (this !== undefined) badThis.push('equal')
        return equalSlice(a, b)
      },
      toEvent: function ({ id, panel }) {
        calls.toEvent++
        if (this !== undefined) badThis.push('toEvent')
        return { type: 'ROUTE_SYNCED', id, panel }
      },
      toLocation: function (s) {
        calls.toLocation++
        if (this !== undefined) badThis.push('toLocation')
        return s
      },
      mode: function () {
        calls.mode++
        if (this !== undefined) badThis.push('mode')
        return 'push'
      },
      onError: function () {
        calls.onError++
        if (this !== undefined) badThis.push('onError')
      },
    }),
  )
  await flushMicrotasks(sys)

  // Normal accepted route change reads the route once (in the route watcher), not a second time in finishRouteSend.
  const readRouteBeforeAccept = calls.readRoute
  fake.setRoute({ id: 't-accepted', panel: 'chat' })
  await flushMicrotasks(sys)
  strictEqual(bound.state.value.data.selectedId, 't-accepted')
  strictEqual(calls.readRoute, readRouteBeforeAccept + 1, 'accepted route must not re-read route in finishRouteSend')

  fake.setNextDecision({ kind: 'throw', error: new Error('nav err') })
  await bound.send({ type: 'OPEN', id: 't-2', panel: 'diff' })
  await flushMicrotasks(sys)

  // Also exercise `handleSendFailure`'s `onError` path so mutating `onError(error)` -> `spec.onError(error)` is killed.
  const curFail = shallowRef('a')
  const stateFail = ref('a')
  let sendFailOnErrorCalls = 0
  const stopFail = useRouteSync(
    {
      currentRoute: curFail,
      push: async (to) => void (curFail.value = to),
      replace: async (to) => void (curFail.value = to),
    },
    {
      state: stateFail,
      send: () => Promise.reject(new Error('send err')),
    },
    {
      readRoute: (x) => x,
      readState: (x) => x,
      toEvent: (x) => x,
      toLocation: (x) => x,
      onError: function () {
        sendFailOnErrorCalls++
        if (this !== undefined) badThis.push('handleSendFailure.onError')
      },
    },
  )
  curFail.value = 'b'
  await nextTick()
  await new Promise((r) => setTimeout(r, 0))
  strictEqual(sendFailOnErrorCalls, 1, 'handleSendFailure onError must run on rejected send')
  stopFail()

  for (const key of ['readRoute', 'readState', 'equal', 'toEvent', 'toLocation', 'mode', 'onError']) {
    ok(calls[key] > 0, `expected ${key} to run`)
  }
  deepStrictEqual(badThis, [], `expected every callback invocation to receive this === undefined, got: ${badThis}`)

  stop()
  scope.stop()
  await sys.stop(hdl)
})

// holds: package.vue-router-sync
test('R1 regressions: same-tick route+state order, watermark partial-flush lock, per-field onError unrelated update, sync throw after stop, aborted-norm user move, shallowEqual edge cases, and mode on rollback', async (t) => {
  // 1a. Sync system() in mounted component setup(): same-tick setRoute + OPEN + LOCK never poisons lastStateSlice.
  {
    const { sys } = makeWatchedSystem(t)
    const hdl = sys.start('threads', threadsSurface, { selectedId: 'b', panel: 'diff' })
    const fake = makeFakeRouter({ id: 'b', panel: 'diff' })
    const binding = vueBinding()
    let send
    const App = defineComponent({
      setup() {
        const bound = binding.useState('threads')
        send = bound.send
        useRouteSync(fake.router, bound, {
          readRoute: fake.readFakeSlice,
          readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
          toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
          toLocation: (s) => s,
        })
        return () =>
          h('div', `${bound.state.value.at}:${bound.state.value.data.selectedId}:${bound.state.value.data.panel}`)
      },
    })
    const host = node('r1-1a')
    const app = createApp(App)
    binding.provide(app, sys)
    app.mount(host)
    await flushMicrotasks(sys)

    fake.setRoute({ id: 'a', panel: 'diff' })
    void send({ type: 'OPEN', id: 'a', panel: 'chat' })
    void send({ type: 'LOCK' })
    await flushMicrotasks(sys)
    strictEqual(shown(host), 'locked:a:chat')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 'a', panel: 'chat' })

    void send({ type: 'UNLOCK' })
    void send({ type: 'OPEN', id: 'b', panel: 'diff' })
    await flushMicrotasks(sys)
    strictEqual(shown(host), 'detail:b:diff')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 'b', panel: 'diff' })

    // 1c. Same-tick route mutation BEFORE later state move: state move wins without being clobbered back to the route.
    fake.setRoute({ id: 'x', panel: 'chat' })
    void send({ type: 'OPEN', id: 'y', panel: 'diff' })
    await flushMicrotasks(sys)
    strictEqual(shown(host), 'detail:y:diff')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 'y', panel: 'diff' })

    app.unmount()
    await sys.stop(hdl)
  }

  // 1b. Watermark partial-flush LOCK during pendingSend + superseding route ignored by LOCK never poisons lastStateSlice.
  {
    const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
    ctrl.flushSync()
    await sys.settled()

    const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    const stop = scope.run(() =>
      useRouteSync(fake.router, bound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
      }),
    )
    await flushMicrotasks(sys)

    void bound.send({ type: 'OPEN', id: 't-3', panel: 'diff' })
    void bound.send({ type: 'LOCK' })
    const lockCommit = ctrl.counts().commit
    fake.setRoute({ id: 't-2', panel: 'chat' })
    await nextTick()
    // Partial sync publishes locked('t-3', 'diff') while token1 ('t-2') is still pending.
    ctrl.flushSync(lockCommit)
    await nextTick()
    // Superseding route 't-4' captures beforeRaw = raw(locked('t-3', 'diff')) and is ignored by locked.
    fake.setRoute({ id: 't-4', panel: 'chat' })
    await nextTick()
    ctrl.flushSync()
    await flushMicrotasks(sys)
    strictEqual(bound.state.value.at, 'locked')
    strictEqual(bound.state.value.data.selectedId, 't-3')

    // Unlock and move back to 't-1': must NOT be swallowed by stale lastStateSlice!
    void bound.send({ type: 'UNLOCK' })
    void bound.send({ type: 'OPEN', id: 't-1', panel: 'chat' })
    ctrl.flushSync()
    await flushMicrotasks(sys)
    strictEqual(bound.state.value.data.selectedId, 't-1')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-1', panel: 'chat' })

    stop()
    scope.stop()
  }

  // 2. Per-field tracking: earlier commit lands during pendingSend, then pendingSend rejects and onError updates an
  //    unrelated field (`BUMP_REV`); handleSendFailure must still reconcile the route since stopState will not fire.
  {
    const { sys } = makeWatchedSystem(t)
    const hdl = sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
    const fake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const realBound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    let rejectPending
    const wrappedBound = {
      state: realBound.state,
      send: () =>
        new Promise((_resolve, reject) => {
          rejectPending = reject
        }),
    }
    const stop = scope.run(() =>
      useRouteSync(fake.router, wrappedBound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
        onError: () => {
          void realBound.send({ type: 'BUMP_REV' })
        },
      }),
    )
    await flushMicrotasks(sys)

    fake.setRoute({ id: 't-doomed', panel: 'chat' })
    await nextTick()
    await realBound.send({ type: 'OPEN', id: 't-landed', panel: 'diff' })
    await nextTick()
    rejectPending(new Error('rejected after earlier commit'))
    await flushMicrotasks(sys)
    strictEqual(realBound.state.value.data.revision, 1)
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-landed', panel: 'diff' })

    stop()
    scope.stop()
    await sys.stop(hdl)
  }

  // 3. Synchronous throw in bound.send after calling stop() (with and without onError) or after a superseding applyRoute
  //    never invokes onError and never navigates the router.
  {
    for (const withOnError of [true, false]) {
      const fake = makeFakeRouter({ id: 'a', panel: 'chat' })
      const stateRef = ref('a')
      let errors = 0
      let stopSync
      stopSync = useRouteSync(
        fake.router,
        {
          state: stateRef,
          send: () => {
            stopSync()
            throw new Error('sync throw after stop')
          },
        },
        {
          readRoute: (r) => readSingle(r.params.id),
          readState: (v) => v,
          toEvent: (id) => id,
          toLocation: (id) => ({ id, panel: 'chat' }),
          ...(withOnError
            ? {
                onError: () => {
                  errors++
                },
              }
            : {}),
        },
      )
      fake.setRoute({ id: 'b', panel: 'chat' })
      await nextTick()
      await new Promise((r) => setTimeout(r, 0))
      strictEqual(errors, 0, `withOnError=${withOnError}: onError must not run after stop()`)
      strictEqual(fake.counts.replaces, 0, `withOnError=${withOnError}: router must not navigate after stop()`)
      strictEqual(fake.counts.pushes, 0)
    }
  }

  // 4. Watermark host: user-initiated OPEN landing while an `allowNormalize = false` send is pending is not swallowed.
  {
    const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: null, panel: 'chat' })
    ctrl.flushSync()
    await sys.settled()

    const fake = makeFakeRouter({ id: null, panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    const stop = scope.run(() =>
      useRouteSync(fake.router, bound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
      }),
    )
    await flushMicrotasks(sys)

    // Hostile guard aborts normalization replace -> calls applyRoute('missing', false) held behind watermark.
    fake.setNextDecision({ kind: 'abort' })
    fake.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    ctrl.flushSync()
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(bound.state.value.at, 'notFound')

    // User now sends OPEN('t-77', 'diff') before that allowNormalize=false send syncs: must push (not replace).
    const pushesBeforeUserMove = fake.counts.pushes
    const replacesBeforeUserMove = fake.counts.replaces
    void bound.send({ type: 'OPEN', id: 't-77', panel: 'diff' })
    ctrl.flushSync()
    await flushMicrotasks(sys)
    strictEqual(bound.state.value.data.selectedId, 't-77')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-77', panel: 'diff' })
    strictEqual(fake.counts.pushes, pushesBeforeUserMove + 1, 'user OPEN during allowNormalize=false must push')
    strictEqual(fake.counts.replaces, replacesBeforeUserMove, 'user OPEN during allowNormalize=false must not replace')

    stop()
    scope.stop()
  }

  // 5. Mutant killers M17, M18, M23, M30:
  //    - M18: top-level array Slice with default shallowEqual.
  //    - M17 & M30: null-prototype vs Object.prototype and `{ a: undefined }` vs `{ b: undefined }`.
  //    - M23: explicit `mode: () => 'push'` respected on failed-commit rollback.
  {
    // M18: top-level array slice
    const arrRoute = shallowRef(['a', 'b'])
    let arrPushes = 0
    const arrRouter = {
      currentRoute: arrRoute,
      push: async (next) => {
        arrPushes++
        arrRoute.value = [...next]
      },
      replace: async (next) => {
        arrRoute.value = [...next]
      },
    }
    const arrState = ref(['a', 'b'])
    const stopArr = useRouteSync(
      arrRouter,
      {
        state: arrState,
        send: (next) => {
          arrState.value = [...next]
        },
      },
      {
        readRoute: (r) => r,
        readState: (v) => v,
        toEvent: (s) => s,
        toLocation: (s) => s,
      },
    )
    arrState.value = ['a', 'b']
    await nextTick()
    strictEqual(arrPushes, 0, 'equal top-level array slice must emit 0 pushes')
    arrState.value = ['a', 'c']
    await nextTick()
    strictEqual(arrPushes, 1, 'changed top-level array slice must emit 1 push')
    deepStrictEqual(arrRoute.value, ['a', 'c'])
    stopArr()

    // M17 & M30: null-proto vs Object.prototype and `{ a: undefined }` vs `{ b: undefined }`
    const objRoute = shallowRef(Object.assign(Object.create(null), { a: 1 }))
    let objPushes = 0
    const objRouter = {
      currentRoute: objRoute,
      push: async (next) => {
        objPushes++
        objRoute.value = next
      },
      replace: async (next) => {
        objRoute.value = next
      },
    }
    const objState = shallowRef(Object.assign(Object.create(null), { a: 1 }))
    const stopObj = useRouteSync(
      objRouter,
      {
        state: objState,
        send: (next) => {
          objState.value = next
        },
      },
      {
        readRoute: (r) => r,
        readState: (v) => v,
        toEvent: (s) => s,
        toLocation: (s) => s,
      },
    )
    // M17: same keys/values, different prototype (null-proto -> Object.prototype) must NOT compare equal.
    objState.value = { a: 1 }
    await nextTick()
    strictEqual(objPushes, 1, 'null-proto and Object.prototype slices must not compare equal')
    // M30: `{ a: undefined }` -> `{ b: undefined }` (same key count, undefined values, different own keys).
    objState.value = { a: undefined }
    await nextTick()
    strictEqual(objPushes, 2)
    objState.value = { b: undefined }
    await nextTick()
    strictEqual(objPushes, 3, '{ a: undefined } and { b: undefined } must not compare equal')
    stopObj()

    // M23: explicit `mode: () => 'push'` respected on failed-commit rollback.
    const pushFake = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const pushState = ref('t-1')
    const stopPushRollback = useRouteSync(
      pushFake.router,
      {
        state: pushState,
        send: () => Promise.reject(new Error('fail commit')),
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        mode: () => 'push',
      },
    )
    pushFake.setRoute({ id: 't-2', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(pushFake.counts.pushes, 1, 'mode: () => push must use push on failed-commit rollback')
    strictEqual(pushFake.counts.replaces, 0)
    deepStrictEqual(pushFake.readFakeSlice(pushFake.router.currentRoute.value), { id: 't-1', panel: 'chat' })
    stopPushRollback()
  }
})

// holds: package.vue-router-sync
test('watermark interleaving fuzz: 300 seeded random sequences with partial/full syncs converge with bounded navs and zero post-stop side effects', async () => {
  const mulberry32 = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const ids = [null, 'a', 'b', 'c', 'missing']
  const panels = ['chat', 'diff']

  for (let seed = 1; seed <= 300; seed++) {
    const rng = mulberry32(seed)
    const pick = (xs) => xs[Math.floor(rng() * xs.length)]
    const initSlice = { id: pick([null, 'a', 'b']), panel: pick(panels) }
    const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    const hdl = sys.start('threads', threadsSurface, { selectedId: initSlice.id, panel: initSlice.panel })
    ctrl.flushSync()
    await sys.settled()

    const fake = makeFakeRouter(initSlice)
    const { router, counts, readFakeSlice, setRoute, pauseNextNav, setNextDecision } = fake
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))

    let stopped = false
    let postStopErrors = 0
    let postStopEvents = 0
    const pendingReleases = []
    const stop = scope.run(() =>
      useRouteSync(router, bound, {
        readRoute: readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => {
          if (stopped) postStopEvents++
          return { type: 'ROUTE_SYNCED', id, panel }
        },
        toLocation: (slice) => slice,
        onError: () => {
          if (stopped) postStopErrors++
        },
      }),
    )

    const steps = 4 + Math.floor(rng() * 8)
    let locked = false
    let hadLocked = false
    for (let s = 0; s < steps; s++) {
      const op = pick([
        'open',
        'open',
        'extRoute',
        'back',
        'bump',
        'notFound',
        'lock',
        'syncPartial',
        'syncFull',
        'pause',
        'release',
        'guard',
      ])
      if (op === 'open') {
        void bound.send({ type: 'OPEN', id: pick(['a', 'b', 'c']), panel: pick(panels) })
      } else if (op === 'extRoute') {
        setRoute({ id: pick(ids), panel: pick(panels) })
      } else if (op === 'back') {
        router.back()
      } else if (op === 'bump') {
        void bound.send({ type: 'BUMP_REV' })
      } else if (op === 'notFound') {
        void bound.send({ type: 'NOT_FOUND' })
      } else if (op === 'lock') {
        void bound.send({ type: locked ? 'UNLOCK' : 'LOCK' })
        locked = !locked
        if (locked) hadLocked = true
      } else if (op === 'syncPartial') {
        const { commit, durable } = ctrl.counts()
        if (commit > durable) ctrl.flushSync(durable + 1)
      } else if (op === 'syncFull') {
        ctrl.flushSync()
      } else if (op === 'pause') {
        pendingReleases.push(pauseNextNav())
      } else if (op === 'release' && pendingReleases.length > 0) {
        const idx = Math.floor(rng() * pendingReleases.length)
        pendingReleases.splice(idx, 1)[0]()
      } else if (op === 'guard') {
        const g = pick(['abort', 'redirect', 'redirectMissing', 'throw'])
        if (g === 'abort') setNextDecision({ kind: 'abort' })
        else if (g === 'throw') setNextDecision({ kind: 'throw', error: new Error('fuzz guard') })
        else if (g === 'redirect')
          setNextDecision({ kind: 'redirect', to: { id: pick(['a', 'b']), panel: pick(panels) } })
        else setNextDecision({ kind: 'redirect', to: { id: 'missing', panel: 'chat' } })
      }
      if (rng() < 0.5) await nextTick()
    }

    // Drain every paused guard and sync all pending commits until quiescent.
    while (pendingReleases.length > 0) pendingReleases.shift()()
    for (let round = 0; round < 6; round++) {
      ctrl.flushSync()
      await nextTick()
      await Promise.resolve()
    }
    await sys.settled()

    ok(
      counts.pushes + counts.replaces <= steps * 4 + 6,
      `seed ${seed}: watermark nav count runaway (${counts.pushes}+${counts.replaces})`,
    )

    const rSlice = readFakeSlice(router.currentRoute.value)
    if (!hadLocked && rSlice.id !== 'missing') {
      const sSlice = { id: bound.state.value.data.selectedId, panel: bound.state.value.data.panel }
      deepStrictEqual(sSlice, rSlice, `seed ${seed}: watermark state and route failed to converge`)
    }

    // Even when previously locked, unlocking and moving directly to `initSlice` (or a fresh slice) MUST NOT be
    // swallowed by a stale `lastStateSlice`.
    setNextDecision({ kind: 'allow' })
    if (locked) {
      void bound.send({ type: 'UNLOCK' })
      ctrl.flushSync()
      await nextTick()
    }
    if (
      initSlice.id !== null &&
      !equalSlice({ id: bound.state.value.data.selectedId, panel: bound.state.value.data.panel }, initSlice)
    ) {
      void bound.send({ type: 'OPEN', id: initSlice.id, panel: initSlice.panel })
      for (let round = 0; round < 4; round++) {
        ctrl.flushSync()
        await nextTick()
        await Promise.resolve()
      }
      await sys.settled()
      deepStrictEqual(
        readFakeSlice(router.currentRoute.value),
        initSlice,
        `seed ${seed}: post-unlock move directly to initSlice failed to update route (stale lastStateSlice)`,
      )
    }
    void bound.send({ type: 'OPEN', id: 'z-check', panel: 'diff' })
    for (let round = 0; round < 4; round++) {
      ctrl.flushSync()
      await nextTick()
      await Promise.resolve()
    }
    await sys.settled()
    deepStrictEqual(
      readFakeSlice(router.currentRoute.value),
      { id: 'z-check', panel: 'diff' },
      `seed ${seed}: post-unlock OPEN failed to update route (stale lastStateSlice)`,
    )

    stopped = true
    stop()
    scope.stop()
    const navsAtStop = counts.pushes + counts.replaces
    void bound.send({ type: 'OPEN', id: 'after-stop', panel: 'diff' })
    setRoute({ id: 'after-stop-route', panel: 'chat' })
    ctrl.flushSync()
    await nextTick()
    await Promise.resolve()
    strictEqual(counts.pushes + counts.replaces, navsAtStop, `seed ${seed}: nav fired after stop`)
    strictEqual(postStopErrors, 0, `seed ${seed}: onError fired after stop`)
    strictEqual(postStopEvents, 0, `seed ${seed}: toEvent fired after stop`)

    const stopping = sys.stop(hdl)
    ctrl.flushSync()
    await stopping
    sys.close()
  }
})

// holds: package.vue-router-sync
test('R2 regressions: real vue-router 4 guard redirects on normalization/rollback, allowRevert=false user/onError moves, same-tick external route precedence, sync toEvent throw superseding, and shallowEqual/pendingNav mutants', async (t) => {
  const Stub = defineComponent({ setup: () => () => h('div') })
  const missingPrefixSurface = state()({
    data: { selectedId: given, missingId: null },
    initial: ({ selectedId }) => (selectedId ? 'detail' : 'list'),
    on: {
      ROUTE_SYNCED: ({ id }) =>
        id?.startsWith('missing') || id?.startsWith('bad')
          ? { at: 'notFound', data: { selectedId: null, missingId: id } }
          : { at: id ? 'detail' : 'list', data: { selectedId: id, missingId: null } },
    },
    states: { list: {}, detail: {}, notFound: {} },
  })

  // 1a. Real vue-router 4 dynamic `beforeEach` redirect during normalization terminates in 1 step (no infinite loop).
  {
    const { sys } = makeWatchedSystem(t)
    const hdl = sys.start('threads', missingPrefixSurface, { selectedId: null })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { name: 'list', path: '/threads', component: Stub },
        { name: 'detail', path: '/threads/:id', component: Stub },
      ],
    })
    let redirects = 0
    let enableRedirect = false
    router.beforeEach((to) => {
      if (enableRedirect && to.name === 'list' && redirects < 10) {
        redirects++
        return { name: 'detail', params: { id: `missing-${redirects}` } }
      }
      return true
    })
    await router.push('/threads')
    await router.isReady()
    let replaces = 0
    const origReplace = router.replace.bind(router)
    router.replace = (to) => {
      replaces++
      return origReplace(to)
    }

    const binding = vueBinding()
    const app = createApp({ render: () => null })
    app.use(router)
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    let sends = 0
    const stop = scope.run(() =>
      useRouteSync(router, bound, {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.data.selectedId,
        toEvent: (id) => {
          sends++
          return { type: 'ROUTE_SYNCED', id }
        },
        toLocation: (id) => (id ? { name: 'detail', params: { id } } : { name: 'list' }),
      }),
    )
    await flushMicrotasks(sys)

    // Trigger initial missing route -> normalizes -> replace('/threads') -> redirected to 'missing-1' -> stops in 1 step!
    enableRedirect = true
    await router.push('/threads/missing-0')
    await flushMicrotasks(sys)
    strictEqual(replaces, 1, `dynamic redirect normalization must end in 1 replace, got ${replaces}`)
    strictEqual(redirects, 1, `dynamic redirect normalization must redirect once, got ${redirects}`)
    strictEqual(sends, 2, `must send missing-0 and redirected missing-1 only, got ${sends}`)
    strictEqual(bound.state.value.at, 'notFound')
    strictEqual(bound.state.value.data.missingId, 'missing-1')

    stop()
    scope.stop()
    await sys.stop(hdl)
  }

  // 1b. Real vue-router 4 `beforeEach` redirect during Row 1 CommitFailed rollback never re-sends to the failed store.
  {
    const ctrl = makeControllableStore({ watermark: false })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { name: 'list', path: '/threads', component: Stub },
        { name: 'detail', path: '/threads/:id', component: Stub },
        { name: 'login', path: '/login', component: Stub },
      ],
    })
    let redirectBackToLogin = false
    router.beforeEach((to) => {
      if (redirectBackToLogin && to.params.id === 't-1') {
        redirectBackToLogin = false
        return { name: 'login' }
      }
      return true
    })
    await router.push('/threads/t-1')
    await router.isReady()

    const binding = vueBinding()
    const app = createApp({ render: () => null })
    app.use(router)
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    const toEvents = []
    const stop = scope.run(() =>
      useRouteSync(router, bound, {
        readRoute: (r) => ({ id: r.name === 'login' ? 'login' : readSingle(r.params.id), panel: 'chat' }),
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => {
          toEvents.push(id)
          return { type: 'ROUTE_SYNCED', id, panel }
        },
        toLocation: ({ id }) => (id ? { name: 'detail', params: { id } } : { name: 'list' }),
      }),
    )
    await flushMicrotasks(sys)

    ctrl.failNext({ kind: 'aborted', why: new Error('disk full') })
    redirectBackToLogin = true
    await router.push('/threads/t-2')
    await flushMicrotasks(sys)
    deepStrictEqual(toEvents, ['t-2'], 'rollback guard redirect must not re-send to failed store')
    strictEqual(router.currentRoute.value.name, 'login')

    stop()
    scope.stop()
  }

  // 2a. Probe B1: watermark store + allowRevert=false + user OPEN('t-77') lands before send rejects -> pushes 't-77'.
  {
    const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: null, panel: 'chat' })
    ctrl.flushSync()
    await sys.settled()

    const fake = makeFakeRouter({ id: null, panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const realBound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    let rejectNext = false
    let rejectHandle
    const wrappedBound = {
      state: realBound.state,
      send: (ev) => {
        if (rejectNext) {
          rejectNext = false
          return new Promise((_res, rej) => {
            rejectHandle = rej
          })
        }
        return realBound.send(ev)
      },
    }
    const stop = scope.run(() =>
      useRouteSync(fake.router, wrappedBound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
      }),
    )
    await flushMicrotasks(sys)

    // First: abort normalization so applyRoute('missing', false) runs and returns a pending promise we will reject.
    fake.setNextDecision({ kind: 'abort' })
    fake.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    rejectNext = true
    ctrl.flushSync()
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    ok(rejectHandle !== undefined, 'expected allowRevert=false send to be pending')

    // User sends OPEN('t-77', 'diff') and it publishes while allowRevert=false send is pending; then send rejects.
    const pushesBefore = fake.counts.pushes
    const replacesBefore = fake.counts.replaces
    void realBound.send({ type: 'OPEN', id: 't-77', panel: 'diff' })
    ctrl.flushSync()
    await nextTick()
    rejectHandle(new Error('aborted-norm send rejected'))
    await flushMicrotasks(sys)
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: 't-77', panel: 'diff' })
    strictEqual(fake.counts.pushes, pushesBefore + 1)
    strictEqual(fake.counts.replaces, replacesBefore)

    stop()
    scope.stop()
  }

  // 2b. Probe B2 + M19 + M21 + M23:
  //     - allowRevert=false rejection with unchanged slice does NOT revert (kills M23).
  //     - allowRevert=false + earlier commit a -> b + onError moving b -> a (=== lastStateSlice) pushes 'a' (kills M19 + Finding 2).
  //     - After handleSendFailure reconciles earlier commit t-1 -> t-landed, moving state back to t-1 drives router (kills M21).
  {
    const fake = makeFakeRouter({ id: null, panel: 'chat' })
    const stateRef = ref({ id: null, note: 'init' })
    let mode = 'norm'
    let rejectPending
    let onErrorCb
    const stop = useRouteSync(
      fake.router,
      {
        state: stateRef,
        send: (id) => {
          if (mode === 'norm') {
            mode = 'pendingReject'
            stateRef.value = { id: null, note: `notFound:${id}` }
            return Promise.resolve()
          }
          if (mode === 'pendingReject') {
            mode = 'normal'
            return new Promise((_res, rej) => {
              rejectPending = rej
            })
          }
          stateRef.value = { id, note: 'ok' }
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: () => onErrorCb?.(),
      },
    )

    // M23: allowRevert=false rejection with no state change must NOT replace route again.
    fake.setNextDecision({ kind: 'abort' })
    fake.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    const replacesBeforeRej = fake.counts.replaces
    const pushesBeforeRej = fake.counts.pushes
    rejectPending(new Error('reject with allowRevert=false'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(fake.counts.replaces, replacesBeforeRej, 'allowRevert=false must not revert unchanged state')
    strictEqual(fake.counts.pushes, pushesBeforeRej)

    // Probe B2 + M19: allowRevert=false + earlier commit null -> 'b' + onError recovers 'b' -> null (=== lastStateSlice).
    fake.setRoute({ id: 'a', panel: 'chat' })
    await nextTick()
    strictEqual(stateRef.value.id, 'a')
    mode = 'norm'
    stateRef.value = { id: 'a', note: 'reset' }
    fake.setNextDecision({ kind: 'abort' })
    fake.setRoute({ id: 'missing-2', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    // After normalization `lastStateSlice` is `null`. Earlier commit moves state `null -> 'b'` while
    // allowRevert=false send is pending; onError moves `'b' -> null` (back to `lastStateSlice`).
    stateRef.value = { id: 'b', note: 'mid' }
    await nextTick()
    const pushesBeforeB2 = fake.counts.pushes
    const replacesBeforeB2 = fake.counts.replaces
    onErrorCb = () => {
      onErrorCb = undefined
      stateRef.value = { id: null, note: 'recovered' }
    }
    rejectPending(new Error('reject B2'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake.readFakeSlice(fake.router.currentRoute.value).id, null)
    strictEqual(fake.counts.pushes, pushesBeforeB2 + 1, 'onError recovery back to lastStateSlice must push')
    strictEqual(fake.counts.replaces, replacesBeforeB2)
    stop()

    // M21: after handleSendFailure reconciles earlier commit 'a' -> 'b', moving state back 'b' -> 'a' updates route!
    const fake21 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const state21 = ref('a')
    let rej21
    const stop21 = useRouteSync(
      fake21.router,
      {
        state: state21,
        send: () =>
          new Promise((_res, rej) => {
            rej21 = rej
          }),
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fake21.setRoute({ id: 'doomed', panel: 'chat' })
    await nextTick()
    state21.value = 'b'
    await nextTick()
    rej21(new Error('fail'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake21.readFakeSlice(fake21.router.currentRoute.value).id, 'b')
    state21.value = 'a'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake21.readFakeSlice(fake21.router.currentRoute.value).id, 'a', 'M21: move back to a must sync route')
    stop21()
  }

  // 3. Probes 9A-1 & 9A-2: same-tick external route arriving right as finishRouteSend / handleSendFailure runs wins.
  {
    // 9A-1 (finishRouteSend)
    const fake1 = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const state1 = ref({ id: 't-1', at: 'detail' })
    let resolve1
    let sendCalls1 = 0
    const stop1 = useRouteSync(
      fake1.router,
      {
        state: state1,
        send: (id) => {
          sendCalls1++
          if (sendCalls1 === 1) {
            state1.value = { id: null, at: 'notFound' }
            return new Promise((res) => {
              resolve1 = res
            })
          }
          state1.value = { id, at: 'detail' }
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fake1.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    resolve1()
    fake1.setRoute({ id: 't-99', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(state1.value.id, 't-99', '9A-1: external t-99 must win over stale normalization')
    strictEqual(fake1.readFakeSlice(fake1.router.currentRoute.value).id, 't-99')
    strictEqual(sendCalls1, 2)
    stop1()

    // 9A-2 (handleSendFailure)
    const fake2 = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const state2 = ref('t-1')
    let reject2
    let sendCalls2 = 0
    const stop2 = useRouteSync(
      fake2.router,
      {
        state: state2,
        send: (id) => {
          sendCalls2++
          if (sendCalls2 === 1) {
            return new Promise((_res, rej) => {
              reject2 = rej
            })
          }
          state2.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fake2.setRoute({ id: 't-doomed', panel: 'chat' })
    await nextTick()
    reject2(new Error('doomed commit'))
    fake2.setRoute({ id: 't-99', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(state2.value, 't-99', '9A-2: external t-99 must win over stale commit-failure revert')
    strictEqual(fake2.readFakeSlice(fake2.router.currentRoute.value).id, 't-99')
    strictEqual(sendCalls2, 2)
    stop2()
  }

  // 4. Probe D: synchronous throw in toEvent supersedes earlier pendingSend without leaving pendingSend stuck.
  {
    const fake = makeFakeRouter({ id: 'a', panel: 'chat' })
    const stateRef = ref('a')
    let rejectFirst
    const errors = []
    const stop = useRouteSync(
      fake.router,
      {
        state: stateRef,
        send: (id) => {
          if (id === 'b') {
            return new Promise((_res, rej) => {
              rejectFirst = rej
            })
          }
          stateRef.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => {
          if (id === 'c') throw new Error('bad toEvent')
          return id
        },
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: (e) => errors.push(e),
      },
    )
    fake.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    // Route 'c' throws inside toEvent inside Vue's watcher; swallow via warn/error handler or standalone trigger.
    const origConsoleError = console.error
    const origConsoleWarn = console.warn
    console.error = () => {}
    console.warn = () => {}
    try {
      fake.setRoute({ id: 'c', panel: 'chat' })
      await nextTick()
    } catch {
      // ignore watcher rethrow if any
    } finally {
      console.error = origConsoleError
      console.warn = origConsoleWarn
    }
    rejectFirst(new Error('stale first send'))
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(errors.length, 0, 'Probe D: superseded send must not reach onError after toEvent threw')
    strictEqual(fake.counts.replaces, 0, 'Probe D: superseded send must not revert route')
    // Verify pendingSend was not left stuck truthy: subsequent state change 'd' drives the router!
    stateRef.value = 'd'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake.readFakeSlice(fake.router.currentRoute.value).id, 'd', 'Probe D: stopState remains active')
    stop()
  }

  // 5. Mutant killers M01, M02, M03/M04, M07, and M12.
  {
    const r = shallowRef(Object.assign(Object.create(null), { a: 1 }))
    let pushes = 0
    const rtr = {
      currentRoute: r,
      push: async (v) => {
        pushes++
        r.value = v
      },
      replace: async (v) => {
        r.value = v
      },
    }
    const s = shallowRef(Object.assign(Object.create(null), { a: 1 }))
    const stop = useRouteSync(
      rtr,
      { state: s, send: (v) => void (s.value = v) },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    // M01: two distinct equal null-prototype objects emit 0 pushes.
    s.value = Object.assign(Object.create(null), { a: 1 })
    await nextTick()
    strictEqual(pushes, 0, 'M01: equal null-proto slices must emit 0 pushes')

    // M07: superset -> subset object emits 1 push (`keys.length !== Object.keys(b).length`).
    s.value = { a: 1, b: 2 }
    await nextTick()
    strictEqual(pushes, 1)
    s.value = { a: 1 }
    await nextTick()
    strictEqual(pushes, 2, 'M07: subset object slice must emit 1 push')

    // M02: longer -> shorter array with shared prefix emits 1 push (`a.length !== b.length`).
    s.value = ['a', 'b', 'c']
    await nextTick()
    strictEqual(pushes, 3)
    s.value = ['a', 'b']
    await nextTick()
    strictEqual(pushes, 4, 'M02: shorter array with same prefix must emit 1 push')

    // M03: [NaN] array emits 0 pushes (Object.is vs === in sameArray).
    s.value = [Number.NaN]
    await nextTick()
    strictEqual(pushes, 5)
    s.value = [Number.NaN]
    await nextTick()
    strictEqual(pushes, 5, 'M03: [NaN] equal under Object.is must emit 0 pushes')
    stop()

    // M04: top-level NaN slice forced through shallowEqual via rev bump emits 0 pushes (`Object.is(NaN, NaN)`).
    const nanR = shallowRef(Number.NaN)
    let nanPushes = 0
    const nanS = shallowRef({ v: Number.NaN, rev: 0 })
    const stopNan = useRouteSync(
      {
        currentRoute: nanR,
        push: async (v) => {
          nanPushes++
          nanR.value = v
        },
        replace: async (v) => {
          nanR.value = v
        },
      },
      { state: nanS, send: (v) => void (nanS.value = { v, rev: nanS.value.rev + 1 }) },
      {
        readRoute: (x) => x,
        readState: (x) => {
          void x.rev
          return x.v
        },
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    nanS.value = { v: Number.NaN, rev: 1 }
    await nextTick()
    strictEqual(nanPushes, 0, 'M04: top-level NaN equal under Object.is must emit 0 pushes')
    stopNan()

    // M12: completed state-driven push that does NOT change currentRoute (e.g. aborted in place, so stopRoute
    // never runs) still clears pendingNav in syncToRouter so a subsequent same-tick convergence skips replace.
    const cur12 = shallowRef('a')
    let pushes12 = 0
    let replaces12 = 0
    const state12 = ref('a')
    const stopDirect12 = useRouteSync(
      {
        currentRoute: cur12,
        push: async () => {
          pushes12++
          // Resolves without changing cur12 (aborted in place) -> stopRoute never fires.
        },
        replace: async (next) => {
          replaces12++
          cur12.value = next
        },
      },
      {
        state: state12,
        send: (id) => {
          state12.value = id
        },
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    // 1. State push 'a' -> 'b' aborts in place (cur12 stays 'a', state rolls back to 'a'); ONLY syncToRouter clears pendingNav.
    state12.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(pushes12, 1)
    strictEqual(replaces12, 0)
    strictEqual(state12.value, 'a')
    // 2. Mutate state12 = 'c' BEFORE cur12 = 'c' so stopState runs first (before stopRoute) and skips replace
    //    ONLY if syncToRouter cleared pendingNav on completion.
    state12.value = 'c'
    cur12.value = 'c'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(pushes12, 1, 'M12: same-tick convergence after completed push must emit 0 pushes')
    strictEqual(replaces12, 0, 'M12: completed push must have cleared pendingNav so no spurious replace fires')
    stopDirect12()
  }
})

// holds: package.vue-router-sync
test('R3 regressions: external navigation during lazy/async normalization or rollback, mount-time scope disposal, and M56/M05/M13 mutants', async (t) => {
  const Stub = defineComponent({ setup: () => () => h('div') })
  const normSurface = state()({
    data: { selectedId: given, missingId: null },
    initial: ({ selectedId }) => (selectedId ? 'detail' : 'list'),
    on: {
      ROUTE_SYNCED: ({ id }) => {
        if (id?.startsWith('missing')) return { at: 'notFound', data: { selectedId: null, missingId: id } }
        if (id?.startsWith('alias')) return { at: 'detail', data: { selectedId: 't-canonical', missingId: null } }
        return { at: id ? 'detail' : 'list', data: { selectedId: id, missingId: null } }
      },
    },
    states: { list: {}, detail: {}, notFound: {} },
  })

  // 1a & 1b: Standard lazy `/threads` route component (zero beforeEach guards):
  //   - External `/threads/missing-2` during in-flight lazy replace('/threads') still replaces URL back to `/threads`.
  //   - External `/threads/alias-x` normalizing cross-slice to `detail('t-canonical')` uses `replace` (0 pushes).
  {
    const { sys } = makeWatchedSystem(t)
    const hdl = sys.start('threads', normSurface, { selectedId: 't-1' })
    const pendingChunks = []
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          name: 'list',
          path: '/threads',
          component: () =>
            new Promise((resolve) => {
              pendingChunks.push(() => resolve(Stub))
            }),
        },
        { name: 'detail', path: '/threads/:id', component: Stub },
      ],
    })
    await router.push('/threads/t-1')
    await router.isReady()
    let pushes = 0
    let replaces = 0
    const origPush = router.push.bind(router)
    const origReplace = router.replace.bind(router)
    router.push = (to) => {
      pushes++
      return origPush(to)
    }
    router.replace = (to) => {
      replaces++
      return origReplace(to)
    }

    const binding = vueBinding()
    const app = createApp({ render: () => null })
    app.use(router)
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    const stop = scope.run(() =>
      useRouteSync(router, bound, {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.data.selectedId,
        toEvent: (id) => ({ type: 'ROUTE_SYNCED', id }),
        toLocation: (id) => (id ? { name: 'detail', params: { id } } : { name: 'list' }),
      }),
    )
    await flushMicrotasks(sys)

    // 1a: missing-1 starts lazy replace('/threads'); while chunk loads, user navigates to missing-2.
    await origPush('/threads/missing-1')
    await flushMicrotasks(sys)
    strictEqual(replaces, 1)
    await origPush('/threads/missing-2')
    await flushMicrotasks(sys)
    strictEqual(replaces, 2, 'external missing-2 during lazy normalization must still replace URL')
    while (pendingChunks.length > 0) pendingChunks.shift()()
    await flushMicrotasks(sys)
    strictEqual(bound.state.value.at, 'notFound')
    strictEqual(bound.state.value.data.missingId, 'missing-2')
    strictEqual(router.currentRoute.value.fullPath, '/threads')
    strictEqual(pushes, 0, 'lazy normalization must never push')

    // 1b: Reset to detail('t-1'), start lazy replace('/threads') via missing-3, then external alias-x -> t-canonical.
    //     Must use replace (0 pushes, +1 replace) rather than pushing.
    await origPush('/threads/t-1')
    await flushMicrotasks(sys)
    const router2 = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          name: 'list',
          path: '/threads',
          component: () =>
            new Promise((resolve) => {
              pendingChunks.push(() => resolve(Stub))
            }),
        },
        { name: 'detail', path: '/threads/:id', component: Stub },
      ],
    })
    await router2.push('/threads/t-1')
    await router2.isReady()
    let pushes2 = 0
    let replaces2 = 0
    const origPush2 = router2.push.bind(router2)
    const origReplace2 = router2.replace.bind(router2)
    router2.push = (to) => {
      pushes2++
      return origPush2(to)
    }
    router2.replace = (to) => {
      replaces2++
      return origReplace2(to)
    }
    stop()
    const stop2 = scope.run(() =>
      useRouteSync(router2, bound, {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.data.selectedId,
        toEvent: (id) => ({ type: 'ROUTE_SYNCED', id }),
        toLocation: (id) => (id ? { name: 'detail', params: { id } } : { name: 'list' }),
      }),
    )
    await flushMicrotasks(sys)
    await origPush2('/threads/missing-3')
    await flushMicrotasks(sys)
    const pushesBeforeAlias = pushes2
    const replacesBeforeAlias = replaces2
    await origPush2('/threads/alias-x')
    await flushMicrotasks(sys)
    while (pendingChunks.length > 0) pendingChunks.shift()()
    await flushMicrotasks(sys)
    strictEqual(bound.state.value.data.selectedId, 't-canonical')
    strictEqual(router2.currentRoute.value.fullPath, '/threads/t-canonical')
    strictEqual(pushes2, pushesBeforeAlias, 'cross-slice normalization during lazy replace must not push')
    strictEqual(replaces2, replacesBeforeAlias + 1, 'cross-slice normalization during lazy replace must replace')

    stop2()
    scope.stop()
    await sys.stop(hdl)
  }

  // 1c: External navigation during async failed-commit rollback is NOT dropped.
  {
    let releaseGuard
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ name: 'detail', path: '/threads/:id', component: Stub }],
    })
    router.onError(() => {})
    let pauseA = false
    router.beforeEach((to) => {
      if (pauseA && to.params.id === 'a') {
        pauseA = false
        return new Promise((resolve) => {
          releaseGuard = () => resolve(true)
        })
      }
      return true
    })
    await router.push('/threads/a')
    await router.isReady()

    const stateRef = ref('a')
    const stop = useRouteSync(
      router,
      {
        state: stateRef,
        send: (id) => {
          if (id === 'b') return Promise.reject(new Error('reject b'))
          stateRef.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ name: 'detail', params: { id } }),
      },
    )
    pauseA = true
    await router.push('/threads/b')
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(releaseGuard !== undefined, 'rollback to /threads/a should be paused in guard')
    // While rollback is paused, user navigates externally to /threads/c: must supersede and apply!
    await router.push('/threads/c')
    await nextTick()
    releaseGuard()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(stateRef.value, 'c', 'external /threads/c during async rollback must apply')
    strictEqual(router.currentRoute.value.fullPath, '/threads/c')
    stop()
  }

  // 2: Disposing the active Vue effect scope inside mount-time onError (sync bound.send throw) suppresses rollback.
  {
    const fake = makeFakeRouter({ id: 'b', panel: 'chat' })
    const stateRef = ref('a')
    const scope = effectScope()
    scope.run(() =>
      useRouteSync(
        fake.router,
        {
          state: stateRef,
          send: () => {
            throw new Error('mount sync send throw')
          },
        },
        {
          readRoute: (r) => readSingle(r.params.id),
          readState: (v) => v,
          toEvent: (id) => id,
          toLocation: (id) => ({ id, panel: 'chat' }),
          onError: () => {
            scope.stop()
          },
        },
      ),
    )
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(fake.counts.replaces, 0, 'mount-time scope.stop() must suppress post-disposal router.replace')
    strictEqual(fake.counts.pushes, 0)
    strictEqual(fake.readFakeSlice(fake.router.currentRoute.value).id, 'b')
  }

  // 3: Mutant killers M56, M05, and M13.
  {
    // M56: synchronous throw in bound.send clears pendingSend so subsequent state moves still drive the router.
    const fake56 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const state56 = ref('a')
    let throwOnce = true
    const stop56 = useRouteSync(
      fake56.router,
      {
        state: state56,
        send: (id) => {
          if (throwOnce) {
            throwOnce = false
            throw new Error('sync boom')
          }
          state56.value = id
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    // M56: synchronous throw in bound.send clears pendingSend even when revert is aborted (no stopRoute fires),
    //      so subsequent state moves still drive the router.
    fake56.setNextDecision({ kind: 'abort' })
    fake56.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake56.readFakeSlice(fake56.router.currentRoute.value).id, 'b')
    // Now move state to 'after-sync-throw': must NOT be blocked by a stuck pendingSend!
    state56.value = 'after-sync-throw'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(
      fake56.readFakeSlice(fake56.router.currentRoute.value).id,
      'after-sync-throw',
      'M56: sync throw catch must clear pendingSend so stopState stays active',
    )
    stop56()

    // M05: non-plain instances (Date / class instances with identical own keys) must NOT compare equal in shallowEqual.
    class Box {
      constructor(x) {
        this.x = x
      }
    }
    const r05 = shallowRef(new Date(1))
    let pushes05 = 0
    const s05 = shallowRef(new Date(1))
    const stop05 = useRouteSync(
      {
        currentRoute: r05,
        push: async (v) => {
          pushes05++
          r05.value = v
        },
        replace: async (v) => {
          r05.value = v
        },
      },
      { state: s05, send: (v) => void (s05.value = v) },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    s05.value = new Date(2)
    await nextTick()
    strictEqual(pushes05, 1, 'M05: distinct Date instances must not compare equal')
    s05.value = new Box(1)
    await nextTick()
    s05.value = new Box(1)
    await nextTick()
    strictEqual(pushes05, 3, 'M05: distinct class instances with same own keys must not compare equal')
    stop05()

    // M13: plain object property with NaN uses Object.is(av, bv) and emits 0 pushes.
    const r13 = shallowRef({ n: Number.NaN })
    let pushes13 = 0
    const s13 = shallowRef({ n: Number.NaN, rev: 0 })
    const stop13 = useRouteSync(
      {
        currentRoute: r13,
        push: async (v) => {
          pushes13++
          r13.value = v
        },
        replace: async (v) => {
          r13.value = v
        },
      },
      { state: s13, send: (v) => void (s13.value = { n: v.n, rev: s13.value.rev + 1 }) },
      {
        readRoute: (x) => ({ n: x.n }),
        readState: (x) => {
          void x.rev
          return { n: x.n }
        },
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    s13.value = { n: Number.NaN, rev: 1 }
    await nextTick()
    strictEqual(pushes13, 0, 'M13: { n: NaN } property equality uses Object.is and emits 0 pushes')
    stop13()
  }

  // 4: R4 mutant killers (M76, M34, M27, M41).
  {
    // M76: external redirected navigation (`/old/c` -> `/threads/c`, where `redirectedFrom` does not match
    // `nav.target`) during an in-flight async failed-commit rollback to `/threads/a` still supersedes and applies.
    let releaseGuard76
    const router76 = createRouter({
      history: createMemoryHistory(),
      routes: [
        { name: 'detail', path: '/threads/:id', component: Stub },
        {
          name: 'old',
          path: '/old/:id',
          redirect: (to) => ({ name: 'detail', params: { id: to.params.id } }),
        },
      ],
    })
    let pauseA76 = false
    router76.beforeEach((to) => {
      if (pauseA76 && to.params.id === 'a') {
        pauseA76 = false
        return new Promise((resolve) => {
          releaseGuard76 = () => resolve(true)
        })
      }
      return true
    })
    await router76.push('/threads/a')
    await router76.isReady()
    const state76 = ref('a')
    const stop76 = useRouteSync(
      router76,
      {
        state: state76,
        send: (id) => {
          if (id === 'b') return Promise.reject(new Error('reject b'))
          state76.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => (r.name === 'old' ? `old:${readSingle(r.params.id)}` : readSingle(r.params.id)),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ name: 'detail', params: { id } }),
      },
    )
    pauseA76 = true
    await router76.push('/threads/b')
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(releaseGuard76 !== undefined)
    await router76.push('/old/c')
    await nextTick()
    releaseGuard76()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(state76.value, 'c', 'M76: external redirect from /old/c during rollback to a must apply')
    strictEqual(router76.currentRoute.value.fullPath, '/threads/c')
    stop76()

    // M34: CommitFailed rollback (`allowRevert = true`) after an earlier state commit landed during pendingSend
    // uses `replace` + `onAbort: 'stop'` (hostile abort must NOT re-send to the failed store).
    const fake34 = makeFakeRouter({ id: 't-1', panel: 'chat' })
    const state34 = ref('t-1')
    let rej34
    let sends34 = 0
    const stop34 = useRouteSync(
      fake34.router,
      {
        state: state34,
        send: () => {
          sends34++
          return new Promise((_res, rej) => {
            rej34 = rej
          })
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fake34.setRoute({ id: 't-doomed', panel: 'chat' })
    await nextTick()
    state34.value = 't-landed'
    await nextTick()
    fake34.setNextDecision({ kind: 'abort' })
    rej34(new Error('commit failed'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fake34.counts.replaces, 1, 'M34: failed-commit rollback after earlier landed state must use replace')
    strictEqual(fake34.counts.pushes, 0, 'M34: failed-commit rollback after earlier landed state must not push')
    strictEqual(sends34, 1, 'M34: aborted rollback must stop without re-sending to the failed store')
    stop34()

    // M27: onError recovery move (`a -> recovered`) vs same-tick external route (`ext`): stopState wins with `recovered`.
    const fake27 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const state27 = ref('a')
    let rej27
    const stop27 = useRouteSync(
      fake27.router,
      {
        state: state27,
        send: (id) => {
          if (id === 'b') {
            return new Promise((_res, rej) => {
              rej27 = rej
            })
          }
          state27.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: () => {
          state27.value = 'recovered'
          // Same-tick external route mutation before Vue flushes stopState/stopRoute:
          fake27.setRoute({ id: 'ext', panel: 'chat' })
        },
      },
    )
    fake27.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    rej27(new Error('fail b'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(state27.value, 'recovered', 'M27: onError recovery must not be clobbered by same-tick external route')
    strictEqual(fake27.readFakeSlice(fake27.router.currentRoute.value).id, 'recovered')
    stop27()

    // M41: onError recovery push (`mid -> a`, matching `lastStateSlice`) aborted by a router guard rolls state back
    // to the actual route (`b`) because recovery uses `onAbort: 'apply'` rather than `'stop'`.
    const fake41 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const state41 = ref('a')
    let rej41
    let first41 = true
    const stop41 = useRouteSync(
      fake41.router,
      {
        state: state41,
        send: (id) => {
          if (first41) {
            first41 = false
            return new Promise((_res, rej) => {
              rej41 = rej
            })
          }
          state41.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: () => {
          state41.value = 'a'
        },
      },
    )
    fake41.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    state41.value = 'mid'
    await nextTick()
    fake41.setNextDecision({ kind: 'abort' })
    rej41(new Error('fail b'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(state41.value, 'b', 'M41: aborted onError recovery push must roll state back to actual route b')
    strictEqual(fake41.readFakeSlice(fake41.router.currentRoute.value).id, 'b')
    stop41()
  }
})

// holds: package.vue-router-sync
test('R5 regressions: syncToRouter external route before stopRoute (1a/1b/M18), external same-slice supersedes slow push (2), and M27/M33/M56/M57/M62/M02/M03/M74/M13 mutants', async (t) => {
  const Stub = defineComponent({ setup: () => () => h('div') })

  // 1a & M18: syncToRouter resumes after an independent external route updated currentRoute (before stopRoute flushes)
  // during `onAbort: 'stop'` rollback -> applies the external route ONCE (and updates lastRouteSlice so stopRoute
  // does not double-send, killing M18).
  {
    let resolveReplace
    const cur = shallowRef('a')
    const stateRef = ref('a')
    const sent = []
    const stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => {
          cur.value = to
        },
        replace: () =>
          new Promise((resolve) => {
            resolveReplace = resolve
          }),
      },
      {
        state: stateRef,
        send: (id) => {
          sent.push(id)
          if (id === 'b') return Promise.reject(new Error('fail b'))
          stateRef.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    cur.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(resolveReplace !== undefined, 'rollback replace should be pending')
    // Independent external navigation updates currentRoute in the same microtask turn as replace resolves:
    resolveReplace()
    cur.value = 'c'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(stateRef.value, 'c', '1a: external route c during rollback must apply when syncToRouter resumes first')
    strictEqual(cur.value, 'c')
    deepStrictEqual(sent, ['b', 'c'], 'M18: syncToRouter must update lastRouteSlice so stopRoute does not re-send c')
    stop()
  }

  // 1b: syncToRouter resumes after an independent external `/missing-2` updated currentRoute (before stopRoute flushes)
  // during `onAbort: 'apply-no-normalize'` normalization -> applies with allowNormalize=true and replaces URL to null.
  {
    let resolveReplace
    const cur = shallowRef('t-1')
    const stateRef = ref({ id: 't-1', at: 'detail', missing: null })
    let replaces = 0
    const stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => {
          cur.value = to
        },
        replace: (to) => {
          replaces++
          if (replaces === 1) {
            return new Promise((resolve) => {
              resolveReplace = resolve
            })
          }
          cur.value = to
          return Promise.resolve()
        },
      },
      {
        state: stateRef,
        send: (id) => {
          stateRef.value = id?.startsWith('missing')
            ? { id: null, at: 'notFound', missing: id }
            : { id, at: id ? 'detail' : 'list', missing: null }
          return Promise.resolve()
        },
      },
      {
        readRoute: (x) => x,
        readState: (v) => v.id,
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    cur.value = 'missing-1'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(replaces, 1)
    ok(resolveReplace !== undefined)
    // Independent external missing-2 arrives as first replace resolves before stopRoute flushes:
    resolveReplace()
    cur.value = 'missing-2'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(stateRef.value.missing, 'missing-2')
    strictEqual(cur.value, null, '1b: independent missing-2 must normalize and replace URL to null')
    strictEqual(replaces, 2)
    stop()
  }

  // 2: External navigation succeeding on the SAME slice as a paused state push clears pendingNav so the superseded
  //    slow push throwing later never invokes onError (verified on real vue-router 4).
  {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ name: 'detail', path: '/threads/:id', component: Stub }],
    })
    router.onError(() => {})
    let pauseFirst = false
    let rejectFirst
    router.beforeEach((to) => {
      if (pauseFirst && to.params.id === 'b') {
        pauseFirst = false
        return new Promise((_resolve, reject) => {
          rejectFirst = () => reject(new Error('superseded slow push throw'))
        })
      }
      return true
    })
    await router.push('/threads/a')
    await router.isReady()
    const stateRef = ref('a')
    const errors = []
    const stop = useRouteSync(
      router,
      {
        state: stateRef,
        send: (id) => {
          stateRef.value = id
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ name: 'detail', params: { id } }),
        onError: (err) => errors.push(err),
      },
    )
    pauseFirst = true
    stateRef.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(rejectFirst !== undefined, 'first push to b should be paused in guard')
    // Independent external navigation to the SAME slice /threads/b succeeds:
    await router.push('/threads/b')
    await nextTick()
    strictEqual(router.currentRoute.value.fullPath, '/threads/b')
    // Now the superseded first guard throws: must NOT reach onError!
    rejectFirst()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(
      errors.length,
      0,
      'Finding 2: external navigation on same slice must supersede pendingNav and suppress onError',
    )
    stop()
  }

  // M27: handleSendFailure skips navigation when current already matches routeSlice (0 pushes, 0 replaces).
  {
    const fake = makeFakeRouter({ id: 'a', panel: 'chat' })
    const stateRef = ref('a')
    let rej
    const stop = useRouteSync(
      fake.router,
      {
        state: stateRef,
        send: () =>
          new Promise((_res, r) => {
            rej = r
          }),
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fake.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    // Earlier state commit already moved state to 'b' (matching routeSlice) before pendingSend rejects.
    stateRef.value = 'b'
    await nextTick()
    rej(new Error('late reject'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(fake.counts.replaces, 0, 'M27: must not replace when current already equals routeSlice')
    strictEqual(fake.counts.pushes, 0)
    stop()
  }

  // M33: onError recovery push (`mid -> a`, matching lastStateSlice) redirected by guard to `missing` normalizes and replaces URL.
  {
    const fake = makeFakeRouter({ id: 'a', panel: 'chat' })
    const stateRef = ref({ id: 'a', at: 'detail' })
    let rej
    let first = true
    const stop = useRouteSync(
      fake.router,
      {
        state: stateRef,
        send: (id) => {
          if (first) {
            first = false
            return new Promise((_res, r) => {
              rej = r
            })
          }
          stateRef.value = id === 'missing' ? { id: null, at: 'notFound' } : { id, at: 'detail' }
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: () => {
          stateRef.value = { id: 'a', at: 'detail' }
        },
      },
    )
    fake.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    stateRef.value = { id: 'mid', at: 'detail' }
    await nextTick()
    const pushesBefore33 = fake.counts.pushes
    const replacesBefore33 = fake.counts.replaces
    fake.setNextDecision({ kind: 'redirect', to: { id: 'missing', panel: 'chat' } })
    rej(new Error('fail b'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(stateRef.value.at, 'notFound', 'M33: recovery push redirected to missing must normalize')
    strictEqual(
      fake.readFakeSlice(fake.router.currentRoute.value).id,
      null,
      'M33: normalized redirect must replace URL to null',
    )
    strictEqual(fake.counts.pushes, pushesBefore33 + 1, 'M33: recovery redirect normalization must not push twice')
    strictEqual(fake.counts.replaces, replacesBefore33 + 1, 'M33: recovery redirect normalization must use replace')
    stop()
  }

  // M56 & M57: user-initiated OPEN landing during `allowNormalize = false` uses `onAbort: 'apply'`, so a guard
  // redirecting that user move to `missing` normalizes to `notFound` and replaces URL to `null`.
  {
    const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: null, panel: 'chat' })
    ctrl.flushSync()
    await sys.settled()

    const fake = makeFakeRouter({ id: null, panel: 'chat' })
    const binding = vueBinding()
    const app = createApp({ render: () => null })
    binding.provide(app, sys)
    const scope = effectScope()
    const bound = scope.run(() => app.runWithContext(() => binding.useState('threads')))
    const stop = scope.run(() =>
      useRouteSync(fake.router, bound, {
        readRoute: fake.readFakeSlice,
        readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
        toEvent: ({ id, panel }) => ({ type: 'ROUTE_SYNCED', id, panel }),
        toLocation: (s) => s,
      }),
    )
    await flushMicrotasks(sys)

    fake.setNextDecision({ kind: 'abort' })
    fake.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    ctrl.flushSync()
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()

    // Now user sends OPEN('t-77', 'diff') while allowNormalize=false send is pending; guard redirects it to 'missing'.
    const pushesBefore56 = fake.counts.pushes
    const replacesBefore56 = fake.counts.replaces
    fake.setNextDecision({ kind: 'redirect', to: { id: 'missing', panel: 'chat' } })
    void bound.send({ type: 'OPEN', id: 't-77', panel: 'diff' })
    for (let i = 0; i < 6; i++) {
      ctrl.flushSync()
      await nextTick()
      await new Promise((r) => setTimeout(r, 0))
    }
    strictEqual(bound.state.value.at, 'notFound', 'M56/M57: user move redirected to missing must normalize')
    deepStrictEqual(fake.readFakeSlice(fake.router.currentRoute.value), { id: null, panel: 'chat' })
    strictEqual(fake.counts.pushes, pushesBefore56 + 1, 'M56: user move redirect normalization must not push twice')
    strictEqual(fake.counts.replaces, replacesBefore56 + 1, 'M56: user move redirect normalization must use replace')
    stop()
    scope.stop()
  }

  // M62: synchronous throw from bound.send when `allowNormalize === false` passes `allowRevert = false` (no extra replace).
  {
    const fake = makeFakeRouter({ id: null, panel: 'chat' })
    const stateRef = ref({ id: null, at: 'list' })
    let calls = 0
    const stop = useRouteSync(
      fake.router,
      {
        state: stateRef,
        send: () => {
          calls++
          if (calls === 1) {
            stateRef.value = { id: null, at: 'notFound' }
            return
          }
          throw new Error('sync throw under allowNormalize=false')
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fake.setNextDecision({ kind: 'abort' })
    fake.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(calls, 2)
    strictEqual(fake.counts.replaces, 1, 'M62: sync throw under allowNormalize=false must not re-replace')
    stop()
  }

  // M02 (`null` vs `{ a: 1 }`), M03 (`['a', undefined]` vs `['a']`), M13 (callable thenable), and M74 (stopRoute 1-tuple wrap).
  {
    const r = shallowRef(null)
    let pushes = 0
    const s = shallowRef(null)
    const stop = useRouteSync(
      {
        currentRoute: r,
        push: async (v) => {
          pushes++
          r.value = v
        },
        replace: async (v) => {
          r.value = v
        },
      },
      { state: s, send: (v) => void (s.value = v) },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    // M02: null -> { a: 1 } must not throw TypeError in isPlain.
    s.value = { a: 1 }
    await nextTick()
    strictEqual(pushes, 1, 'M02: null vs plain object compares cleanly')
    s.value = null
    await nextTick()
    strictEqual(pushes, 2)

    // M03: ['a', undefined] -> ['a'] must detect length mismatch even with trailing undefined.
    s.value = ['a', undefined]
    await nextTick()
    strictEqual(pushes, 3)
    s.value = ['a']
    await nextTick()
    strictEqual(pushes, 4, 'M03: [a, undefined] vs [a] must not compare equal')
    stop()

    // M13: callable thenable returned from bound.send is awaited cleanly.
    const r13 = shallowRef('a')
    const s13 = ref('a')
    let finishCallable
    const stop13 = useRouteSync(
      {
        currentRoute: r13,
        push: async (v) => {
          r13.value = v
        },
        replace: async (v) => {
          r13.value = v
        },
      },
      {
        state: s13,
        send: (id) => {
          const callable = () => {}
          Object.defineProperty(callable, ['th', 'en'].join(''), {
            value: (onFulfilled) => {
              finishCallable = () => {
                s13.value = id
                onFulfilled()
              }
            },
          })
          return callable
        },
      },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    r13.value = 'b'
    await nextTick()
    ok(finishCallable !== undefined, 'M13: callable thenable must be recognized by isPromiseLike')
    finishCallable()
    await nextTick()
    strictEqual(s13.value, 'b')
    stop13()

    // M74: stopRoute 1-tuple wrap ensures same-tick `A -> B -> A` (when `lastRouteSlice` moved to `B` via stopState
    // and push stays pending) still triggers stopRoute for `A` instead of Vue swallowing `oldValue ('A') === newValue ('A')`.
    let movedBack = false
    const r74b = shallowRef('a')
    const s74b = ref('a')
    const sent74b = []
    let release74
    const stop74b = useRouteSync(
      {
        currentRoute: r74b,
        push: () =>
          new Promise((resolve) => {
            release74 = resolve
          }),
        replace: async () => {},
      },
      {
        state: s74b,
        send: (id) => {
          sent74b.push(id)
          s74b.value = id
        },
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
        mode: () => {
          // Runs synchronously inside stopState AFTER stopState sets lastRouteSlice='b' (still before stopRoute flushes).
          if (!movedBack) {
            movedBack = true
            r74b.value = 'a'
          }
          return 'push'
        },
      },
    )
    // Trigger stopState first (with r74b='b' and s74b='c' so mode runs while lastRouteSlice='b'), then r74b flips back to 'a':
    s74b.value = 'c'
    r74b.value = 'b'
    await nextTick()
    ok(movedBack, 'M74 setup: mode ran inside stopState and flipped route back to a')
    deepStrictEqual(sent74b, ['a'], 'M74: stopRoute 1-tuple wrap must still fire when route returns to Vue oldValue a')
    strictEqual(s74b.value, 'a')
    release74?.()
    stop74b()
  }
})

// holds: package.vue-router-sync
test('R6 regressions: external navigation to same slice (changed unmanaged query/hash) supersedes pendingNav, plus M23/M24/M01/M10/M14/M15 mutants', async () => {
  const Stub = defineComponent({ setup: () => () => h('div') })

  // 1a. Real vue-router 4: external navigation to same slice with changed unmanaged query (`/threads/a?utm=1`)
  //     during a paused state push (`/threads/b`) updates state back to `'a'` and suppresses superseded `onError`.
  {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ name: 'detail', path: '/threads/:id', component: Stub }],
    })
    router.onError(() => {})
    let pauseB = false
    let rejectB
    router.beforeEach((to) => {
      if (pauseB && to.params.id === 'b') {
        pauseB = false
        return new Promise((_res, rej) => {
          rejectB = () => rej(new Error('superseded slow push b threw'))
        })
      }
      return true
    })
    await router.push('/threads/a')
    await router.isReady()
    const stateRef = ref('a')
    const errors = []
    const stop = useRouteSync(
      router,
      {
        state: stateRef,
        send: (id) => {
          stateRef.value = id
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ name: 'detail', params: { id } }),
        onError: (err) => errors.push(err),
      },
    )
    pauseB = true
    stateRef.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(rejectB !== undefined, 'push to b should be paused')
    await router.push('/threads/a?utm=1')
    await nextTick()
    strictEqual(stateRef.value, 'a', '1a: external /threads/a?utm=1 must supersede paused push b and pull state to a')
    strictEqual(router.currentRoute.value.fullPath, '/threads/a?utm=1')
    rejectB()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(errors.length, 0, '1a: superseded slow push b throw must not reach onError')
    stop()
  }

  // 1b. Real vue-router 4: external navigation to `/threads/b?retry=1` during a paused failed-commit rollback to
  //     `/threads/a` cancels the rollback and applies `'b'` (no permanent desync at quiescence).
  {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ name: 'detail', path: '/threads/:id', component: Stub }],
    })
    let pauseA = false
    let releaseA
    router.beforeEach((to) => {
      if (pauseA && to.params.id === 'a') {
        pauseA = false
        return new Promise((res) => {
          releaseA = () => res(true)
        })
      }
      return true
    })
    await router.push('/threads/a')
    await router.isReady()
    const stateRef = ref('a')
    let sends = 0
    const stop = useRouteSync(
      router,
      {
        state: stateRef,
        send: (id) => {
          sends++
          if (sends === 1) return Promise.reject(new Error('transient reject b'))
          stateRef.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ name: 'detail', params: { id } }),
      },
    )
    pauseA = true
    await router.push('/threads/b')
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(releaseA !== undefined, 'rollback to a should be paused')
    await router.push('/threads/b?retry=1')
    await nextTick()
    releaseA()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(stateRef.value, 'b', '1b: external /threads/b?retry=1 during paused rollback must apply')
    strictEqual(router.currentRoute.value.fullPath, '/threads/b?retry=1')
    strictEqual(sends, 2)
    stop()
  }

  // 1c. syncToRouter `!Object.is(actualRoute, startRoute)` check: when syncToRouter resumes BEFORE stopRoute flushes
  //     after an external navigation committed a new route object with the same projected slice (`b?retry=1`),
  //     syncToRouter treats it as an external navigation and applies `'b'` instead of stopping under `onAbort: 'stop'`.
  {
    let resolveReplace
    const cur = shallowRef({ id: 'a', q: '' })
    const stateRef = ref('a')
    let sends = 0
    const stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => {
          cur.value = { id: to, q: '' }
        },
        replace: () =>
          new Promise((res) => {
            resolveReplace = res
          }),
      },
      {
        state: stateRef,
        send: (id) => {
          sends++
          if (sends === 1) return Promise.reject(new Error('transient fail b'))
          stateRef.value = id
          return Promise.resolve()
        },
      },
      { readRoute: (r) => r.id, readState: (v) => v, toEvent: (v) => v, toLocation: (v) => v },
    )
    cur.value = { id: 'b', q: '' }
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(resolveReplace !== undefined)
    resolveReplace()
    cur.value = { id: 'b', q: 'retry=1' }
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(stateRef.value, 'b', '1c: syncToRouter must detect new route object via startRoute even for same slice')
    strictEqual(sends, 2)
    stop()
  }

  // M23, M24, and M15: syncToRouter `ownOutcome` guard when resuming before stopRoute flushes.
  {
    const runSyncResumeProbe = async (nextRoute) => {
      let resolveReplace
      const cur = shallowRef({ id: 'a' })
      const stateRef = ref('a')
      const sent = []
      const stop = useRouteSync(
        {
          currentRoute: cur,
          push: async (to) => {
            cur.value = { id: to }
          },
          replace: () =>
            new Promise((res) => {
              resolveReplace = res
            }),
        },
        {
          state: stateRef,
          send: (id) => {
            sent.push(id)
            if (sent.length === 1) return Promise.reject(new Error('fail b'))
            stateRef.value = id
            return Promise.resolve()
          },
        },
        {
          readRoute: (r) => {
            if (r === null || r === undefined) throw new TypeError('readRoute received nullish')
            return r.id
          },
          readState: (v) => v,
          toEvent: (v) => v,
          toLocation: (v) => v,
        },
      )
      cur.value = { id: 'b' }
      await nextTick()
      await new Promise((r) => setTimeout(r, 0))
      ok(resolveReplace !== undefined)
      resolveReplace()
      cur.value = nextRoute
      await nextTick()
      await new Promise((r) => setTimeout(r, 0))
      await nextTick()
      stop()
      return { state: stateRef.value, sent }
    }

    const r23 = await runSyncResumeProbe({ id: 'c', redirectedFrom: { id: 'a' } })
    deepStrictEqual(r23.sent, ['b'], 'M23: own rollback redirect must not re-send to failed store')
    strictEqual(r23.state, 'a')

    const r24 = await runSyncResumeProbe({ id: 'c', redirectedFrom: { id: 'x' } })
    deepStrictEqual(r24.sent, ['b', 'c'], 'M24: independent external redirect must apply')
    strictEqual(r24.state, 'c')

    const r15 = await runSyncResumeProbe({ id: 'c', redirectedFrom: null })
    deepStrictEqual(r15.sent, ['b', 'c'], 'M15: redirectedFrom: null must not pass null into readRoute')
    strictEqual(r15.state, 'c')
  }

  // M01 (`undefined` vs `{ a: 1 }` in isPlain), M10 (`Object.hasOwn` vs `in`), and M14 (`bound.send` returning `null`).
  {
    const r = shallowRef(undefined)
    let pushes = 0
    const s = shallowRef(undefined)
    const stop = useRouteSync(
      {
        currentRoute: r,
        push: async (v) => {
          pushes++
          r.value = v
        },
        replace: async (v) => {
          r.value = v
        },
      },
      {
        state: s,
        send: (v) => {
          s.value = v
          return null
        },
      },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    s.value = { a: 1 }
    await nextTick()
    strictEqual(pushes, 1, 'M01: undefined vs plain object compares cleanly')
    s.value = undefined
    await nextTick()
    strictEqual(pushes, 2)

    s.value = { x: 1 }
    await nextTick()
    strictEqual(pushes, 3)
    s.value = { toString: Object.prototype.toString }
    await nextTick()
    strictEqual(pushes, 4, 'M10: inherited prototype key must not match via `in`')

    r.value = 'from-route'
    await nextTick()
    strictEqual(s.value, 'from-route', 'M14: bound.send returning null works cleanly')
    stop()
  }
})

// holds: package.vue-router-sync
test('R7 mutant killers: stop() cancels stopRoute independently (E17), mode(next, prev, value) prev arg at all 5 sites (E11-E15), array index-0 and array-vs-string (M09/E02/E06/E07), and isPromiseLike/redirectedFromOf guards (M20/M21/M23)', async () => {
  // 1. E17: stop() cancels stopRoute WITHOUT calling scope.stop() and WITHOUT mutating state.
  {
    const cur = shallowRef('a')
    const stateRef = ref('a')
    let readRouteCalls = 0
    let sendCalls = 0
    const stop = useRouteSync(
      { currentRoute: cur, push: async () => {}, replace: async () => {} },
      {
        state: stateRef,
        send: (id) => {
          sendCalls++
          stateRef.value = id
        },
      },
      {
        readRoute: (x) => {
          readRouteCalls++
          return x
        },
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    stop()
    const readsAtStop = readRouteCalls
    cur.value = 'b'
    await nextTick()
    strictEqual(
      readRouteCalls,
      readsAtStop,
      'E17: stop() must cancel stopRoute so route mutation stops calling readRoute',
    )
    strictEqual(sendCalls, 0, 'E17: stop() must cancel stopRoute so route mutation never sends')
  }

  // 2. E11-E15: mode(next, prev, value) receives current committed routeSlice as `prev` at all 5 call sites:
  //    (a) stopState (E15), (b) finishRouteSend normalize (E13), (c) finishRouteSend user-move under allowNormalize=false (E14),
  //    (d) handleSendFailure rollback (E12), and (e) handleSendFailure onError recovery (E11).
  {
    // E15 (stopState): state moves a -> b while route is still a => prev must be 'a' (not 'b').
    const fake15 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const s15 = ref('a')
    const seen15 = []
    const stop15 = useRouteSync(
      fake15.router,
      { state: s15, send: (id) => void (s15.value = id) },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        mode: (next, prev) => {
          seen15.push([next, prev])
          return 'push'
        },
      },
    )
    s15.value = 'b'
    await nextTick()
    deepStrictEqual(seen15, [['b', 'a']], 'E15: stopState mode prev must be committed routeSlice a')
    stop15()

    // E13 (finishRouteSend allowNormalize=true): route moves a -> missing, state normalizes to null => prev must be 'missing' (not 'a').
    // E14 (finishRouteSend allowNormalize=false user-move): guard aborts replace(null), applyRoute('missing', false) pending,
    //      user moves state to 't-77', pending send resolves => prev must be 'missing' (not null).
    const fake13 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const s13 = ref({ id: 'a', tag: 'init' })
    const seen13 = []
    let resolvePending14
    let calls13 = 0
    const stop13 = useRouteSync(
      fake13.router,
      {
        state: s13,
        send: () => {
          calls13++
          if (calls13 === 1) {
            s13.value = { id: null, tag: 'notFound' }
            return Promise.resolve()
          }
          return new Promise((res) => {
            resolvePending14 = res
          })
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        mode: (next, prev, value) => {
          seen13.push([next, prev, value?.tag])
          return 'replace'
        },
      },
    )
    fake13.setNextDecision({ kind: 'abort' })
    fake13.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    deepStrictEqual(seen13, [[null, 'missing', 'notFound']], 'E13: normalization mode prev/value must match')
    s13.value = { id: 't-77', tag: 'user' }
    await nextTick()
    resolvePending14()
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    deepStrictEqual(
      seen13,
      [
        [null, 'missing', 'notFound'],
        ['t-77', 'missing', 'user'],
      ],
      'E14/S09: allowNormalize=false user-move mode prev and value must match',
    )
    stop13()

    // E12/S07 (handleSendFailure rollback): route moves a -> b, send rejects => mode receives (next='a', prev='b', value='a').
    const fake12 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const s12 = ref('a')
    const seen12 = []
    const stop12 = useRouteSync(
      fake12.router,
      { state: s12, send: () => Promise.reject(new Error('fail')) },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        mode: (next, prev, value) => {
          seen12.push([next, prev, value])
          return 'replace'
        },
      },
    )
    fake12.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    deepStrictEqual(seen12, [['a', 'b', 'a']], 'E12/S07: failed-commit rollback mode prev and value must match')
    stop12()

    // E11/S06 (handleSendFailure onError recovery back to lastStateSlice): route moves a -> b, earlier commit moves a -> mid,
    //      send rejects and onError sets state back to 'a' => mode receives (next='a', prev='b', value='a').
    const fake11 = makeFakeRouter({ id: 'a', panel: 'chat' })
    const s11 = ref('a')
    const seen11 = []
    let rej11
    const stop11 = useRouteSync(
      fake11.router,
      {
        state: s11,
        send: () =>
          new Promise((_res, r) => {
            rej11 = r
          }),
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
        onError: () => {
          s11.value = 'a'
        },
        mode: (next, prev, value) => {
          seen11.push([next, prev, value])
          return 'push'
        },
      },
    )
    fake11.setRoute({ id: 'b', panel: 'chat' })
    await nextTick()
    s11.value = 'mid'
    await nextTick()
    rej11(new Error('fail b'))
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    deepStrictEqual(seen11, [['a', 'b', 'a']], 'E11/S06: handleSendFailure recovery mode prev and value must match')
    stop11()
  }

  // 3. M09 (array index 0), E02 (top-level string vs 1-element array), E06 & E07 (nested array vs string in both directions).
  {
    const r = shallowRef(['a'])
    let pushes = 0
    const s = shallowRef(['a'])
    const stop = useRouteSync(
      {
        currentRoute: r,
        push: async (v) => {
          pushes++
          r.value = v
        },
        replace: async (v) => {
          r.value = v
        },
      },
      { state: s, send: (v) => void (s.value = v) },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    // M09: index 0 differs (`['a']` -> `['b']`).
    s.value = ['b']
    await nextTick()
    strictEqual(pushes, 1, 'M09: array differing at index 0 must emit 1 push')
    // E02: top-level array `['b']` -> matching 1-char string `'b'` and `'b'` -> `['b']`.
    s.value = 'b'
    await nextTick()
    strictEqual(pushes, 2, 'E02: [b] -> b must not compare equal')
    s.value = ['b']
    await nextTick()
    strictEqual(pushes, 3, 'E02: b -> [b] must not compare equal')
    // E06 & E07: nested `{ tag: ['a'] }` <-> `{ tag: 'a' }` (both directions).
    s.value = { tag: ['a'] }
    await nextTick()
    strictEqual(pushes, 4)
    s.value = { tag: 'a' }
    await nextTick()
    strictEqual(pushes, 5, 'E06: { tag: [a] } -> { tag: a } must not compare equal')
    s.value = { tag: ['a'] }
    await nextTick()
    strictEqual(pushes, 6, 'E07: { tag: a } -> { tag: [a] } must not compare equal')
    stop()
  }

  // 4. M20 (non-function `then` property on send return), M21 (`currentRoute === null` during rollback settle),
  //    and M23 (primitive `redirectedFrom: '/old'` never passed to `readRoute`).
  {
    // M20: bound.send returning an object with non-function `then: 1` must not be treated as a PromiseLike.
    const r20 = shallowRef('a')
    const s20 = ref('a')
    const stop20 = useRouteSync(
      { currentRoute: r20, push: async (v) => void (r20.value = v), replace: async (v) => void (r20.value = v) },
      {
        state: s20,
        send: (id) => {
          s20.value = id
          return Object.defineProperty({}, ['th', 'en'].join(''), { value: 1 })
        },
      },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    r20.value = 'b'
    await nextTick()
    strictEqual(s20.value, 'b', 'M20: non-function then property must not be awaited as a thenable')
    stop20()

    // M21: currentRoute becoming `null` when rollback settles does not throw in `redirectedFromOf`.
    let res21
    const r21 = shallowRef({ id: 'a' })
    const s21 = ref('a')
    let calls21 = 0
    const stop21 = useRouteSync(
      {
        currentRoute: r21,
        push: async (to) => void (r21.value = to ? { id: to } : null),
        replace: () =>
          new Promise((res) => {
            res21 = res
          }),
      },
      {
        state: s21,
        send: (id) => {
          calls21++
          if (calls21 === 1) return Promise.reject(new Error('fail b'))
          s21.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (x) => (x === null ? null : x.id),
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    r21.value = { id: 'b' }
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(res21 !== undefined)
    res21()
    r21.value = null
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(s21.value, null, 'M21: null currentRoute during rollback settle must not throw in redirectedFromOf')
    stop21()

    // M23: primitive `redirectedFrom: '/old'` is ignored by `redirectedFromOf` (never passed into `readRoute`).
    let res23
    const r23 = shallowRef({ id: 'a' })
    const s23 = ref('a')
    let calls23 = 0
    const stop23 = useRouteSync(
      {
        currentRoute: r23,
        push: async (to) => void (r23.value = { id: to }),
        replace: () =>
          new Promise((res) => {
            res23 = res
          }),
      },
      {
        state: s23,
        send: (id) => {
          calls23++
          if (calls23 === 1) return Promise.reject(new Error('fail b'))
          s23.value = id
          return Promise.resolve()
        },
      },
      {
        readRoute: (x) => {
          if (typeof x !== 'object' || x === null) throw new TypeError('readRoute received primitive')
          return x.id
        },
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
      },
    )
    r23.value = { id: 'b' }
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(res23 !== undefined)
    res23()
    r23.value = { id: 'c', redirectedFrom: '/old' }
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(s23.value, 'c', 'M23: primitive redirectedFrom must not be passed to readRoute')
    stop23()
  }

  // 5. R8 mutant killers: S12 (sync bound.send allowNormalize=false termination), S05 (syncToRouter echo suppression
  //    when actual === current), M94 (stopRoute preserves pendingNav when deferring on unflushed state), M32 (in-place
  //    route slice mutation when Object.is(actualRoute, startRoute) is true), and S02 (rejecting with undefined).
  {
    // S12: synchronous void-returning bound.send normalizing /missing -> null under aborted replace terminates in 1 replace.
    const fakeS12 = makeFakeRouter({ id: null, panel: 'chat' })
    const stateS12 = ref({ id: null, rev: 0 })
    let sendsS12 = 0
    const stopS12 = useRouteSync(
      fakeS12.router,
      {
        state: stateS12,
        send: (id) => {
          sendsS12++
          if (sendsS12 > 5) throw new Error('S12 infinite normalization loop')
          stateS12.value =
            id === 'missing' ? { id: null, rev: stateS12.value.rev + 1 } : { id, rev: stateS12.value.rev + 1 }
        },
      },
      {
        readRoute: (r) => readSingle(r.params.id),
        readState: (v) => v.id,
        toEvent: (id) => id,
        toLocation: (id) => ({ id, panel: 'chat' }),
      },
    )
    fakeS12.setNextDecision({ kind: 'abort' })
    fakeS12.setRoute({ id: 'missing', panel: 'chat' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(fakeS12.counts.replaces, 1, 'S12: sync bound.send aborted normalization must terminate in 1 replace')
    strictEqual(sendsS12, 2, 'S12: sync bound.send aborted normalization must send at most twice')
    stopS12()

    // S05: A -> B (slow) -> A cancels B via replace('a') while currentRoute stays 'a' (so stopRoute never fires and
    // syncToRouter reaches `if (!same(actual, current))` with actual === current === 'a'): must emit 0 echoes.
    const curS05 = shallowRef('a')
    const stateS05 = ref('a')
    let releasePushS05
    let toEventCallsS05 = 0
    let sendCallsS05 = 0
    const stopS05 = useRouteSync(
      {
        currentRoute: curS05,
        push: () =>
          new Promise((res) => {
            releasePushS05 = res
          }),
        replace: async () => {},
      },
      {
        state: stateS05,
        send: (id) => {
          sendCallsS05++
          stateS05.value = id
        },
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => {
          toEventCallsS05++
          return x
        },
        toLocation: (x) => x,
      },
    )
    stateS05.value = 'b'
    await nextTick()
    ok(releasePushS05 !== undefined)
    stateS05.value = 'a'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    releasePushS05()
    await nextTick()
    strictEqual(toEventCallsS05, 0, 'S05: syncToRouter with actual === current must not echo toEvent')
    strictEqual(sendCallsS05, 0, 'S05: syncToRouter with actual === current must not echo bound.send')
    stopS05()

    // M94: when stopRoute defers via `!same(current, lastStateSlice)` with `!same(next, current)`, pendingNav stays intact.
    const curM94 = shallowRef('a')
    const stateM94 = ref('a')
    let releasePushM94
    const stopM94 = useRouteSync(
      {
        currentRoute: curM94,
        push: () =>
          new Promise((res) => {
            releasePushM94 = res
          }),
        replace: async (to) => {
          curM94.value = to
        },
      },
      {
        state: stateM94,
        send: (id) => {
          stateM94.value = id
        },
      },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    // Start paused push a -> b (pendingNav = tokenB).
    stateM94.value = 'b'
    await nextTick()
    ok(releasePushM94 !== undefined)
    // Register a route watcher that reverts state 'd' -> 'b' right after stopRoute defers and before stopState runs.
    const { watch } = await import('vue')
    const stopRevertM94 = watch(
      () => curM94.value,
      () => {
        if (stateM94.value === 'd') stateM94.value = 'b'
      },
    )
    curM94.value = 'c'
    stateM94.value = 'd'
    await nextTick()
    // Now state is 'b' (stopState skipped), route is 'c'; settle paused push('b') -> syncToRouter MUST still own pendingNav!
    releasePushM94()
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(
      stateM94.value,
      'c',
      'M94: deferred stopRoute must keep pendingNav intact so syncToRouter converges to c',
    )
    stopRevertM94()
    stopM94()

    // M32: in-place mutation of a reactive `currentRoute = ref({ id: 'a' })` (same object reference as startRoute,
    // changed projected slice) when syncToRouter resumes before stopRoute still counts as routeChanged -> applies 'c'.
    let resolveM32
    const curM32 = ref({ id: 'a' })
    const stateM32 = ref('a')
    let callsM32 = 0
    const stopM32 = useRouteSync(
      {
        currentRoute: curM32,
        push: async (to) => {
          curM32.value.id = to
        },
        replace: () =>
          new Promise((res) => {
            resolveM32 = res
          }),
      },
      {
        state: stateM32,
        send: (id) => {
          callsM32++
          if (callsM32 === 1) return Promise.reject(new Error('fail b'))
          stateM32.value = id
          return Promise.resolve()
        },
      },
      { readRoute: (r) => r.id, readState: (v) => v, toEvent: (v) => v, toLocation: (v) => v },
    )
    curM32.value.id = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    ok(resolveM32 !== undefined)
    resolveM32()
    // Mutate in place (Object.is(actualRoute, startRoute) === true, but slice changed 'b' -> 'c'):
    curM32.value.id = 'c'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(
      stateM32.value,
      'c',
      'M32: in-place route slice change must be detected by !same(actual, lastRouteSlice)',
    )
    stopM32()

    // S02: router.push rejecting with `undefined` still invokes `onError(undefined)` (boxed `caught`).
    const curS02 = shallowRef('a')
    const stateS02 = ref('a')
    const errorsS02 = []
    const stopS02 = useRouteSync(
      {
        currentRoute: curS02,
        push: () => Promise.reject(undefined),
        replace: async (to) => void (curS02.value = to),
      },
      {
        state: stateS02,
        send: (id) => void (stateS02.value = id),
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
        onError: (err) => errorsS02.push(err),
      },
    )
    stateS02.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(errorsS02.length, 1, 'S02: navigation rejecting with undefined must still invoke onError')
    strictEqual(errorsS02[0], undefined)
    stopS02()
  }
})

test('R9 regressions: toEvent/onError throws after deferred pendingSend state flush never wedge sync, plus S02 mutant', async (t) => {
  // 1a. Real watermark store + Row 9 vueBinding + real vue-router 4:
  // A state update publishes while `pendingSend` is active (deferring `stopState`), then a route change causes
  // `toEvent` to throw synchronously. `lastStateSlice` must sync so neither future routes nor return state moves wedge.
  {
    const ctrl = makeControllableStore({ watermark: true, syncsLater: true })
    const sys = system({ store: ctrl.store, clock: manualClock(), onDefect: () => {} })
    t.after(() => sys.close())
    sys.start('threads', threadsSurface, { selectedId: 't-1', panel: 'chat' })
    ctrl.flushSync()
    await sys.settled()

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'list', component: { render: () => null } },
        { path: '/threads/:id', name: 'detail', component: { render: () => null } },
      ],
    })
    await router.push('/threads/t-1')
    await router.isReady()

    const binding = vueBinding()
    const caughtErrors = []
    let bound
    const App = defineComponent({
      setup() {
        bound = binding.useState('threads')
        useRouteSync(router, bound, {
          readRoute: (r) => ({ id: r.name === 'detail' ? readSingle(r.params.id) : null, panel: 'chat' }),
          readState: (v) => ({ id: v.data.selectedId, panel: v.data.panel }),
          toEvent: ({ id, panel }) => {
            if (id === 'bad') throw new Error('bad route slice')
            return { type: 'ROUTE_SYNCED', id, panel }
          },
          toLocation: ({ id }) => (id === null ? { name: 'list' } : { name: 'detail', params: { id } }),
        })
        return () => null
      },
    })
    const app = createApp(App)
    app.config.errorHandler = (err) => {
      caughtErrors.push(err)
    }
    binding.provide(app, sys)
    app.use(router)
    app.mount({ tag: 'host', children: [] })
    t.after(() => app.unmount())
    await nextTick()

    // Queue OPEN('t-2') and LOCK without syncing yet.
    const pOpen = bound.send({ type: 'OPEN', id: 't-2', panel: 'chat' })
    const pLock = bound.send({ type: 'LOCK' })
    const lockCommit = ctrl.store.committed()
    // Navigate to /threads/t-3 -> sets pendingSend (ignored once LOCK commits).
    await router.push('/threads/t-3')
    await nextTick()
    // Sync only through LOCK so bound.state publishes 't-2' while pendingSend is still in flight (`stopState` deferred).
    ctrl.flushSync(lockCommit)
    await Promise.all([pOpen, pLock])
    await nextTick()
    strictEqual(bound.state.value.data.selectedId, 't-2')

    // Navigate to /threads/bad -> applyRoute clears pendingSend, then toEvent throws synchronously.
    await router.push('/threads/bad')
    await nextTick()
    strictEqual(caughtErrors.length, 1, '1a: synchronous toEvent throw must still propagate')
    strictEqual(caughtErrors[0]?.message, 'bad route slice')

    // Flush remaining commits and UNLOCK; state is now open at 't-2'.
    ctrl.flushSync()
    const pUnlock = bound.send({ type: 'UNLOCK' })
    ctrl.flushSync()
    await pUnlock
    await nextTick()

    // Next route change MUST move state to 't-4' (not be dropped by stale lastStateSlice).
    await router.push('/threads/t-4')
    await nextTick()
    ctrl.flushSync()
    await sys.settled()
    await nextTick()
    strictEqual(bound.state.value.data.selectedId, 't-4', '1a: subsequent route change must not be wedged')
    strictEqual(router.currentRoute.value.params.id, 't-4')

    // Return state move back to old stale slice ('t-1') MUST update route too.
    const pBack = bound.send({ type: 'OPEN', id: 't-1', panel: 'chat' })
    ctrl.flushSync()
    await pBack
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(bound.state.value.data.selectedId, 't-1')
    strictEqual(router.currentRoute.value.params.id, 't-1', '1a: return state move to stale slice must update route')
  }

  // 1b(i). `onError` throwing in `handleSendFailure` after state moved during an earlier `pendingSend`
  // must propagate the error and sync `lastStateSlice = beforeErrorSlice` so future route moves work.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    const sent = []
    const caught = []
    const App = defineComponent({
      setup() {
        useRouteSync(
          {
            currentRoute: cur,
            push: async (to) => {
              cur.value = to
            },
            replace: async (to) => {
              cur.value = to
            },
          },
          {
            state,
            send: (id) => {
              sent.push(id)
              if (id === 'b') return new Promise(() => {})
              if (id === 'bad') throw new Error('commit failed')
              state.value = id
            },
          },
          {
            readRoute: (x) => x,
            readState: (x) => x,
            toEvent: (x) => x,
            toLocation: (x) => x,
            onError: () => {
              throw new Error('onError boom')
            },
          },
        )
        return () => null
      },
    })
    const app = createApp(App)
    app.config.errorHandler = (err) => {
      caught.push(err)
    }
    app.mount({ tag: 'host', children: [] })
    t.after(() => app.unmount())

    // Route -> 'b' starts async pendingSend.
    cur.value = 'b'
    await nextTick()
    // State publishes 'c' while pendingSend is active (`stopState` deferred; lastStateSlice remains 'a').
    state.value = 'c'
    await nextTick()
    // Route -> 'bad' supersedes pendingSend and fails bound.send synchronously -> handleSendFailure calls throwing onError.
    cur.value = 'bad'
    await nextTick()
    strictEqual(caught.length, 1, '1b(i): onError throw must propagate')
    strictEqual(caught[0]?.message, 'onError boom')

    // Subsequent route move to 'd' MUST NOT be dropped.
    cur.value = 'd'
    await nextTick()
    strictEqual(state.value, 'd', '1b(i): route move after onError throw must not be wedged')
    deepStrictEqual(sent, ['b', 'bad', 'd'])
  }

  // 1b(i-return). Same `onError` throw in `handleSendFailure`, followed immediately by state returning to stale 'a'.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    const pushes = []
    const caught = []
    const App = defineComponent({
      setup() {
        useRouteSync(
          {
            currentRoute: cur,
            push: async (to) => {
              pushes.push(to)
              cur.value = to
            },
            replace: async (to) => {
              cur.value = to
            },
          },
          {
            state,
            send: (id) => {
              if (id === 'b') return new Promise(() => {})
              if (id === 'bad') throw new Error('commit failed')
              state.value = id
            },
          },
          {
            readRoute: (x) => x,
            readState: (x) => x,
            toEvent: (x) => x,
            toLocation: (x) => x,
            onError: () => {
              throw new Error('onError boom return')
            },
          },
        )
        return () => null
      },
    })
    const app = createApp(App)
    app.config.errorHandler = (err) => {
      caught.push(err)
    }
    app.mount({ tag: 'host', children: [] })
    t.after(() => app.unmount())

    cur.value = 'b'
    await nextTick()
    state.value = 'c'
    await nextTick()
    cur.value = 'bad'
    await nextTick()
    strictEqual(caught.length, 1)

    // State moves from 'c' back to stale 'a' -> MUST push 'a' to router.
    state.value = 'a'
    await nextTick()
    strictEqual(
      cur.value,
      'a',
      '1b(i-return): state return to old lastStateSlice after onError throw must update route',
    )
    deepStrictEqual(pushes, ['a'])
  }

  // 1b(ii). `onError` synchronously mutates state ('c' -> 'e') AND then throws:
  // syncing `lastStateSlice = beforeErrorSlice` (NOT post-error `readState(bound.state.value)`) ensures
  // the queued `stopState` for 'e' still fires and drives the router to 'e'.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    const pushes = []
    const caught = []
    const App = defineComponent({
      setup() {
        useRouteSync(
          {
            currentRoute: cur,
            push: async (to) => {
              pushes.push(to)
              cur.value = to
            },
            replace: async (to) => {
              cur.value = to
            },
          },
          {
            state,
            send: (id) => {
              if (id === 'b') return new Promise(() => {})
              if (id === 'bad') throw new Error('commit failed')
              state.value = id
            },
          },
          {
            readRoute: (x) => x,
            readState: (x) => x,
            toEvent: (x) => x,
            toLocation: (x) => x,
            onError: () => {
              state.value = 'e'
              throw new Error('onError mutated then threw')
            },
          },
        )
        return () => null
      },
    })
    const app = createApp(App)
    app.config.errorHandler = (err) => {
      caught.push(err)
    }
    app.mount({ tag: 'host', children: [] })
    t.after(() => app.unmount())

    cur.value = 'b'
    await nextTick()
    state.value = 'c'
    await nextTick()
    cur.value = 'bad'
    await nextTick()
    strictEqual(caught.length, 1)
    strictEqual(caught[0]?.message, 'onError mutated then threw')
    strictEqual(cur.value, 'e', '1b(ii): state mutation before onError throw must still be synced by stopState')
    deepStrictEqual(pushes, ['e'])
  }

  // 2 (S02 at vue-router.ts:291): same-tick external route change to 'c' + state move 'b' -> 'c' while a slow
  // router.push('b') is pending. `stopRoute` runs first and must clear `pendingNav` via `same(next, current)`
  // (NOT `same(next, lastStateSlice)`), so `stopState` emits zero spurious `router.replace('c')` and the
  // superseded push('b') rejecting fires zero `onError`.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let pushes = 0
    let replaces = 0
    let rejectPushB
    const errors = []
    const stop = useRouteSync(
      {
        currentRoute: cur,
        push: () => {
          pushes++
          return new Promise((_res, rej) => {
            rejectPushB = rej
          })
        },
        replace: async (to) => {
          replaces++
          cur.value = to
        },
      },
      { state, send: (id) => void (state.value = id) },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => x,
        onError: (err) => errors.push(err),
      },
    )

    // Move state 'a' -> 'b' with paused router.push('b') (lastStateSlice = 'b', pendingNav = tokenB).
    state.value = 'b'
    await nextTick()
    strictEqual(pushes, 1)
    strictEqual(replaces, 0)
    ok(rejectPushB !== undefined)

    // Same tick: external route lands on 'c' AND state moves 'b' -> 'c' (route mutates first -> stopRoute flushes first).
    cur.value = 'c'
    state.value = 'c'
    await nextTick()
    strictEqual(pushes, 1, 'S02: no extra push')
    strictEqual(
      replaces,
      0,
      'S02: stopRoute must clear pendingNav via same(next, current) so stopState does not replace',
    )

    // Rejecting the superseded slow push('b') must not fire onError.
    rejectPushB(new Error('stale push b failed'))
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    strictEqual(errors.length, 0, 'S02: superseded push rejection must not fire onError')
    strictEqual(cur.value, 'c')
    strictEqual(state.value, 'c')
    stop()
  }
})

// holds: package.vue-router-sync
test('R10 regressions: already-stopped EffectScope, mount-time equal throw cleanup, and stop() inside mode/toLocation/toEvent/equal', async () => {
  // 1a. Already-stopped EffectScope (`scope.active === false`) returns a no-op without reading, sending, or leaking watchers.
  {
    const cur = shallowRef('b')
    const state = ref('a')
    let reads = 0
    let sends = 0
    let navs = 0
    const scope = effectScope()
    const stop = scope.run(() => {
      scope.stop()
      return useRouteSync(
        {
          currentRoute: cur,
          push: async (to) => {
            navs++
            cur.value = to
          },
          replace: async (to) => {
            navs++
            cur.value = to
          },
        },
        {
          state,
          send: (v) => {
            sends++
            state.value = v
          },
        },
        {
          readRoute: (x) => {
            reads++
            return x
          },
          readState: (x) => {
            reads++
            return x
          },
          toEvent: (x) => x,
          toLocation: (x) => x,
        },
      )
    })
    strictEqual(reads, 0, '1a: inactive scope must not run initial reads')
    strictEqual(sends, 0, '1a: inactive scope must not fire mount-time send')
    state.value = 'c'
    cur.value = 'd'
    await nextTick()
    strictEqual(navs, 0, '1a: inactive scope must not leak state watcher')
    strictEqual(sends, 0, '1a: inactive scope must not leak route watcher')
    stop()
  }

  // 1b. Scope stopped during initial `readState`/`readRoute` must not register leaked watchers or fire mount-time send.
  {
    const cur = shallowRef('b')
    const state = ref('a')
    let sends = 0
    let navs = 0
    const scope = effectScope()
    const stop = scope.run(() =>
      useRouteSync(
        {
          currentRoute: cur,
          push: async (to) => {
            navs++
            cur.value = to
          },
          replace: async (to) => {
            navs++
            cur.value = to
          },
        },
        {
          state,
          send: (v) => {
            sends++
            state.value = v
          },
        },
        {
          readRoute: (x) => x,
          readState: (x) => {
            scope.stop()
            return x
          },
          toEvent: (x) => x,
          toLocation: (x) => x,
        },
      ),
    )
    strictEqual(sends, 0, '1b: scope disposed during initial read must not fire mount-time send')
    state.value = 'c'
    cur.value = 'd'
    await nextTick()
    strictEqual(navs, 0, '1b: scope disposed during initial read must not leak state watcher')
    strictEqual(sends, 0, '1b: scope disposed during initial read must not leak route watcher')
    stop()
  }

  // 2. Synchronous throw from `spec.equal` during mount-time reconciliation cleans up both watchers (no leak).
  {
    const cur = shallowRef('b')
    const state = ref('a')
    let navs = 0
    let sends = 0
    let equalCalls = 0
    let threw = false
    try {
      useRouteSync(
        {
          currentRoute: cur,
          push: async (to) => {
            navs++
            cur.value = to
          },
          replace: async (to) => {
            navs++
            cur.value = to
          },
        },
        {
          state,
          send: (v) => {
            sends++
            state.value = v
          },
        },
        {
          readRoute: (x) => x,
          readState: (x) => x,
          equal: (a, b) => {
            equalCalls++
            if (equalCalls === 1) throw new Error('mount equal boom')
            return a === b
          },
          toEvent: (x) => x,
          toLocation: (x) => x,
        },
      )
    } catch (err) {
      threw = err instanceof Error && err.message === 'mount equal boom'
    }
    strictEqual(threw, true, '2: mount-time equal throw must propagate')
    state.value = 'c'
    cur.value = 'd'
    await nextTick()
    strictEqual(navs, 0, '2: mount-time equal throw must clean up state watcher')
    strictEqual(sends, 0, '2: mount-time equal throw must clean up route watcher')
  }

  // 3a. Calling `stop()` inside `mode` suppresses `toLocation` and `router.push`/`replace`.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let toLocations = 0
    let navs = 0
    let stop
    stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => {
          navs++
          cur.value = to
        },
        replace: async (to) => {
          navs++
          cur.value = to
        },
      },
      { state, send: (v) => void (state.value = v) },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => {
          toLocations++
          return x
        },
        mode: () => {
          stop()
          return 'push'
        },
      },
    )
    state.value = 'b'
    await nextTick()
    strictEqual(toLocations, 0, '3a: stop() inside mode must not call toLocation')
    strictEqual(navs, 0, '3a: stop() inside mode must not dispatch router navigation')
  }

  // 3b. Calling `stop()` inside `toLocation` suppresses `router.push`/`replace`.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let navs = 0
    let stop
    stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => {
          navs++
          cur.value = to
        },
        replace: async (to) => {
          navs++
          cur.value = to
        },
      },
      { state, send: (v) => void (state.value = v) },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => x,
        toLocation: (x) => {
          stop()
          return x
        },
      },
    )
    state.value = 'b'
    await nextTick()
    strictEqual(navs, 0, '3b: stop() inside toLocation must not dispatch router navigation')
  }

  // 3c. Calling `stop()` inside `toEvent` suppresses `bound.send`.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let sends = 0
    let stop
    stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => void (cur.value = to),
        replace: async (to) => void (cur.value = to),
      },
      {
        state,
        send: (v) => {
          sends++
          state.value = v
        },
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        toEvent: (x) => {
          stop()
          return x
        },
        toLocation: (x) => x,
      },
    )
    cur.value = 'b'
    await nextTick()
    strictEqual(sends, 0, '3c: stop() inside toEvent must not call bound.send')
  }

  // 3d. Calling `stop()` inside `equal` (e.g. during `stopRoute`) suppresses `toEvent` and `bound.send`.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let toEvents = 0
    let sends = 0
    let stop
    stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => void (cur.value = to),
        replace: async (to) => void (cur.value = to),
      },
      {
        state,
        send: (v) => {
          sends++
          state.value = v
        },
      },
      {
        readRoute: (x) => x,
        readState: (x) => x,
        equal: (a, b) => {
          if (a === 'b') stop()
          return a === b
        },
        toEvent: (x) => {
          toEvents++
          return x
        },
        toLocation: (x) => x,
      },
    )
    cur.value = 'b'
    await nextTick()
    strictEqual(toEvents, 0, '3d: stop() inside equal must not call toEvent')
    strictEqual(sends, 0, '3d: stop() inside equal must not call bound.send')
  }

  // 4a (M99): standalone stop() cancels stopState independently (zero post-stop readState/mode calls).
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let readStates = 0
    let modeCalls = 0
    const stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => void (cur.value = to),
        replace: async (to) => void (cur.value = to),
      },
      { state, send: (v) => void (state.value = v) },
      {
        readRoute: (x) => x,
        readState: (x) => {
          readStates++
          return x
        },
        toEvent: (x) => x,
        toLocation: (x) => x,
        mode: () => {
          modeCalls++
          return 'push'
        },
      },
    )
    stop()
    const readStatesAfterStop = readStates
    state.value = 'b'
    await nextTick()
    strictEqual(readStates, readStatesAfterStop, 'M99: stop() must cancel stopState watcher so readState does not run')
    strictEqual(modeCalls, 0, 'M99: stop() must cancel stopState watcher so mode does not run')
  }

  // 4b (M36): stop() inside handleSendFailure onError exits immediately without running readState/readRoute/mode.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let stopped = false
    let postStopReads = 0
    let postStopModes = 0
    let stop
    stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => void (cur.value = to),
        replace: async (to) => void (cur.value = to),
      },
      { state, send: () => Promise.reject(new Error('fail')) },
      {
        readRoute: (x) => {
          if (stopped) postStopReads++
          return x
        },
        readState: (x) => {
          if (stopped) postStopReads++
          return x
        },
        toEvent: (x) => x,
        toLocation: (x) => x,
        mode: () => {
          if (stopped) postStopModes++
          return 'replace'
        },
        onError: () => {
          stopped = true
          stop()
        },
      },
    )
    cur.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(stopped, true)
    strictEqual(postStopReads, 0, 'M36: handleSendFailure must return immediately after onError calls stop()')
    strictEqual(postStopModes, 0, 'M36: handleSendFailure must not call mode after onError calls stop()')
  }

  // 4c (M21): stop() inside syncToRouter onError exits immediately without running post-stop readState/readRoute.
  {
    const cur = shallowRef('a')
    const state = ref('a')
    let stopped = false
    let postStopReads = 0
    let stop
    stop = useRouteSync(
      {
        currentRoute: cur,
        push: () => Promise.reject(new Error('nav fail')),
        replace: async (to) => void (cur.value = to),
      },
      { state, send: (v) => void (state.value = v) },
      {
        readRoute: (x) => {
          if (stopped) postStopReads++
          return x
        },
        readState: (x) => {
          if (stopped) postStopReads++
          return x
        },
        toEvent: (x) => x,
        toLocation: (x) => x,
        onError: () => {
          stopped = true
          stop()
        },
      },
    )
    state.value = 'b'
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    strictEqual(stopped, true)
    strictEqual(postStopReads, 0, 'M21: syncToRouter must return immediately after onError calls stop()')
  }

  // 4d (B03): sameArray distinguishes [undefined] from [] (a.length > b.length with trailing undefined).
  {
    const cur = shallowRef([])
    const state = shallowRef([])
    let navs = 0
    const stop = useRouteSync(
      {
        currentRoute: cur,
        push: async (to) => {
          navs++
          cur.value = to
        },
        replace: async (to) => {
          navs++
          cur.value = to
        },
      },
      { state, send: (v) => void (state.value = v) },
      { readRoute: (x) => x, readState: (x) => x, toEvent: (x) => x, toLocation: (x) => x },
    )
    state.value = [undefined]
    await nextTick()
    strictEqual(navs, 1, 'B03: [undefined] vs [] must compare unequal in sameArray')
    strictEqual(cur.value.length, 1)
    stop()
  }
})
