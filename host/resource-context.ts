// One adapter can call a listener installed by a different hold. Do not infer
// the caller from pending operations. The same listener can notify independently.
type Token = { call?: Invocation }
interface Context {
  run<T>(token: Token, invoke: () => T): T
  get(): Token | undefined
}

interface Platform {
  AsyncContext?: { Variable?: new () => Context }
  process?: {
    getBuiltinModule?: (name: 'node:async_hooks') =>
      | {
          AsyncLocalStorage?: new () => Pick<Context, 'run'> & { getStore(): Token | undefined }
        }
      | undefined
  }
}

// Resolve once, on the first resource call. Keep platform types and imports out of
// the package API. A detached task keeps only an empty token after settlement.
export function resourceContext(platform: Platform): Context {
  try {
    const Variable = platform.AsyncContext?.Variable
    if (Variable) {
      const variable = new Variable()
      if (typeof variable.run === 'function' && typeof variable.get === 'function') return variable
    }
  } catch {
    // An incomplete shim need not mask native support.
  }
  try {
    const Storage = platform.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage
    if (Storage) {
      const storage = new Storage()
      if (typeof storage.run === 'function' && typeof storage.getStore === 'function') {
        return { run: (token, invoke) => storage.run(token, invoke), get: () => storage.getStore() }
      }
    }
  } catch {
    // Sandboxed hosts may deny access to an otherwise present capability.
  }

  // Without async context, a report after await must use the update's own
  // reporter for portable attribution. Never guess from a pending promise.
  let active: Token | undefined
  return {
    run(token, invoke) {
      const prior = active
      active = token
      try {
        return invoke()
      } finally {
        active = prior
      }
    },
    get: () => active,
  }
}

let context: Context | undefined

// Even if a task inherits the context forever, it keeps no reference to
// the host, resource, listener or signal. IDs alone can collide across hosts.
export class Invocation {
  private readonly owner: symbol
  readonly hold: number
  readonly id: number
  readonly causes: readonly number[] | undefined
  private readonly token: Token = { call: this }

  constructor(owner: symbol, hold: number, id = hold, causes?: readonly number[]) {
    this.causes = causes
    this.owner = owner
    this.hold = hold
    this.id = id
  }

  run<T>(invoke: () => T): T {
    context ??= resourceContext(globalThis as Platform)
    return context.run(this.token, invoke)
  }

  // Failure getters and abort listeners can notify other resources. Give
  // only that synchronous work the call's cause. Detached callbacks inherit
  // an expired scope, and the adapter's own invocation stays ended.
  immediate<T>(invoke: () => T): T {
    const call = new Invocation(this.owner, this.hold, this.id, this.causes)
    try {
      return call.run(invoke)
    } finally {
      call.end()
    }
  }

  end(): void {
    delete this.token.call
  }

  static current(owner: symbol): Invocation | undefined {
    const call = context?.get()?.call
    return call?.owner === owner ? call : undefined
  }
}
