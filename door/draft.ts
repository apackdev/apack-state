// A draft: the data a handler reads, as a copy it may edit in place, and the change the edit makes of it. A handler
// that returns `{ data: (draft) => { draft.list.push(item) } }` returns, by the time the kernel sees it, the fields
// the edit changed, written as the plain change every handler gives.
//
// Under Decision 4 (acyclic plain values; a value reached twice is a value, not a cell), each accessed path gets its
// own lazy copy-on-write proxy node. Untouched subtrees are never opened, copied, or walked: finalization walks only
// mutated nodes, their attached ancestor chains to the root, and freshly written plain values — O(depth + touched).
// Every traversal uses explicit loops and work lists, never the call stack, so data is as deep as it is.

type Table = Record<PropertyKey, unknown>

interface DraftNode {
  readonly orig: object
  readonly parent: DraftNode | undefined
  readonly keyInParent: PropertyKey | undefined
  readonly shell: Table
  proxy: object
  children: Map<PropertyKey, DraftNode> | undefined
  copy: Table | undefined
  written: Set<PropertyKey> | undefined
  dirtyChildren: Map<PropertyKey, DraftNode> | undefined
}

const isPlain = (value: unknown): value is object => {
  if (typeof value !== 'object' || value === null) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype || (Array.isArray(value) && proto === Array.prototype)
}

/** An empty value of the kind `of` is: an array of its length, every place a hole, or an object with its prototype. */
const emptyLike = (of: object): Table => {
  if (!Array.isArray(of)) return Object.create(Object.getPrototypeOf(of) as object | null) as Table
  const empty: unknown[] = []
  empty.length = of.length
  return empty as unknown as Table
}

/** The value of each own key of a plain value, or a throw for one read through a getter, which is no value. */
const ownValues = (of: object): readonly (readonly [PropertyKey, unknown, boolean])[] =>
  Reflect.ownKeys(of)
    .filter((key) => !(Array.isArray(of) && key === 'length'))
    .map((key) => {
      const held = Reflect.getOwnPropertyDescriptor(of, key)
      if (held === undefined || !('value' in held)) {
        throw new TypeError(`a draft reads ${String(key)} through a getter, so it is no value to copy`)
      }
      return [key, held.value as unknown, held.enumerable === true] as const
    })

const put = (on: Table, key: PropertyKey, value: unknown, enumerable: boolean): void =>
  void Object.defineProperty(on, key, { value, writable: true, enumerable, configurable: true })

/** Whether `child` still occupies its original slot on `parent` (not overwritten, deleted, or truncated away). */
const isAttached = (child: DraftNode): boolean => {
  const parent = child.parent
  const key = child.keyInParent
  if (parent === undefined || key === undefined) return false
  if (parent.copy === undefined) return true
  return !parent.written!.has(key) && Object.hasOwn(parent.copy, key)
}

/** Whether `obj` has any non-configurable, non-writable own data property whose value needs substitution. */
const hasLockedMappedField = (
  obj: object,
  attachedChanged: ReadonlyMap<PropertyKey, DraftNode> | undefined,
  written: ReadonlySet<PropertyKey> | undefined,
  needsMap: (value: unknown) => boolean,
): boolean => {
  for (const key of Reflect.ownKeys(obj)) {
    if (Array.isArray(obj) && key === 'length') continue
    const desc = Reflect.getOwnPropertyDescriptor(obj, key)
    if (desc === undefined || !('value' in desc)) continue
    if (desc.writable || desc.configurable) continue
    if (written !== undefined && !written.has(key) && attachedChanged?.has(key)) return true
    if (needsMap(desc.value)) return true
  }
  return false
}

/**
 * Runs `edit` on a lazy per-path copy-on-write proxy of `data` and gives the fields it changed, each sharing what it
 * did not change with the value it had. A value reached twice edits one place alone (Decision 4). An edit changes its
 * draft and gives nothing back. One that gives something, or removes a field, throws: a field is set and never removed.
 */
export const edited = (data: object, edit: (draft: unknown) => unknown): Table => {
  const rootOwn = ownValues(data)
  const byProxy = new WeakMap<object, DraftNode>()
  const mutatedNodes = new Set<DraftNode>()

  const materialize = (node: DraftNode): Table => {
    if (node.copy !== undefined) return node.copy
    const copy = node.shell
    if (Array.isArray(node.orig)) (copy as unknown as unknown[]).length = node.orig.length
    for (const [key, value, enumerable] of ownValues(node.orig)) put(copy, key, value, enumerable)
    node.copy = copy
    node.written = new Set()
    mutatedNodes.add(node)
    return copy
  }

  const wrap = (orig: object, parent: DraftNode | undefined, keyInParent: PropertyKey | undefined): DraftNode => {
    const shell = (Array.isArray(orig) ? [] : Object.create(Object.getPrototypeOf(orig) as object | null)) as Table
    const node: DraftNode = {
      orig,
      parent,
      keyInParent,
      shell,
      proxy: shell,
      children: undefined,
      copy: undefined,
      written: undefined,
      dirtyChildren: undefined,
    }

    const childProxy = (prop: PropertyKey, raw: object): object => {
      let children = node.children
      if (children === undefined) {
        children = new Map()
        node.children = children
      }
      let child = children.get(prop)
      if (child === undefined) {
        child = wrap(raw, node, prop)
        children.set(prop, child)
      }
      return child.proxy
    }

    const proxy: object = new Proxy(shell, {
      get(_target, prop, receiver) {
        const source = node.copy ?? node.orig
        const desc = Reflect.getOwnPropertyDescriptor(source, prop)
        if (desc === undefined) return Reflect.get(source, prop, receiver)
        if (!('value' in desc)) {
          if (node.copy === undefined) {
            throw new TypeError(`a draft reads ${String(prop)} through a getter, so it is no value to copy`)
          }
          return Reflect.get(source, prop, receiver)
        }
        const value: unknown = desc.value
        if (node.copy !== undefined && (node.written?.has(prop) || (!desc.configurable && !desc.writable))) {
          return value
        }
        return isPlain(value) ? childProxy(prop, value) : value
      },
      has(_target, prop) {
        return Reflect.has(node.copy ?? node.orig, prop)
      },
      ownKeys() {
        return Reflect.ownKeys(node.copy ?? node.orig)
      },
      getOwnPropertyDescriptor(target, prop) {
        const source = node.copy ?? node.orig
        const desc = Reflect.getOwnPropertyDescriptor(source, prop)
        if (desc === undefined) return undefined
        if (Array.isArray(source) && prop === 'length') {
          if (node.copy === undefined) {
            ;(target as unknown as unknown[]).length = source.length
            // Frozen source arrays report `writable: false`, which violates Proxy invariants on the writable `shell`
            // target and disagrees with the unfrozen plain model until the edit itself freezes the draft.
            return { value: source.length, writable: true, enumerable: false, configurable: false }
          }
          return desc
        }
        if (!('value' in desc)) {
          if (node.copy === undefined) {
            throw new TypeError(`a draft reads ${String(prop)} through a getter, so it is no value to copy`)
          }
          return desc
        }
        const raw: unknown = desc.value
        if (node.copy !== undefined) {
          if (node.written?.has(prop) || (!desc.configurable && !desc.writable)) return desc
          return { ...desc, value: isPlain(raw) ? childProxy(prop, raw) : raw }
        }
        return {
          value: isPlain(raw) ? childProxy(prop, raw) : raw,
          writable: true,
          enumerable: desc.enumerable === true,
          configurable: true,
        }
      },
      set(_target, prop, value, receiver): boolean {
        if (receiver !== proxy) {
          // Draft used as a prototype (e.g. `const child = Object.create(draft.o); child.k = 2`): never mutate the
          // draft; follow JS [[Set]] semantics against `receiver` while treating unmaterialized own data props as writable.
          const source = node.copy ?? node.orig
          const own = Reflect.getOwnPropertyDescriptor(source, prop)
          if (own !== undefined) {
            if (!('value' in own)) {
              if (node.copy === undefined) {
                throw new TypeError(`a draft reads ${String(prop)} through a getter, so it is no value to copy`)
              }
              if (own.set === undefined) return false
              own.set.call(receiver, value)
              return true
            }
            if (node.copy !== undefined && !own.writable) return false
          } else {
            const proto = Reflect.getPrototypeOf(source)
            if (proto !== null) return Reflect.set(proto, prop, value, receiver)
          }
          if (typeof receiver !== 'object' || receiver === null) return false
          const recvObj = receiver as object
          const recvDesc = Reflect.getOwnPropertyDescriptor(recvObj, prop)
          if (recvDesc !== undefined) {
            if (!('value' in recvDesc) || !recvDesc.writable) return false
            return Reflect.defineProperty(recvObj, prop, { value })
          }
          return Reflect.defineProperty(recvObj, prop, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          })
        }
        const copy = materialize(node)
        const own = Reflect.getOwnPropertyDescriptor(copy, prop)
        if (own !== undefined && 'value' in own) {
          if (!own.writable) return false
          const ok = Reflect.set(copy, prop, value)
          if (ok) node.written?.add(prop)
          return ok
        }
        // Accessor on `copy` or missing property (which may invoke a prototype setter or define a new own property via
        // our `defineProperty` trap): pass `proxy` as receiver so setter writes to `this` go through our traps.
        return Reflect.set(copy, prop, value, proxy)
      },
      deleteProperty(_target, prop) {
        const copy = materialize(node)
        node.written?.add(prop)
        return Reflect.deleteProperty(copy, prop)
      },
      defineProperty(_target, prop, descriptor) {
        const copy = materialize(node)
        const existed = Object.hasOwn(copy, prop)
        // If locking an existing unwrapped plain child without replacing its value, wrap it first while still
        // configurable (even if already marked non-writable) so reads keep yielding a draft node.
        if (
          descriptor.configurable === false &&
          !('value' in descriptor) &&
          !('get' in descriptor) &&
          !('set' in descriptor) &&
          !node.written?.has(prop)
        ) {
          const existing = Reflect.getOwnPropertyDescriptor(copy, prop)
          if (
            existing !== undefined &&
            'value' in existing &&
            existing.configurable === true &&
            isPlain(existing.value)
          ) {
            Reflect.defineProperty(copy, prop, { value: childProxy(prop, existing.value) })
            node.written?.add(prop)
          }
        }
        const ok = Reflect.defineProperty(copy, prop, descriptor)
        if (ok && (!existed || 'value' in descriptor || 'get' in descriptor || 'set' in descriptor)) {
          node.written?.add(prop)
        }
        return ok
      },
      getPrototypeOf() {
        return Reflect.getPrototypeOf(node.copy ?? node.orig)
      },
      setPrototypeOf(_target, proto) {
        const copy = materialize(node)
        return Reflect.setPrototypeOf(copy, proto)
      },
      preventExtensions(target) {
        materialize(node)
        return Reflect.preventExtensions(target)
      },
    })
    node.proxy = proxy
    byProxy.set(proxy, node)
    return node
  }

  const rootNode = wrap(data, undefined, undefined)
  const gave = edit(rootNode.proxy)
  if (gave !== undefined) {
    throw new TypeError('a draft is changed in place, and what changes it gives nothing back: give the field instead')
  }

  // Fast path: nothing was mutated at all -> zero copies allocated, zero walks
  if (mutatedNodes.size === 0) return {}

  // Step 1: Build the touched draft subgraph by walking attached parent pointers from every mutated node up to root.
  // Untouched subtrees of `data` are never opened or walked.
  const touchedDrafts = new Set<DraftNode>()
  for (const mutated of mutatedNodes) {
    let cur: DraftNode | undefined = mutated
    while (cur !== undefined) {
      const isNew = !touchedDrafts.has(cur)
      if (isNew) touchedDrafts.add(cur)
      if (!isAttached(cur)) break
      const parent: DraftNode = cur.parent!
      const key = cur.keyInParent!
      let dc = parent.dirtyChildren
      if (dc === undefined) {
        dc = new Map()
        parent.dirtyChildren = dc
      }
      dc.set(key, cur)
      if (!isNew) break
      cur = parent
    }
  }

  // Step 2: Scan ONLY freshly written values on `mutatedNodes` to find fresh plain objects/arrays that reach a draft
  // proxy (so proxies inside user containers, frozen or unfrozen, are unwrapped without walking untouched `data`).
  const freshVisited = new Set<object>()
  const freshNeedRewrite = new Set<object>()
  const freshReverse = new Map<object, object[]>()
  const freshDirectProxy: object[] = []

  const scanFreshRoot = (rootVal: object): void => {
    if (freshVisited.has(rootVal)) return
    freshVisited.add(rootVal)
    const stack: object[] = [rootVal]
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      for (const key of Reflect.ownKeys(node)) {
        if (Array.isArray(node) && key === 'length') continue
        const desc = Reflect.getOwnPropertyDescriptor(node, key)
        if (desc === undefined || !('value' in desc)) continue
        const val: unknown = desc.value
        if (typeof val !== 'object' || val === null) continue
        if (byProxy.has(val)) {
          if (!freshNeedRewrite.has(node)) {
            freshNeedRewrite.add(node)
            freshDirectProxy.push(node)
          }
          continue
        }
        if (!isPlain(val)) continue
        let parents = freshReverse.get(val)
        if (parents === undefined) {
          parents = []
          freshReverse.set(val, parents)
        }
        parents.push(node)
        if (!freshVisited.has(val)) {
          freshVisited.add(val)
          stack.push(val)
        }
      }
    }
  }

  // Track which touched drafts hold another touched draft (either via attached parent link or via written proxy edge)
  const draftHolders = new Map<DraftNode, Set<DraftNode>>()
  const linkHolder = (child: DraftNode, holder: DraftNode): void => {
    let set = draftHolders.get(child)
    if (set === undefined) {
      set = new Set()
      draftHolders.set(child, set)
    }
    set.add(holder)
  }

  for (const node of touchedDrafts) {
    if (node.dirtyChildren !== undefined) {
      for (const child of node.dirtyChildren.values()) linkHolder(child, node)
    }
    if (node.copy !== undefined && node.written !== undefined) {
      for (const key of node.written) {
        if (Array.isArray(node.copy) && key === 'length') continue
        const desc = Reflect.getOwnPropertyDescriptor(node.copy, key)
        if (desc === undefined || !('value' in desc)) continue
        const val: unknown = desc.value
        if (typeof val !== 'object' || val === null) continue
        const target = byProxy.get(val)
        if (target !== undefined) {
          if (touchedDrafts.has(target)) linkHolder(target, node)
          continue
        }
        if (isPlain(val)) scanFreshRoot(val)
      }
    }
  }

  // Propagate `freshNeedRewrite` upward through `freshReverse` so every container enclosing a proxy is rewritten
  for (let u = freshDirectProxy.pop(); u !== undefined; u = freshDirectProxy.pop()) {
    for (const parent of freshReverse.get(u) ?? []) {
      if (!freshNeedRewrite.has(parent)) {
        freshNeedRewrite.add(parent)
        freshDirectProxy.push(parent)
      }
    }
  }

  // Step 3: Prune reverted edits via optimistic fixed-point over `touchedDrafts` alone (O(|touchedDrafts| + |touched keys|)).
  const same = new Map<DraftNode, boolean>()
  for (const node of touchedDrafts) same.set(node, true)

  const holdsTheSame = (node: DraftNode): boolean => {
    if (node.copy === undefined) {
      if (node.dirtyChildren === undefined) return true
      for (const child of node.dirtyChildren.values()) {
        if (same.get(child) === false) return false
      }
      return true
    }
    const copy = node.copy
    const orig = node.orig
    if (Object.getPrototypeOf(copy) !== Object.getPrototypeOf(orig)) return false
    if (Array.isArray(copy) && copy.length !== (orig as readonly unknown[]).length) return false
    const copyKeys = Reflect.ownKeys(copy).filter((key) => !(Array.isArray(copy) && key === 'length'))
    const origOwn = ownValues(orig)
    if (copyKeys.length !== origOwn.length) return false
    const written = node.written!
    for (const [key, origVal, enumerable] of origOwn) {
      const now = Reflect.getOwnPropertyDescriptor(copy, key)
      if (now === undefined || !('value' in now) || now.enumerable !== enumerable) return false
      if (!written.has(key)) {
        const child = node.dirtyChildren?.get(key)
        if (child !== undefined && same.get(child) === false) return false
        continue
      }
      const raw: unknown = now.value
      const target = typeof raw === 'object' && raw !== null ? byProxy.get(raw) : undefined
      if (target !== undefined) {
        if (same.get(target) === false || !Object.is(target.orig, origVal)) return false
        continue
      }
      if (typeof raw === 'object' && raw !== null && freshNeedRewrite.has(raw)) return false
      if (!Object.is(raw, origVal)) return false
    }
    return true
  }

  const worklist: DraftNode[] = [...touchedDrafts]
  for (let node = worklist.pop(); node !== undefined; node = worklist.pop()) {
    if (same.get(node) === false || holdsTheSame(node)) continue
    same.set(node, false)
    for (const holder of draftHolders.get(node) ?? []) {
      if (same.get(holder) === true) worklist.push(holder)
    }
  }

  const changedNodes = new Set<DraftNode>()
  for (const node of touchedDrafts) {
    if (same.get(node) === false) changedNodes.add(node)
  }
  if (changedNodes.size === 0) return {}

  // Step 4: Allocate at most one output object for every changed DraftNode and every proxy-enclosing fresh container.
  const outDraft = new Map<DraftNode, Table>()
  const outFresh = new Map<object, Table>()
  const inPlace = new Set<DraftNode>()

  const needsMap = (value: unknown): boolean => {
    if (typeof value !== 'object' || value === null) return false
    return byProxy.has(value) || freshNeedRewrite.has(value)
  }

  for (const node of changedNodes) {
    if (node.copy !== undefined) {
      let changedAttached: Map<PropertyKey, DraftNode> | undefined
      if (node.dirtyChildren !== undefined) {
        for (const [k, child] of node.dirtyChildren) {
          if (changedNodes.has(child)) {
            if (changedAttached === undefined) changedAttached = new Map()
            changedAttached.set(k, child)
          }
        }
      }
      if (!hasLockedMappedField(node.copy, changedAttached, node.written, needsMap)) {
        outDraft.set(node, node.copy)
        inPlace.add(node)
      } else {
        outDraft.set(node, emptyLike(node.copy))
      }
    } else {
      outDraft.set(node, emptyLike(node.orig))
    }
  }
  for (const fresh of freshNeedRewrite) outFresh.set(fresh, emptyLike(fresh))

  const resolve = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null) return value
    const target = byProxy.get(value)
    if (target !== undefined) return outDraft.get(target) ?? target.orig
    return outFresh.get(value) ?? value
  }

  // Step 5: Populate / rewrite every allocated output once, touching only changed nodes and proxy-enclosing fresh values.
  for (const [node, dst] of outDraft) {
    if (inPlace.has(node)) {
      if (node.dirtyChildren !== undefined) {
        for (const [key, child] of node.dirtyChildren) {
          if (!changedNodes.has(child)) continue
          const next = outDraft.get(child)!
          const desc = Reflect.getOwnPropertyDescriptor(dst, key)
          if (desc === undefined || !('value' in desc)) continue
          if (desc.writable === true) dst[key] = next
          else Object.defineProperty(dst, key, { ...desc, value: next })
        }
      }
      if (node.written !== undefined) {
        for (const key of node.written) {
          if (Array.isArray(dst) && key === 'length') continue
          const desc = Reflect.getOwnPropertyDescriptor(dst, key)
          if (desc === undefined || !('value' in desc)) continue
          const next = resolve(desc.value)
          if (!Object.is(desc.value, next)) {
            if (desc.writable === true) dst[key] = next
            else Object.defineProperty(dst, key, { ...desc, value: next })
          }
        }
      }
    } else if (node.copy === undefined) {
      // Unmutated ancestor on the path from root to a mutated descendant: copy own keys once, swapping changed children
      for (const [key, origVal, enumerable] of ownValues(node.orig)) {
        const child = node.dirtyChildren?.get(key)
        const next = child !== undefined && changedNodes.has(child) ? outDraft.get(child)! : origVal
        put(dst, key, next, enumerable)
      }
    } else {
      // Locked mutated copy (e.g. Object.freeze(draft.o)): rebuild into fresh `dst` preserving descriptors & lock state
      const rep = node.copy
      const written = node.written!
      for (const key of Reflect.ownKeys(rep)) {
        if (Array.isArray(rep) && key === 'length') continue
        const desc = Reflect.getOwnPropertyDescriptor(rep, key)
        if (desc === undefined) continue
        if ('value' in desc) {
          const child = !written.has(key) ? node.dirtyChildren?.get(key) : undefined
          const next = child !== undefined && changedNodes.has(child) ? outDraft.get(child)! : resolve(desc.value)
          Object.defineProperty(dst, key, { ...desc, value: next })
        } else {
          Object.defineProperty(dst, key, desc)
        }
      }
      if (Object.isFrozen(rep)) Object.freeze(dst)
      else if (Object.isSealed(rep)) Object.seal(dst)
      else if (!Object.isExtensible(rep)) Object.preventExtensions(dst)
    }
  }

  for (const [fresh, dst] of outFresh) {
    for (const key of Reflect.ownKeys(fresh)) {
      if (Array.isArray(fresh) && key === 'length') continue
      const desc = Reflect.getOwnPropertyDescriptor(fresh, key)
      if (desc === undefined) continue
      if ('value' in desc) {
        Object.defineProperty(dst, key, { ...desc, value: resolve(desc.value) })
      } else {
        Object.defineProperty(dst, key, desc)
      }
    }
    if (Object.isFrozen(fresh)) Object.freeze(dst)
    else if (Object.isSealed(fresh)) Object.seal(dst)
    else if (!Object.isExtensible(fresh)) Object.preventExtensions(dst)
  }

  // Step 6: Extract top-level changed fields from `finalRoot`
  const finalRoot = outDraft.get(rootNode) ?? data
  const changed: Table = {}
  const before = new Map(rootOwn.map(([key, value]) => [key, value]))
  for (const key of before.keys()) {
    if (!Object.hasOwn(finalRoot, key)) {
      throw new TypeError(`a draft removed ${String(key)}, and a field is never removed`)
    }
  }
  for (const key of Object.keys(finalRoot)) {
    const value: unknown = (finalRoot as Table)[key]
    if (!before.has(key) || !Object.is(before.get(key), value)) changed[key] = value
  }
  return changed
}
