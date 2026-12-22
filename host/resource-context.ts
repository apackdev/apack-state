// One adapter can call a listener installed by a different hold. Do not infer
// the caller from pending operations. The same listener can notify independently.
interface Context {
  run<T>(token: Invocation, invoke: () => T): T
  get(): Invocation | undefined
}

interface Platform {
  AsyncContext?: { Variable?: new () => Context }
  process?: {
    getBuiltinModule?: (name: 'node:async_hooks') =>
      | {
          AsyncLocalStorage?: new () => Pick<Context, 'run'> & { getStore(): Invocation | undefined }
        }
      | undefined
  }
}

// Resolve once, on the first resource call. Keep platform types and imports out of
// the package API. A context inherited by a long-lived task holds only IDs.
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
  let active: Invocation | undefined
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
  private active = true

  constructor(owner: symbol, hold: number, id = hold) {
    this.owner = owner
    this.hold = hold
    this.id = id
  }

  run<T>(invoke: () => T): T {
    context ??= resourceContext(globalThis as Platform)
    return context.run(this, invoke)
  }

  end(): void {
    this.active = false
  }

  static current(owner: symbol): Invocation | undefined {
    const call = context?.get()
    return call?.active && call.owner === owner ? call : undefined
  }
}
