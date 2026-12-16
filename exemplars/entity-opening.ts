// apack's entity-opening flow (`packages/apack-host/src/features/application/fe/entity-opening.ts:137-307` at
// 1b6afd4107): while an entity-open request is active (`opening.catalog`, `opening.checking`, `opening.waiting`),
// leaving the compound `opening` state for any reason — superseding open (line 144), invalid ID (148), disconnected
// (153), destination problem on open (162), cancel (177), refused (183), unloaded pack (189), replaced runtime (196),
// changed destination (204), catalog disconnected (217), catalog destination problem (224), missing entity (247),
// check failure (255), READY destination problem (277), DELIVER completion or refusal (301), or stop — reports
// `ENTITY_OPEN_FINISHED` for its token once through `exit`, replacing all 15 leave-reports with a single 3-line exit.
import type { Kernel } from '../contract/index.ts'
import { givenOf, state, type Dropped, type InferShape } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

export interface SurfaceBindingIdentity {
  readonly token: string
  readonly packId: string
  readonly registrationId?: string
}

export interface SurfaceDeclaration {
  readonly featureRef: string
  readonly packId: string
}

export interface EntityOpenRequest {
  readonly id: string
  readonly token: string
  readonly target?: {
    readonly declaration: SurfaceDeclaration
    readonly binding?: SurfaceBindingIdentity
  }
}

export type DestinationSelection =
  | { readonly status: 'declared'; readonly destination: SurfaceDeclaration }
  | { readonly status: 'disabled'; readonly destinations: readonly SurfaceDeclaration[] }
  | { readonly status: 'ambiguous'; readonly destinations: readonly SurfaceDeclaration[] }
  | { readonly status: 'unclaimed' }

export interface EntityOpeningOptions {
  readonly entityExists: (id: string, signal: Dropped) => Promise<boolean>
  readonly catalogStatus: () => 'loading' | 'ready'
  readonly selectDestination: (entityType: string) => DestinationSelection
  readonly bindingFor: (featureRef: string) => SurfaceBindingIdentity | undefined
  readonly isEligible: (featureRef: string) => boolean
  readonly isConnected: () => boolean
  readonly hasSurface: (surfaceRef: string) => boolean
}

type OpeningEvents =
  | { type: 'OPEN_ENTITY'; id: string; token: string }
  | { type: 'CANCEL' }
  | { type: 'CHANGED' }
  | { type: 'UNLOADED'; packId: string }
  | { type: 'RUNTIMES_UPDATED'; runtimes: Readonly<Record<string, string>> }
  | { type: 'READY'; token: string }
  | { type: 'DELIVER'; token: string }
  | { type: 'REFUSED'; token: string; detail: string }

type OpeningReports =
  | { type: 'ENTITY_OPEN_FINISHED'; token: string }
  | { type: 'OPEN_SURFACE'; surface: string; token: string }
  | { type: 'DELIVER_ENTITY'; surface: string; id: string }
  | { type: 'NOTIFY_ERROR'; title: string; detail: string }

const entityTypeOf = (id: string): string => id.slice(0, id.indexOf('-'))

const sameDeclaration = (a: SurfaceDeclaration, b: SurfaceDeclaration): boolean =>
  a.featureRef === b.featureRef && a.packId === b.packId

const sameBinding = (current: SurfaceBindingIdentity | undefined, captured: SurfaceBindingIdentity): boolean =>
  current !== undefined &&
  current.token === captured.token &&
  current.packId === captured.packId &&
  current.registrationId === captured.registrationId

const destinationDetail = (selection: Exclude<DestinationSelection, { status: 'declared' }>): string => {
  switch (selection.status) {
    case 'disabled':
      return `The destination is disabled: ${selection.destinations.map((entry) => entry.featureRef).join(', ')}.`
    case 'ambiguous':
      return `Multiple destinations claim this entity: ${selection.destinations.map((entry) => entry.featureRef).join(', ')}.`
    case 'unclaimed':
      return 'No enabled feature declares that it opens this entity type.'
  }
}

const destinationProblem = (options: EntityOpeningOptions, request: EntityOpenRequest): string | undefined => {
  const selection = options.selectDestination(entityTypeOf(request.id))
  if (selection.status !== 'declared') return destinationDetail(selection)
  if (
    request.target !== undefined &&
    (!sameDeclaration(selection.destination, request.target.declaration) ||
      (request.target.binding !== undefined &&
        !sameBinding(options.bindingFor(selection.destination.featureRef), request.target.binding)))
  ) {
    return 'The destination changed while this entity was opening. Open it again.'
  }
  return undefined
}

const resolveTarget = (options: EntityOpeningOptions, request: EntityOpenRequest) => {
  const selection = options.selectDestination(entityTypeOf(request.id))
  if (selection.status !== 'declared') throw new Error('Entity destination was not resolved')
  const declaration = selection.destination
  const binding = options.isEligible(declaration.featureRef) ? options.bindingFor(declaration.featureRef) : undefined
  return { declaration, ...(binding === undefined ? {} : { binding }) }
}

const openingShape = {
  initial: 'idle' as const,
  reports: undefined as unknown as OpeningReports,
  states: {
    idle: {},
    opening: {
      data: { request: givenOf<EntityOpenRequest>() },
      initial: 'catalog' as const,
      states: {
        catalog: {},
        checking: {},
        waiting: {},
      },
    },
  },
}

type OpeningShape = InferShape<typeof openingShape>

export const entityOpening = (options: EntityOpeningOptions) => {
  const refuse = (report: (event: OpeningReports) => void, request: EntityOpenRequest, detail: string): void => {
    report({ type: 'NOTIFY_ERROR', title: `Couldn't open ${request.id}`, detail })
  }

  return state<OpeningShape, OpeningEvents>()({
    initial: 'idle',
    on: {
      // Entering `opening` exits any prior in-flight request (replacing apack line 144) and runs pre-checks in `entered`
      OPEN_ENTITY: ({ id, token }) => ({
        at: 'opening',
        data: { request: { id, token } },
      }),
    },
    states: {
      idle: {},
      opening: {
        data: { request: givenOf<EntityOpenRequest>() },
        initial: 'catalog',
        entered: ({ data, report }) => {
          const request = data.request
          if (typeof request.id !== 'string' || !request.id.includes('-')) {
            refuse(report, request, 'The entity ID is invalid.')
            return { at: 'idle' }
          }
          if (!options.isConnected()) {
            refuse(report, request, 'The app is disconnected.')
            return { at: 'idle' }
          }
          if (options.catalogStatus() === 'loading') return
          const problem = destinationProblem(options, request)
          if (problem !== undefined) {
            refuse(report, request, problem)
            return { at: 'idle' }
          }
          const target = resolveTarget(options, request)
          return { at: 'opening.checking', data: { request: { ...request, target } } }
        },
        exit: ({ data, report }) => {
          report({ type: 'ENTITY_OPEN_FINISHED', token: data.request.token })
        },
        on: {
          CANCEL: () => ({ at: 'idle' }),
          REFUSED: ({ token, detail }, { data, report }) => {
            if (data.request.token !== token) return
            refuse(report, data.request, detail)
            return { at: 'idle' }
          },
          UNLOADED: ({ packId }, { data, report }) => {
            if (data.request.target?.declaration.packId !== packId) return
            refuse(report, data.request, 'Its destination was unloaded.')
            return { at: 'idle' }
          },
          RUNTIMES_UPDATED: ({ runtimes }, { data, report }) => {
            const binding = data.request.target?.binding
            if (binding?.registrationId === undefined || runtimes[binding.packId] === binding.registrationId) return
            refuse(report, data.request, 'Its destination was replaced. Open it again.')
            return { at: 'idle' }
          },
          CHANGED: (_event, { data, report }) => {
            if (data.request.target === undefined) return
            const problem = destinationProblem(options, data.request)
            if (problem === undefined) return
            refuse(report, data.request, problem)
            return { at: 'idle' }
          },
        },
        states: {
          catalog: {
            on: {
              CHANGED: (_event, { data, report }) => {
                const request = data.request
                if (!options.isConnected()) {
                  refuse(report, request, 'The app is disconnected.')
                  return { at: 'idle' }
                }
                if (options.catalogStatus() === 'loading') return
                const problem = destinationProblem(options, request)
                if (problem !== undefined) {
                  refuse(report, request, problem)
                  return { at: 'idle' }
                }
                const target = resolveTarget(options, request)
                return { at: 'opening.checking', data: { request: { ...request, target } } }
              },
            },
          },
          checking: {
            run: (run) =>
              run({
                args: (data) => data.request.id,
                work: (id, { signal }) => options.entityExists(id, signal),
                done: (ended, { data, report }) => {
                  if (!ended.ok) {
                    refuse(report, data.request, ended.failure.message)
                    return { at: 'idle' }
                  }
                  if (!ended.value) {
                    refuse(report, data.request, 'This entity no longer exists or is in the trash.')
                    return { at: 'idle' }
                  }
                  return { at: 'opening.waiting' }
                },
              }),
          },
          waiting: {
            entered: ({ data, report }) => {
              if (data.request.target !== undefined) {
                report({
                  type: 'OPEN_SURFACE',
                  surface: data.request.target.declaration.featureRef,
                  token: data.request.token,
                })
              }
            },
            on: {
              READY: ({ token }, { data, report }) => {
                if (data.request.token !== token) return
                const problem = destinationProblem(options, data.request)
                if (problem !== undefined) {
                  refuse(report, data.request, problem)
                  return { at: 'idle' }
                }
                return {
                  data: (draft) => {
                    if (draft.request.target !== undefined && draft.request.target.binding === undefined) {
                      const binding = options.bindingFor(draft.request.target.declaration.featureRef)
                      if (binding !== undefined) draft.request.target.binding = binding
                    }
                  },
                }
              },
              DELIVER: ({ token }, { data, report }) => {
                if (data.request.token !== token || data.request.target === undefined) return
                const surface = data.request.target.declaration.featureRef
                const problem =
                  destinationProblem(options, data.request) ??
                  (!options.isEligible(surface) ? `The surface "${surface}" is no longer ready.` : undefined) ??
                  (!options.hasSurface(surface)
                    ? `The destination actor "${surface}" is no longer available.`
                    : undefined)
                if (problem !== undefined) refuse(report, data.request, problem)
                else report({ type: 'DELIVER_ENTITY', surface, id: data.request.id })
                return { at: 'idle' }
              },
            },
          },
        },
      },
    },
  })
}

export const run = async (kernel: Kernel): Promise<void> => {
  const existing = new Set(['note-1', 'note-3'])
  let checkThrows = false
  let catalogState: 'loading' | 'ready' = 'ready'
  let connected = true
  let eligible = true
  let surfacePresent = true
  let declaration: SurfaceDeclaration = { featureRef: 'notes', packId: 'pack-notes' }
  let selectionMode: 'declared' | 'unclaimed' | 'disabled' = 'declared'
  let currentBinding: SurfaceBindingIdentity | undefined = {
    token: 'bind-1',
    packId: 'pack-notes',
    registrationId: 'reg-1',
  }

  const opener = entityOpening({
    entityExists: async (id) => {
      if (checkThrows) throw new Error('disk read failed')
      return existing.has(id)
    },
    catalogStatus: () => catalogState,
    selectDestination: () =>
      selectionMode === 'declared'
        ? { status: 'declared', destination: declaration }
        : selectionMode === 'disabled'
          ? { status: 'disabled', destinations: [declaration] }
          : { status: 'unclaimed' },
    bindingFor: () => currentBinding,
    isEligible: () => eligible,
    isConnected: () => connected,
    hasSurface: () => surfacePresent,
  })
  const events: OpeningReports[] = []

  const shell = state<
    {
      data: { open: boolean }
      starts: { opener: typeof opener }
    },
    { type: 'STOP_OPENER' },
    {},
    OpeningReports
  >()({
    data: { open: true },
    starts: (start) => ({
      opener: start({ state: opener, from: ['open'], args: ({ open }) => (open ? {} : null) }),
    }),
    on: {
      STOP_OPENER: () => ({ data: { open: false } }),
    },
    internal: {
      ENTITY_OPEN_FINISHED: (event) => void events.push(event),
      OPEN_SURFACE: (event) => void events.push(event),
      DELIVER_ENTITY: (event) => void events.push(event),
      NOTIFY_ERROR: (event) => void events.push(event),
    },
  })

  const h = host(kernel)
  h.start('shell', shell)

  // 1. Happy path (apack line 301): immediate checking -> waiting -> READY -> DELIVER -> idle; exit reports once
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't1' })
  await h.settled()
  equal(h.read('shell/opener')?.at, 'opening.waiting', 'reaches waiting when catalog is ready and entity exists')
  h.send('shell/opener', { type: 'READY', token: 't1' })
  equal(h.read('shell/opener')?.at, 'opening.waiting', 'READY with valid destination stays in waiting')
  h.send('shell/opener', { type: 'DELIVER', token: 't1' })
  equal(h.read('shell/opener')?.at, 'idle', 'returns to idle on deliver')
  equal(
    events,
    [
      { type: 'OPEN_SURFACE', surface: 'notes', token: 't1' },
      { type: 'DELIVER_ENTITY', surface: 'notes', id: 'note-1' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't1' },
    ],
    'exit reports ENTITY_OPEN_FINISHED after delivery',
  )

  // 2. Immediate refusals on OPEN_ENTITY: invalid ID (148), disconnected (153), destination problem (162)
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'badid', token: 't-inv' })
  equal(h.read('shell/opener')?.at, 'idle', 'invalid ID returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open badid", detail: 'The entity ID is invalid.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-inv' },
    ],
    'exit reports finish on invalid ID',
  )

  events.length = 0
  connected = false
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-disc' })
  connected = true
  equal(h.read('shell/opener')?.at, 'idle', 'disconnected open returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'The app is disconnected.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-disc' },
    ],
    'exit reports finish when disconnected',
  )

  events.length = 0
  selectionMode = 'unclaimed'
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-uncl' })
  selectionMode = 'declared'
  equal(h.read('shell/opener')?.at, 'idle', 'unclaimed destination returns to idle')
  equal(
    events,
    [
      {
        type: 'NOTIFY_ERROR',
        title: "Couldn't open note-1",
        detail: 'No enabled feature declares that it opens this entity type.',
      },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-uncl' },
    ],
    'exit reports finish on destination problem',
  )

  // 3. Catalog loading -> CHANGED disconnected (217), CHANGED problem (224), and CANCEL (177)
  events.length = 0
  catalogState = 'loading'
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-cat-disc' })
  equal(h.read('shell/opener')?.at, 'opening.catalog', 'waits in catalog while loading')
  connected = false
  h.send('shell/opener', { type: 'CHANGED' })
  connected = true
  equal(h.read('shell/opener')?.at, 'idle', 'catalog CHANGED while disconnected returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'The app is disconnected.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-cat-disc' },
    ],
    'catalog CHANGED while disconnected reports error and finish',
  )

  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-cat-prob' })
  catalogState = 'ready'
  selectionMode = 'disabled'
  h.send('shell/opener', { type: 'CHANGED' })
  selectionMode = 'declared'
  equal(h.read('shell/opener')?.at, 'idle', 'catalog CHANGED with disabled destination returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'The destination is disabled: notes.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-cat-prob' },
    ],
    'catalog CHANGED with disabled destination reports error and finish',
  )

  events.length = 0
  catalogState = 'loading'
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-cancel' })
  h.send('shell/opener', { type: 'CANCEL' })
  catalogState = 'ready'
  equal(h.read('shell/opener')?.at, 'idle', 'cancel returns to idle')
  equal(events, [{ type: 'ENTITY_OPEN_FINISHED', token: 't-cancel' }], 'exit reports finish on cancel')

  // 4. Checking failures: missing entity (247) and throwing check (255)
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-gone', token: 't-gone' })
  await h.settled()
  equal(h.read('shell/opener')?.at, 'idle', 'missing entity returns to idle')
  equal(
    events,
    [
      {
        type: 'NOTIFY_ERROR',
        title: "Couldn't open note-gone",
        detail: 'This entity no longer exists or is in the trash.',
      },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-gone' },
    ],
    'missing entity reports error and finish',
  )

  events.length = 0
  checkThrows = true
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-err' })
  await h.settled()
  checkThrows = false
  equal(h.read('shell/opener')?.at, 'idle', 'failed check returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'disk read failed' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-err' },
    ],
    'failed check reports error and finish',
  )

  // 5. REFUSED (183), UNLOADED (189), RUNTIMES_UPDATED (196), CHANGED (204)
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-ref' })
  await h.settled()
  events.length = 0
  h.send('shell/opener', { type: 'REFUSED', token: 'wrong', detail: 'ignored' })
  equal(h.read('shell/opener')?.at, 'opening.waiting', 'mismatched REFUSED token is ignored')
  h.send('shell/opener', { type: 'REFUSED', token: 't-ref', detail: 'denied' })
  equal(h.read('shell/opener')?.at, 'idle', 'matching REFUSED returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'denied' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-ref' },
    ],
    'matching REFUSED reports error and finish',
  )

  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-unl' })
  await h.settled()
  events.length = 0
  h.send('shell/opener', { type: 'UNLOADED', packId: 'other-pack' })
  equal(h.read('shell/opener')?.at, 'opening.waiting', 'unrelated pack UNLOADED is ignored')
  h.send('shell/opener', { type: 'UNLOADED', packId: 'pack-notes' })
  equal(h.read('shell/opener')?.at, 'idle', 'matching pack UNLOADED returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'Its destination was unloaded.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-unl' },
    ],
    'matching pack UNLOADED reports error and finish',
  )

  // READY captures a binding that was not eligible at open time, then RUNTIMES_UPDATED detects replacement (196)
  eligible = false
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-rt' })
  await h.settled()
  eligible = true
  events.length = 0
  h.send('shell/opener', { type: 'READY', token: 't-rt' })
  h.send('shell/opener', { type: 'RUNTIMES_UPDATED', runtimes: { 'pack-notes': 'reg-1' } })
  equal(h.read('shell/opener')?.at, 'opening.waiting', 'matching registrationId stays waiting')
  h.send('shell/opener', { type: 'RUNTIMES_UPDATED', runtimes: { 'pack-notes': 'reg-2' } })
  equal(h.read('shell/opener')?.at, 'idle', 'replaced runtime returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'Its destination was replaced. Open it again.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-rt' },
    ],
    'replaced runtime reports error and finish',
  )

  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-chg' })
  await h.settled()
  events.length = 0
  declaration = { featureRef: 'notes-v2', packId: 'pack-notes' }
  h.send('shell/opener', { type: 'CHANGED' })
  declaration = { featureRef: 'notes', packId: 'pack-notes' }
  equal(h.read('shell/opener')?.at, 'idle', 'CHANGED with drifted declaration returns to idle')
  equal(
    events,
    [
      {
        type: 'NOTIFY_ERROR',
        title: "Couldn't open note-1",
        detail: 'The destination changed while this entity was opening. Open it again.',
      },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-chg' },
    ],
    'CHANGED with drifted declaration reports error and finish',
  )

  // 6. READY destination problem (277) and DELIVER ineligible / missing surface refusals (301)
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-rdy-prob' })
  await h.settled()
  events.length = 0
  currentBinding = { token: 'bind-2', packId: 'pack-notes', registrationId: 'reg-2' }
  h.send('shell/opener', { type: 'READY', token: 't-rdy-prob' })
  currentBinding = { token: 'bind-1', packId: 'pack-notes', registrationId: 'reg-1' }
  equal(h.read('shell/opener')?.at, 'idle', 'READY with drifted binding returns to idle')
  equal(
    events,
    [
      {
        type: 'NOTIFY_ERROR',
        title: "Couldn't open note-1",
        detail: 'The destination changed while this entity was opening. Open it again.',
      },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-rdy-prob' },
    ],
    'READY with drifted binding reports error and finish',
  )

  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-del-inelig' })
  await h.settled()
  events.length = 0
  eligible = false
  h.send('shell/opener', { type: 'DELIVER', token: 't-del-inelig' })
  eligible = true
  equal(h.read('shell/opener')?.at, 'idle', 'DELIVER with ineligible surface returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', title: "Couldn't open note-1", detail: 'The surface "notes" is no longer ready.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-del-inelig' },
    ],
    'DELIVER with ineligible surface reports error and finish',
  )

  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-del-nosurf' })
  await h.settled()
  events.length = 0
  surfacePresent = false
  h.send('shell/opener', { type: 'DELIVER', token: 't-del-nosurf' })
  surfacePresent = true
  equal(h.read('shell/opener')?.at, 'idle', 'DELIVER with missing surface actor returns to idle')
  equal(
    events,
    [
      {
        type: 'NOTIFY_ERROR',
        title: "Couldn't open note-1",
        detail: 'The destination actor "notes" is no longer available.',
      },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-del-nosurf' },
    ],
    'DELIVER with missing surface actor reports error and finish',
  )

  // 7. Superseding OPEN_ENTITY while active exits old token (144) and enters new one (even if new one fails immediately)
  catalogState = 'loading'
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-3', token: 't3' })
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'badid', token: 't-sup-inv' })
  equal(h.read('shell/opener')?.at, 'idle', 'superseding with invalid ID exits old and refuses new')
  equal(
    events,
    [
      { type: 'ENTITY_OPEN_FINISHED', token: 't3' },
      { type: 'NOTIFY_ERROR', title: "Couldn't open badid", detail: 'The entity ID is invalid.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't-sup-inv' },
    ],
    'superseding with invalid ID exits old and reports error and finish for new',
  )

  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-3', token: 't4' })
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't5' })
  equal(
    events,
    [{ type: 'ENTITY_OPEN_FINISHED', token: 't4' }],
    'superseding open leaves opening and reports finish for the replaced token',
  )

  // 8. Stopping the child while active still runs exit
  events.length = 0
  h.send('shell', { type: 'STOP_OPENER' })
  await h.settled()
  equal(
    events,
    [{ type: 'ENTITY_OPEN_FINISHED', token: 't5' }],
    'stopping the opening state runs exit and reports finish for the in-flight token',
  )
  equal(h.defects(), [], 'no defects')
  ok(h.idle(), 'system is idle')
}
