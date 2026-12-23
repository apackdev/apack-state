const read = (bound) => bound && { ...bound, frozen: Object.isFrozen(bound) }

/**
 * Outputs with what each launch may borrow read out of them. How a kernel keeps that is its own, and what it says of
 * each name through `binding` is not: every name of `names` is asked for, so one a kernel lends too much shows too.
 */
export const readBindings = (kernel, outputs, names) =>
  outputs.map((output) =>
    output.kind === 'launch' && 'borrows' in output
      ? { ...output, borrows: names.map((name) => [name, read(kernel.binding(output.borrows, name))]) }
      : output,
  )
