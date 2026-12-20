// The linter's rules for the layers a step runs in, run for real over a small tree that breaks each of them.
//
//   node --test 'tools/*.test.mjs'
import { deepStrictEqual, ok } from 'node:assert'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { LAYERS } from './layers.mjs'
import { ROOT } from './tree.mjs'

// One line for each thing a step may not reach, and what the linter says of it
const REACHES = {
  'export const now = () => Date.now()': 'reads no clock',
  'export const later = () => Promise.resolve(1)': 'nothing in this layer waits asynchronously',
  'export const draw = () => Math.random()': 'draws no number',
  'export const wait = async () => {}': 'no-async-await',
}

/** What the linter says of `files` (path to text) under this repository's rules. */
const lint = (files) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purity-test-'))
  try {
    fs.copyFileSync(path.join(ROOT, '.oxlintrc.json'), path.join(root, '.oxlintrc.json'))
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.writeFileSync(path.join(root, file), text)
    }
    const bin = path.join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint')
    // The format is named: left to itself the linter writes annotations where it finds GitHub's runner, and an
    // annotation leaves out what a rule was told to say
    const ran = spawnSync(process.execPath, [bin, '--deny-warnings', '--format=default'], {
      cwd: root,
      encoding: 'utf8',
    })
    return { passed: ran.status === 0, said: `${ran.stdout}${ran.stderr}` }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

const pure = Object.keys(LAYERS).filter((name) => LAYERS[name].pure)
const others = Object.keys(LAYERS).filter((name) => !LAYERS[name].pure)

test('a layer a step runs in is refused a clock, a promise, a random number and an async function', () => {
  ok(pure.length > 0, 'the table names a pure layer')
  for (const layer of pure) {
    for (const [line, says] of Object.entries(REACHES)) {
      const { passed, said } = lint({ [`${layer}/index.ts`]: `${line}\n` })
      ok(!passed && said.includes(says), `${layer}: \`${line}\` is refused, saying "${says}": ${said}`)
    }
    ok(lint({ [`${layer}/index.ts`]: 'export const top = Math.max(1, 2)\n' }).passed, `${layer}: and Math.max is not`)
  }
})

test('a layer no step runs in may reach them', () => {
  ok(others.length > 0, 'the table names a layer that is not pure')
  for (const layer of others) {
    const { passed, said } = lint({ [`${layer}/index.ts`]: `${Object.keys(REACHES).join('\n')}\n` })
    ok(passed, `${layer}: ${said}`)
  }
})

test('the rules name the pure layers of the table, and no other', () => {
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, '.oxlintrc.json'), 'utf8'))
  deepStrictEqual(
    rules.overrides.map((override) => override.files),
    [pure.map((name) => `${name}/**`)],
  )
})
