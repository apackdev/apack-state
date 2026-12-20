// A draft: the data a handler reads, as a copy it may edit in place, and the change the edit makes of it. A handler
// that returns `{ data: (draft) => { draft.list.push(item) } }` returns, by the time the kernel sees it, the fields
// the edit changed, written as the plain change every handler gives.
//
// Under Decision 4 (acyclic plain values; a value reached twice is a value, not a cell), each accessed path gets its
// own lazy copy-on-write proxy node. Untouched subtrees are never opened, copied, or walked: finalization walks only
// mutated nodes and their attached ancestor chains to the root. Direct callers need their results before capture.
// Every traversal uses explicit loops and work lists, never the call stack, so data is as deep as it is.

import { ownerOf } from '../contract/ownership.ts'
import { completedReference, draftShell, registerDrafts, type Composition } from '../contract/change.ts'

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

type Field = readonly [PropertyKey, unknown, boolean]

/** The value of each own key of a plain value, or a throw for one read through a getter, which is no value. */
const ownValues = (of: object): readonly Field[] => {
  const fields: Field[] = []
  for (const key of Reflect.ownKeys(of)) {
    if (key === 'length' && Array.isArray(of)) continue
    const held = Reflect.getOwnPropertyDescriptor(of, key)
    if (held === undefined || !('value' in held))
      throw new TypeError(`a draft reads ${String(key)} through a getter, so it is no value to copy`)
    fields.push([key, held.value as unknown, held.enumerable === true])
  }
  return fields
}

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
export const edited = (
  data: object,
  edit: (draft: unknown) => unknown,
  scopeKey?: object,
  compose?: Composition,
): Table => {
  const owned = ownerOf(data)
  // Owned records are plain, frozen and getter-free. Spread can create
  // the writable root shell in one go if it preserves every key.
  let shell: Table | undefined
  if (owned && Object.getPrototypeOf(data) === Object.prototype) {
    const copy = { ...data } as Table
    if (Reflect.ownKeys(copy).length === Reflect.ownKeys(data).length) shell = copy
  }
  const rootOwn = shell ? undefined : ownValues(data)
  const byProxy = new Map<object, DraftNode>()
  const mutatedNodes = new Set<DraftNode>()
  const changed: Table = {}
  const targets = registerDrafts(changed, scopeKey)
  if (compose) compose.draft = { local: byProxy, owned }

  const materialize = (node: DraftNode): Table => {
    if (node.copy !== undefined) return node.copy
    const copy = node.shell
    if (Array.isArray(node.orig)) (copy as unknown as unknown[]).length = node.orig.length
    if (copy !== shell) {
      const initial = owned && !node.parent ? rootOwn! : ownValues(node.orig)
      for (const [key, value, enumerable] of initial) put(copy, key, value, enumerable)
    }
    node.copy = copy
    node.written = new Set()
    mutatedNodes.add(node)
    return copy
  }

  const wrap = (
    orig: object,
    parent: DraftNode | undefined,
    keyInParent: PropertyKey | undefined,
    shell: Table = (Array.isArray(orig) ? [] : Object.create(Object.getPrototypeOf(orig) as object | null)) as Table,
  ): DraftNode => {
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
        // A reference saved by an earlier edit follows the row returned
        // to the caller, even if this edit reads it before final capture.
        value = completedReference(targets, value)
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
        const existing = Reflect.getOwnPropertyDescriptor(copy, prop)
        // A locked field must retain the exact value supplied to the proxy
        // until handover. Other fields follow saved rows as assignment does.
        if (
          'value' in descriptor &&
          ((descriptor.writable ?? existing?.writable) || (descriptor.configurable ?? existing?.configurable))
        ) {
          descriptor.value = completedReference(targets, descriptor.value)
        }
        // If locking an existing unwrapped plain child without replacing its value, wrap it first while still
        // configurable (even if already marked non-writable) so reads keep yielding a draft node.
        if (
          descriptor.configurable === false &&
          !('value' in descriptor) &&
          !('get' in descriptor) &&
          !('set' in descriptor) &&
          !node.written?.has(prop)
        ) {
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
        if (ok && (!existing || 'value' in descriptor || 'get' in descriptor || 'set' in descriptor)) {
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
    // A nested value may retain this proxy even when no edit touches it.
    targets.set(proxy, { value: orig })
    return node
  }

  const rootNode = wrap(data, undefined, undefined, shell)
  let gave: unknown
  try {
    gave = edit(rootNode.proxy)
  } catch (error) {
    // A refusal may refer to any draft node, including one since detached
    // from the root. Finish its graph without extracting a state change.
    if (scopeKey && mutatedNodes.size) {
      try {
        finishNodes(mutatedNodes, byProxy, targets)
      } catch {
        // A standalone caller can supply arbitrary data. Its traps must
        // never replace the exception the edit itself threw.
      }
    }
    throw error
  }
  if (gave !== undefined) {
    throw new TypeError('a draft is changed in place, and what changes it gives nothing back: give the field instead')
  }

  // No mutations means there is no draft graph to finish.
  if (mutatedNodes.size === 0) return changed

  // A changed scalar on the root has no draft edges or aliases to settle.
  // Keep the root target for references to the draft in an accompanying answer.
  if (owned && byProxy.size === 1 && rootNode.copy && rootNode.written?.size === 1 && !Array.isArray(data)) {
    const key = rootNode.written.values().next().value!
    const field = Reflect.getOwnPropertyDescriptor(rootNode.copy, key)
    if (typeof key === 'string' && field?.enumerable && 'value' in field) {
      const value: unknown = field.value
      if (
        (value === null || (typeof value !== 'object' && typeof value !== 'function')) &&
        Object.hasOwn(data, key) &&
        !Object.is(value, (data as Table)[key])
      ) {
        targets.get(rootNode.proxy)!.value = rootNode.copy
        put(changed, key, value, true)
        if (compose) compose.scalar = changed
        return changed
      }
    }
  }

  finishNodes(mutatedNodes, byProxy, targets)
  const finalRoot = targets.get(rootNode.proxy)!.value
  if (finalRoot === data) return changed
  const before = new Map((rootOwn ?? ownValues(data)).map(([key, value]) => [key, value]))
  for (const key of before.keys()) {
    if (!Object.hasOwn(finalRoot, key)) {
      throw new TypeError(`a draft removed ${String(key)}, and a field is never removed`)
    }
  }
  for (const key of Object.keys(finalRoot)) {
    const desc = Reflect.getOwnPropertyDescriptor(finalRoot, key)!
    // Leave an accessor for the kernel to reject in field order. A move may yet drop this field.
    if (!('value' in desc)) Object.defineProperty(changed, key, { ...desc, configurable: true })
    else if (!before.has(key) || !Object.is(before.get(key), desc.value)) put(changed, key, desc.value, true)
  }
  return changed
}

// Finish only touched paths. The same targets serve a normal return and
// a thrown refusal. Neither needs to walk newly assigned containers here.
function finishNodes(
  mutatedNodes: Set<DraftNode>,
  byProxy: Map<object, DraftNode>,
  targets: ReturnType<typeof registerDrafts>,
): void {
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

  // Step 2: Link touched drafts held by other drafts. A newly assigned container can also hide a draft proxy,
  // including inside a frozen field. Leave it closed until a direct caller needs its editable copy or the
  // kernel captures the surviving fields. An ordinary move can still discard it without inspecting it.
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
        if (target !== undefined && touchedDrafts.has(target)) linkHolder(target, node)
      }
    }
  }

  // Step 3: Prune reverted edits over touched nodes. Compare all own keys of a copied container.
  // The write set alone misses order after delete/reinsert, descriptor changes and edits reached
  // through another alias. Propagate each difference to its holders without descending into unchanged rows.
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
    // Key order is observable even if every deleted field was restored.
    let index = 0
    for (const [key, origVal, enumerable] of origOwn) {
      if (copyKeys[index++] !== key) return false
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
  if (changedNodes.size === 0) return

  // Step 4: Allocate at most one output object for every changed DraftNode.
  const outDraft = new Map<DraftNode, Table>()
  const inPlace = new Set<DraftNode>()

  const needsMap = (value: unknown): boolean => {
    if (typeof value !== 'object' || value === null) return false
    return byProxy.has(value)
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
        outDraft.set(node, draftShell(node.copy))
      }
    } else {
      outDraft.set(node, draftShell(node.orig))
    }
    targets.get(node.proxy)!.value = outDraft.get(node)!
  }

  // Step 5: Populate each output once. A proxy from an enclosing edit may
  // still change, so substitute only this edit's own proxies here.
  const resolve = (value: unknown): unknown =>
    typeof value === 'object' && value !== null && byProxy.has(value) ? targets.get(value)!.value : value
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
}
