// The ledger read against the tree. A claim is held, for one kind of evidence, when a file in that kind's directory
// carries `// holds: <id>`; nothing else makes it held, and deleting the mark takes it back to open. Where the kind
// has a suite, the mark counts only over an entry of the list the suite exports, so a case nothing runs holds nothing.
// Where the kind has a project, the mark counts only in a file that project names, so a program nothing compiles holds
// nothing. This cannot tell whether what is under a mark really tests the claim: mutation testing answers that.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { projectIncludes } from './project.mjs'
import { suiteEntries } from './suite.mjs'

const ID = /^[a-z]+(\.[a-z0-9]+(-[a-z0-9]+)*)+$/
const MARK = /^\s*\/\/\s*holds:(.*)$/
const SOURCE = /\.(?:[cm]?[jt]sx?|vue)$/
// Never read for marks: what is installed or built, and the documents and tooling that write marks out as examples
const SKIPPED = new Set(['node_modules', 'dist', 'docs', 'tools'])

// What may stand between a mark and its case, and inside the case before its name: space and comments, further marks
// among them
const BETWEEN = String.raw`(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*`
const DECLARED = String.raw`(?:(?:export\s+)?(?:const|let|var)\s+[\w$]+(?:\s*:[^=\n]+)?\s*=)?`
const QUOTED = String.raw`(?:'((?:[^'\\\n]|\\[\s\S])*)'|"((?:[^"\\\n]|\\[\s\S])*)")`
// A case: an object, bare or declared as a variable, whose first property is `name` and a quoted string, whole. It is
// read in two parts, what stands before its opening brace and what stands from it, so that where the brace is is known
const BEFORE_CASE = new RegExp(`${BETWEEN}${DECLARED}${BETWEEN}`, 'y')
const CASE = new RegExp(`\\{${BETWEEN}name\\s*:${BETWEEN}${QUOTED}${BETWEEN}[,}]`, 'y')
const ESCAPE = /\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r?\n|[\s\S])/g
const ESCAPED = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }

/** What a quoted string says, from what is written between its quotes. */
const said = (written) =>
  written.replace(ESCAPE, (_, escape) => {
    if (escape.startsWith('u{')) return String.fromCodePoint(Number.parseInt(escape.slice(2, -1), 16))
    if (escape.length > 1 && /^[ux]/.test(escape)) return String.fromCharCode(Number.parseInt(escape.slice(1), 16))
    if (escape.endsWith('\n')) return ''
    return ESCAPED[escape] ?? escape
  })

/**
 * What a mark that ends at `from` in `text` is over: the name of the case that follows it, and the offset of that
 * case's opening brace, which marks over one case share. Both undefined where no case follows.
 */
function overAt(text, from) {
  BEFORE_CASE.lastIndex = from
  BEFORE_CASE.exec(text)
  const where = BEFORE_CASE.lastIndex
  CASE.lastIndex = where
  const found = CASE.exec(text)
  return found ? { over: said(found[1] ?? found[2]), where } : { over: undefined, where: undefined }
}

export const familyOf = (id) => id.slice(0, id.indexOf('.'))
const statusOf = (claim) => (claim.withdrawn ? 'withdrawn' : claim.proposed ? 'proposed' : 'claimed')

/** What is wrong with the ledger itself, before the tree is read. */
export function ledgerProblems({ claims, kinds, stages, families }) {
  const problems = []
  const stageNumbers = new Set(stages.map(([number]) => number))
  const seen = new Set()
  if (claims.length === 0) problems.push('The ledger holds no claim')
  for (const claim of claims) {
    const at = `claim ${claim.id ?? '<no id>'}`
    if (typeof claim.id !== 'string' || !ID.test(claim.id)) {
      problems.push(`${at}: an id is lower-case words joined by dots and hyphens, family first`)
      continue
    }
    if (seen.has(claim.id)) problems.push(`${at}: there twice`)
    seen.add(claim.id)
    if (!Object.hasOwn(families, familyOf(claim.id))) problems.push(`${at}: its family has no title`)
    if (typeof claim.says !== 'string' || !/\S.*\.$/s.test(claim.says)) {
      problems.push(`${at}: says nothing, or what it says does not end in a full stop`)
    }
    if (typeof claim.from !== 'string' || claim.from.trim() === '')
      problems.push(`${at}: does not say where it is from`)
    const reasons = ['withdrawn', 'proposed'].filter((key) => claim[key] !== undefined)
    if (reasons.length === 2) problems.push(`${at}: withdrawn and proposed at once`)
    for (const key of reasons) {
      if (typeof claim[key] !== 'string' || claim[key].trim() === '') problems.push(`${at}: ${key} without why`)
    }
    if (claim.open !== undefined) {
      if (statusOf(claim) !== 'claimed') problems.push(`${at}: open reason on a ${statusOf(claim)} claim`)
      else if (typeof claim.open !== 'string' || claim.open.trim() === '') problems.push(`${at}: open without why`)
    }
    const needs = Object.entries(claim.needs ?? {})
    if (statusOf(claim) === 'claimed' && needs.length === 0) problems.push(`${at}: needs no evidence`)
    if (claim.proposed !== undefined && needs.length > 0) {
      problems.push(`${at}: a proposed claim needs nothing until it is decided`)
    }
    for (const [kind, stage] of needs) {
      if (!Object.hasOwn(kinds, kind)) problems.push(`${at}: needs ${kind}, which is no kind of evidence`)
      if (!stageNumbers.has(stage)) problems.push(`${at}: needs ${kind} by stage ${stage}, which is no stage`)
    }
  }
  for (const family of Object.keys(families)) {
    if (!claims.some((claim) => typeof claim.id === 'string' && familyOf(claim.id) === family)) {
      problems.push(`family ${family}: has a title and no claim`)
    }
  }
  return problems
}

/** The kind of evidence a file can hold, by the directory it is in. */
export function kindOf(file, kinds) {
  const found = Object.entries(kinds).find(([, { dir }]) => file === dir || file.startsWith(`${dir}/`))
  return found?.[0]
}

/**
 * Every `// holds:` line under `root`, as `{ file, line, id, over, where }` with `file` relative and slash-separated.
 * `over` is the name of the case the mark is written over and `where` the offset of that case's opening brace, both
 * undefined where what follows the mark is not a case.
 */
export function findMarks(root) {
  const marks = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        if (dir === root && SKIPPED.has(entry.name)) continue
        walk(full)
      } else if (entry.isFile() && SOURCE.test(entry.name)) {
        const file = path.relative(root, full).split(path.sep).join('/')
        const text = fs.readFileSync(full, 'utf8')
        let end = 0
        text.split('\n').forEach((line, index) => {
          end += line.length + 1
          const mark = MARK.exec(line)
          if (mark) marks.push({ file, line: index + 1, id: mark[1].trim(), ...overAt(text, end) })
        })
      }
    }
  }
  walk(root)
  return marks
}

/**
 * The marks judged against the ledger: what is wrong with them, and what each claim has.
 * `held` maps a claim's id to the files that hold it, by kind.
 */
export function judge({ claims, kinds }, marks) {
  const problems = []
  const held = new Map()
  const byId = new Map(claims.map((claim) => [claim.id, claim]))
  for (const { file, line, id } of marks) {
    const at = `${file}:${line}`
    const claim = byId.get(id)
    const kind = kindOf(file, kinds)
    if (!ID.test(id)) problems.push(`${at}: a mark names one claim by its id, and \`${id}\` is not an id`)
    else if (claim === undefined) problems.push(`${at}: holds ${id}, which is no claim`)
    else if (statusOf(claim) !== 'claimed') problems.push(`${at}: holds ${id}, which is ${statusOf(claim)}`)
    else if (kind === undefined) problems.push(`${at}: holds ${id} where no kind of evidence lives`)
    else if (!Object.hasOwn(claim.needs, kind)) problems.push(`${at}: holds ${id} as ${kind}, which it does not need`)
    else {
      const mine = held.get(id) ?? {}
      held.set(id, mine)
      mine[kind] = [...new Set([...(mine[kind] ?? []), file])]
    }
  }
  return { problems, held }
}

/**
 * What a suite runs, or why that cannot be said: `names`, the `name` of each entry of the list its index exports when
 * it is loaded, and `entries`, where each entry of that list is written (tools/suite.mjs).
 */
async function suiteOf(root, { index, list }) {
  const file = path.join(root, index)
  if (!fs.existsSync(file)) return { not: `whose suite ${index} is not there` }
  let exported
  try {
    exported = await import(pathToFileURL(file).href)
  } catch (error) {
    return { not: `whose suite ${index} could not be loaded: ${error?.message ?? error}` }
  }
  if (!Array.isArray(exported[list])) return { not: `whose suite ${index} does not export the list \`${list}\`` }
  const entries = suiteEntries(file, list)
  if (entries === undefined) {
    return { not: `whose suite ${index} does not write the list \`${list}\` as an array of its entries` }
  }
  return {
    names: new Set(exported[list].map((entry) => entry?.name).filter((name) => typeof name === 'string')),
    entries,
  }
}

/** Whether a kind's project names a file, as a function of the file, or why that cannot be said. */
function projectOf(root, project) {
  const file = path.join(root, project)
  if (!fs.existsSync(file)) return { not: `whose project ${project} is not there` }
  try {
    return { includes: projectIncludes(file) }
  } catch (error) {
    return { not: `whose project ${project} cannot be read: ${error?.message ?? error}` }
  }
}

/** Whether another mark of the same kind is over a case of the same name that is not this mark's case. */
function second(marks, mark, kinds) {
  const kind = kindOf(mark.file, kinds)
  return marks.some(
    (other) =>
      other.over === mark.over &&
      kindOf(other.file, kinds) === kind &&
      (other.file !== mark.file || other.where !== mark.where),
  )
}

/** Why a mark of a kind with a suite does not count, said after `at`, or undefined where it does. */
function unrun(root, kinds, marks, mark, { names, entries, not }) {
  const kind = kindOf(mark.file, kinds)
  const { index } = kinds[kind].suite
  const over = `over the case named '${mark.over}'`
  if (mark.over === undefined) {
    return `and no case follows it: a ${kind} mark is over an object whose \`name\` is a quoted string`
  }
  if (names === undefined) return `as ${kind}, ${not}`
  if (!names.has(mark.over)) return `${over}, which is not one the suite runs (${index})`
  if (second(marks, mark, kinds)) {
    return `${over}, and another ${kind} mark is over a second case of that name, so neither is known to be the one the suite runs`
  }
  if (!entries.has(`${path.join(root, mark.file)}:${mark.where}`)) {
    return `${over}, which is not the entry of that name the suite runs: a mark counts over an entry written in the list ${index} exports, or in an array that list spreads`
  }
  return undefined
}

/** Why a mark of a kind with a project does not count, said after `at`, or undefined where it does. */
function uncompiled(root, kinds, mark, { includes, not }) {
  const kind = kindOf(mark.file, kinds)
  if (includes === undefined) return `as ${kind}, ${not}`
  if (includes(path.join(root, mark.file))) return undefined
  return `in ${mark.file}, which its project ${kinds[kind].project} does not name or does not check, so nothing compiles it`
}

/**
 * The marks that are over something that is run or compiled. A kind of evidence may declare a suite,
 * `{ index, list }`: a module that exports, as `list`, the cases that are run. A mark of such a kind counts only over
 * an entry of that list: the object the mark is over has to be written in the list, or in an array the list spreads,
 * and be the one case of its name that is marked. A kind may instead declare a project, a tsconfig.json: a mark of
 * such a kind counts only in a file that project names. Any other mark of either is a problem and is left out. A
 * mark of a kind with neither always counts.
 */
export async function reached(root, kinds, marks) {
  const problems = []
  const counted = []
  const asked = new Map()
  for (const mark of marks) {
    const kind = kindOf(mark.file, kinds)
    const { suite, project } = kinds[kind] ?? {}
    if (suite === undefined && project === undefined) {
      counted.push(mark)
      continue
    }
    if (!asked.has(kind)) asked.set(kind, suite === undefined ? projectOf(root, project) : await suiteOf(root, suite))
    const why =
      suite === undefined
        ? uncompiled(root, kinds, mark, asked.get(kind))
        : unrun(root, kinds, marks, mark, asked.get(kind))
    if (why === undefined) counted.push(mark)
    else problems.push(`${mark.file}:${mark.line}: holds ${mark.id} ${why}`)
  }
  return { problems, marks: counted }
}

/** The tree under `root` read against the ledger: every problem with its marks, and what each claim has. */
export async function readMarks(root, ledger) {
  const marks = findMarks(root)
  const run = await reached(root, ledger.kinds, marks)
  const held = judge(ledger, run.marks).held
  const staleOpen = []
  for (const claim of ledger.claims) {
    if (statusOf(claim) !== 'claimed' || claim.open === undefined) continue
    const allHeld = Object.keys(claim.needs).every((kind) => held.get(claim.id)?.[kind] !== undefined)
    if (allHeld) staleOpen.push(`claim ${claim.id}: says why it is open, and every need is held`)
  }
  return {
    problems: [...judge(ledger, marks).problems, ...run.problems, ...staleOpen],
    held,
  }
}

/** Every need of stages up to `stage` that nothing holds, as `{ id, kind, stage, why? }`. */
export function open({ claims }, held, stage) {
  const needs = []
  for (const claim of claims) {
    if (statusOf(claim) !== 'claimed') continue
    for (const [kind, by] of Object.entries(claim.needs)) {
      if (by <= stage && !held.get(claim.id)?.[kind]) {
        needs.push({ id: claim.id, kind, stage: by, ...(claim.open === undefined ? {} : { why: claim.open }) })
      }
    }
  }
  return needs
}

const cell = (text) => text.replaceAll('|', '\\|')

/** docs/claims.md: the ledger and what the tree holds of it. */
export function render({ claims, kinds, stages, families }, held) {
  const out = [
    '# Claims',
    '',
    'Everything the kernel says of itself that could be false, and what holds each so far. Written by',
    '`npm run claims:update` from `tools/claims.mjs` and the `// holds:` lines in the tree, and held to them by',
    '`npm run check`. Do not edit it.',
    '',
    'A claim is held, for one kind of evidence, by a file of that kind that names it: over an entry of the list the',
    'kind’s suite exports where it has a suite, and in a file the kind’s project names where it has a project.',
    '`npm run gate -- <stage>` lists what a stage still needs.',
    '',
    '## Stages',
    '',
    '| Stage | Is | Needs | Held |',
    '|---|---|---|---|',
  ]
  for (const [number, title] of stages) {
    const all = claims.flatMap((claim) =>
      statusOf(claim) === 'claimed'
        ? Object.entries(claim.needs)
            .filter(([, by]) => by === number)
            .map(([kind]) => [claim.id, kind])
        : [],
    )
    const have = all.filter(([id, kind]) => held.get(id)?.[kind]).length
    out.push(`| ${number} | ${cell(title)} | ${all.length} | ${have} |`)
  }
  out.push('', '## Kinds of evidence', '', '| Kind | Is | Lives in |', '|---|---|---|')
  for (const [kind, { is, dir }] of Object.entries(kinds)) out.push(`| ${kind} | ${cell(is)} | \`${dir}/\` |`)
  for (const [family, title] of Object.entries(families)) {
    const mine = claims.filter((claim) => familyOf(claim.id) === family)
    if (mine.length === 0) continue
    out.push('', `## ${title}`, '', '| Claim | Says | From | Evidence |', '|---|---|---|---|')
    for (const claim of mine) {
      const status = statusOf(claim)
      const evidence =
        status === 'claimed'
          ? Object.entries(claim.needs)
              .map(([kind, by]) => {
                const files = held.get(claim.id)?.[kind]
                const state = files
                  ? files.map((file) => `\`${file}\``).join(', ')
                  : claim.open === undefined
                    ? 'open'
                    : `open (${claim.open})`
                return `${kind}, by stage ${by}: ${state}`
              })
              .join('<br>')
          : `${status}: ${claim[status]}`
      out.push(`| \`${claim.id}\` | ${cell(claim.says)} | ${cell(claim.from)} | ${cell(evidence)} |`)
    }
  }
  return `${out.join('\n')}\n`
}
