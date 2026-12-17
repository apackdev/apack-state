// Type tests for `@apackdev/state/vue-router`: zero-cast structural inference against real `vue-router` 4 and
// `@apackdev/state/vue`'s `Bound<V, E, S>` (including `Read<E>` events, optional `equal`, and nullable child states).
import type { Ref } from 'vue'
import type { RouteLocationRaw, Router } from 'vue-router'
import { given, state, type Each } from '../package/index.ts'
import { vueBinding } from '../package/vue.ts'
import { useRouteSync, type RouteSyncBound } from '../package/vue-router.ts'

type Panel = 'chat' | 'diff'
type ThreadsShape = {
  given: { selectedId: string | null; panel: Panel }
  data: { tags: string[] }
  states: { list: {}; detail: {}; notFound: {} }
}
type ThreadsEvent =
  | { type: 'ROUTE_SYNCED'; id: string | null; panel: Panel; tags: string[] }
  | { type: 'OPEN'; id: string; panel: Panel }

const threads = state<ThreadsShape, ThreadsEvent>()({
  data: { selectedId: given, panel: given, tags: [] },
  initial: ({ selectedId }) => (selectedId ? 'detail' : 'list'),
  states: {
    list: {},
    detail: {},
    notFound: {},
  },
})

const parentShape = state<{ data: { ids: string[] }; starts: { child: Each<typeof threads> } }>()({
  data: { ids: [] },
  starts: (start) => ({
    child: start({
      each: 'ids',
      args: (key) => ({ selectedId: key, panel: 'chat' as const }),
      state: threads,
    }),
  }),
})

const binding = vueBinding<{ threads: typeof threads; parent: typeof parentShape }>()
declare const router: Router

const bound = binding.useState('threads')

// holds: package.vue-router-sync
// Real vue-router 4 + vueBinding (with async Bound.send) infer Route, To, Slice, and Event with zero casts
export const realRouterZeroCast: () => void = useRouteSync(router, bound, {
  readRoute: (loc) => ({
    id: typeof loc.params.id === 'string' ? loc.params.id : null,
    panel: (loc.query.panel === 'diff' ? 'diff' : 'chat') as Panel,
    tags: typeof loc.query.tag === 'string' ? ([loc.query.tag] as readonly string[]) : ([] as readonly string[]),
  }),
  readState: (v) => ({
    id: v.data.selectedId,
    panel: v.data.panel,
    tags: v.data.tags,
  }),
  toEvent: ({ id, panel, tags }) => ({ type: 'ROUTE_SYNCED', id, panel, tags }),
  toLocation: ({ id, panel }, loc): RouteLocationRaw => ({
    name: id ? 'thread-detail' : 'thread-list',
    params: id ? { id } : {},
    query: { ...loc.query, panel },
    hash: loc.hash,
  }),
  mode: (_next, _prev, v) => (v.at === 'notFound' ? 'replace' : 'push'),
})

// Custom `equal` also infers `Slice` with zero casts
export const customEqual: () => void = useRouteSync(router, bound, {
  readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
  readState: (v) => v.data.selectedId,
  equal: (a, b) => a === b,
  toEvent: (id) => ({ type: 'ROUTE_SYNCED', id, panel: 'chat', tags: [] }),
  toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
})

// Child state (`Shown<S> | undefined`) works cleanly with `useRouteSync`
const parent = binding.useState('parent')
const child = binding.useState(() => parent.child('child', 'k'))
export const nullableChild: () => void = useRouteSync(router, child, {
  readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
  readState: (v) => v?.data.selectedId ?? null,
  toEvent: (id) => ({ type: 'ROUTE_SYNCED', id, panel: 'chat', tags: [] }),
  toLocation: (id) => (id ? { path: `/threads/${id}` } : { path: '/threads' }),
})

// Valid 0-arg mode (`mode: () => 'replace'`) must NOT break `Slice` inference!
export const zeroArgMode: () => void = useRouteSync(router, bound, {
  readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
  readState: (v) => v.data.selectedId,
  toEvent: (id) => ({ type: 'ROUTE_SYNCED', id, panel: 'chat', tags: [] }),
  toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  mode: () => 'replace',
})

// holds: package.vue-router-sync
// Custom async and sync RouteSyncBound doubles both satisfy RouteSyncBound
export const customBounds = (
  stateRef: Readonly<Ref<string | null>>,
  asyncBound: RouteSyncBound<string | null, string | null>,
): readonly (() => void)[] => {
  const syncBound: RouteSyncBound<string | null, string | null> = {
    state: stateRef,
    send: (_id) => {},
  }
  const promiseBound: RouteSyncBound<string | null, string | null> = {
    state: stateRef,
    send: async (_id) => {},
  }
  const spec = {
    readRoute: (loc: { readonly params: { readonly id?: string | string[] } }) =>
      typeof loc.params.id === 'string' ? loc.params.id : null,
    readState: (v: string | null) => v,
    toEvent: (id: string | null) => id,
    toLocation: (id: string | null): RouteLocationRaw => (id ? `/threads/${id}` : '/threads'),
  }
  return [
    useRouteSync(router, syncBound, spec),
    useRouteSync(router, promiseBound, spec),
    useRouteSync(router, asyncBound, spec),
  ]
}

// holds: package.vue-router-sync
// Refusals: wrong event, wrong field, wrong mode, wrong location, bound `this` on every spec callback
export const refusals = () => {
  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    // @ts-expect-error an event the state does not take
    toEvent: (id) => ({ type: 'UNKNOWN', id }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    // @ts-expect-error a field the state does not hold
    readState: (v) => v.data.nonexistent,
    toEvent: (id) => ({ type: 'ROUTE_SYNCED', id, panel: 'chat', tags: [] }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
    // @ts-expect-error mode returns only 'push' or 'replace'
    mode: () => 'reload',
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    // @ts-expect-error a number is not a valid vue-router RouteLocationRaw
    toLocation: () => 42,
  })

  useRouteSync(router, bound, {
    // @ts-expect-error spec callbacks are `this: void`
    readRoute(this: { readonly x: number }, loc) {
      return typeof loc.params.id === 'string' ? `${loc.params.id}${this.x}` : null
    },
    readState: (v) => v.data.selectedId,
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    // @ts-expect-error readState is `this: void`
    readState(this: { readonly x: number }, v) {
      return v.data.selectedId ?? String(this.x)
    },
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    // @ts-expect-error equal is `this: void`
    equal(this: { readonly x: number }, a, b) {
      return a === b && this.x > 0
    },
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    // @ts-expect-error toEvent is `this: void`
    toEvent(this: { readonly x: number }) {
      return { type: 'OPEN' as const, id: String(this.x), panel: 'chat' as const }
    },
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    // @ts-expect-error toLocation is `this: void`
    toLocation(this: { readonly x: number }, id) {
      return id ? `/threads/${id}/${this.x}` : '/threads'
    },
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
    // @ts-expect-error mode is `this: void`
    mode(this: { readonly x: number }) {
      return this.x > 0 ? 'push' : 'replace'
    },
  })

  useRouteSync(router, bound, {
    readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
    readState: (v) => v.data.selectedId,
    toEvent: () => ({ type: 'OPEN', id: 'x', panel: 'chat' }),
    toLocation: (id) => (id ? `/threads/${id}` : '/threads'),
    // @ts-expect-error onError is `this: void`
    onError(this: { readonly x: number }) {
      void this.x
    },
  })
}

// holds: package.vue-router-sync
export const arrayQuery = useRouteSync(router, bound, {
  readRoute: (loc) => (typeof loc.params.id === 'string' ? loc.params.id : null),
  readState: (v) => v.data.selectedId,
  toEvent: (id) => ({ type: 'ROUTE_SYNCED', id, panel: 'chat', tags: [] }),
  toLocation: () => ({ path: '/threads', query: { tag: ['a', 'b'] } }),
  onError: (_error, takeOver) => {
    takeOver()
    void router.push('/other')
  },
})
