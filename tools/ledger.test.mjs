// The ledger's reader and the document check, run over small trees made for each case.
//
//   node --test 'tools/*.test.mjs'
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { docsProblems } from './docs-check.mjs'
import { findMarks, judge, ledgerProblems, open, readMarks, render } from './ledger.mjs'

const kinds = {
  conformance: {
    is: 'A case on every kernel',
    dir: 'conformance',
    suite: { index: 'conformance/index.ts', list: 'cases' },
  },
  model: { is: 'A model', dir: 'models' },
  real: { is: 'On a real store', dir: 'checks/real' },
}
const stages = [
  [1, 'First'],
  [2, 'Second'],
]
const families = { gate: 'The gate', step: 'A step' }
const claims = [
  {
    id: 'gate.holds',
    says: 'Nothing leaves early.',
    from: 'a document',
    needs: { conformance: 1, model: 2 },
  },
  { id: 'step.whole', says: 'A step is whole.', from: 'a document', needs: { conformance: 1 } },
  { id: 'step.old', says: 'Once believed.', from: 'a document', withdrawn: 'It was false.' },
  { id: 'step.maybe', says: 'Not decided.', from: 'a document', proposed: 'Nobody decided.' },
]
const ledger = { claims, kinds, stages, families }

/** A tree of `files` (path to text) in a directory of its own, removed when `use` returns. */
const withTree = (files, use) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'))
  try {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.writeFileSync(path.join(root, file), text)
    }
    return use(root)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
const read = (files) => withTree(files, (root) => judge(ledger, findMarks(root)))

/** The same tree read as the commands read it, with each suite asked what it runs. */
const readRun = async (files, against = ledger) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'))
  try {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.writeFileSync(path.join(root, file), text)
    }
    return await readMarks(root, against)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
/** A suite's index that runs the list `gate` of `./gate.ts`. */
const INDEX = "import { gate } from './gate.ts'\nexport const cases = [...gate]\n"
const THROWS = "run: () => {\n      throw new Error('never run')\n    },"
/** `ok` where the one problem is at `at` and says `says`, and nothing is held. */
const refused = ({ problems, held }, at, says) => {
  strictEqual(problems.length, 1, problems.join('; '))
  ok(problems[0].startsWith(`${at}: `) && problems[0].includes(says), problems[0])
  strictEqual(held.size, 0)
  deepStrictEqual(
    open(ledger, held, 1).map(({ id }) => id),
    ['gate.holds', 'step.whole'],
  )
}

test('a mark in its kind’s directory holds the claim, and the claim is open again without it', () => {
  const marked = read({ 'conformance/gate.ts': '// holds: gate.holds\nexport const x = 1\n' })
  deepStrictEqual(marked.problems, [])
  deepStrictEqual(marked.held.get('gate.holds'), { conformance: ['conformance/gate.ts'] })
  deepStrictEqual(
    open(ledger, marked.held, 1).map(({ id, kind }) => `${id} ${kind}`),
    ['step.whole conformance'],
  )

  const unmarked = read({ 'conformance/gate.ts': 'export const x = 1\n' })
  strictEqual(unmarked.held.size, 0)
  deepStrictEqual(
    open(ledger, unmarked.held, 1).map(({ id, kind }) => `${id} ${kind}`),
    ['gate.holds conformance', 'step.whole conformance'],
  )
})

test('a gate counts the needs of its stage and of the stages before it, and no later one', () => {
  const none = new Map()
  strictEqual(open(ledger, none, 1).length, 2)
  deepStrictEqual(
    open(ledger, none, 2).map(({ id, kind, stage }) => `${id} ${kind} ${stage}`),
    ['gate.holds conformance 1', 'gate.holds model 2', 'step.whole conformance 1'],
  )
})

test('one kind of evidence does not stand in for another', () => {
  const { held } = read({ 'models/gate.ts': '// holds: gate.holds\n' })
  deepStrictEqual(held.get('gate.holds'), { model: ['models/gate.ts'] })
  ok(open(ledger, held, 2).some(({ id, kind }) => id === 'gate.holds' && kind === 'conformance'))
})

test('a mark is refused where it could count for nothing, and counts for nothing', () => {
  const cases = {
    'no such claim': ['conformance/a.ts', '// holds: gate.missing\n', 'is no claim'],
    'a withdrawn claim': ['conformance/a.ts', '// holds: step.old\n', 'is withdrawn'],
    'a proposed claim': ['conformance/a.ts', '// holds: step.maybe\n', 'is proposed'],
    'a kind the claim does not need': ['models/a.ts', '// holds: step.whole\n', 'does not need'],
    'outside every kind’s directory': ['src/a.ts', '// holds: gate.holds\n', 'no kind of evidence lives'],
    'two ids on one line': ['conformance/a.ts', '// holds: gate.holds, step.whole\n', 'is not an id'],
    'no id': ['conformance/a.ts', '// holds:\n', 'is not an id'],
  }
  for (const [name, [file, text, says]] of Object.entries(cases)) {
    const { problems, held } = read({ [file]: text })
    strictEqual(problems.length, 1, name)
    ok(problems[0].startsWith(`${file}:1: `) && problems[0].includes(says), `${name}: ${problems[0]}`)
    strictEqual(held.size, 0, name)
  }
})

test('a directory whose name only begins as a kind’s is not that kind', () => {
  const { problems } = read({ 'models-old/a.ts': '// holds: gate.holds\n' })
  ok(problems[0]?.includes('no kind of evidence lives'), String(problems))
})

test('marks are not read from what is installed, built, written about or tooling', () => {
  const mark = '// holds: gate.missing\n'
  const { problems } = read({
    'node_modules/pkg/conformance/a.js': mark,
    'conformance/node_modules/pkg/a.js': mark,
    'dist/conformance/a.js': mark,
    'docs/example.ts': mark,
    'tools/a.mjs': mark,
    'conformance/notes.md': mark,
  })
  deepStrictEqual(problems, [])
})

test('a mark is a comment line of its own, so one quoted after code holds nothing', () => {
  const { held, problems } = read({
    'conformance/a.ts': "const example = 'x' // holds: gate.holds\n",
  })
  deepStrictEqual(problems, [])
  strictEqual(held.size, 0)
})

test('several marks in one file each hold their claim, and a file is listed once', () => {
  const { held, problems } = read({
    'conformance/a.ts': '// holds: gate.holds\n// holds: step.whole\n  // holds: gate.holds\n',
  })
  deepStrictEqual(problems, [])
  deepStrictEqual(held.get('gate.holds'), { conformance: ['conformance/a.ts'] })
  deepStrictEqual(held.get('step.whole'), { conformance: ['conformance/a.ts'] })
})

test('a mark over a case its suite exports holds the claim', async () => {
  const { problems, held } = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': `export const gate = [\n  // holds: gate.holds\n  {\n    name: 'nothing leaves early',\n    ${THROWS}\n  },\n]\n`,
  })
  deepStrictEqual(problems, [])
  deepStrictEqual(held.get('gate.holds'), { conformance: ['conformance/gate.ts'] })
  deepStrictEqual(
    open(ledger, held, 1).map(({ id }) => id),
    ['step.whole'],
  )
})

test('a mark over a case in a file the suite’s index does not import holds nothing, and is named', async () => {
  const read = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': 'export const gate = []\n',
    'conformance/orphan.ts': `export const orphan = [\n  // holds: gate.holds\n  {\n    name: 'nothing leaves early',\n    ${THROWS}\n  },\n]\n`,
  })
  refused(read, 'conformance/orphan.ts:2', "the case named 'nothing leaves early', which is not one the suite runs")
})

test('a mark over a case left out of the list its suite exports holds nothing, and is named', async () => {
  const read = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': `// holds: gate.holds\nconst left = {\n  name: 'nothing leaves early',\n  ${THROWS}\n}\nexport const gate = [{ name: 'another', run: () => left }]\n`,
  })
  refused(read, 'conformance/gate.ts:1', "the case named 'nothing leaves early', which is not one the suite runs")
})

test('a mark that no case follows holds nothing, whatever the suite runs', async () => {
  const after = {
    'only a comment': '// a case would be here\n',
    'a function': "export const run = () => {\n  name: 'nothing leaves early'\n}\n",
    'an object whose name is not written as a string': 'const made = { name: `nothing leaves early` }\n',
    'an object whose name is put together': "const made = { name: 'nothing leaves' + ' early' }\n",
    'a case that comes after other code': "const other = 1\nconst made = { name: 'nothing leaves early' }\n",
  }
  for (const [what, text] of Object.entries(after)) {
    const read = await readRun({
      'conformance/index.ts': "export const cases = [{ name: 'nothing leaves early' }]\n",
      'conformance/gate.ts': `// holds: gate.holds\n${text}`,
    })
    try {
      refused(read, 'conformance/gate.ts:1', 'no case follows it')
    } catch (error) {
      throw new Error(`${what}: ${error.message}`, { cause: error })
    }
  }
})

test('a marked case holds nothing while its kind’s suite cannot be asked, and a kind with no mark needs none', async () => {
  const marked = `export const gate = [\n  // holds: gate.holds\n  { name: 'nothing leaves early' },\n]\n`
  refused(
    await readRun({ 'conformance/gate.ts': marked }),
    'conformance/gate.ts:2',
    'conformance/index.ts is not there',
  )
  refused(
    await readRun({
      'conformance/gate.ts': marked,
      'conformance/index.ts': "export { gate } from './gate.ts'\n",
    }),
    'conformance/gate.ts:2',
    'conformance/index.ts does not export the list `cases`',
  )
  refused(
    await readRun({
      'conformance/gate.ts': marked,
      'conformance/index.ts': "import './gone.ts'\n",
    }),
    'conformance/gate.ts:2',
    'conformance/index.ts could not be loaded',
  )
  deepStrictEqual(
    (await readRun({ 'conformance/gate.ts': "export const gate = [{ name: 'unmarked' }]\n" })).problems,
    [],
  )
})

test('a case’s name is read on the line after `name:`, in either quote, with what is escaped', async () => {
  const names = {
    "\n      'nothing leaves early, however long it is made to wait'":
      'nothing leaves early, however long it is made to wait',
    ' "it\\"s \\u0061 \\\\ said"': 'it"s a \\ said',
    " 'it\\'s said' /* so */": "it's said",
  }
  for (const [written, name] of Object.entries(names)) {
    const files = (index) => ({
      'conformance/index.ts': index,
      'conformance/gate.ts': `// holds: gate.holds\n\n/* what it is\n   for */\nexport const made: Case = {\n  // first\n  name:${written},\n}\n`,
    })
    const { problems, held } = await readRun(files("import { made } from './gate.ts'\nexport const cases = [made]\n"))
    deepStrictEqual(problems, [], written)
    deepStrictEqual(held.get('gate.holds'), { conformance: ['conformance/gate.ts'] }, written)
    refused(
      await readRun(files(`export const cases = [{ name: ${JSON.stringify(`${name}.`)} }]\n`)),
      'conformance/gate.ts:1',
      `the case named '${name}', which is not one the suite runs`,
    )
  }
})

test('two marks over one case each hold their claim, and neither does when the suite does not run it', async () => {
  const gate = `export const gate = [\n  // holds: gate.holds\n  // why both\n\n  // holds: step.whole\n  { name: 'both', run: () => {} },\n]\n`
  const { problems, held } = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': gate,
  })
  deepStrictEqual(problems, [])
  deepStrictEqual(held.get('gate.holds'), { conformance: ['conformance/gate.ts'] })
  deepStrictEqual(held.get('step.whole'), { conformance: ['conformance/gate.ts'] })

  const unrun = await readRun({
    'conformance/index.ts': 'export const cases = []\n',
    'conformance/gate.ts': gate,
  })
  deepStrictEqual(
    unrun.problems.map((problem) => problem.slice(0, problem.indexOf(' over'))),
    ['conformance/gate.ts:2: holds gate.holds', 'conformance/gate.ts:5: holds step.whole'],
  )
  strictEqual(unrun.held.size, 0)
})

test('a mark of a kind with no suite counts wherever it is in its directory, where one with a suite would not', async () => {
  const { problems, held } = await readRun({
    'models/gate.ts': '// holds: gate.holds\nexport const x = 1\n',
  })
  deepStrictEqual(problems, [])
  deepStrictEqual(held.get('gate.holds'), { model: ['models/gate.ts'] })
  refused(
    await readRun({
      'conformance/index.ts': 'export const cases = []\n',
      'conformance/gate.ts': '// holds: gate.holds\nexport const x = 1\n',
    }),
    'conformance/gate.ts:1',
    'no case follows it',
  )
})

test('a mark that names no claim it may hold is said so, whether or not a case its suite runs follows it', async () => {
  const { problems, held } = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': `export const gate = [\n  // holds: gate.missing\n  { name: 'a' },\n  // holds: step.old\n]\n`,
  })
  deepStrictEqual(
    problems.map((problem) => problem.slice(0, 60)),
    [
      'conformance/gate.ts:2: holds gate.missing, which is no claim',
      'conformance/gate.ts:4: holds step.old, which is withdrawn',
      'conformance/gate.ts:4: holds step.old and no case follows it',
    ],
  )
  strictEqual(held.size, 0)
})

test('a ledger that is well formed has no problem, and each way it can be wrong is named', () => {
  deepStrictEqual(ledgerProblems(ledger), [])
  const wrong = (claim, says) => {
    const problems = ledgerProblems({ ...ledger, claims: [...claims, claim] })
    ok(
      problems.some((problem) => problem.includes(says)),
      `${says}: ${problems.join('; ')}`,
    )
  }
  const good = { id: 'step.new', says: 'It holds.', from: 'a document', needs: { conformance: 1 } }
  wrong({ ...good, id: 'gate.holds' }, 'there twice')
  wrong({ ...good, id: 'Step.New' }, 'an id is')
  wrong({ ...good, id: 'other.thing' }, 'family has no title')
  wrong({ ...good, says: 'No full stop' }, 'full stop')
  wrong({ ...good, from: ' ' }, 'where it is from')
  wrong({ ...good, needs: {} }, 'needs no evidence')
  wrong({ ...good, needs: { proof: 1 } }, 'no kind of evidence')
  wrong({ ...good, needs: { conformance: 9 } }, 'no stage')
  wrong({ ...good, withdrawn: '' }, 'withdrawn without why')
  wrong({ ...good, proposed: 'Undecided.' }, 'needs nothing until it is decided')
  wrong({ ...good, withdrawn: 'False.', proposed: 'Undecided.' }, 'at once')
  ok(ledgerProblems({ ...ledger, claims: [] }).includes('The ledger holds no claim'))
  ok(
    ledgerProblems({ ...ledger, families: { ...families, drain: 'Drain' } }).some((problem) =>
      problem.includes('has a title and no claim'),
    ),
  )
})

test('the rendered ledger says what holds each claim and what is still open', () => {
  const { held } = read({ 'conformance/gate.ts': '// holds: gate.holds\n' })
  const doc = render(ledger, held)
  const row = (id) => doc.split('\n').find((line) => line.startsWith(`| \`${id}\` |`)) ?? ''
  ok(row('gate.holds').includes('conformance, by stage 1: `conformance/gate.ts`'), row('gate.holds'))
  ok(row('gate.holds').includes('model, by stage 2: open'), row('gate.holds'))
  ok(row('step.old').includes('withdrawn: It was false.'), row('step.old'))
  ok(row('step.maybe').includes('proposed: Nobody decided.'), row('step.maybe'))
  ok(doc.includes('| 1 | First | 2 | 1 |'), 'stage 1 needs two and has one')
  strictEqual(render(ledger, held), doc)
})

test('a document’s broken link and over-long line are found, and what is not prose is not measured', () => {
  const long = 'x'.repeat(121)
  const found = withTree(
    {
      'README.md': `[there](docs/a.md) [gone](docs/b.md) [web](https://example.com) [here](#top)\n${long}\n${long.slice(1)}\n`,
      'docs/a.md': `| ${long} |\n[ref]: ${long}\n[up](../README.md#top)\n`,
      'docs/paper/p.md': `${long}\n[gone](missing.md)\n`,
      'node_modules/pkg/README.md': `${long}\n[gone](missing.md)\n`,
    },
    docsProblems,
  )
  deepStrictEqual(found, [
    'README.md:1: links to docs/b.md, which is not there',
    'README.md:2: 121 columns, and a line of prose is at most 120',
    'docs/paper/p.md:2: links to missing.md, which is not there',
  ])
  ok(withTree({ 'a.txt': '' }, docsProblems)[0].startsWith('No Markdown file'))
})

test('a second marked case that takes the name of one the suite runs is refused, and neither mark counts', async () => {
  const index = "export const cases = [{ name: 'runs', run: () => {} }]\n"
  const real = "// holds: gate.holds\n{ name: 'runs', run: () => {} }\n"
  const copy = "// holds: step.whole\n{ name: 'runs', run: () => { throw new Error('never run') } }\n"
  const both = await readRun({
    'conformance/index.ts': index,
    'conformance/a.ts': real,
    'conformance/orphan.ts': copy,
  })
  strictEqual(both.problems.length, 2)
  ok(
    both.problems.every((problem) => problem.includes('a second case of that name')),
    String(both.problems),
  )
  strictEqual(both.held.size, 0)

  const inOneFile = await readRun({
    'conformance/index.ts': index,
    'conformance/a.ts': `${real}\nconst x = 1\n${copy}`,
  })
  strictEqual(inOneFile.held.size, 0, 'nor where the second is further down the same file')
})

const RUNS = "{ name: 'nothing leaves early', run: () => {} }"
const NOT_THE_ENTRY = "the case named 'nothing leaves early', which is not the entry of that name the suite runs"

test('a marked object that only has the name of an unmarked case the suite runs holds nothing, and is named', async () => {
  const read = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': `export const gate = [${RUNS}]\n`,
    'conformance/orphan.ts': `export const gate = [\n  // holds: gate.holds\n  {\n    name: 'nothing leaves early',\n    ${THROWS}\n  },\n]\n`,
  })
  refused(read, 'conformance/orphan.ts:2', NOT_THE_ENTRY)
})

test('a marked object of a run case’s name holds nothing wherever it is that is not the suite’s list', async () => {
  const elsewhere = {
    'inside the entry that runs': `export const gate = [\n  {\n    name: 'nothing leaves early',\n    run: () => [\n// holds: gate.holds\n{ name: 'nothing leaves early' }],\n  },\n]\n`,
    'in an array the file does not export': `const spare = [\n// holds: gate.holds\n${RUNS}]\nexport const gate = [${RUNS}]\n`,
    'in an array declared inside a function, under the name of the one exported': `const real = [${RUNS}]\nexport { real as gate }\nexport const make = () => {\n  const real = [\n// holds: gate.holds\n${RUNS}]\n  return real\n}\n`,
    'in an array of which only a part is exported': `export const gate = [\n// holds: gate.holds\n${RUNS}, ${RUNS}].slice(1)\n`,
    'declared alone beside the list': `// holds: gate.holds\nconst made = ${RUNS}\nexport const gate = [${RUNS}]\n`,
    'in an array that is not the one exported under that name': `const gate = [\n// holds: gate.holds\n${RUNS}]\nconst other = [${RUNS}]\nexport { other as gate }\n`,
  }
  for (const [what, text] of Object.entries(elsewhere)) {
    const read = await readRun({ 'conformance/index.ts': INDEX, 'conformance/gate.ts': text })
    try {
      refused(
        read,
        `conformance/gate.ts:${text.split('\n').findIndex((line) => line.startsWith('// holds')) + 1}`,
        NOT_THE_ENTRY,
      )
    } catch (error) {
      throw new Error(`${what}: ${error.message}`, { cause: error })
    }
  }
})

test('a mark holds its claim over an entry however the list comes by it', async () => {
  const marked = `// holds: gate.holds\n${RUNS}`
  const trees = {
    'written in the list itself, beside entries that are not marked': {
      'conformance/index.ts': `import { run as other } from './other.ts'\nexport interface Case {\n  readonly name: string\n}\nexport const cases: readonly Case[] = [\n  ${marked},\n  { name: 'another', run: other },\n]\n`,
      'conformance/other.ts': 'export const run = () => {}\n',
    },
    'in an array the index declares and spreads': {
      'conformance/index.ts': `const local = [\n${marked}]\nexport const cases = [...local]\n`,
    },
    'in an array that reaches the index through a module that exports it again under another name': {
      'conformance/index.ts': "import { all } from './all.ts'\nexport const cases = [...all]\n",
      'conformance/all.ts': "export { inner as all } from './inner.ts'\n",
      'conformance/inner.ts': `const kept: ReadonlyArray<() => void> = [\n${marked}]\nexport { kept as inner }\n`,
    },
    'in an array spread into an array the list spreads': {
      'conformance/index.ts': "import { outer as mine } from './outer.ts'\nexport const cases = [...mine]\n",
      'conformance/outer.ts': `const OK = { ok: true } as const\n\nconst inner = [\n${marked}]\nexport const outer = [{ name: 'another' }, ...inner]\n`,
    },
    'in a list the index exports from another module': {
      'conformance/index.ts': "export { cases } from './all.ts'\n",
      'conformance/all.ts': `export const cases = [\n${marked}]\n`,
    },
  }
  for (const [what, files] of Object.entries(trees)) {
    const { problems, held } = await readRun(files)
    deepStrictEqual(problems, [], what)
    strictEqual(held.get('gate.holds')?.conformance.length, 1, what)
  }
})

test('brackets in strings, templates, comments and regular expressions do not move where a list’s entries are', async () => {
  const noise = [
    "{ name: 'a', run: () => ']} // not a comment' },",
    '{ name: "b", run: () => `]${[`}]`, "]"].join(\'}\')}` },',
    "{ name: 'c', run: () => /[/\\]}]+\\//.test('x') ? 4 / 2 : 1 / 3 }, // ] and }",
    "/* ] */ { name: 'd', run: () => {} },",
  ]
  const { problems, held } = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': `export const gate = [\n${noise.join('\n')}\n// holds: gate.holds\n${RUNS},\n]\n`,
  })
  deepStrictEqual(problems, [])
  deepStrictEqual(held.get('gate.holds'), { conformance: ['conformance/gate.ts'] })

  const outside = await readRun({
    'conformance/index.ts': INDEX,
    'conformance/gate.ts': `export const gate = [\n${noise.join('\n')}\n${RUNS},\n]\nconst spare = [\n// holds: gate.holds\n${RUNS}]\n`,
  })
  refused(outside, 'conformance/gate.ts:9', NOT_THE_ENTRY)
})

test('a marked case holds nothing while its suite’s list is not written as an array', async () => {
  const read = await readRun({
    'conformance/index.ts': "import { gate } from './gate.ts'\nexport const cases = gate.filter(() => true)\n",
    'conformance/gate.ts': `export const gate = [\n// holds: gate.holds\n${RUNS}]\n`,
  })
  refused(read, 'conformance/gate.ts:2', 'does not write the list `cases` as an array')
})

const typed = {
  ...ledger,
  kinds: { ...kinds, types: { is: 'A program', dir: 'type-tests', project: 'type-tests/tsconfig.json' } },
  claims: [...claims, { id: 'step.typed', says: 'It is typed.', from: 'a document', needs: { types: 2 } }],
}
const PROGRAM = '// holds: step.typed\nexport const wrong: number = "not a number"\n'
const BASE = JSON.stringify({ compilerOptions: { strict: true } })
const ONLY_HERE = JSON.stringify({ extends: '../tsconfig.base.json', include: ['*.ts'] })

test('a types mark in a file its project does not include holds nothing, and the file is named', async () => {
  const never = await readRun(
    { 'tsconfig.base.json': BASE, 'type-tests/tsconfig.json': ONLY_HERE, 'type-tests/more/never-compiled.ts': PROGRAM },
    typed,
  )
  strictEqual(never.problems.length, 1, String(never.problems))
  ok(never.problems[0].startsWith('type-tests/more/never-compiled.ts:1: holds step.typed in'), never.problems[0])
  ok(never.problems[0].includes('type-tests/tsconfig.json does not name'), never.problems[0])
  strictEqual(never.held.size, 0)
  ok(open(typed, never.held, 2).some(({ id, kind }) => id === 'step.typed' && kind === 'types'))

  const both = await readRun(
    {
      'tsconfig.base.json': BASE,
      'type-tests/tsconfig.json': ONLY_HERE,
      'type-tests/door.ts': PROGRAM,
      'type-tests/more/never-compiled.ts': PROGRAM,
    },
    typed,
  )
  strictEqual(both.problems.length, 1, String(both.problems))
  deepStrictEqual(both.held.get('step.typed'), { types: ['type-tests/door.ts'] })
})

test('a types mark in a file its project names and the compiler does not check holds nothing', async () => {
  const UNUSED = '// holds: step.typed\n// @ts-expect-error nothing here is wrong\nexport const fine: number = 1\n'
  const unchecked = {
    'type-tests/.never-compiled.ts': UNUSED,
    'type-tests/skipped.d.ts': '// holds: step.typed\nexport declare const fine: number\n',
    'type-tests/skipped.d.mts': '// holds: step.typed\nexport declare const fine: number\n',
    'type-tests/unchecked.ts': `// @ts-nocheck\n${UNUSED}`,
    'type-tests/shouted.ts': `// @TS-NOCHECK\n${UNUSED}`,
    'type-tests/mixed.ts': `// @Ts-NoCheck\n${UNUSED}`,
    'type-tests/a.d.probe.ts': UNUSED,
    'type-tests/b.d.probe.mts': UNUSED,
  }
  const EVERYWHERE = JSON.stringify({ extends: '../tsconfig.base.json', include: ['**/*'] })
  for (const [file, text] of Object.entries(unchecked)) {
    const read = await readRun(
      { 'tsconfig.base.json': BASE, 'type-tests/tsconfig.json': EVERYWHERE, [file]: text },
      typed,
    )
    strictEqual(read.held.size, 0, file)
    strictEqual(read.problems.length, 1, `${file}: ${String(read.problems)}`)
    ok(
      /^[^:]+:[12]: holds step\.typed in /.test(read.problems[0]) && read.problems[0].startsWith(file),
      read.problems[0],
    )
  }
  for (const options of [{ noCheck: true }, { noCheck: 'yes' }]) {
    const config = JSON.stringify({ extends: '../tsconfig.base.json', include: ['**/*'], compilerOptions: options })
    const read = await readRun(
      { 'tsconfig.base.json': BASE, 'type-tests/tsconfig.json': config, 'type-tests/door.ts': UNUSED },
      typed,
    )
    strictEqual(read.held.size, 0, `a project that checks nothing: ${JSON.stringify(options)}`)
  }
  const inherited = await readRun(
    {
      'tsconfig.base.json': JSON.stringify({ compilerOptions: { noCheck: true } }),
      'type-tests/tsconfig.json': EVERYWHERE,
      'type-tests/door.ts': UNUSED,
    },
    typed,
  )
  strictEqual(inherited.held.size, 0, 'a project that inherits it')
  const checking = await readRun(
    {
      'tsconfig.base.json': JSON.stringify({ compilerOptions: { noCheck: true } }),
      'type-tests/tsconfig.json': JSON.stringify({
        extends: '../tsconfig.base.json',
        include: ['**/*'],
        compilerOptions: { noCheck: false },
      }),
      'type-tests/door.ts': UNUSED,
    },
    typed,
  )
  deepStrictEqual(checking.held.get('step.typed'), { types: ['type-tests/door.ts'] }, 'and one that turns it back on')
  const hidden = await readRun(
    { 'tsconfig.base.json': BASE, 'type-tests/tsconfig.json': EVERYWHERE, 'type-tests/.hidden/inside.ts': UNUSED },
    typed,
  )
  strictEqual(hidden.held.size, 0, 'a directory a wildcard does not stand for')
  const named = await readRun(
    {
      'tsconfig.base.json': BASE,
      'type-tests/tsconfig.json': JSON.stringify({ include: ['*.ts'], files: ['.listed.ts'] }),
      'type-tests/.listed.ts': PROGRAM,
    },
    typed,
  )
  deepStrictEqual(named.problems, [])
  deepStrictEqual(named.held.get('step.typed'), { types: ['type-tests/.listed.ts'] })
})

test('every types mark is refused, and none counts, while its project has no tsconfig.json', async () => {
  const { problems, held } = await readRun({ 'type-tests/door.ts': PROGRAM, 'type-tests/more/a.ts': PROGRAM }, typed)
  deepStrictEqual(
    problems.map((problem) => problem.slice(0, problem.indexOf(' as types'))),
    ['type-tests/door.ts:1: holds step.typed', 'type-tests/more/a.ts:1: holds step.typed'],
  )
  ok(
    problems.every((problem) => problem.includes('type-tests/tsconfig.json is not there')),
    String(problems),
  )
  strictEqual(held.size, 0)
})

test('a types mark counts in exactly the files its project’s files, include and exclude name', async () => {
  const files = ['door.ts', 'door.spec.ts', 'notes.js', 'more/deep.ts', 'more/most/deeper.tsx', 'other/far.ts']
  const projects = {
    'the config’s own directory only': [{ include: ['*.ts'] }, ['door.spec.ts', 'door.ts']],
    'every directory under it': [{ include: ['**/*.ts'] }, ['door.spec.ts', 'door.ts', 'more/deep.ts', 'other/far.ts']],
    'everything, where nothing is said': [
      {},
      ['door.spec.ts', 'door.ts', 'more/deep.ts', 'more/most/deeper.tsx', 'other/far.ts'],
    ],
    'a directory named as one': [{ include: ['./more'] }, ['more/deep.ts', 'more/most/deeper.tsx']],
    'one directory down and no further': [{ include: ['*/*.ts'] }, ['more/deep.ts', 'other/far.ts']],
    'a single character': [{ include: ['doo?.ts', 'more/**/deepe?.tsx'] }, ['door.ts', 'more/most/deeper.tsx']],
    'less what is excluded, and all that is under it': [
      { include: ['**/*'], exclude: ['more', '**/*.spec.ts'] },
      ['door.ts', 'other/far.ts'],
    ],
    'files alone': [{ files: ['more/deep.ts'] }, ['more/deep.ts']],
    'files, which exclude does not take away, beside what is included': [
      { files: ['more/deep.ts'], include: ['other'], exclude: ['more'] },
      ['more/deep.ts', 'other/far.ts'],
    ],
    'what the config it extends includes, from where that config is': [
      { extends: '../base.json' },
      ['more/deep.ts'],
      { include: ['type-tests/more/*.ts'], exclude: ['type-tests/door.ts'] },
    ],
    'its own include over the one it extends, less what that one excludes': [
      { extends: '../base', include: ['*.ts'] },
      ['door.spec.ts'],
      { include: ['type-tests/more/*.ts'], exclude: ['type-tests/door.ts'] },
    ],
    'less what it builds': [{ compilerOptions: { outDir: 'more' } }, ['door.spec.ts', 'door.ts', 'other/far.ts']],
  }
  for (const [what, [config, counted, base]] of Object.entries(projects)) {
    const { problems, held } = await readRun(
      {
        ...Object.fromEntries(files.map((file) => [`type-tests/${file}`, PROGRAM])),
        'type-tests/tsconfig.json': `// what is compiled\n${JSON.stringify(config).replace(/\}$/, ', /* and */ }').replace('{,', '{')}\n`,
        ...(base === undefined ? {} : { 'base.json': JSON.stringify(base) }),
      },
      typed,
    )
    deepStrictEqual(
      held.get('step.typed')?.types ?? [],
      counted.map((file) => `type-tests/${file}`),
      what,
    )
    strictEqual(problems.length, files.length - counted.length, `${what}: ${problems.join('; ')}`)
  }
})

test('a project that says what the ledger does not read is refused, and no types mark counts', async () => {
  const unread = {
    'a pattern that leaves its directory': { include: ['../other/*.ts', '*.ts'] },
    'a `**` that is part of a segment': { include: ['**.ts', '*.ts'] },
    'a base that is a package': { extends: '@tsconfig/node24', include: ['*.ts'] },
    'several bases': { extends: ['./a.json'], include: ['*.ts'] },
    'a base that is not there': { extends: './gone.json', include: ['*.ts'] },
    'an include that is not a list': { include: '*.ts' },
  }
  for (const [what, config] of Object.entries(unread)) {
    const { problems, held } = await readRun(
      { 'type-tests/tsconfig.json': JSON.stringify(config), 'type-tests/door.ts': PROGRAM },
      typed,
    )
    strictEqual(problems.length, 1, what)
    ok(problems[0].includes('whose project type-tests/tsconfig.json cannot be read'), `${what}: ${problems[0]}`)
    strictEqual(held.size, 0, what)
  }
  const broken = await readRun({ 'type-tests/tsconfig.json': '{ include: ', 'type-tests/door.ts': PROGRAM }, typed)
  ok(broken.problems[0]?.includes('cannot be read'), String(broken.problems))
  strictEqual(broken.held.size, 0)
})

test('a claim may say why an open need is open, and that reason is rendered, checked and rejected once held', async () => {
  const withOpen = {
    ...ledger,
    claims: [
      {
        id: 'gate.holds',
        says: 'Nothing leaves early.',
        from: 'a document',
        needs: { model: 2, real: 2 },
        open: 'waiting on row 16',
      },
      { id: 'step.whole', says: 'A step is whole.', from: 'a document', needs: { model: 1 } },
    ],
  }
  deepStrictEqual(ledgerProblems(withOpen), [])

  // Empty open reason or open reason on a proposed/withdrawn claim is rejected
  ok(
    ledgerProblems({
      ...withOpen,
      claims: [{ ...withOpen.claims[0], open: '   ' }, withOpen.claims[1]],
    }).some((p) => p.includes('open without why')),
  )
  ok(
    ledgerProblems({
      ...withOpen,
      claims: [
        { id: 'gate.holds', says: 'Nothing leaves early.', from: 'a document', proposed: 'later', open: 'why' },
        withOpen.claims[1],
      ],
    }).some((p) => p.includes('open reason on a proposed claim')),
  )

  // Open need carries its reason in `open()` and `render()`
  const partial = await readRun({ 'models/gate.ts': '// holds: gate.holds\n// holds: step.whole\n' }, withOpen)
  deepStrictEqual(partial.problems, [])
  deepStrictEqual(open(withOpen, partial.held, 2), [
    { id: 'gate.holds', kind: 'real', stage: 2, why: 'waiting on row 16' },
  ])
  const doc = render(withOpen, partial.held)
  ok(doc.includes('open (waiting on row 16)'), doc)

  // Once every need is held, a lingering `open` reason is flagged as a problem
  const complete = await readRun(
    {
      'models/gate.ts': '// holds: gate.holds\n// holds: step.whole\n',
      'checks/real/gate.mjs': '// holds: gate.holds\n',
    },
    withOpen,
  )
  ok(complete.problems.some((p) => p.includes('says why it is open, and every need is held')))
})
