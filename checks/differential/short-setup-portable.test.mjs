import { after } from 'node:test'
import { setupFeedback } from './short-setup.mjs'

// The host selects its context once, so exercise the fallback in its own test worker.
const original = process.getBuiltinModule
const variable = Object.getOwnPropertyDescriptor(globalThis, 'AsyncContext')
Object.defineProperty(globalThis, 'AsyncContext', { value: undefined, configurable: true })
process.getBuiltinModule = (name) => (name === 'node:async_hooks' ? undefined : original(name))
after(() => {
  process.getBuiltinModule = original
  if (variable) Object.defineProperty(globalThis, 'AsyncContext', variable)
  else delete globalThis.AsyncContext
})

setupFeedback('synchronous fallback')
