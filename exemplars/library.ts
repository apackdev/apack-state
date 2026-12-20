// Transcribed from apack `packages/default-setup/src/features/library/be/system.ts` at commit `1b6afd4107`.
//
// apack's library system has ten `async` answers over DB and symlinked-folder disk operations, plus seven sync
// answers and one lifecycle event. In apack, three disk-then-DB handlers (`DELETE_ITEMS`, `MOVE_ITEMS`,
// `UPDATE_SYMLINK_PATH`) needed a callback helper (`commitInStep` with `onExit` and `afterCommit`) and three
// `COMMIT_*` internal events, plus `DISK_CHANGED`, because an async handler could not commit rows in a step after
// awaiting disk I/O.
//
// Here every async answer is a declared two-phase `answer({ prepare, work, done })` or `answer({ work })` (omitting
// `done` where work's value is the answer). `done` runs in a step transaction with `scope.input`, so `commitInStep`,
// `CommitSettlement`, `afterCommit`, `onExit`, and all four internal events disappear. Disk error codes (`ENOENT`,
// `ENOTDIR`, `EACCES`, `EPERM`) are mapped in `done` from the normalised work failure's `error.code`.
import type { Kernel, Refusal, WorkFailure } from '../contract/index.ts'
import { answered, defineNet } from '../door/index.ts'
import { equal } from '../conformance/expect.ts'
import { host } from './host.ts'

interface LibraryDocument {
  readonly id: string
  readonly name: string
  readonly content: string
  readonly tags: readonly string[]
  readonly parentId: string | null
}

interface LibraryCollection {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly parentId?: string | null
  readonly symlinkPath?: string
}

interface FolderContents {
  readonly folderId: string | null
  readonly items: readonly string[]
}

export interface LibraryOutside {
  readonly isDiskFolder: (folderId: string | null | undefined) => boolean
  readonly isSymlinkId: (id: string) => boolean
  readonly resolveSymlinkPath: (id: string) => string | undefined
  readonly diskParentOf: (id: string) => string | null
  readonly resolveHomePath: (inputPath: string) => string
  readonly createDbDocument: (args: {
    readonly name: string
    readonly content: string
    readonly tags: readonly string[]
    readonly parentId?: string
  }) => void
  readonly updateDbDocument: (args: {
    readonly id: string
    readonly name?: string
    readonly content?: string
    readonly tags?: readonly string[]
  }) => void
  readonly findDbDocument: (id: string) => LibraryDocument | undefined
  readonly deleteDbDocument: (id: string) => void
  readonly createDbCollection: (name: string, description?: string, parentId?: string) => LibraryCollection
  readonly updateDbCollection: (id: string, name?: string, description?: string) => void
  readonly deleteDbCollection: (id: string) => void
  readonly moveDbDocument: (documentId: string, collectionId: string | null) => void
  readonly renameDbItem: (id: string, name: string, itemType: 'document' | 'collection') => void
  readonly deleteDbItems: (ids: readonly string[]) => void
  readonly moveDbItems: (ids: readonly string[], targetFolderId: string | null) => void
  readonly createSymlinkCollection: (name: string, path: string, parentId?: string) => LibraryCollection
  readonly updateSymlinkPath: (collectionId: string, resolvedPath: string) => void
  readonly getAllDocuments: () => readonly LibraryDocument[]
  readonly updateDocumentTags: (id: string, tags: readonly string[]) => void
  readonly exportLibrary: (directory: string, format: string) => { readonly exported: number }
  readonly importLibrary: (directory: string) => { readonly created: number; readonly errors: readonly string[] }
  // Async disk / service operations
  readonly createDiskDocument: (args: {
    readonly name: string
    readonly content: string
    readonly tags: readonly string[]
    readonly parentId: string
  }) => Promise<void>
  readonly updateDiskDocument: (args: {
    readonly id: string
    readonly name?: string
    readonly content?: string
    readonly tags?: readonly string[]
  }) => Promise<void>
  readonly findDocument: (id: string) => Promise<LibraryDocument | undefined>
  readonly createDiskFolder: (args: { readonly name: string; readonly parentId: string }) => Promise<void>
  readonly getFolderContents: (folderId: string | null) => Promise<FolderContents>
  readonly brokenSymlinks: (ids: readonly string[]) => Promise<readonly string[]>
  readonly renameDiskItem: (id: string, name: string) => Promise<void>
  readonly removeSymlinkItems: (ids: readonly string[]) => Promise<void>
  readonly moveSymlinkItems: (ids: readonly string[], targetFolderId: string | null) => Promise<void>
  readonly isDirectory: (resolvedPath: string) => Promise<boolean>
}

type DiskRefusalKind = 'not-found' | 'no-access'
type DiskRefuse = (kind: DiskRefusalKind, message: string) => Refusal

const DISK_FAILURE_KINDS: Readonly<Record<string, DiskRefusalKind>> = {
  ENOENT: 'not-found',
  ENOTDIR: 'not-found',
  EACCES: 'no-access',
  EPERM: 'no-access',
}

/** Maps a normalised work failure with a filesystem `code` to the ask's declared disk refusal, or re-throws. */
const diskFailure = (failure: WorkFailure, refuse: DiskRefuse): Refusal => {
  const code = (failure.error as { readonly code?: unknown } | undefined)?.code
  const kind = typeof code === 'string' ? DISK_FAILURE_KINDS[code] : undefined
  if (kind !== undefined) return refuse(kind, failure.message)
  throw new Error(failure.message)
}

type LibraryPeer = {
  events: { readonly type: 'FOLDER_CHANGED'; readonly folderId: string | null }
  asks: {}
}
type Net = { here: {}; peers: { library: LibraryPeer }; views: {} }

type Events = {
  readonly type: 'FEATURE_SETTINGS_UPDATED'
  readonly renames: Readonly<Record<string, string>>
  readonly removed: readonly string[]
}

type Asks = {
  CREATE_DOCUMENT: {
    args: {
      readonly name: string
      readonly content: string
      readonly tags: readonly string[]
      readonly collectionId?: string
    }
    answer: undefined
    refuses: DiskRefusalKind
  }
  UPDATE_DOCUMENT: {
    args: {
      readonly id: string
      readonly name?: string
      readonly content?: string
      readonly tags?: readonly string[]
    }
    answer: undefined
    refuses: DiskRefusalKind
  }
  DELETE_DOCUMENT: { args: { readonly id: string }; answer: undefined }
  GET_DOCUMENT: {
    args: { readonly id: string }
    answer: { readonly document: LibraryDocument }
    refuses: DiskRefusalKind
  }
  CREATE_COLLECTION: {
    args: { readonly name: string; readonly description?: string; readonly parentId?: string }
    answer: { readonly collection?: LibraryCollection }
    refuses: DiskRefusalKind
  }
  UPDATE_COLLECTION: {
    args: { readonly id: string; readonly name?: string; readonly description?: string }
    answer: undefined
  }
  DELETE_COLLECTION: { args: { readonly id: string }; answer: undefined }
  MOVE_DOCUMENT: { args: { readonly documentId: string; readonly collectionId: string | null }; answer: undefined }
  GET_FOLDER_CONTENTS: {
    args: { readonly folderId: string | null }
    answer: FolderContents
    refuses: DiskRefusalKind
  }
  CHECK_SYMLINKS: {
    args: { readonly ids: readonly string[] }
    answer: { readonly ids: readonly string[]; readonly broken: readonly string[] }
  }
  RENAME_ITEM: {
    args: { readonly id: string; readonly name: string; readonly itemType: 'document' | 'collection' }
    answer: undefined
    refuses: DiskRefusalKind
  }
  DELETE_ITEMS: { args: { readonly ids: readonly string[] }; answer: undefined; refuses: DiskRefusalKind }
  MOVE_ITEMS: {
    args: { readonly ids: readonly string[]; readonly targetFolderId: string | null }
    answer: undefined
    refuses: DiskRefusalKind
  }
  CREATE_SYMLINK_COLLECTION: {
    args: { readonly name: string; readonly symlinkPath: string; readonly parentId?: string }
    answer: { readonly collection: LibraryCollection }
  }
  UPDATE_SYMLINK_PATH: {
    args: { readonly collectionId: string; readonly newPath: string }
    answer: undefined
    refuses: 'not-found'
  }
  EXPORT_LIBRARY: {
    args: { readonly directory: string; readonly format: string }
    answer: { readonly exported: number }
  }
  IMPORT_LIBRARY: {
    args: { readonly directory: string }
    answer: { readonly count: number; readonly errors?: readonly string[] }
    refuses: 'invalid'
  }
}

export const librarySystem = (outside: LibraryOutside) =>
  defineNet<Net>({ peers: { library: true } }).state<{}, Events, Asks>()({
    on: {
      FEATURE_SETTINGS_UPDATED: ({ renames, removed }) => {
        const drop = new Set(removed)
        for (const doc of outside.getAllDocuments()) {
          const next = doc.tags.filter((t) => !drop.has(t)).map((t) => renames[t] ?? t)
          if (next.length !== doc.tags.length || next.some((t, i) => t !== doc.tags[i])) {
            outside.updateDocumentTags(doc.id, next)
          }
        }
      },
    },
    answers: (answer) => ({
      CREATE_DOCUMENT: answer({
        prepare: (args, { refuse }) => {
          if (args.collectionId && outside.isDiskFolder(args.collectionId)) {
            if (!outside.resolveSymlinkPath(args.collectionId)) {
              return refuse('not-found', `Folder not found: ${args.collectionId}`)
            }
            return {
              folderId: args.collectionId,
              name: args.name,
              content: args.content,
              tags: args.tags,
            }
          }
          outside.createDbDocument({
            name: args.name,
            content: args.content,
            tags: args.tags,
            ...(args.collectionId !== undefined ? { parentId: args.collectionId } : {}),
          })
          return answered(undefined)
        },
        work: async (input) => {
          await outside.createDiskDocument({
            name: input.name,
            content: input.content,
            tags: input.tags,
            parentId: input.folderId,
          })
        },
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          tell('library', { type: 'FOLDER_CHANGED', folderId: input.folderId })
          return undefined
        },
      }),

      UPDATE_DOCUMENT: answer({
        prepare: (args, { refuse }) => {
          if (outside.isSymlinkId(args.id)) {
            return {
              parent: outside.diskParentOf(args.id),
              id: args.id,
              ...(args.name !== undefined ? { name: args.name } : {}),
              ...(args.content !== undefined ? { content: args.content } : {}),
              ...(args.tags !== undefined ? { tags: args.tags } : {}),
            }
          }
          if (!outside.findDbDocument(args.id)) {
            return refuse('not-found', `Document not found: ${args.id}`)
          }
          outside.updateDbDocument(args)
          return answered(undefined)
        },
        work: async (input) => {
          await outside.updateDiskDocument(input)
        },
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          tell('library', { type: 'FOLDER_CHANGED', folderId: input.parent })
          return undefined
        },
      }),

      DELETE_DOCUMENT: (args) => {
        outside.deleteDbDocument(args.id)
        return undefined
      },

      GET_DOCUMENT: answer({
        work: async (args) => (await outside.findDocument(args.id)) ?? null,
        done: (outcome, { refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          if (!outcome.value) return refuse('not-found', 'Document not found')
          return { document: outcome.value }
        },
      }),

      CREATE_COLLECTION: answer({
        prepare: (args, { refuse }) => {
          if (args.parentId && outside.isDiskFolder(args.parentId)) {
            if (!outside.resolveSymlinkPath(args.parentId)) {
              return refuse('not-found', `Folder not found: ${args.parentId}`)
            }
            return { name: args.name, parentId: args.parentId }
          }
          return answered({ collection: outside.createDbCollection(args.name, args.description, args.parentId) })
        },
        work: async (input) => {
          await outside.createDiskFolder(input)
        },
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          tell('library', { type: 'FOLDER_CHANGED', folderId: input.parentId })
          return {}
        },
      }),

      UPDATE_COLLECTION: (args) => {
        outside.updateDbCollection(args.id, args.name, args.description)
        return undefined
      },

      DELETE_COLLECTION: (args) => {
        outside.deleteDbCollection(args.id)
        return undefined
      },

      MOVE_DOCUMENT: (args) => {
        outside.moveDbDocument(args.documentId, args.collectionId)
        return undefined
      },

      GET_FOLDER_CONTENTS: answer({
        work: async (args) => outside.getFolderContents(args.folderId),
        done: (outcome, { refuse }) => (outcome.ok ? outcome.value : diskFailure(outcome.failure, refuse)),
      }),

      CHECK_SYMLINKS: answer({
        work: async (args) => ({ ids: args.ids, broken: await outside.brokenSymlinks(args.ids) }),
      }),

      RENAME_ITEM: answer({
        prepare: (args) => {
          if (outside.isSymlinkId(args.id)) {
            return { id: args.id, name: args.name, parent: outside.diskParentOf(args.id) }
          }
          outside.renameDbItem(args.id, args.name, args.itemType)
          return answered(undefined)
        },
        work: async (input) => {
          await outside.renameDiskItem(input.id, input.name)
        },
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          tell('library', { type: 'FOLDER_CHANGED', folderId: input.parent })
          return undefined
        },
      }),

      DELETE_ITEMS: answer({
        prepare: (args) => {
          const symlinkIds = args.ids.filter(outside.isSymlinkId)
          const regularIds = args.ids.filter((id) => !outside.isSymlinkId(id))
          if (symlinkIds.length === 0) {
            if (regularIds.length > 0) outside.deleteDbItems(regularIds)
            return answered(undefined)
          }
          return { symlinkIds, regularIds }
        },
        work: async (input) => {
          await outside.removeSymlinkItems(input.symlinkIds)
        },
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          if (input.regularIds.length > 0) outside.deleteDbItems(input.regularIds)
          tell('library', { type: 'FOLDER_CHANGED', folderId: null })
          return undefined
        },
      }),

      MOVE_ITEMS: answer({
        prepare: (args, { tell }) => {
          const symlinkIds = args.ids.filter(outside.isSymlinkId)
          const regularIds = args.ids.filter((id) => !outside.isSymlinkId(id))
          const notifyDisk = symlinkIds.length > 0 || outside.isDiskFolder(args.targetFolderId)
          if (symlinkIds.length === 0) {
            if (regularIds.length > 0) outside.moveDbItems(regularIds, args.targetFolderId)
            if (notifyDisk) tell('library', { type: 'FOLDER_CHANGED', folderId: null })
            return answered(undefined)
          }
          return { symlinkIds, regularIds, targetFolderId: args.targetFolderId, notifyDisk }
        },
        work: async (input) => {
          await outside.moveSymlinkItems(input.symlinkIds, input.targetFolderId)
        },
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok) return diskFailure(outcome.failure, refuse)
          if (input.regularIds.length > 0) outside.moveDbItems(input.regularIds, input.targetFolderId)
          if (input.notifyDisk) tell('library', { type: 'FOLDER_CHANGED', folderId: null })
          return undefined
        },
      }),

      CREATE_SYMLINK_COLLECTION: (args) => ({
        collection: outside.createSymlinkCollection(
          args.name,
          outside.resolveHomePath(args.symlinkPath),
          args.parentId,
        ),
      }),

      UPDATE_SYMLINK_PATH: answer({
        prepare: (args) => ({ collectionId: args.collectionId, resolvedPath: outside.resolveHomePath(args.newPath) }),
        work: async (input) => outside.isDirectory(input.resolvedPath),
        done: (outcome, { input, tell, refuse }) => {
          if (!outcome.ok || !outcome.value) return refuse('not-found', `Path does not exist: ${input.resolvedPath}`)
          outside.updateSymlinkPath(input.collectionId, input.resolvedPath)
          tell('library', { type: 'FOLDER_CHANGED', folderId: input.collectionId })
          return undefined
        },
      }),

      EXPORT_LIBRARY: ({ directory, format }) => outside.exportLibrary(directory, format),

      IMPORT_LIBRARY: ({ directory }, { refuse }) => {
        const result = outside.importLibrary(directory)
        if (result.created === 0 && result.errors.length > 0) return refuse('invalid', result.errors.join('\n'))
        return { count: result.created, ...(result.errors.length > 0 ? { errors: result.errors } : {}) }
      },
    }),
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const dbDocs = new Map<string, LibraryDocument>([
    ['doc-1', { id: 'doc-1', name: 'Intro', content: 'hi', tags: ['old'], parentId: null }],
  ])
  const diskFiles = new Map<string, string>([['sym:col-1/note.md', 'disk']])
  const deletedDb: string[] = []
  const movedDb: Array<readonly [readonly string[], string | null]> = []
  const symlinkPaths = new Map<string, string>([['col-1', '/tmp/a']])
  const enoent = (msg: string): Error => Object.assign(new Error(msg), { code: 'ENOENT' })
  const eacces = (msg: string): Error => Object.assign(new Error(msg), { code: 'EACCES' })

  const outside: LibraryOutside = {
    isDiskFolder: (id) => Boolean(id && id.startsWith('sym:')),
    isSymlinkId: (id) => id.startsWith('sym:'),
    resolveSymlinkPath: (id) => (id === 'sym:missing' ? undefined : `/disk/${id}`),
    diskParentOf: (id) => id.split('/')[0] ?? null,
    resolveHomePath: (p) => p.replace(/^~\//, '/home/user/'),
    createDbDocument: (a) =>
      void dbDocs.set(`db:${a.name}`, { id: `db:${a.name}`, parentId: a.parentId ?? null, ...a }),
    updateDbDocument: (a) => {
      const cur = dbDocs.get(a.id)
      if (cur) dbDocs.set(a.id, { ...cur, name: a.name ?? cur.name, content: a.content ?? cur.content })
    },
    findDbDocument: (id) => dbDocs.get(id),
    deleteDbDocument: (id) => void dbDocs.delete(id),
    createDbCollection: (name, description, parentId) => ({
      id: `col:${name}`,
      name,
      ...(description !== undefined ? { description } : {}),
      ...(parentId !== undefined ? { parentId } : {}),
    }),
    updateDbCollection: () => {},
    deleteDbCollection: () => {},
    moveDbDocument: () => {},
    renameDbItem: () => {},
    deleteDbItems: (ids) => void deletedDb.push(...ids),
    moveDbItems: (ids, target) => void movedDb.push([ids, target]),
    createSymlinkCollection: (name, symlinkPath) => ({ id: `sym:${name}`, name, symlinkPath }),
    updateSymlinkPath: (id, p) => void symlinkPaths.set(id, p),
    getAllDocuments: () => [...dbDocs.values()],
    updateDocumentTags: (id, tags) => {
      const cur = dbDocs.get(id)
      if (cur) dbDocs.set(id, { ...cur, tags })
    },
    exportLibrary: () => ({ exported: dbDocs.size }),
    importLibrary: (dir) => (dir === '/bad' ? { created: 0, errors: ['bad archive'] } : { created: 2, errors: [] }),
    createDiskDocument: async ({ parentId, name, content }) => {
      if (name === 'locked') throw eacces('permission denied')
      diskFiles.set(`${parentId}/${name}`, content)
    },
    updateDiskDocument: async ({ id, content }) => {
      if (!diskFiles.has(id)) throw enoent(`missing ${id}`)
      diskFiles.set(id, content ?? '')
    },
    findDocument: async (id) => {
      if (id === 'sym:gone') throw enoent('no such file')
      return dbDocs.get(id)
    },
    createDiskFolder: async () => {},
    getFolderContents: async (folderId) => {
      if (folderId === 'sym:gone') throw enoent('missing dir')
      return { folderId, items: [...diskFiles.keys()] }
    },
    brokenSymlinks: async (ids) => ids.filter((id) => id === 'sym:broken'),
    renameDiskItem: async () => {},
    removeSymlinkItems: async (ids) => {
      for (const id of ids) diskFiles.delete(id)
    },
    moveSymlinkItems: async () => {},
    isDirectory: async (resolved) => resolved === '/home/user/valid',
  }

  const h = host(kernel)
  h.start('library', librarySystem(outside))
  const broadcasts = (): Array<string | null> =>
    h.outputs.flatMap((o) =>
      o.kind === 'send' && o.peer === 'library' && o.event.type === 'FOLDER_CHANGED'
        ? [(o.event as unknown as { folderId: string | null }).folderId]
        : [],
    )

  // 1. Sync DB path vs async disk path in CREATE_DOCUMENT, plus EACCES -> no-access refusal
  equal(
    await h.ask('library', 'CREATE_DOCUMENT', { name: 'Local', content: 'x', tags: [] }),
    { ok: true, value: undefined },
    'CREATE_DOCUMENT on DB succeeds',
  )
  equal(dbDocs.has('db:Local'), true, 'DB document created synchronously in prepare')
  equal(broadcasts(), [], 'DB path sends no disk notification')

  equal(
    await h.ask('library', 'CREATE_DOCUMENT', { name: 'a.md', content: 'y', tags: [], collectionId: 'sym:col-1' }),
    { ok: true, value: undefined },
    'CREATE_DOCUMENT on disk succeeds',
  )
  equal(diskFiles.get('sym:col-1/a.md'), 'y', 'disk document written in work')
  equal(broadcasts(), ['sym:col-1'], 'done notifies FOLDER_CHANGED using scope.input.folderId')

  const denied = await h.ask('library', 'CREATE_DOCUMENT', {
    name: 'locked',
    content: 'z',
    tags: [],
    collectionId: 'sym:col-1',
  })
  equal(
    [denied.ok, !denied.ok && denied.failure.kind],
    [false, 'no-access'],
    'EACCES in work is mapped to no-access refusal in done via failure.error.code',
  )

  // 2. CHECK_SYMLINKS uses optional done (Row 5)
  equal(
    await h.ask('library', 'CHECK_SYMLINKS', { ids: ['sym:ok', 'sym:broken'] }),
    { ok: true, value: { ids: ['sym:ok', 'sym:broken'], broken: ['sym:broken'] } },
    'CHECK_SYMLINKS answers directly from work without done',
  )

  // 3. DELETE_ITEMS: disk work followed by DB delete + broadcast inside done step (no commitInStep)
  equal(
    await h.ask('library', 'DELETE_ITEMS', { ids: ['sym:col-1/note.md', 'doc-1'] }),
    { ok: true, value: undefined },
    'DELETE_ITEMS succeeds',
  )
  equal(
    [diskFiles.has('sym:col-1/note.md'), deletedDb, broadcasts().at(-1)],
    [false, ['doc-1'], null],
    'DELETE_ITEMS removes disk files in work then deletes DB rows and notifies in done',
  )

  // 4. UPDATE_SYMLINK_PATH: stat in work, DB update + broadcast in done, missing -> not-found
  const badPath = await h.ask('library', 'UPDATE_SYMLINK_PATH', { collectionId: 'col-1', newPath: '~/missing' })
  equal([badPath.ok, !badPath.ok && badPath.failure.kind], [false, 'not-found'], 'missing path refused not-found')
  equal(
    await h.ask('library', 'UPDATE_SYMLINK_PATH', { collectionId: 'col-1', newPath: '~/valid' }),
    { ok: true, value: undefined },
    'UPDATE_SYMLINK_PATH succeeds on valid directory',
  )
  equal(symlinkPaths.get('col-1'), '/home/user/valid', 'valid path persisted in done')
  equal(broadcasts().at(-1), 'col-1', 'valid path notifies collectionId')

  // 5. GET_DOCUMENT maps ENOENT -> not-found
  const missingDoc = await h.ask('library', 'GET_DOCUMENT', { id: 'sym:gone' })
  equal([missingDoc.ok, !missingDoc.ok && missingDoc.failure.kind], [false, 'not-found'], 'ENOENT mapped to not-found')

  // 6. MOVE_ITEMS mixed symlink + regular
  equal(
    await h.ask('library', 'MOVE_ITEMS', { ids: ['sym:col-1/a.md', 'doc-1'], targetFolderId: 'col-2' }),
    { ok: true, value: undefined },
    'MOVE_ITEMS succeeds',
  )
  equal(movedDb, [[['doc-1'], 'col-2']], 'MOVE_ITEMS moves regular DB rows in done after symlink work')

  // 7. FEATURE_SETTINGS_UPDATED renames tags
  h.send('library', { type: 'FEATURE_SETTINGS_UPDATED', renames: { old: 'renamed' }, removed: [] })
  equal(dbDocs.get('doc-1')?.tags, ['renamed'], 'tags renamed across documents')
  equal(h.defects(), [], 'zero defects across the entire library run')
}
