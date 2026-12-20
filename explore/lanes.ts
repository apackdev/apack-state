import type { Lane } from '@apackdev/orderings'

export interface Task {
  readonly label: string
  readonly due: number
}

interface Queue {
  readonly id: number
  readonly tasks: Task[]
}

// Orderings assigns each lane its position on first use. A shared lane (including the clock)
// can empty and return to that position. Keep its identity without scanning it while it is idle.
export class ReadyLanes {
  readonly #known = new WeakMap<Lane, Queue>()
  readonly #active: Queue[] = []
  #next = 1

  active(): readonly Queue[] {
    return this.#active
  }

  add(lane: Lane, label: string, due: number) {
    let entry = this.#known.get(lane)
    if (!entry) {
      entry = { id: this.#next++, tasks: [] }
      this.#known.set(lane, entry)
    }
    const { tasks, id } = entry
    if (tasks.length === 0) {
      let at = this.#active.length
      while (at && this.#active[at - 1]!.id > id) at--
      this.#active.splice(at, 0, entry)
    }
    const task = { label: `#${id} ${label}`, due }
    let at = tasks.length
    while (at && tasks[at - 1]!.due > due) at--
    tasks.splice(at, 0, task)
    const remove = (): void => {
      const index = tasks.indexOf(task)
      if (index < 0) return
      tasks.splice(index, 1)
      if (!tasks.length) this.#active.splice(this.#active.indexOf(entry), 1)
    }
    return { task, remove }
  }
}
