// Superseding latest-wins bidirectional URL <-> state reconciliation for Vue routers.
//
// Keeps state definitions pure and router-free: the shell boots from `router.isReady()` via `given` and
// `initial(data)`, and calls `useRouteSync(router, bound, spec)` once (either in `setup()` for automatic
// `onScopeDispose` teardown, or at app bootstrap right after `await router.isReady()`). Structurally typed against
// any router offering `currentRoute`, `push`, and `replace` (such as `vue-router` 4/5 or typed `unplugin-vue-router`),
// with `vue` as its only external runtime dependency.
import { getCurrentScope, onScopeDispose, toRaw, watch, type Ref } from 'vue'
import { observeDelivery, type Delivery } from '../host/delivery.ts'

/** Structural subset of a router (such as `vue-router`'s `Router`) needed for bidirectional sync. */
export interface RouteSyncRouter<Route = unknown, To = unknown> {
  readonly currentRoute: Readonly<Ref<Route>>
  push(to: To): Promise<unknown>
  replace(to: To): Promise<unknown>
}

/** Structural subset of `@apackdev/state/vue`'s `Bound<V, E, S>` (or any reactive `{ state, send }` surface). */
export interface RouteSyncBound<V, E> {
  readonly state: Readonly<Ref<V>>
  send(event: E): void | Promise<unknown>
}

/**
 * Projection and reconciliation contract between a reactive router and a running state surface.
 *
 * When provided, `equal` must be an equivalence relation over `Slice` (reflexive, symmetric, transitive). When
 * omitted, a built-in shallow equality check compares primitives, flat arrays, and flat plain objects (including
 * array-valued fields such as multi-value query params).
 */
export interface RouteSyncSpec<V, E, Slice, Route, To> {
  /** Parse the URL-owned slice atomically from the current route. */
  readonly readRoute: (this: void, route: NoInfer<Route>) => Slice
  /** Project the same slice from the state snapshot. */
  readonly readState: (this: void, value: NoInfer<V>) => Slice
  /** Optional structural equality between two slices (defaults to shallow equality over primitives, arrays, and records). */
  readonly equal?: (this: void, a: NoInfer<Slice>, b: NoInfer<Slice>) => boolean
  /** Build the event that applies a route change into the state. */
  readonly toEvent: (this: void, slice: NoInfer<Slice>) => E
  /**
   * Build the target router location for a state-driven slice change.
   * `route` is the current route, allowing callers to carry forward unmanaged query parameters or hash fragments.
   */
  readonly toLocation: (this: void, slice: NoInfer<Slice>, route: NoInfer<Route>) => To
  /**
   * Choose `'push'` (default for state-driven moves) or `'replace'` (default for route-driven normalizations,
   * such as `list -> notFound` or `detail -> notFound`, and failed-commit route rollbacks). `prev` is the current
   * committed route slice.
   */
  readonly mode?: (this: void, next: NoInfer<Slice>, prev: NoInfer<Slice>, value: NoInfer<V>) => 'push' | 'replace'
  /** Optional error sink when the active navigation or route-driven send rejects (suppressed after disposal or superseding). */
  readonly onError?: (this: void, error: unknown) => void
}

type ApplyPolicy = 'apply' | 'apply-no-normalize' | 'apply-once'
type AbortPolicy = ApplyPolicy | 'stop'

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const sameArray = (a: readonly unknown[], b: readonly unknown[]): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

/** Read projected fields in the watcher and retain their values independently of a live mirror's identity. */
const shallowSnapshot = <T>(value: T): T => {
  if (Array.isArray(value)) return value.slice() as T
  if (!isPlain(value)) return value
  const copy = { ...value } as Record<string, unknown>
  if (Object.getPrototypeOf(value) === null) Object.setPrototypeOf(copy, null)
  for (const key of Object.keys(copy)) {
    const field = copy[key]
    if (Array.isArray(field)) copy[key] = field.slice()
  }
  return copy as T
}

/** Shallow equivalence relation over primitives, flat arrays, and flat plain objects (with 1-level array fields). */
const shallowEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && sameArray(a, b)
  if (!isPlain(a) || !isPlain(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(b, key)) return false
    const av = a[key]
    const bv = b[key]
    if (Object.is(av, bv)) continue
    if (Array.isArray(av) && Array.isArray(bv) && sameArray(av, bv)) continue
    return false
  }
  return true
}

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === 'object' || typeof value === 'function') &&
  value !== null &&
  typeof (value as { readonly then?: unknown }).then === 'function'

const redirectedFromOf = <Route>(route: Route): Route | undefined => {
  if (typeof route === 'object' && route !== null && 'redirectedFrom' in route) {
    const from: unknown = (route as { readonly redirectedFrom?: unknown }).redirectedFrom
    if (typeof from === 'object' && from !== null) return from as Route
  }
  return undefined
}

/**
 * Reconciles a reactive router bidirectionally with a running `@apackdev/state/vue` surface using superseding
 * latest-wins semantics.
 *
 * - Waits on the promise `bound.send` returns, so hosts that commit asynchronously (such as a store with a durability
 *   watermark) converge once the commit becomes durable; a rejected commit puts the route back to what the state says.
 * - Detects route-driven normalizations through the underlying snapshot identity (`toRaw(bound.state.value)`), which
 *   changes whenever the committed snapshot changes even though per-field tracking keeps `bound.state.value` itself
 *   the same proxy reference. A state that ignores an event (keeping the same raw snapshot) never fights the router;
 *   a handler that normalizes a bad URL back to the previous slice changes `at` or a data field so the URL is replaced.
 *
 * Returns a `stop()` handle that cancels both watchers and suppresses any subsequent in-flight settlement; when called
 * inside an active Vue effect scope (such as component `setup()`), `stop` is also registered with `onScopeDispose`.
 */
export function useRouteSync<V, const E, const Slice, Route, const To>(
  router: RouteSyncRouter<Route, To>,
  bound: RouteSyncBound<V, E>,
  spec: RouteSyncSpec<V, E, Slice, Route, To>,
): () => void {
  const scope = getCurrentScope()
  if (scope !== undefined && !scope.active) return () => {}
  const { readRoute: projectRoute, readState: projectState, equal, toEvent, toLocation, mode, onError } = spec
  const readRoute = equal === undefined ? (route: Route) => shallowSnapshot(projectRoute(route)) : projectRoute
  const readState = equal === undefined ? (value: V) => shallowSnapshot(projectState(value)) : projectState
  const same = equal ?? shallowEqual
  let active = true
  let pendingNav: { readonly target: Slice; readonly onAbort: AbortPolicy; readonly startRoute: Route } | undefined
  let pendingSend: object | undefined
  let lastStateSlice = readState(bound.state.value)
  let lastRouteSlice = readRoute(router.currentRoute.value)
  if (scope !== undefined && !scope.active) return () => {}

  const syncToRouter = async (slice: Slice, replace: boolean, onAbort: AbortPolicy = 'apply'): Promise<void> => {
    if (!active) return
    const startRoute = router.currentRoute.value
    const token = (pendingNav = { target: slice, onAbort, startRoute })
    let caught: { readonly error: unknown } | undefined
    try {
      const loc = toLocation(slice, startRoute)
      if (token !== pendingNav) return
      await (replace ? router.replace(loc) : router.push(loc))
    } catch (error) {
      caught = { error }
    }
    if (token !== pendingNav) return
    pendingNav = undefined
    if (caught) {
      onError?.(caught.error)
      if (!active) return
    }
    // If state already moved ahead of lastStateSlice synchronously (e.g. `onError` sent a recovery event
    // or a concurrent microtask called `send` before Vue's pre-flush state watcher), let the state watcher dispatch it.
    const current = readState(bound.state.value)
    if (!same(current, lastStateSlice)) return
    // No newer state intent: pull state back to the actual route whenever they disagree
    // (covers guard aborts, redirects, redirects back to the current route, cancelled navs, and rejections).
    // Preserve `onAbort` (`'apply-no-normalize'` / `'stop'`) only when the route stayed unchanged (aborted/rejected
    // in place) or was redirected from `slice`; an independent external navigation that updated `currentRoute` (even
    // to the same projected slice with different unmanaged query/hash) supersedes `onAbort` and applies normally.
    const actualRoute = router.currentRoute.value
    const actual = readRoute(actualRoute)
    const routeChanged = !same(actual, lastRouteSlice) || !Object.is(actualRoute, startRoute)
    lastRouteSlice = actual
    if (!same(actual, current)) {
      const from = redirectedFromOf(actualRoute)
      const ownOutcome = !routeChanged || (from !== undefined && same(readRoute(from), slice))
      if (!ownOutcome) applyRoute(actual)
      else if (onAbort !== 'stop') applyRoute(actual, onAbort)
    }
  }

  const handleSendFailure = (error: unknown, allowRevert: boolean): void => {
    const beforeErrorSlice = readState(bound.state.value)
    if (onError !== undefined) {
      try {
        onError(error)
      } catch (err) {
        // Sync `lastStateSlice` to the pre-error state slice before rethrowing so any state update whose `stopState`
        // was deferred during `pendingSend` cannot leave `lastStateSlice` stale, while preserving any synchronous
        // state mutation made by `onError` before throwing so `stopState` still drives the router to it.
        lastStateSlice = beforeErrorSlice
        throw err
      }
      if (!active) return
    }
    const afterErrorValue = bound.state.value
    const current = readState(afterErrorValue)
    const onErrorChangedSlice = !same(current, beforeErrorSlice)
    // If `onError` synchronously changed the projected slice away from both its pre-error value and `lastStateSlice`,
    // `stopState` is guaranteed to fire (even under per-field tracking) and drive the router. An unrelated field
    // update (which leaves `readState` unchanged) will not trigger `stopState`, so we reconcile the route here.
    if (onErrorChangedSlice && !same(current, lastStateSlice)) return
    const prevStateSlice = lastStateSlice
    lastStateSlice = current
    const routeSlice = readRoute(router.currentRoute.value)
    // If a newer external route change already arrived in this tick before `stopRoute` flushed, leave `lastRouteSlice`
    // intact so `stopRoute` processes it rather than clobbering it back to the stale failed slice.
    if (!same(routeSlice, lastRouteSlice)) return
    if (!same(current, routeSlice)) {
      if (onErrorChangedSlice || (!allowRevert && !same(current, prevStateSlice))) {
        void syncToRouter(current, mode?.(current, routeSlice, afterErrorValue) === 'replace', 'apply')
      } else if (allowRevert) {
        void syncToRouter(current, mode?.(current, routeSlice, afterErrorValue) !== 'push', 'stop')
      }
    }
  }

  const finishRouteSend = (
    token: object,
    next: Slice,
    beforeRaw: unknown,
    policy: ApplyPolicy,
    sentRaw: unknown,
    delivery: Delivery['published'],
  ): void => {
    if (pendingSend !== token) return
    pendingSend = undefined
    const afterValue = bound.state.value
    const afterRaw = toRaw(afterValue)
    const after = readState(afterValue)
    const prevStateSlice = lastStateSlice
    // Always sync `lastStateSlice` to the actual committed state slice `after` (never the rejected route slice `next`),
    // so an earlier commit whose `stopState` was deferred during `pendingSend` never leaves `lastStateSlice` stale.
    lastStateSlice = after
    // - Accepted `next` (`same(after, next)`): nothing to reconcile.
    // - Ignored/refused/stopped (`Object.is(afterRaw, beforeRaw)`): do not fight the router.
    // - Normalized or superseded by a concurrent state commit: reconcile the URL directly.
    if (!same(after, next) && !Object.is(afterRaw, beforeRaw)) {
      const routeSlice = readRoute(router.currentRoute.value)
      // Do not overwrite `lastRouteSlice` or clobber a newer same-tick external route change waiting for `stopRoute`.
      if (!same(routeSlice, lastRouteSlice)) return
      if (!same(after, routeSlice)) {
        // More steps can leave before send returns or in the same watermark flush.
        // Compare with this event's publication. Custom surfaces only have visible snapshots.
        const committed = delivery ? delivery.value : sentRaw
        let moved = false
        if (delivery && committed !== undefined && !Object.is(committed, afterRaw)) {
          const applied = readState(committed as V)
          if (!active) return
          moved = !same(after, applied)
        }
        if (delivery && !moved && (!delivery.changed || Object.is(committed, beforeRaw))) return
        if (policy !== 'apply-no-normalize') {
          void syncToRouter(
            after,
            (mode?.(after, routeSlice, afterValue) ?? (moved ? 'push' : 'replace')) === 'replace',
            policy === 'apply-once' ? 'stop' : 'apply-no-normalize',
          )
        } else if (delivery ? moved : !Object.is(committed, afterRaw) && !same(after, prevStateSlice)) {
          // A guard redirected our correction. A new value already produced by that send is another
          // normalization, never a user move. A later commit could be a user move behind a watermark.
          // Allow one such navigation and a final correction, without opening another retry cycle.
          void syncToRouter(after, mode?.(after, routeSlice, afterValue) === 'replace', 'apply-once')
        }
      }
    }
  }

  const applyRoute = (next: Slice, policy: ApplyPolicy = 'apply'): void => {
    if (!active) return
    const beforeRaw = toRaw(bound.state.value)
    // Clear any earlier in-flight send before calling `toEvent(next)` so a synchronous throw from `toEvent`
    // still supersedes the older send without leaving `pendingSend` stuck truthy or `lastStateSlice` stale.
    pendingSend = undefined
    let event: E
    try {
      event = toEvent(next)
    } catch (error) {
      lastStateSlice = readState(bound.state.value)
      throw error
    }
    if (!active) return
    const token = (pendingSend = {})
    let sent: void | Promise<unknown>
    const delivery: Delivery = {}
    try {
      sent = observeDelivery(bound.state, delivery, () => bound.send(event))
    } catch (error) {
      if (pendingSend !== token) return
      pendingSend = undefined
      handleSendFailure(error, policy !== 'apply-no-normalize')
      return
    }
    const sentRaw = pendingSend === token && policy === 'apply-no-normalize' ? toRaw(bound.state.value) : undefined
    const finish = () => finishRouteSend(token, next, beforeRaw, policy, sentRaw, delivery.published)
    if (isPromiseLike(sent)) {
      void sent.then(finish, (error: unknown) => {
        if (pendingSend !== token) return
        pendingSend = undefined
        handleSendFailure(error, policy !== 'apply-no-normalize')
      })
      return
    }
    finish()
  }

  // 1. State -> route.
  // Wrap in a fresh 1-tuple so Vue never swallows a same-tick `A -> B -> A` round-trip on primitive or cached slices
  // behind `lastStateSlice`'s back; `same(next, lastStateSlice)` below performs the exact deduplication.
  const stopState = watch(
    () => [readState(bound.state.value)] as const,
    ([next]) => {
      if (pendingSend !== undefined) return
      if (same(next, lastStateSlice)) return
      lastStateSlice = next
      const routeSlice = readRoute(router.currentRoute.value)
      lastRouteSlice = routeSlice
      const sameAsRoute = same(next, routeSlice)
      // When nothing is pending and the route already matches, skip navigation.
      // When a navigation IS pending (e.g. A -> B (slow) -> A), call `router.replace(A)` so vue-router
      // cancels B immediately via `pendingLocation` with zero ghost B entry and zero duplicate push.
      if (sameAsRoute && pendingNav === undefined) return
      void syncToRouter(next, sameAsRoute || mode?.(next, routeSlice, bound.state.value) === 'replace')
    },
  )

  // 2. Route -> state (back/forward, deep links, external <RouterLink> / redirects).
  const stopRoute = watch(
    () => [readRoute(router.currentRoute.value)] as const,
    ([next]) => {
      const route = router.currentRoute.value
      const prevRoute = lastRouteSlice
      lastRouteSlice = next
      // Skip no-op unmanaged query/hash updates when idle (or still on the route `pendingNav` started from);
      // when a new `currentRoute` committed during an in-flight `pendingNav`, it supersedes `pendingNav`.
      if (same(next, prevRoute) && (pendingNav === undefined || Object.is(route, pendingNav.startRoute))) return
      const current = readState(bound.state.value)
      // When no route-driven send is in flight, skip already-matching routes, echoes of our own committed
      // `lastStateSlice`, and routes when state already has an unflushed change (`!same(current, lastStateSlice)`)
      // queued for `stopState` (Vue 3.5 flushes same-component / standalone watchers in queue-insertion order, so
      // `stopRoute` can run before `stopState` when a route mutates before a later same-tick state move).
      // While a route-driven send IS in flight (e.g. awaiting a watermark commit), a back/re-navigation to
      // `current` or `lastStateSlice` must supersede the in-flight send instead of being dropped.
      if (pendingSend === undefined && (same(next, current) || !same(current, lastStateSlice))) {
        // An external navigation that lands on the already-matching current slice supersedes any in-flight `pendingNav`
        // (e.g. a slower state push to the same slice whose guard later throws must not fire `onError`).
        if (same(next, current)) pendingNav = undefined
        return
      }
      const nav = pendingNav
      pendingNav = undefined
      // Real `vue-router` 4 guard redirects fire `stopRoute` before `syncToRouter` resumes and set `redirectedFrom`
      // to the redirected target. Preserve `nav.onAbort` only when the route was actually redirected from `nav.target`,
      // so independent external navigations during an in-flight lazy/async navigation still supersede cleanly.
      if (nav !== undefined && nav.onAbort !== 'apply') {
        const from = redirectedFromOf(route)
        if (from !== undefined && same(readRoute(from), nav.target)) {
          if (nav.onAbort === 'stop') return
          applyRoute(next, nav.onAbort)
          return
        }
      }
      applyRoute(next)
    },
  )

  const stop = (): void => {
    active = false
    pendingNav = undefined
    pendingSend = undefined
    stopState()
    stopRoute()
  }

  // Register scope disposal BEFORE mount-time reconciliation so disposing the scope inside mount-time
  // `bound.send`, `onError`, or a sync watcher immediately stops watchers and suppresses further navigations.
  if (scope !== undefined) onScopeDispose(stop)

  // 3. Mount-time self-healing if mounted before `router.isReady()` settled.
  // Clean up both watchers if mount-time reconciliation throws synchronously (avoids leaks in standalone calls).
  try {
    if (!same(lastRouteSlice, lastStateSlice)) applyRoute(lastRouteSlice)
  } catch (error) {
    stop()
    throw error
  }

  return stop
}
