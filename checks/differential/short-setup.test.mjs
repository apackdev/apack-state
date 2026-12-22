import { test } from 'node:test'
import assert from 'node:assert/strict'
import { state } from '../../package/index.ts'
import { setupFeedback } from './short-setup.mjs'

setupFeedback('native context')

test('a short hold can still be acquired and released directly', async () => {
  const seen = []
  const def = state()({
    holds: (hold) => ({
      listener: hold(async (input, { signal }) => {
        seen.push(input)
        return () => seen.push(signal.aborted)
      }),
    }),
  })
  const { acquire, release } = def.holds.listener
  const held = await acquire(42, { signal: new AbortController().signal })
  await release(held)
  assert.deepEqual(seen, [42, true])
})
