// What a stage's gate still needs: every need of that stage and the stages before it that nothing in the tree holds.
//
//   npm run gate -- <stage>   exits 1 while anything is open
import { STAGES } from './claims.mjs'
import { open } from './ledger.mjs'
import { LEDGER, readTree } from './tree.mjs'

const stage = Number(process.argv[2])
const title = STAGES.find(([number]) => number === stage)?.[1]
if (title === undefined) {
  console.error(`Expected a stage, one of ${STAGES.map(([number]) => number).join(', ')}`)
  process.exit(2)
}
const { problems, held } = await readTree()
if (problems.length > 0) {
  console.error(`The ledger and the tree disagree:\n${problems.join('\n')}`)
  process.exit(1)
}
const needs = open(LEDGER, held, stage)
if (needs.length === 0) {
  console.log(`Stage ${stage}, ${title}: every need is held`)
} else {
  for (const { id, kind, stage: by, why } of needs) {
    console.log(`${id}: no ${kind} (needed by stage ${by})${why ? ` — ${why}` : ''}`)
  }
  console.log(`Stage ${stage}, ${title}: ${needs.length} needs are open`)
  process.exit(1)
}
