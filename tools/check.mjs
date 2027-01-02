// Everything a change must pass: `npm run check`. Each part says what it found, and the command fails if any part
// did. The two long parts run side by side after the fast checks and are reported in their place. A checkout that
// has changed documents alone since it left `origin/master` skips those two, and says so; `--all` runs them whatever
// changed, and is what CI runs.
import { spawn, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import ts from 'typescript-6'
import { changedPaths, onlyDocuments } from './changed.mjs'
import { docsProblems } from './docs-check.mjs'
import { FORMS, formsProblems } from './forms.mjs'
import { LAYERS, layersProblems } from './layers.mjs'
import { open } from './ledger.mjs'
import { LEDGER, ROOT, readTree, renderDoc, writtenDoc } from './tree.mjs'

const failed = []
const skipped = []
const part = (name, problems, passed) => {
  if (problems.length === 0) console.log(`ok    ${name}: ${passed}`)
  else {
    failed.push(name)
    console.error(`FAIL  ${name}\n${problems.map((problem) => `      ${problem}`).join('\n')}`)
  }
}
const run = (name, args, passed) => {
  const ran = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' })
  const said = `${ran.stdout}${ran.stderr}`.trim().split('\n')
  part(name, ran.status === 0 ? [] : said, passed ?? said.at(-1))
}
// A long part: started beside its peer, and reported where its returned settle function is awaited
const begin = (name, args, passed) => {
  const child = spawn(process.execPath, args, { cwd: ROOT })
  let said = ''
  child.stdout.on('data', (chunk) => (said += chunk))
  child.stderr.on('data', (chunk) => (said += chunk))
  const ended = new Promise((resolve) => {
    child.on('error', (error) => resolve([String(error)]))
    child.on('close', (status, signal) => {
      if (status === 0) return resolve([])
      const lines = said.trim() === '' ? [] : said.trim().split('\n')
      if (signal !== null) lines.push(`exited on signal ${signal}`)
      else if (lines.length === 0) lines.push(`exited with status ${status}`)
      resolve(lines)
    })
  })
  return async () => part(name, await ended, passed)
}

// A command of a package this one depends on for development
const bin = (name, file, args, passed) => run(name, [path.join('node_modules', file), ...args], passed)

run('workflows', [path.join('tools', 'workflows-check.mjs')])
run('scripts', [path.join('tools', 'scripts-check.mjs')])

const { problems, held } = await readTree()
part('claims', problems, `${LEDGER.claims.length} claims, and every mark in the tree names one it may hold`)
if (problems.length === 0) {
  const missing = open(LEDGER, held, 6).map(
    ({ id, kind, stage, why }) => `${id} lacks ${kind} evidence due by stage ${stage}${why ? ` — ${why}` : ''}`,
  )
  part('gate', missing, 'every claim has the evidence required through stage 6')
  const stale = writtenDoc() === renderDoc(held) ? [] : ['docs/claims.md is stale: run `npm run claims:update`']
  part('claims.md', stale, 'what the ledger and the tree say')
}

part('documents', docsProblems(ROOT), 'every relative link resolves and no line of prose is over 120 columns')

part(
  'layers',
  layersProblems(ROOT),
  `${Object.keys(LAYERS).length} layers, each a project that references only what it may see`,
)
part(
  'forms',
  formsProblems(ROOT),
  `${Object.keys(FORMS).length} forms, each derived from the door, placed on the grid and declared by an exemplar`,
)
const runStatus = (args) => {
  const ran = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' })
  return ran.status === 0 ? [] : `${ran.stdout}${ran.stderr}`.trim().split('\n')
}
const importFeatureOnlyPackage = () => {
  const rel = path.join('checks', 'real', 'import', 'feature.ts')
  const allowed = '../../../package/index.ts'
  const info = ts.preProcessFile(fs.readFileSync(path.join(ROOT, rel), 'utf8'), true, true)
  const problems = []
  for (const file of info.importedFiles) {
    if (file.fileName !== allowed) {
      problems.push(`${rel} imports '${file.fileName}', and may import only '${allowed}'`)
    }
  }
  for (const ref of [...info.referencedFiles, ...info.typeReferenceDirectives]) {
    problems.push(`${rel} has reference directive '${ref.fileName}', and may import only '${allowed}'`)
  }
  return problems
}
const tsc = path.join('node_modules', 'typescript/bin/tsc')
const typeProblems = runStatus([tsc, '-b'])
if (typeProblems.length === 0) {
  // Run the same type tests against source on both supported compilers. Use the project's file list and
  // base settings without the build graph or erasableSyntaxOnly, which 5.7 does not recognise.
  const project = ts.getParsedCommandLineOfConfigFile(path.join(ROOT, 'type-tests/tsconfig.json'), {}, ts.sys)
  const { compilerOptions } = ts.readConfigFile(path.join(ROOT, 'tsconfig.base.json'), ts.sys.readFile).config
  using scratch = fs.mkdtempDisposableSync(path.join(ROOT, 'dist', 'type-tests-'))
  const options = { ...compilerOptions, composite: false, noEmit: true, rootDir: ROOT }
  delete options.erasableSyntaxOnly
  // In groups of like size, for TypeScript 6 would need more memory for all of them at once than Node allows it
  const groups = Array.from({ length: 4 }, () => ({ size: 0, files: [] }))
  const sized = project.fileNames.map((file) => ({ file, size: fs.statSync(file).size }))
  for (const { file, size } of sized.sort((one, other) => other.size - one.size)) {
    const least = groups.reduce((one, other) => (other.size < one.size ? other : one))
    least.files.push(file)
    least.size += size
  }
  const configs = groups.map(({ files }, at) => {
    const config = path.join(scratch.path, `tsconfig.${at}.json`)
    fs.writeFileSync(config, JSON.stringify({ compilerOptions: options, files }))
    return config
  })
  for (const compiler of ['typescript-5.7', 'typescript-6']) {
    const tsc = path.join('node_modules', compiler, 'bin/tsc')
    const errors = configs.flatMap((config) => runStatus([tsc, '-p', config]))
    if (errors.length) typeProblems.push(compiler, ...errors)
  }
  typeProblems.push(...importFeatureOnlyPackage())
  typeProblems.push(...runStatus([tsc, '-p', path.join('checks', 'real', 'import', 'tsconfig.json'), '--noEmit']))
}
part('types', typeProblems, 'every layer compiles and the type tests pass on TypeScript 5.7, 6 and 7')
bin('format', 'oxfmt/bin/oxfmt', ['--check', '.'], 'every file is as the formatter leaves it')
bin('lint', 'oxlint/bin/oxlint', ['--deny-warnings'], 'the linter finds nothing')

// The tooling's own cases
run('tools', ['--test', 'tools/*.test.mjs'], 'its cases pass')

// The reference against the conformance suite, and the graph analyser against what it is held to read: started
// together after the fast checks so `tsc -b` finishes first and no synchronous check blocks draining their pipes.
const changed = process.argv.includes('--all') ? undefined : changedPaths(ROOT)
const documentsAlone = changed !== undefined && onlyDocuments(changed)
const long = (name, args, passed) => {
  if (!documentsAlone) return begin(name, args, passed)
  return async () => {
    skipped.push(name)
    console.log(`skip  ${name}: only documents changed since origin/master (${changed.length}), and it reads none`)
  }
}
const conformance = long('conformance', ['--test', 'checks/**/*.test.mjs'], 'the reference does what every case says')
const graph = long('graph', ['--test', 'checks/graph/*.test.mts'], 'the analyser reads what every case says')

await conformance()
await graph()

if (failed.length > 0) {
  console.error(`\n${failed.length} of the checks failed: ${failed.join(', ')}`)
  // CI pipes stderr. Give it time to flush the failing cases at the end of a long report.
  process.exitCode = 1
}
if (skipped.length > 0) console.log(`\n${skipped.join(' and ')} did not run: \`npm run check -- --all\` runs them`)
