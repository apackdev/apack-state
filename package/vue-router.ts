// Superseding latest-wins bidirectional URL <-> state reconciliation for Vue routers.
//
// Keeps state definitions pure and router-free: the shell boots from `router.isReady()` via `given` and
// `initial(data)`, and calls `useRouteSync(router, bound, spec)` once (either in `setup()` for automatic
// `onScopeDispose` teardown, or at app bootstrap right after `await router.isReady()`). Structurally typed against
// any router offering `currentRoute`, `push`, and `replace` (such as `vue-router` 4/5 or typed `unplugin-vue-router`),
// with `vue` as its only external runtime dependency.
import { getCurrentScope, onScopeDispose, toRaw, watch, type Ref } from 'vue'
import { routeProjection } from './vue-mirrors.ts'
import { observeDelivery, type Delivery } from '../host/delivery.ts'

/** Structural subset of a router (such as `vue-router`'s `Router`) needed for bidirectional sync. */
export interface RouteSyncRouter<Route = unknown, To = unknown> {
  readonly currentRoute: Readonly<Ref<Route>>
  push(to: To): Promise<unknown>
  replace(to: To): Promise<unknown>
  /** Optional Vue Router hooks let sync distinguish a pending replacement from one that failed in place. */
  beforeEach?(listener: (to: unknown) => void): () => void
  afterEach?(listener: (to: unknown, from: unknown, failure?: unknown) => void): () => void
  onError?(listener: (error: unknown, to: unknown) => void): () => void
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
 * array-valued fields such as multi-value query params). Nested projections require `equal`. Without it they
 * throw at setup, or stop synchronization and report the first later violation via `onError` or `console.error`.
 */
export interface RouteSyncSpec<V, E, Slice, Route, To> {
  /** Parse the URL-owned slice atomically from the current route. */
  readonly readRoute: (this: void, route: NoInfer<Route>) => Slice
  /**
   * With `equal`, the selector receives the current binding snapshot. Return any separately captured
   * live views directly or as direct fields or items. The watcher does not walk their descendants.
   * Read refs here, for example `(v) => ({ selection: v.data, lang: lang.value })`. Return plain values
   * so both flat and nested projections track changes to the refs they use.
   */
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
  /**
   * Called for an active navigation or send failure, or for an invalid projection that stopped sync.
   * Sync judges a rejected push when the router reports the error. A redirect first observed later
   * can delay recovery until it settles, but cannot hide that error. If state moves again first,
   * the new move owns recovery and sync reports the previous error before dispatching that move.
   * A later successful click also releases a waiting error, including when the click redirects.
   * A state move that supersedes a failed send's deferred rollback also reports that error once.
   * A synchronous state change in this callback selects the destination. Stopping sync cancels it.
   * Call `takeOver()` synchronously to handle recovery (e.g. navigate to an error page) without automatic rollback.
   * Taking over the earlier rollback does not cancel a newer state move.
   * Without a handler, errors go to `console.error`. Disposed and superseded operations stay quiet.
   */
  readonly onError?: (this: void, error: unknown, takeOver: () => void) => void
}

// Each competing subscriber move consumes one of the four route sends in a
// recovery. If the subscriber stops, the stable result can still normalize
// the URL and accept a redirect from that normalization.
const afterMove = { apply: 1, 1: 2, 2: 3, 3: 'stop' } as const
type ApplyPolicy = keyof typeof afterMove | 'apply-no-normalize' | 'apply-once'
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
const nested = Symbol('nested')
const isObject = (item: unknown): boolean => item !== null && typeof item === 'object'
const shallowSnapshot = <T>(value: T): T | typeof nested => {
  if (Array.isArray(value)) return value.some(isObject) ? nested : (value.slice() as T)
  if (!isPlain(value)) return value
  const copy = { ...value } as Record<string, unknown>
  if (Object.getPrototypeOf(value) === null) Object.setPrototypeOf(copy, null)
  for (const key of Object.keys(copy)) {
    const field = copy[key]
    if (Array.isArray(field)) {
      if (field.some(isObject)) return nested
      copy[key] = field.slice()
    } else if (isObject(field)) return nested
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

// Cross a task boundary without guessing how many promise continuations a router needs.
declare const MessageChannel: new () => {
  readonly port1: { onmessage: () => void; close(): void }
  readonly port2: { postMessage(message: number): void; close(): void }
}
const afterSettlements = (check: () => void): void => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    port1.close()
    port2.close()
    check()
  }
  port2.postMessage(0)
}

declare const console: { error?: (error: unknown) => void } | undefined
const report = (error: unknown): void => {
  try {
    console?.error?.(error)
  } catch {
    // Reporting is best-effort even when the host overrides console.error.
  }
}

// Vue Router's NavigationFailureType.cancelled (8) means a newer navigation is underway.
// A duplicate (16) has already displaced it without running beforeEach.
// Keep the adapter structural, without a runtime dependency on vue-router.
const CANCELLED = 8
const DUPLICATE = 16
const failureType = (result: unknown): unknown =>
  typeof result === 'object' && result !== null && 'type' in result ? result.type : undefined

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
 * latest-wins semantics. Install one sync per router. Combine fields from multiple states in one
 * projection so edits in the same tick produce a single navigation.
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
export function useRouteSync<V, const E, const Slice, Route, To>(
  router: RouteSyncRouter<Route, To>,
  bound: RouteSyncBound<V, E>,
  spec: RouteSyncSpec<V, E, Slice, Route, To>,
): () => void {
  const scope = getCurrentScope()
  if (scope !== undefined && !scope.active) return () => {}
  const { readRoute: projectRoute, readState: projectState, equal, toEvent, toLocation, mode, onError } = spec
  const same = equal ?? shallowEqual
  let active = true
  let installed = false
  interface Rejection {
    readonly at: number
    readonly competing: (to: unknown) => boolean
    readonly origin: unknown
    readonly displaced: boolean
  }
  interface Failures {
    current: number
    obsolete: number
    tracked: boolean
    observed: unknown
    to: unknown
    rejections?: Rejection[]
  }
  interface PendingError {
    readonly at: number
    readonly competing: Rejection['competing']
    readonly notify: () => boolean
  }
  interface Navigation {
    readonly target: Slice
    readonly onAbort: AbortPolicy
    readonly startRoute: Route
    readonly attempts: Map<unknown, unknown>
    error?: PendingError
    navigating: boolean
    pushSettled?: boolean
    supersededAt?: number
    failures?: Map<unknown, Failures>
    wake?: () => void
    detach?: () => void
  }
  // A guard registered before sync can release an older push after a newer
  // push has reached us. Keep unresolved guards only during a push or send.
  const guards = new Set<unknown>()
  let pendingNav: Navigation | undefined
  const endNavigation = (keepGuards = false): void => {
    const nav = pendingNav
    if (!keepGuards) guards.clear()
    pendingNav = undefined
    nav?.attempts.clear()
    nav?.detach?.()
  }
  interface RouteSend {
    guard?: Promise<void>
    deferred?: { readonly slice: Slice } | { readonly notify: () => boolean }
    detach?: () => void
  }
  let pendingSend: RouteSend | undefined
  const endSend = (): void => {
    pendingSend?.detach?.()
    pendingSend = undefined
  }
  let stopTracking: (() => void) | undefined
  let latest: unknown
  // Vue Router keeps the original navigation object through a chain of redirects.
  // The last target can fail in a guard before ours, without its own beforeEach.
  const origin = (to: unknown): unknown => redirectedFromOf(to) ?? to
  const endsWait = (to: unknown, type?: unknown, mayBeOlder = false): boolean => {
    const key = origin(to)
    guards.delete(key)
    if (type !== DUPLICATE && key !== latest) return false
    if ((type === CANCELLED || mayBeOlder) && guards.size > 0) {
      // The last guard to reach sync can belong to an older push. Keep
      // listening to the most recently observed guard still in flight.
      for (const previous of guards) latest = previous
      return mayBeOlder
    }
    guards.clear()
    return true
  }

  // The guards set tracks the current replacement. Recovery has a longer lifetime.
  // Any guard, even a click observed while idle, can still redirect after a
  // different navigation commits. Keep one hook pair until all origins finish.
  const live = new Set<unknown>()
  let retire: (() => void) | undefined
  const retireGuard = (to: unknown) => {
    const key = origin(to)
    if (!live.delete(key)) return
    if (pendingNav && !pendingNav.attempts.has(key)) {
      // This guard predates the current push. Its promise may settle after
      // our error hook. Keep its identity for ties, never as a replacement.
      pendingNav.attempts.set(key, undefined)
    }
    if (live.size !== 0) return
    retire?.()
    pendingNav?.wake?.()
  }
  const track = (to: unknown): void => {
    if (!router.afterEach || !router.onError) return
    live.add(origin(to))
    if (retire) return
    const off = router.afterEach(retireGuard)
    const offError = router.onError((_err, to) => retireGuard(to))
    retire = () => {
      off()
      offError()
      retire = undefined
    }
  }
  // Vue Router retains one origin across a redirect chain. Each destination
  // has its own guard and can supersede a different navigation in between.
  let sequence = 0
  const started = new WeakMap<object, number>()
  const position = (to: unknown) => (typeof to === 'object' && to !== null ? (started.get(to) ?? 0) : 0)
  const observe = (to: unknown) => {
    if (typeof to !== 'object' || to === null || started.has(to)) return
    const key = origin(to)
    started.set(to, ++sequence)
    // Route record redirects can skip beforeEach for their original target.
    if (typeof key === 'object' && key !== null && !started.has(key)) started.set(key, sequence)
  }
  const inFlight = new Set<{ readonly target: Slice }>()
  // The push promise settles after the hook. Match its failure by identity, once
  // per occurrence because several guards may reject with the very same Error.
  // A live guard alone is insufficient proof of supersession. Its cancellation
  // may still leave the current push responsible for reporting an error.
  type Displacement = 'none' | 'pending' | 'confirmed'
  const displacementOf = (token: Navigation, failure: unknown, settled: boolean): Displacement => {
    const seen = pendingNav?.failures?.get(failure)
    if (!seen) return 'none'
    if (seen.obsolete > 0 && (token !== pendingNav || !seen.current)) {
      seen.obsolete--
      // An older push can arrive at beforeEach last. Until a replacement
      // finishes, keep the active rejection in case that guard is cancelled.
      return token === pendingNav && !settled ? 'pending' : 'confirmed'
    }
    seen.current--
    // Our own push can fail before reaching beforeEach while a later guard is live.
    return token === pendingNav && token.navigating ? 'pending' : 'none'
  }
  let stopState: (() => void) | undefined
  let stopRoute: (() => void) | undefined
  const stop = (): void => {
    active = false
    retire?.()
    live.clear()
    endNavigation()
    endSend()
    stopTracking?.()
    stopTracking = undefined
    stopState?.()
    stopRoute?.()
  }
  const notify = (error: unknown): boolean => {
    let handled = false
    if (onError === undefined) report(error)
    else
      onError(error, () => {
        handled = true
      })
    return handled
  }
  const project = (slice: Slice, source: 'readState' | 'readRoute'): Slice => {
    const value = shallowSnapshot(slice)
    if (value !== nested) return value
    const error = new TypeError(
      `useRouteSync: ${source} returned a nested slice. Supply equal to compare nested values.`,
    )
    if (!installed) throw error
    if (active) {
      stop()
      try {
        notify(error)
      } catch (failure) {
        report(failure)
      }
    }
    // Each projection site checks active before using a result. Never throw across Vue's watcher queue.
    return slice
  }
  const readRoute = (route: Route) =>
    equal === undefined ? project(projectRoute(route), 'readRoute') : projectRoute(route)
  const readState = (value: V) =>
    equal === undefined ? project(projectState(value), 'readState') : routeProjection(value, projectState)
  let lastStateSlice = readState(bound.state.value)
  // The watcher can see a change while a route send holds back navigation.
  // Keep that observation across sends, separately from the last page we acted on.
  let lastObserved = lastStateSlice
  let lastRouteSlice = readRoute(router.currentRoute.value)
  if (scope !== undefined && !scope.active) return () => {}

  const redirected = (route: Route, target: Slice): boolean => {
    const from = redirectedFromOf(route)
    if (from === undefined) return false
    const prior = readRoute(from)
    return active && same(prior, target)
  }

  // Only use projection to break a tie between observed origins. A route
  // with the same projected value is never evidence of displacement by itself.
  const uniqueMatch = <T>(items: T[], target: Slice, key: (item: T) => unknown): T | undefined => {
    try {
      const matches = items.filter((item) => same(projectRoute(key(item) as Route), target))
      if (matches.length === 1) return matches[0]
    } catch {
      // A structural router may expose only partial targets in its error hook.
    }
    return undefined
  }

  const rejectedPush = (token: Navigation, error: unknown): Rejection | undefined => {
    const occurrences = token.failures?.get(error)?.rejections
    if (!occurrences || occurrences.length < 2) return occurrences?.[0]
    // Separate guards can throw the same object. Redirects add promise
    // continuations, so hook and push settlements can arrive in opposite orders.
    return uniqueMatch(occurrences, token.target, (entry) => entry.origin) ?? occurrences[0]
  }

  // A new move owns recovery. A callback for the previous move must not
  // prevent the new one from reaching its destination, even if it throws.
  const reportPrevious = (notifyPrevious: () => boolean) => {
    try {
      notifyPrevious()
    } catch (failure) {
      report(failure)
    }
  }

  const syncToRouter = async (slice: Slice, replace: boolean, onAbort: AbortPolicy = 'apply'): Promise<void> => {
    if (!active) return
    // An application error hook can move state before the rejected promise
    // identifies its owner. Let it claim only failures from before the move.
    if (
      pendingNav?.failures &&
      !pendingNav.pushSettled &&
      [...pendingNav.failures.values()].some((f) => f.rejections)
    ) {
      const old = pendingNav
      old.supersededAt ??= ++sequence
      await new Promise<void>(afterSettlements)
      if (!active || old !== pendingNav || !same(slice, lastStateSlice)) return
    }
    const priorGuard = latest
    const startRoute = router.currentRoute.value
    // The later intent owns recovery, but a failure already reported by
    // the router still belongs to the previous push.
    const previous = pendingNav?.error
    endNavigation(inFlight.size > 0)
    const token: Navigation = {
      target: slice,
      onAbort,
      startRoute,
      attempts: new Map(),
      navigating: guards.size > 0,
    }
    pendingNav = token
    if (previous) reportPrevious(previous.notify)
    if (!active || token !== pendingNav) return
    let displacement: Displacement = 'none'
    let finished: unknown
    let settled = false
    let redirectFinished = 0
    const push = { target: slice }
    inFlight.add(push)
    try {
      const loc = toLocation(slice, startRoute)
      if (token !== pendingNav) return
      // A replacement can abort, duplicate the current URL or fail without ever changing
      // currentRoute. Subscribe before push since it can finish before our cancellation arrives.
      if (router.afterEach) {
        const finish = (observed: unknown, to: unknown): void => {
          settled = true
          finished = to
          // Wait for a later redirect to settle, but only a navigation already
          // underway at rejection could have displaced the failed push.
          if (displacement === 'pending' && (!token.error || token.error.competing(to))) displacement = 'confirmed'
          if (latest === observed) {
            token.navigating = false
            guards.clear()
          }
          token.wake?.()
        }
        const failed = (to: unknown, failure: unknown, rejection?: Rejection): void => {
          // A failed redirect can bypass our guard entirely. Its originating
          // push may claim the failure, but the replacement has still ended.
          const from = redirectedFromOf(to)
          const observed = typeof to === 'object' && to !== null && started.has(to)
          if (from !== undefined) {
            observe(to)
            redirectFinished = Math.max(redirectFinished, position(to))
          }
          const others = inFlight.size > (displacement === 'none' ? 1 : 0)
          const mayBeOlder = others && from === undefined
          const tracked = guards.has(origin(to))
          const latestAttempt = endsWait(to, undefined, mayBeOlder)
          const known = latestAttempt || observed
          // A guard before ours can reject after a newer guard has already
          // finished. Only a guard observed during this push can displace it.
          const replaced = settled && latest !== priorGuard && !token.navigating
          const obsolete = !latestAttempt && (known || replaced)
          if (!obsolete) {
            // A delayed older push can be the last one to reach our guard. Let its
            // promise claim the failure before treating it as a replacement.
            if (known && mayBeOlder) token.navigating = guards.size > 0
            else if (known || (!mayBeOlder && !token.navigating)) finish(latest, to)
            if (!others && !token.navigating && !rejection) return
          }
          // An early guard can bypass beforeEach. Give outstanding
          // pushes one turn to claim their failures, then reconcile any remaining
          // replacement. A projected value alone cannot identify a navigation.
          if (!token.failures) {
            const failures = (token.failures = new Map<unknown, Failures>())
            afterSettlements(() => {
              delete token.failures
              if (pendingNav !== token) return
              for (const seen of failures.values()) {
                if (seen.current > 0) finish(seen.observed, seen.to)
                else if (seen.obsolete > 0 && seen.tracked) {
                  // No push claimed this observed guard. An external replacement
                  // finished out of order. Other live guards must still settle.
                  settled = true
                  finished = seen.to
                }
              }
              // Once every observed guard has settled, a pending rejection or
              // abort need not wait for unrelated older push promises.
              if ((inFlight.size === 0 || displacement === 'pending') && !token.navigating) settled = true
              // An unrelated older push may still be waiting when the last
              // relevant guard finishes. Recheck the wait condition in either case.
              token.wake?.()
            })
          }
          const seen = token.failures.get(failure) ?? { current: 0, obsolete: 0, tracked, observed: latest, to }
          if (rejection) (seen.rejections ??= []).push(rejection)
          if (obsolete) seen.obsolete++
          else {
            seen.current++
            seen.observed = latest
            seen.to = to
          }
          token.failures.set(failure, seen)
        }
        const off = router.afterEach((to, _from, failure) => {
          const type = failureType(failure)
          // A duplicate can be the redirect of an older push. That push owns its
          // result but the duplicate still ended the replacement of our push.
          if (!failure || type === DUPLICATE) {
            observe(to)
            finish(latest, to)
          } else if (type !== CANCELLED) failed(to, failure)
          else if (endsWait(to, type)) {
            // A guard earlier than ours can postpone beforeEach until after the
            // navigation that cancelled it has already finished. Once our push
            // has also ended, this late cancellation can be the last outcome.
            if (displacement !== 'none') settled = true
            token.navigating = false
            token.wake?.()
          }
        })
        let offError: (() => void) | undefined
        token.detach = () => {
          off()
          offError?.()
          token.wake?.()
        }
        // A redirect can begin between this hook and the rejection of push().
        // Record the ordering here, before the push promise can settle.
        offError = router.onError?.((error, to) => {
          const at = ++sequence
          const source = origin(to)
          const current = position(to)
          const earlier = (target: unknown) => position(target) > 0 && position(target) < current
          // An older state push can arrive late at beforeEach. Do not count a
          // cancelled push's still-unsettled promise as a competing guard.
          const older = new Set<unknown>()
          if (
            inFlight.size > 1 &&
            [...guards].some((key) => key !== source && !earlier(key) && token.attempts.get(key) === key)
          ) {
            // A click and an older push may project to the same page. Check
            // uniqueness before filtering by arrival time or settlement.
            const candidates = new Set([...live, ...token.attempts.keys()])
            candidates.delete(source)
            const origins = [...candidates]
            for (const prev of inFlight) {
              if (prev === push) continue
              const match = uniqueMatch(origins, prev.target, (key) => key)
              if (match !== undefined) older.add(match)
            }
          }
          const competing = (target: unknown, pending = false) => {
            const key = origin(target)
            const attempt = token.attempts.get(key)
            if (key === source || !attempt || position(attempt) > at || earlier(attempt)) return false
            if (attempt !== key) return true
            return !older.has(key) && (current > 0 || !pending)
          }
          const displaced = [...guards].some((key) => competing(key, true))
          failed(to, error, {
            at,
            competing,
            origin: source,
            displaced: displaced || redirectFinished > current || (settled && !earlier(finished)),
          })
        })
      }
      const outcome = await (replace ? router.replace(loc) : router.push(loc))
      const cancelled = failureType(outcome) === CANCELLED
      displacement = cancelled ? 'confirmed' : displacementOf(token, outcome, settled)
      if (cancelled && redirectFinished && !token.navigating) settled = true
    } catch (error) {
      const rejection = rejectedPush(token, error)
      // Invalid redirect destinations can reject the push without either
      // terminal hook, including after a newer push has taken over.
      if (!rejection && live.size && !pendingNav?.failures?.has(error)) {
        const key = uniqueMatch([...live], token.target, (key) => key)
        if (key !== undefined) {
          if (pendingNav && endsWait(key, CANCELLED)) pendingNav.navigating = false
          retireGuard(key)
        }
      }
      displacement = displacementOf(token, error, rejection?.displaced ?? settled)
      if (
        displacement !== 'confirmed' &&
        !rejection?.displaced &&
        !rejection?.competing(finished) &&
        (token.supersededAt === undefined || (rejection && rejection.at < token.supersededAt))
      ) {
        token.error = {
          at: rejection?.at ?? sequence,
          notify: () => displacement !== 'confirmed' && notify(error),
          competing: rejection?.competing ?? (() => true),
        }
      }
    } finally {
      inFlight.delete(push)
      token.pushSettled = true
    }
    // A completed replacement and a live navigation are independent: another
    // navigation may have started while the cancelled push was still in a guard.
    // A newer guard may even have started between our error hook and rejection.
    if (settled && token.navigating) {
      displacement = token.error ? 'pending' : 'confirmed'
    }
    if (token === pendingNav && router.afterEach) {
      // A cancelled normalization gets just one more correction. Keep listening
      // through queued redirects so a second duplicate cannot consume that retry.
      if (displacement !== 'none' && onAbort === 'apply-no-normalize') await new Promise<void>(afterSettlements)
      const waiting = () => {
        // Before handing control to onError, even an older guard can still
        // redirect over the recovery. Other outcomes need only the replacement.
        if (token.error && displacement !== 'confirmed' && router.onError && router.beforeEach) return live.size > 0
        return displacement !== 'none' && (!settled || token.navigating)
      }
      while (token === pendingNav && waiting()) {
        await new Promise<void>((resolve) => {
          token.wake = resolve
        })
      }
    }
    if (token !== pendingNav || token.supersededAt !== undefined) return
    endNavigation()
    if (token.error && (token.error.notify() || !active)) return
    // If state already moved ahead of lastStateSlice synchronously (e.g. `onError` sent a recovery event
    // or a concurrent microtask called `send` before Vue's pre-flush state watcher), let the state watcher dispatch it.
    const current = readState(bound.state.value)
    if (!active || !same(current, lastStateSlice)) return
    // No newer state intent: pull state back to the actual route whenever they disagree
    // (covers guard aborts, redirects, redirects back to the current route and rejections).
    // Preserve `onAbort` (`'apply-no-normalize'` / `'stop'`) only when the route stayed unchanged (aborted/rejected
    // in place) or was redirected from `slice`; an independent external navigation that updated `currentRoute` (even
    // to the same projected slice with different unmanaged query/hash) supersedes `onAbort` and applies normally.
    const actualRoute = router.currentRoute.value
    const actual = readRoute(actualRoute)
    if (!active) return
    const routeChanged = !same(actual, lastRouteSlice) || !Object.is(actualRoute, startRoute)
    lastRouteSlice = actual
    if (!same(actual, current)) {
      const ownOutcome = !routeChanged || redirected(actualRoute, slice)
      if (!active) return
      if (!ownOutcome) applyRoute(actual)
      // A separate failed navigation can cancel a normalization without changing
      // the URL. Allow one final correction, even when it normalizes the same way.
      else if (displacement === 'confirmed' && onAbort === 'apply-no-normalize') applyRoute(actual, 'apply-once')
      else if (onAbort !== 'stop') applyRoute(actual, onAbort)
    }
  }

  const moveFromState = (next: Slice, deferred?: RouteSend['deferred']): void => {
    if (!active) return
    if (deferred && 'notify' in deferred) {
      reportPrevious(deferred.notify)
      if (!active) return
      // If the handler selects the displayed URL, the replace below
      // still needs to cancel the older guard.
      next = readState(bound.state.value)
      if (!active) return
    }
    lastStateSlice = next
    const routeSlice = readRoute(router.currentRoute.value)
    if (!active) return
    lastRouteSlice = routeSlice
    const sameAsRoute = same(next, routeSlice)
    if (!active) return
    // When nothing is pending and the route already matches, skip navigation.
    // When a navigation IS pending (e.g. A -> B (slow) -> A), call `router.replace(A)` so vue-router
    // cancels B immediately via `pendingLocation` with zero ghost B entry and zero duplicate push.
    if (sameAsRoute && pendingNav === undefined && !deferred) return
    void syncToRouter(next, sameAsRoute || mode?.(next, routeSlice, bound.state.value) === 'replace')
  }

  const handleSendFailure = (error: unknown, allowRevert: boolean, deferred?: RouteSend['deferred']): void => {
    const beforeErrorSlice = readState(bound.state.value)
    if (!active) return
    if (deferred) {
      // A guard can finish after the state changed but before Vue calls
      // the watcher. This move owns navigation, including its history entry.
      const moved = !same(beforeErrorSlice, lastObserved)
      if (!active) return
      if (moved) return moveFromState(beforeErrorSlice, deferred)
    }
    try {
      if (notify(error)) {
        lastStateSlice = beforeErrorSlice
        return
      }
    } catch (err) {
      // Sync `lastStateSlice` to the pre-error state slice before rethrowing so any state update whose `stopState`
      // was deferred during `pendingSend` cannot leave `lastStateSlice` stale, while preserving any synchronous
      // state mutation made by `onError` before throwing so `stopState` still drives the router to it.
      lastStateSlice = beforeErrorSlice
      throw err
    }
    if (!active) return
    const afterErrorValue = bound.state.value
    const current = readState(afterErrorValue)
    if (!active) return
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
    if (!active || !same(routeSlice, lastRouteSlice)) return
    if (!same(current, routeSlice)) {
      if (onErrorChangedSlice || (!allowRevert && !same(current, prevStateSlice))) {
        void syncToRouter(current, mode?.(current, routeSlice, afterErrorValue) === 'replace', 'apply')
      } else if (allowRevert) {
        void syncToRouter(current, mode?.(current, routeSlice, afterErrorValue) !== 'push', 'stop')
      }
    }
  }

  const finishRouteSend = (
    token: RouteSend,
    next: Slice,
    beforeRaw: unknown,
    policy: ApplyPolicy,
    sentRaw: unknown,
    receipt: Delivery,
  ): void => {
    if (pendingSend !== token) return
    const guard = token.guard
    if (!guard) endSend()
    const afterValue = bound.state.value
    const afterRaw = toRaw(afterValue)
    const after = readState(afterValue)
    if (!active) return
    // A second step can publish before the send's promise settles, even in
    // the same watermark flush. Only the route event's own correction waits
    // for a competing guard. A later state move supersedes it immediately.
    const { published: delivery, batchEnd } = receipt
    const committed = delivery ? delivery.value : sentRaw
    let moved = false
    if (delivery && committed !== undefined && !Object.is(committed, afterRaw)) {
      const applied = readState(committed as V)
      if (!active) return
      moved = !same(after, applied)
    }
    if (guard) {
      if (!moved) {
        token.deferred = { slice: after }
        void guard.then(() => finishRouteSend(token, next, beforeRaw, policy, sentRaw, receipt))
        return
      }
      endSend()
    }
    const prevStateSlice = lastStateSlice
    // Always sync `lastStateSlice` to the actual committed state slice `after` (never the rejected route slice `next`),
    // so an earlier commit whose `stopState` was deferred during `pendingSend` never leaves `lastStateSlice` stale.
    lastStateSlice = after
    if (same(after, next)) {
      // A user can move from a normalized page back to the URL already
      // displayed. Replace that URL to cancel the older navigation.
      if (guard && same(readRoute(router.currentRoute.value), lastRouteSlice)) void syncToRouter(after, true)
      return
    }
    // - Ignored/refused/stopped (`Object.is(afterRaw, beforeRaw)`): do not fight the router.
    // - Normalized or superseded by a concurrent state commit: reconcile the URL directly.
    if (!Object.is(afterRaw, beforeRaw)) {
      const routeSlice = readRoute(router.currentRoute.value)
      // Do not overwrite `lastRouteSlice` or clobber a newer same-tick external route change waiting for `stopRoute`.
      if (!active || !same(routeSlice, lastRouteSlice)) return
      if (!same(after, routeSlice)) {
        if (delivery && !moved && (!delivery.changed || Object.is(committed, beforeRaw))) return
        if (moved && batchEnd !== undefined && Object.is(batchEnd, afterRaw)) {
          // Another move already held behind this event starts a fresh recovery.
          void syncToRouter(after, mode?.(after, routeSlice, afterValue) === 'replace')
        } else if (policy !== 'apply-no-normalize') {
          const retry = policy === 'apply-once' ? 'stop' : moved ? afterMove[policy] : 'apply-no-normalize'
          void syncToRouter(
            after,
            (mode?.(after, routeSlice, afterValue) ?? (moved ? 'push' : 'replace')) === 'replace',
            retry,
          )
        } else if (delivery ? moved : !Object.is(committed, afterRaw) && !same(after, prevStateSlice)) {
          // A later commit overtook our correction. Allow one navigation
          // and a final correction without opening another retry cycle.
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
    endSend()
    let event: E
    try {
      event = toEvent(next)
    } catch (error) {
      lastStateSlice = readState(bound.state.value)
      throw error
    }
    if (!active) return
    const token: RouteSend = (pendingSend = {})
    const fail = (error: unknown): void => {
      if (pendingSend !== token) return
      // A successful external move supersedes this send in the route watcher.
      // If the guard aborted instead, resume the original correction.
      const guard = token.guard
      if (guard) {
        token.deferred = { notify: () => notify(error) }
        void guard.then(() => fail(error))
        return
      }
      endSend()
      handleSendFailure(error, policy !== 'apply-no-normalize', token.deferred)
    }
    let sent: void | Promise<unknown>
    const delivery: Delivery = {}
    try {
      sent = observeDelivery(bound.state, delivery, () => bound.send(event))
    } catch (error) {
      return fail(error)
    }
    const sentRaw = pendingSend === token && policy === 'apply-no-normalize' ? toRaw(bound.state.value) : undefined
    const finish = () => finishRouteSend(token, next, beforeRaw, policy, sentRaw, delivery)
    if (isPromiseLike(sent)) {
      void sent.then(finish, fail)
      return
    }
    finish()
  }

  // When a navigation starts during an asynchronous route send, its outcome
  // decides whether the send may still correct the URL. Listen only during overlap.
  const holdSend = (send: RouteSend): void => {
    if (send.guard || !router.afterEach) return
    let resume!: () => void
    send.guard = new Promise<void>((resolve) => {
      resume = resolve
    })
    const off = router.afterEach((to, _from, failure) => {
      if (endsWait(to, failureType(failure))) send.detach?.()
    })
    const offError = router.onError?.((_error, to) => {
      if (endsWait(to)) send.detach?.()
    })
    send.detach = () => {
      delete send.guard
      delete send.detach
      off()
      offError?.()
      resume()
    }
  }

  try {
    if (router.afterEach) {
      stopTracking = router.beforeEach?.((to) => {
        if (!active) return
        track(to)
        latest = origin(to)
        if (pendingNav || pendingSend) guards.add(latest)
        if (pendingNav) {
          pendingNav.navigating = true
          pendingNav.attempts.set(latest, to)
        }
        if (pendingSend) holdSend(pendingSend)
        observe(to)
      })
    }
    // 1. State -> route.
    // Wrap in a fresh 1-tuple so Vue never swallows a same-tick `A -> B -> A` round-trip on primitive or cached slices
    // behind `lastStateSlice`'s back; `same(next, lastStateSlice)` below performs the exact deduplication.
    stopState = watch(
      () => [readState(bound.state.value)] as const,
      ([next], [previous]) => {
        if (!active) return
        lastObserved = next
        const deferred = pendingSend?.deferred
        if (deferred) {
          // A successful send has a result to compare against. For a failure,
          // compare with the projection observed before this watcher ran.
          if (same(next, 'slice' in deferred ? deferred.slice : previous) || !active) return
          endSend()
        } else if (pendingSend || same(next, lastStateSlice)) return
        moveFromState(next, deferred)
      },
    )

    // 2. Route -> state (back/forward, deep links, external <RouterLink> / redirects).
    stopRoute = watch(
      () => [readRoute(router.currentRoute.value)] as const,
      ([next]) => {
        if (!active) return
        const route = router.currentRoute.value
        const prevRoute = lastRouteSlice
        lastRouteSlice = next
        // A newer state request is already waiting for this turn's promises.
        // An old push can commit in between, but cannot take back the request.
        if (pendingNav?.supersededAt !== undefined) return
        const waiting = pendingNav?.error
        if (waiting) {
          // A redirect of an earlier guard still waits for recovery. A click
          // that started later wins, even when the click itself redirects.
          if (position(origin(route)) <= waiting.at) return
          endNavigation()
          reportPrevious(waiting.notify)
          if (!active) return
        }
        // Skip no-op unmanaged query/hash updates when idle (or still on the route `pendingNav` started from);
        // when a new `currentRoute` committed during an in-flight `pendingNav`, it supersedes `pendingNav`.
        if (!waiting && same(next, prevRoute) && (pendingNav === undefined || Object.is(route, pendingNav.startRoute)))
          return
        const current = readState(bound.state.value)
        if (!active) return
        // When no route-driven send is in flight, skip already-matching routes, echoes of our own committed
        // `lastStateSlice`, and routes when state already has an unflushed change (`!same(current, lastStateSlice)`)
        // queued for `stopState` (Vue 3.5 flushes same-component / standalone watchers in queue-insertion order, so
        // `stopRoute` can run before `stopState` when a route mutates before a later same-tick state move).
        // While a route-driven send IS in flight (e.g. awaiting a watermark commit), a back/re-navigation to
        // `current` or `lastStateSlice` must supersede the in-flight send instead of being dropped.
        if (pendingSend === undefined && (same(next, current) || !same(current, lastStateSlice))) {
          // An external navigation that lands on the already-matching current slice supersedes any in-flight `pendingNav`
          // (e.g. a slower state push to the same slice whose guard later throws must not fire `onError`).
          if (same(next, current)) endNavigation()
          return
        }
        const nav = pendingNav
        endNavigation()
        // Real `vue-router` 4 guard redirects fire `stopRoute` before `syncToRouter` resumes and set `redirectedFrom`
        // to the redirected target. Preserve `nav.onAbort` only when the route was actually redirected from `nav.target`,
        // so independent external navigations during an in-flight lazy/async navigation still supersede cleanly.
        if (nav !== undefined && nav.onAbort !== 'apply') {
          if (redirected(route, nav.target)) {
            if (nav.onAbort === 'stop') return
            applyRoute(next, nav.onAbort)
            return
          }
        }
        applyRoute(next)
      },
    )

    installed = true

    // Register scope disposal BEFORE mount-time reconciliation so disposing the scope inside mount-time
    // `bound.send`, `onError`, or a sync watcher immediately stops watchers and suppresses further navigations.
    if (scope !== undefined) onScopeDispose(stop)

    // 3. Mount-time self-healing if mounted before `router.isReady()` settled.
    // Also stop any partially installed watchers if a projection throws during setup.
    if (!same(lastRouteSlice, lastStateSlice)) applyRoute(lastRouteSlice)
  } catch (error) {
    stop()
    throw error
  }

  return stop
}
