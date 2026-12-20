// Compatible copies install shared registries on globalThis. Loading several in
// one process can select the first build's implementation for all of them.
import { execFileSync } from 'node:child_process'

export const emit = (result) => console.log(JSON.stringify(result))

export function isolated(roots, run) {
  if (roots.length === 1) return run(roots[0])

  // Run the same driver and options once per checkout, including Node's
  // --expose-gc when present. Keep a single header for the whole JSON stream.
  const args = [...process.execArgv, ...process.argv.slice(1, -roots.length)]
  for (const [index, root] of roots.entries()) {
    const output = execFileSync(process.execPath, [...args, root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const end = output.indexOf('\n')
    if (index === 0) emit({ ...JSON.parse(output.slice(0, end)), roots })
    process.stdout.write(output.slice(end + 1))
  }
}
