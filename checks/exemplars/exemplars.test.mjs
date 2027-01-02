// The exemplars on the reference: one test for each.
//
//   node --test 'checks/**/*.test.mjs'
import { ok } from 'node:assert'
import { test } from 'node:test'
import { exemplars } from '../../exemplars/index.ts'
import { reference } from '../../reference/index.ts'

test('there are exemplars, each with a name of its own', () => {
  ok(exemplars.length > 0)
  ok(new Set(exemplars.map(({ name }) => name)).size === exemplars.length)
})

for (const { name, run } of exemplars) test(name, () => run(reference))
