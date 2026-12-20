import { deepEqual } from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { changedPaths, onlyDocuments } from './changed.mjs'

const gitIn = (cwd, ...args) => {
  const ran = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  })
  if (ran.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${ran.stderr}`)
}

const makeRepo = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apack-changed-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  gitIn(dir, 'init', '-b', 'master')
  fs.writeFileSync(path.join(dir, 'README.md'), 'hi\n')
  fs.writeFileSync(path.join(dir, 'code.ts'), 'export const n = 1\n')
  gitIn(dir, 'add', '.')
  gitIn(dir, 'commit', '-m', 'base')
  gitIn(dir, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
  return dir
}

test('a change is only documents when every path is one, and there is at least one', () => {
  deepEqual(onlyDocuments(['docs/rfcs/a.md', 'CLAUDE.md']), true)
  deepEqual(onlyDocuments(['docs/rfcs/a.md', 'core/index.ts']), false)
  deepEqual(onlyDocuments(['docs/picture.svg']), false)
  deepEqual(onlyDocuments(['tools/claims.mjs']), false)
  deepEqual(onlyDocuments([]), false, 'nothing seen to change is not a reason to skip')
})

test('changedPaths returns undefined outside a git repo or without origin/master', (t) => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'apack-changed-plain-'))
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }))
  deepEqual(changedPaths(plain), undefined)

  const noRemote = fs.mkdtempSync(path.join(os.tmpdir(), 'apack-changed-noremote-'))
  t.after(() => fs.rmSync(noRemote, { recursive: true, force: true }))
  gitIn(noRemote, 'init', '-b', 'master')
  fs.writeFileSync(path.join(noRemote, 'README.md'), 'hi\n')
  gitIn(noRemote, 'add', '.')
  gitIn(noRemote, 'commit', '-m', 'base')
  deepEqual(changedPaths(noRemote), undefined)
})

test('changedPaths sees committed, unstaged, untracked, and staged-only changes since origin/master', (t) => {
  const dir = makeRepo(t)
  deepEqual(changedPaths(dir), [])
  deepEqual(onlyDocuments(changedPaths(dir)), false)

  // Committed + unstaged + untracked markdown files: only documents
  fs.writeFileSync(path.join(dir, 'README.md'), 'hi 2\n')
  gitIn(dir, 'add', 'README.md')
  gitIn(dir, 'commit', '-m', 'doc commit')
  fs.writeFileSync(path.join(dir, 'README.md'), 'hi 3\n')
  fs.writeFileSync(path.join(dir, 'notes.md'), 'untracked\n')
  const docsOnly = changedPaths(dir)
  deepEqual(docsOnly.sort(), ['README.md', 'notes.md'])
  deepEqual(onlyDocuments(docsOnly), true)

  // A staged code change whose working-tree file was restored to match origin/master is still caught
  fs.writeFileSync(path.join(dir, 'code.ts'), 'export const n = 2\n')
  gitIn(dir, 'add', 'code.ts')
  fs.writeFileSync(path.join(dir, 'code.ts'), 'export const n = 1\n')
  const withStagedCode = changedPaths(dir)
  deepEqual(withStagedCode.includes('code.ts'), true)
  deepEqual(onlyDocuments(withStagedCode), false)
})
