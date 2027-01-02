// A step takes however many it is given and however deep: nothing it does hands a list of what it has to a call as its
// arguments, or calls itself for each state under a state or ask under an ask, and either throws once it fills the
// stack. A list takes over a hundred thousand on a stack of the usual size, and the reference would be minutes making
// them, so each program runs in a process whose stack holds fewer.
//
//   node --test checks/differential/wide.test.mjs
import { deepStrictEqual as equal, ok } from 'node:assert'
import { execFile } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const program = fileURLToPath(new URL('./wide.mjs', import.meta.url))

// holds: step.function
test(
  'a step that has more of something than a call takes as arguments does not throw',
  { concurrency: true },
  async (t) => {
    const runs = []
    for (const what of ['kept', 'drains', 'gaveUp', 'gate']) {
      for (const kernel of ['core', 'reference']) {
        const run = t.test(`${kernel}: ${what}`, async () => {
          const { stdout } = await promisify(execFile)(process.execPath, ['--stack-size=100', program, kernel, what])
          const { limit, many, got } = JSON.parse(stdout)
          ok(many > limit, 'it has more than a call takes')
          equal(got, many, 'and every one of them comes out of the step')
        })
        runs.push(run)
      }
    }
    await Promise.all(runs)
  },
)

// holds: step.function
test('a step that takes down states started very deep does not throw', { concurrency: true }, async (t) => {
  const runs = []
  for (const what of ['stop', 'drain', 'unstart']) {
    for (const kernel of ['core', 'reference']) {
      const run = t.test(`${kernel}: ${what}`, async () => {
        const { stdout } = await promisify(execFile)(process.execPath, ['--stack-size=100', program, kernel, what])
        const { levels, got } = JSON.parse(stdout)
        equal(got, levels + 1, 'every one of them is stopped, the deepest first')
      })
      runs.push(run)
    }
  }
  await Promise.all(runs)
})

// holds: step.function
// holds: work.ask-ends-with-it
test('a step that ends a very long chain of asks does not throw', { concurrency: true }, async (t) => {
  const runs = []
  for (const what of ['landed', 'gone', 'stopped']) {
    for (const kernel of ['core', 'reference']) {
      const run = t.test(`${kernel}: ${what}`, async () => {
        const { stdout } = await promisify(execFile)(process.execPath, ['--stack-size=100', program, kernel, what])
        const { links, got } = JSON.parse(stdout)
        equal(got, links, 'every one of them is told to end')
      })
      runs.push(run)
    }
  }
  await Promise.all(runs)
})
