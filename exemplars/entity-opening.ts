// apack's entity-opening flow (`packages/apack-host/src/features/application/fe/entity-opening.ts:137-307` at
// 1b6afd4107): while an entity-open request is active (`opening.catalog`, `opening.checking`, `opening.waiting`),
// leaving the opening state for any reason — delivery, cancel, missing entity, refusal, a superseding open, or stop —
// reports `ENTITY_OPEN_FINISHED` for its token once through `exit`, replacing twelve repeated report calls.
import type { Kernel } from '../contract/index.ts'
import { givenOf, state, type InferShape } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

interface EntityOpenRequest {
  readonly id: string
  readonly token: string
  readonly surface?: string
}

type OpeningEvents =
  | { type: 'OPEN_ENTITY'; id: string; token: string }
  | { type: 'CATALOG_READY'; surface: string | null }
  | { type: 'DELIVER'; token: string }
  | { type: 'CANCEL' }
  | { type: 'REFUSED'; token: string; detail: string }

type OpeningReports =
  | { type: 'ENTITY_OPEN_FINISHED'; token: string }
  | { type: 'OPEN_SURFACE'; surface: string; token: string }
  | { type: 'DELIVER_ENTITY'; surface: string; id: string }
  | { type: 'NOTIFY_ERROR'; detail: string }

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

export const entityOpening = (entityExists: (id: string) => Promise<boolean>) =>
  state<OpeningShape, OpeningEvents>()({
    initial: 'idle',
    on: {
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
        exit: ({ data, report }) => {
          report({ type: 'ENTITY_OPEN_FINISHED', token: data.request.token })
        },
        on: {
          CANCEL: () => ({ at: 'idle' }),
          REFUSED: ({ token, detail }, { data, report }) => {
            if (data.request.token !== token) return
            report({ type: 'NOTIFY_ERROR', detail })
            return { at: 'idle' }
          },
        },
        states: {
          catalog: {
            on: {
              CATALOG_READY: ({ surface }, { report }) => {
                if (surface === null) {
                  report({ type: 'NOTIFY_ERROR', detail: 'No destination claims this entity.' })
                  return { at: 'idle' }
                }
                return { at: 'opening.checking', data: (draft) => void (draft.request.surface = surface) }
              },
            },
          },
          checking: {
            run: (run) =>
              run({
                args: (data) => data.request.id,
                work: (id) => entityExists(id),
                done: (ended, { report }) => {
                  if (!ended.ok) {
                    report({ type: 'NOTIFY_ERROR', detail: ended.failure.message })
                    return { at: 'idle' }
                  }
                  if (!ended.value) {
                    report({ type: 'NOTIFY_ERROR', detail: 'Entity no longer exists.' })
                    return { at: 'idle' }
                  }
                  return { at: 'opening.waiting' }
                },
              }),
          },
          waiting: {
            entered: ({ data, report }) => {
              if (data.request.surface !== undefined) {
                report({ type: 'OPEN_SURFACE', surface: data.request.surface, token: data.request.token })
              }
            },
            on: {
              DELIVER: ({ token }, { data, report }) => {
                if (data.request.token !== token || data.request.surface === undefined) return
                report({ type: 'DELIVER_ENTITY', surface: data.request.surface, id: data.request.id })
                return { at: 'idle' }
              },
            },
          },
        },
      },
    },
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const existing = new Set(['note-1', 'note-3'])
  const opener = entityOpening(async (id) => existing.has(id))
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

  // 1. Happy path: catalog -> checking -> waiting -> DELIVER -> idle; exit reports ENTITY_OPEN_FINISHED once
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't1' })
  h.send('shell/opener', { type: 'CATALOG_READY', surface: 'notes' })
  await h.settled()
  equal(h.read('shell/opener')?.at, 'opening.waiting', 'reaches waiting after entity exists')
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

  // 2. Missing entity: checking exits to idle and reports both error and finish
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-gone', token: 't2' })
  h.send('shell/opener', { type: 'CATALOG_READY', surface: 'notes' })
  await h.settled()
  equal(h.read('shell/opener')?.at, 'idle', 'missing entity returns to idle')
  equal(
    events,
    [
      { type: 'NOTIFY_ERROR', detail: 'Entity no longer exists.' },
      { type: 'ENTITY_OPEN_FINISHED', token: 't2' },
    ],
    'exit fires on check failure without repeating report in done',
  )

  // 3. Cancel from catalog exits to idle and reports finish
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't-cancel' })
  h.send('shell/opener', { type: 'CANCEL' })
  equal(h.read('shell/opener')?.at, 'idle', 'cancel returns to idle')
  equal(events, [{ type: 'ENTITY_OPEN_FINISHED', token: 't-cancel' }], 'exit reports finish on cancel')

  // 4. Superseding OPEN_ENTITY while active exits the old token and enters the new one
  events.length = 0
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-3', token: 't3' })
  h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 't4' })
  equal(
    events,
    [{ type: 'ENTITY_OPEN_FINISHED', token: 't3' }],
    'superseding open leaves opening and reports finish for the replaced token',
  )

  // 4. Stopping the child while active still runs exit
  events.length = 0
  h.send('shell', { type: 'STOP_OPENER' })
  await h.settled()
  equal(
    events,
    [{ type: 'ENTITY_OPEN_FINISHED', token: 't4' }],
    'stopping the opening state runs exit and reports finish for the in-flight token',
  )
  equal(h.defects(), [], 'no defects')
  ok(h.idle(), 'system is idle')
}
