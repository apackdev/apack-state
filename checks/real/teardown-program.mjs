// A program of its own for `teardown.test.mjs`: it holds one thing, and is told to end from outside or ends itself.
import { state, system } from '../../package/index.ts'

const [how, limit] = process.argv.slice(2)
const ms = limit === undefined ? undefined : Number(limit)
const say = (line) => process.stdout.write(`${line}\n`)
const sys = system({
  ...(how === 'stop' ? {} : { teardown: { timeoutMs: ms } }),
  onDefect: ({ message }) => say(`defect ${message}`),
})
sys.start(
  's',
  state()({
    holds: { h: { acquire: () => 1, release: () => (how === 'clean' ? undefined : new Promise(() => {})) } },
  }),
)
await sys.settled()
if (how === 'stop') {
  const alive = setInterval(() => {}, 1_000)
  process.once('SIGTERM', async () => {
    const gaveUp = await sys.stop(undefined, ms === undefined ? undefined : { withinMs: ms })
    say(`gave up ${gaveUp.length}`)
    clearInterval(alive)
  })
} else sys.close()
say('ready')
