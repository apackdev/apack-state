// Only the selector boundary is shared. The kernels discover changes and decide what to do independently.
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

export const feedback = (where: string, name: string, from: readonly string[]): string =>
  `${where}: hold ${name} would change its own inputs in a circle (${from.join(', ')})`
