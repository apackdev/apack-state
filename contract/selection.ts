// The kernels discover changes and decide what to do independently.
import type { Data, Hold, WorkFailure } from './index.ts'

export function select(hold: Hold, data: Data): unknown {
  const { args, from } = hold
  if (!args || !from?.length) throw new Error('a changing hold needs args and from')
  const fields: Record<string, unknown> = Object.create(null)
  for (const field of from) fields[field] = data[field]
  let missing: string | undefined
  const selection = args(
    new Proxy(Object.freeze(fields), {
      get(target, key) {
        if (typeof key === 'string' && !Object.hasOwn(target, key)) {
          missing ??= key
          throw new Error(undeclared(key))
        }
        return Reflect.get(target, key)
      },
    }),
  )
  // A caught read still invalidates this selection. Otherwise the dependency index would be unsound.
  if (missing !== undefined) throw new Error(undeclared(missing))
  return selection
}

const undeclared = (field: string) => `hold args read ${field}, which it does not name in from`

export function uncertain(failure: WorkFailure | undefined): boolean {
  const error = failure?.error
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'HOLD_RELEASE_UNCONFIRMED'
}

/** Why nothing is acquired in place of a hold the host gave up on: as an adapter says its cleanup is uncertain. */
export const givenUp = (why: string): WorkFailure =>
  Object.freeze({
    kind: 'failed',
    message: why,
    error: Object.freeze({ name: 'Error', message: why, code: 'HOLD_RELEASE_UNCONFIRMED' }),
  })

export const feedback = (where: string, name: string, from: readonly string[]): string =>
  `${where}: hold ${name} would change its own inputs in a circle (${from.join(', ')})`

// Publish only the causes of this action. A later selection may already be
// committed by the time the scheduler invokes it. Never expose mutable state.
export const causedBy = (causes: readonly number[] | undefined): { readonly causes?: readonly number[] } =>
  causes?.length ? { causes: Object.freeze(causes) } : {}

// Replay accepts outside input. A captured array can still have holes or its
// own iterator. Check every position before either kernel consumes the chain.
export function validCauses(ids: readonly number[]): boolean {
  if (!Array.isArray(ids) || Object.hasOwn(ids, Symbol.iterator)) return false
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]
    if (!Object.hasOwn(ids, i) || id === undefined || !Number.isSafeInteger(id) || id <= 0) return false
  }
  return true
}
