// Transcribed from `INSTALL_PACK` in apack `packages/apack-host/src/features/packs/be/system.ts` at commit `1b6afd4107`.
//
// In apack, `INSTALL_PACK` claimed an external `registry.claimPackOperation(packSlug)` lock, yielded out of the
// initial step transaction with `await Promise.resolve()` so DDL could run outside the data unit, installed the pack,
// and then dispatched `COMMIT_INSTALL` or `EMIT_LIST` through `commitInStep` to notify windows inside a step.
//
// Here it is one declared `answer({ prepare, work, done })`: `prepare` refuses `busy` when `packSlug` is already
// installing or claims it in state data; `work` runs outside any step transaction (no `await Promise.resolve()`),
// releasing any secondary id claim via `defer`; `done` clears the claim atomically in both outcomes — activating and
// notifying on success, or keeping the claim release + list refresh beside the refusal on failure.
import type { Kernel } from '../contract/index.ts'
import { answered, defineNet, prepared } from '../door/index.ts'
import { equal } from '../conformance/expect.ts'
import { host } from './host.ts'

export interface InstalledPack {
  readonly id: string
  readonly name: string
  readonly version: string
}

export interface PackInstallOutside {
  readonly isGitHubSource: (packSlug: string, sourceKind?: string) => boolean
  readonly claimById: (packId: string) => (() => void) | undefined
  readonly runInstall: (args: {
    readonly packSlug: string
    readonly sourceKind?: string
    readonly sha256?: string
    readonly onManifestId: (id: string) => void
  }) => Promise<InstalledPack>
  readonly recordInstalled: (packId: string, githubSlug?: string) => boolean
  readonly teardownPack: (packId: string) => Promise<void>
  readonly startAccepted: (packId: string) => { readonly problem?: string }
  readonly listPacks: () => readonly string[]
}

type PacksPeer = {
  events:
    | { readonly type: 'PACK_ACTIVATED'; readonly packId: string }
    | { readonly type: 'PACKS_LIST'; readonly packs: readonly string[] }
  asks: {}
}
type Net = { here: {}; peers: { packs: PacksPeer }; views: {} }

type Shape = {
  data: { readonly installing: { readonly [slug: string]: true } }
}

type Asks = {
  INSTALL_PACK: {
    args: { readonly packSlug: string; readonly sourceKind?: string; readonly sha256?: string }
    answer: {
      readonly packSlug: string
      readonly packId: string
      readonly packName: string
      readonly version: string
    }
    refuses: 'busy' | 'refused'
  }
}

export class PackBusyError extends Error {
  constructor(packId: string) {
    super(`An operation is already in progress for ${packId}`)
    this.name = 'PackBusyError'
  }
}

export const packsSystem = (outside: PackInstallOutside) =>
  defineNet<Net>({ peers: { packs: true } }).state<Shape, never, Asks>()({
    data: { installing: {} },
    answers: (answer) => ({
      INSTALL_PACK: answer({
        prepare: ({ packSlug, sourceKind, sha256 }, { data, refuse }) => {
          if (data.installing[packSlug]) {
            return refuse('busy', `An operation is already in progress for ${packSlug}`)
          }
          return prepared(
            {
              packSlug,
              ...(sourceKind !== undefined ? { sourceKind } : {}),
              ...(sha256 !== undefined ? { sha256 } : {}),
              isGitHub: outside.isGitHubSource(packSlug, sourceKind),
            },
            {
              data: (draft) => {
                draft.installing[packSlug] = true
              },
            },
          )
        },
        work: async (input, { defer }) => {
          const result = await outside.runInstall({
            packSlug: input.packSlug,
            ...(input.sourceKind !== undefined ? { sourceKind: input.sourceKind } : {}),
            ...(input.sha256 !== undefined ? { sha256: input.sha256 } : {}),
            onManifestId: (id) => {
              if (id === input.packSlug) return
              const release = outside.claimById(id)
              if (!release) throw new PackBusyError(id)
              defer(release)
            },
          })
          if (!outside.recordInstalled(result.id, input.isGitHub ? input.packSlug : undefined)) {
            await outside.teardownPack(result.id)
            throw new Error(`${result.name} was installed, but its install source and enablement could not be saved`)
          }
          return result
        },
        done: (outcome, { args, tell, refuse }) => {
          const releaseClaim = {
            data: (draft: { installing: Record<string, true> }): undefined => {
              delete draft.installing[args.packSlug]
              return undefined
            },
          }
          if (!outcome.ok) {
            tell('packs', { type: 'PACKS_LIST', packs: outside.listPacks() })
            const errName = (outcome.failure.error as { readonly name?: unknown } | undefined)?.name
            const kind = errName === 'PackBusyError' ? 'busy' : 'refused'
            return answered(refuse(kind, outcome.failure.message), releaseClaim)
          }
          const result = outcome.value
          const committed = outside.startAccepted(result.id)
          if (committed.problem) {
            tell('packs', { type: 'PACKS_LIST', packs: outside.listPacks() })
            return answered(refuse('refused', `${result.name} was installed but ${committed.problem}`), releaseClaim)
          }
          tell('packs', { type: 'PACK_ACTIVATED', packId: result.id })
          tell('packs', { type: 'PACKS_LIST', packs: outside.listPacks() })
          return answered(
            {
              packSlug: args.packSlug,
              packId: result.id,
              packName: result.name,
              version: result.version,
            },
            releaseClaim,
          )
        },
      }),
    }),
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const installed: string[] = []
  const secondaryClaims = new Set<string>()
  const tornDown: string[] = []
  const pending = new Map<string, { resolve: (p: InstalledPack) => void; reject: (e: Error) => void }>()
  let activationProblem: string | undefined

  const outside: PackInstallOutside = {
    isGitHubSource: (slug, kind) => kind === 'github' || slug.includes('/'),
    claimById: (id) => {
      if (secondaryClaims.has(id)) return undefined
      secondaryClaims.add(id)
      return () => void secondaryClaims.delete(id)
    },
    runInstall: ({ packSlug, onManifestId }) =>
      new Promise((resolve, reject) => {
        if (packSlug === 'alias-busy') {
          try {
            onManifestId('taken-id')
          } catch (err) {
            reject(err as Error)
            return
          }
        }
        if (packSlug === 'alias-ok') onManifestId('real-id')
        pending.set(packSlug, { resolve, reject })
      }),
    recordInstalled: (id) => {
      if (id === 'unrecordable') return false
      installed.push(id)
      return true
    },
    teardownPack: async (id) => void tornDown.push(id),
    startAccepted: () => (activationProblem ? { problem: activationProblem } : {}),
    listPacks: () => [...installed],
  }

  const h = host(kernel)
  h.start('packs', packsSystem(outside))
  const events = (): ReadonlyArray<{ readonly type: string; readonly packId?: string }> =>
    h.outputs.flatMap((o) =>
      o.kind === 'send' && o.peer === 'packs' ? [o.event as { type: string; packId?: string }] : [],
    )

  // 1. Concurrent install for the same slug is refused `busy` in prepare before any work starts
  const first = h.ask('packs', 'INSTALL_PACK', { packSlug: 'acme/notes' })
  await h.turn()
  const dup = await h.ask('packs', 'INSTALL_PACK', { packSlug: 'acme/notes' })
  equal([dup.ok, !dup.ok && dup.failure.kind], [false, 'busy'], 'concurrent install refused busy in prepare')

  // Complete first install -> activates, publishes list, clears claim
  pending.get('acme/notes')?.resolve({ id: 'notes', name: 'Notes', version: '1.0.0' })
  equal(
    await first,
    { ok: true, value: { packSlug: 'acme/notes', packId: 'notes', packName: 'Notes', version: '1.0.0' } },
    'first install answers with installed pack info',
  )
  equal(h.read('packs')?.data['installing'], {}, 'busy claim cleared after success')
  equal(
    events().map((e) => e.type),
    ['PACK_ACTIVATED', 'PACKS_LIST'],
    'success broadcasts activation and refreshed list',
  )

  // 2. Failure path (unrecordable -> teardown -> throw) releases claim, refreshes list, refuses `refused`
  const failed = h.ask('packs', 'INSTALL_PACK', { packSlug: 'bad-pack' })
  await h.turn()
  pending.get('bad-pack')?.resolve({ id: 'unrecordable', name: 'Bad', version: '0.1.0' })
  const failedOut = await failed
  equal([failedOut.ok, !failedOut.ok && failedOut.failure.kind], [false, 'refused'], 'unrecordable install refused')
  equal(tornDown, ['unrecordable'], 'teardown ran before failing')
  equal(h.read('packs')?.data['installing'], {}, 'busy claim cleared on failure')

  // 3. Secondary manifest id busy error maps to `busy` refusal and releases slug claim
  secondaryClaims.add('taken-id')
  const busySecondary = await h.ask('packs', 'INSTALL_PACK', { packSlug: 'alias-busy' })
  equal(
    [busySecondary.ok, !busySecondary.ok && busySecondary.failure.kind],
    [false, 'busy'],
    'secondary manifest id busy maps to busy refusal',
  )
  equal(h.read('packs')?.data['installing'], {}, 'busy claim cleared on secondary PackBusyError')

  // 4. Secondary manifest id claimed & released via defer on normal completion
  const aliased = h.ask('packs', 'INSTALL_PACK', { packSlug: 'alias-ok' })
  await h.turn()
  equal(secondaryClaims.has('real-id'), true, 'secondary id claimed while work runs')
  pending.get('alias-ok')?.resolve({ id: 'real-id', name: 'Real', version: '2.0.0' })
  await aliased
  equal(secondaryClaims.has('real-id'), false, 'secondary id released via defer when work ends')

  // 5. Activation problem in done keeps claim release + PACKS_LIST beside `refused`
  activationProblem = 'missing runtime'
  const broken = h.ask('packs', 'INSTALL_PACK', { packSlug: 'broken' })
  await h.turn()
  pending.get('broken')?.resolve({ id: 'broken', name: 'Broken', version: '0.2.0' })
  const brokenOut = await broken
  equal([brokenOut.ok, !brokenOut.ok && brokenOut.failure.kind], [false, 'refused'], 'activation problem refused')
  equal(h.read('packs')?.data['installing'], {}, 'claim cleared even when activation reports a problem')
  equal(h.defects(), [], 'zero defects across all install paths')
}
