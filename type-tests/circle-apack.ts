// Every follow and load apack declares with a `from` or an `each`, written through the door as apack writes it: each
// compiles with the circle rule, and `checks/door/circle.test.mjs` runs those whose delivery sets a field they are
// asked from on the reference and on `core/`, which keep it. Each is named by the line its declaration is written at
// in apack's `packages/default-setup/src/features`. The fields, rows and answers are cut to what the rule reads: what
// `args` gives, which fields a change gives and whether it may leave one out, and where a move goes; what a handler
// tells, reports or calls besides is left out, as is a field no change here gives.
import { defineNet } from '../door/index.ts'

type Rows = readonly string[]
type Net = {
  here: {
    code: {
      events: never
      asks: {
        'commit.READ_TRAILERS': { args: { message: string }; answer: { message: string; trailers: Rows } }
        'commit.PREVIEW_DISCARD': { args: { paths: Rows }; answer: Rows }
        'commit.LOG_LIST': {
          args: { path?: string; cursor?: string }
          answer: { commits: Rows; continued: boolean; cursor?: string }
        }
        'commit.GET_COMMIT_MESSAGE': { args: { hash: string }; answer: { hash: string; message: string } }
        'commit.PREVIEW_MERGE': { args: { target: string }; answer: Rows }
        'commit.GET_BLAME': { args: { path: string }; answer: Rows }
        'pr.LIST_PRS': {
          args: { state: string; query?: string; after?: string }
          answer: { prs: Rows; next: string | null }
        }
        'pr.GET_REVIEW_THREADS': { args: { number: number }; answer: { threads: Rows } }
      }
    }
    brain: {
      events: never
      asks: {
        GET_RUN_NODE_DETAILS: { args: { runNodeId: string }; answer: { details: string | null } }
        REQUEST_SURFACE_DATA: { args: { flowRunNodeId?: string }; answer: Rows }
        OPEN_RUN_NODE: { args: { runNodeId: string }; answer: { data: string } }
        GO_BACK_RUN_NODE: { args: { currentFlowRunNodeId?: string }; answer: { data: string } }
      }
    }
  }
  views: {
    actions: {
      list: { args: { limit: number; categories: Rows }; rows: { actions: Rows; totalCount: number } }
      byId: { args: { id: string }; rows: { label: string } | null }
    }
    prompts: {
      list: { args: { limit: number; categories: Rows }; rows: { prompts: Rows; totalCount: number } }
      byId: { args: { id: string }; rows: { label: string } | null }
    }
    database: { schema: { args: {}; rows: Rows } }
    flows: { graph: { args: { flowId: string }; rows: { nodes: Rows } | null } }
    library: {
      folder: { args: { folderId: string }; rows: { onDisk: boolean; contents: Rows } }
      document: { args: { id: string }; rows: { onDisk: boolean; document: string | null } }
    }
    notes: { note: { args: { id: string }; rows: { text: string } | null } }
    threads: {
      message: { args: { id: string }; rows: string | null }
      chat: { args: { threadId: string; limit: number }; rows: Rows | null }
      list: { args: {}; rows: Rows }
      archived: { args: { sortOrder: string }; rows: Rows }
      recent: { args: { limit: number; sortOrder: string }; rows: Rows }
      messageSearch: { args: { query: string }; rows: Rows }
      detail: { args: { id: string }; rows: Rows | null }
      tab: { args: { threadId: string }; rows: { topic: string } | null }
    }
  }
}
const inNet = defineNet<Net>().state

/** What the door's runner hands a case: the rows, or how its read ended, of one delivery. */
export interface ApackCase {
  readonly place: string
  readonly delivers: 'rows' | 'done'
  readonly state: object
  readonly handed: unknown
  /** The field the delivery sets, and what it holds after. */
  readonly sets: readonly [field: string, value: unknown]
}

// ---- actions and prompts: a list follow, and one by id that leaves for the list when what it shows is gone ----

type Listing = {
  data: {
    listLimit: number
    selectedCategories: Rows
    listItems: Rows
    listTotalCount: number
    listLoading: boolean
    selectedId: string | null
    selectedLabel: string
    formFor: string | null
    writeError: string | null
  }
  initial: 'list'
  states: { list: {}; detail: {} }
}
const listing = {
  listLimit: 20,
  selectedCategories: [] as Rows,
  listItems: [] as Rows,
  listTotalCount: 0,
  listLoading: false,
  selectedId: null as string | null,
  selectedLabel: '',
  formFor: null as string | null,
  writeError: null as string | null,
}
const CLEAR_SELECTED = { selectedId: null, selectedLabel: '', formFor: null }

export const actions = inNet<Listing>()({
  data: listing,
  initial: 'list',
  states: {
    list: {
      follows: (follow) => ({
        // actions/fe/state.ts:278
        list: follow({
          feature: 'actions',
          view: 'list',
          from: ['listLimit', 'selectedCategories'],
          args: ({ listLimit, selectedCategories }) => ({ limit: listLimit, categories: [...selectedCategories] }),
          updated: (update) => {
            if (update.actions.length === 0) return { data: { listLoading: false } }
            return { data: { listItems: update.actions, listTotalCount: update.totalCount, listLoading: false } }
          },
        }),
      }),
    },
    detail: {
      follows: (follow) => ({
        // actions/fe/state.ts:314
        byId: follow({
          feature: 'actions',
          view: 'byId',
          from: ['selectedId'],
          args: ({ selectedId }) => (selectedId ? { id: selectedId } : null),
          updated: (action, { data }) => {
            if (action === null) return { at: 'list', data: CLEAR_SELECTED }
            if (data.formFor === data.selectedId) return { data: { selectedLabel: action.label } }
            return { data: { selectedLabel: action.label, formFor: data.selectedId } }
          },
        }),
      }),
    },
  },
})

export const prompts = inNet<Listing>()({
  data: listing,
  initial: 'list',
  states: {
    list: {
      follows: (follow) => ({
        // prompts/fe/state.ts:279
        list: follow({
          feature: 'prompts',
          view: 'list',
          from: ['listLimit', 'selectedCategories'],
          args: ({ listLimit, selectedCategories }) => ({ limit: listLimit, categories: [...selectedCategories] }),
          updated: (update) => {
            if (update.prompts.length === 0) return { data: { listLoading: false } }
            return { data: { listItems: update.prompts, listTotalCount: update.totalCount, listLoading: false } }
          },
        }),
      }),
    },
    detail: {
      follows: (follow) => ({
        // prompts/fe/state.ts:315
        byId: follow({
          feature: 'prompts',
          view: 'byId',
          from: ['selectedId'],
          args: ({ selectedId }) => (selectedId ? { id: selectedId } : null),
          updated: (prompt, { data }) => {
            if (prompt === null) return { at: 'list', data: CLEAR_SELECTED }
            if (data.formFor === data.selectedId) return { data: { selectedLabel: prompt.label } }
            return { data: { selectedLabel: prompt.label, formFor: data.selectedId } }
          },
        }),
      }),
    },
  },
})

// ---- brain: an ask that may ask for nothing, and three that leave for what they show ----

type Brain = {
  data: {
    detailsRequest: { runNodeId: string } | null
    selectedStepNode: string | undefined
    readFlowRunNodeId: string | null
    openRunNodeId: string
    backFromFlowRunNodeId: string | null
    tree: Rows
    context: string
  }
  initial: 'ready'
  states: { ready: { initial: 'reading'; states: { reading: {}; shown: {} } } }
}
const answeredTree = (tree: Rows) => ({ tree })
const runContext = (context: string) => ({ context })

export const brain = inNet<Brain>()({
  data: {
    detailsRequest: null,
    selectedStepNode: undefined,
    readFlowRunNodeId: null,
    openRunNodeId: '',
    backFromFlowRunNodeId: null,
    tree: [],
    context: '',
  },
  // brain/fe/state.ts:301
  loads: (load) => ({
    details: load('brain', 'GET_RUN_NODE_DETAILS', {
      from: ['detailsRequest'],
      args: ({ detailsRequest }) => (detailsRequest ? { runNodeId: detailsRequest.runNodeId } : null),
      done: (outcome) => (outcome.ok ? { data: { selectedStepNode: outcome.value.details || undefined } } : undefined),
    }),
  }),
  initial: 'ready',
  states: {
    ready: {
      initial: 'reading',
      states: {
        reading: {
          loads: (load) => ({
            // brain/fe/state.ts:453
            surface: load('brain', 'REQUEST_SURFACE_DATA', {
              from: ['readFlowRunNodeId'],
              args: ({ readFlowRunNodeId }) => (readFlowRunNodeId ? { flowRunNodeId: readFlowRunNodeId } : {}),
              done: (outcome) => ({ at: 'ready.shown', ...(outcome.ok ? { data: answeredTree(outcome.value) } : {}) }),
            }),
            // brain/fe/state.ts:467
            open: load('brain', 'OPEN_RUN_NODE', {
              from: ['openRunNodeId'],
              args: ({ openRunNodeId }) => ({ runNodeId: openRunNodeId }),
              done: (outcome) => ({
                at: 'ready.shown',
                ...(outcome.ok ? { data: runContext(outcome.value.data) } : {}),
              }),
            }),
            // brain/fe/state.ts:488
            back: load('brain', 'GO_BACK_RUN_NODE', {
              from: ['backFromFlowRunNodeId'],
              args: ({ backFromFlowRunNodeId }) =>
                backFromFlowRunNodeId ? { currentFlowRunNodeId: backFromFlowRunNodeId } : {},
              done: (outcome) => ({
                at: 'ready.shown',
                ...(outcome.ok ? { data: runContext(outcome.value.data) } : {}),
              }),
            }),
          }),
        },
        shown: {},
      },
    },
  },
})

// ---- commit: asks each of which may ask for nothing, one of them cleared where it fails ----

type Commit = {
  data: {
    trailersParagraph: boolean
    trailersRequestMessage: string
    trailersMessage: string
    trailers: Rows
    discardPreviewPaths: Rows | null
    discardPreview: Rows
    logPath: string | null
    logLoadCursor: string | null
    commitLog: Rows
    logCursor: string | null
    rewordHash: string | null
    rewording: { hash: string; message: string } | null
    mergePreviewTarget: string | null
    mergePreview: Rows
    blamePath: string | null
    blame: Rows | null
    blameError: string | null
  }
}
const commitData: Commit['data'] = {
  trailersParagraph: false,
  trailersRequestMessage: '',
  trailersMessage: '',
  trailers: [],
  discardPreviewPaths: null,
  discardPreview: [],
  logPath: null,
  logLoadCursor: null,
  commitLog: [],
  logCursor: null,
  rewordHash: 'abc',
  rewording: null,
  mergePreviewTarget: null,
  mergePreview: [],
  blamePath: null,
  blame: null,
  blameError: null,
}
const failureShown = (failure: { message: string }) => ({ blameError: failure.message })

/** commit/state.ts:538: a reword whose message could not be read clears the hash, so it asks for nothing. */
const reword = inNet<Commit>()({
  data: commitData,
  loads: (load) => ({
    message: load('code', 'commit.GET_COMMIT_MESSAGE', {
      from: ['rewordHash'],
      args: ({ rewordHash }) => (rewordHash ? { hash: rewordHash } : null),
      done: (outcome) => {
        if (!outcome.ok) return { data: { rewording: null, rewordHash: null } }
        return { data: { rewording: { hash: outcome.value.hash, message: outcome.value.message } } }
      },
    }),
  }),
})

export const commit = inNet<Commit>()({
  data: commitData,
  loads: (load) => ({
    // commit/state.ts:200
    trailers: load('code', 'commit.READ_TRAILERS', {
      from: ['trailersParagraph', 'trailersRequestMessage'],
      args: ({ trailersParagraph, trailersRequestMessage }) =>
        trailersParagraph ? { message: trailersRequestMessage } : null,
      done: (outcome, { data }) => {
        if (!outcome.ok) return
        if (outcome.value.message !== data.trailersMessage) return
        return { data: { trailers: outcome.value.trailers } }
      },
    }),
    // commit/state.ts:363
    discard: load('code', 'commit.PREVIEW_DISCARD', {
      from: ['discardPreviewPaths'],
      args: ({ discardPreviewPaths }) =>
        discardPreviewPaths && discardPreviewPaths.length > 0 ? { paths: discardPreviewPaths } : null,
      done: (outcome) => {
        if (!outcome.ok) return
        return { data: { discardPreview: outcome.value } }
      },
    }),
    // commit/state.ts:519
    log: load('code', 'commit.LOG_LIST', {
      from: ['logPath', 'logLoadCursor'],
      args: ({ logPath, logLoadCursor }) => ({
        ...(logPath ? { path: logPath } : {}),
        ...(logLoadCursor ? { cursor: logLoadCursor } : {}),
      }),
      done: (outcome, { data }) => {
        if (!outcome.ok) return
        return {
          data: {
            commitLog: outcome.value.continued ? [...data.commitLog, ...outcome.value.commits] : outcome.value.commits,
            logCursor: outcome.value.cursor ?? null,
          },
        }
      },
    }),
    // commit/state.ts:714
    merge: load('code', 'commit.PREVIEW_MERGE', {
      from: ['mergePreviewTarget'],
      args: ({ mergePreviewTarget }) => (mergePreviewTarget ? { target: mergePreviewTarget } : null),
      done: (outcome) => {
        if (!outcome.ok) return
        return { data: { mergePreview: outcome.value } }
      },
    }),
    // commit/state.ts:1497
    blame: load('code', 'commit.GET_BLAME', {
      from: ['blamePath'],
      args: ({ blamePath }) => (blamePath ? { path: blamePath } : null),
      done: (outcome) => {
        if (!outcome.ok) return { data: { blame: null, ...failureShown(outcome.failure) } }
        return { data: { blame: outcome.value } }
      },
    }),
  }),
})

// ---- pull requests: lists that leave for `ready`, and threads changed through a `Partial` helper ----

type PullRequests = {
  data: {
    state: string
    query: string
    next: string | null
    prs: Rows
    read: boolean
    threadsFor: number | null
    threads: Rows
    prError: string | null
  }
  initial: 'loading'
  states: { loading: {}; loadingMore: {}; ready: { initial: 'selected'; states: { selected: {} } } }
}
const routeFailure = (failure: { message: string }): Partial<PullRequests['data']> => ({ prError: failure.message })
const withWrites = (
  data: PullRequests['data'],
  change: Partial<PullRequests['data']>,
): Partial<PullRequests['data']> => ({
  ...change,
  read: data.read,
})

export const pullRequests = inNet<PullRequests>()({
  data: { state: 'open', query: '', next: null, prs: [], read: false, threadsFor: null, threads: [], prError: null },
  initial: 'loading',
  states: {
    loading: {
      loads: (load) => ({
        // pull-request/state.ts:286
        page: load('code', 'pr.LIST_PRS', {
          from: ['state', 'query'],
          args: (d) => ({ state: d.state, ...(d.query.trim() ? { query: d.query.trim() } : {}) }),
          done: (outcome) => {
            if (!outcome.ok) return { at: 'ready' }
            return { at: 'ready', data: { prs: outcome.value.prs, next: outcome.value.next, read: true } }
          },
        }),
      }),
    },
    loadingMore: {
      loads: (load) => ({
        // pull-request/state.ts:312
        more: load('code', 'pr.LIST_PRS', {
          from: ['state', 'query', 'next'],
          args: (d) =>
            d.next !== null
              ? { state: d.state, ...(d.query.trim() ? { query: d.query.trim() } : {}), after: d.next }
              : null,
          done: (outcome, { data }) => {
            if (!outcome.ok) return { at: 'ready' }
            return {
              at: 'ready',
              data: { prs: [...data.prs, ...outcome.value.prs], next: outcome.value.next, read: true },
            }
          },
        }),
      }),
    },
    ready: {
      initial: 'selected',
      states: {
        selected: {
          loads: (load) => ({
            // pull-request/state.ts:1075
            threads: load('code', 'pr.GET_REVIEW_THREADS', {
              from: ['threadsFor'],
              args: ({ threadsFor }) => (threadsFor !== null ? { number: threadsFor } : null),
              done: (outcome, { data }) =>
                outcome.ok
                  ? { data: withWrites(data, { threads: outcome.value.threads }) }
                  : { data: routeFailure(outcome.failure) },
            }),
          }),
        },
      },
    },
  },
})

// ---- database: a follow asked from a sequence it does not set ----

export const database = inNet<{ data: { schemaFollowSeq: number; schema: Rows; error: string | null } }>()({
  data: { schemaFollowSeq: 0, schema: [], error: null },
  follows: (follow) => ({
    // database/fe/state.ts:148
    schema: follow({
      feature: 'database',
      view: 'schema',
      from: ['schemaFollowSeq'],
      args: ({ schemaFollowSeq }) => (schemaFollowSeq > 0 ? {} : null),
      updated: (rows) => (rows.length > 0 ? { data: { schema: rows } } : { data: { error: 'none' } }),
    }),
  }),
})

// ---- flows: two follows of the root, each of which clears the field it is asked from when its flow is gone ----

type Flows = {
  data: {
    selectedFlowId: string | undefined
    pendingFlow: { flowId: string } | undefined
    pendingFlowFromList: boolean
    canvasError: string | undefined
    graph: Rows
    serverGraph: { nodes: Rows } | undefined
    heldServerGraph: boolean
    pendingGraphWrites: Readonly<Record<string, true>>
  }
  initial: 'canvas'
  states: { list: {}; canvas: {} }
}
const flowsData: Flows['data'] = {
  selectedFlowId: 'f',
  pendingFlow: undefined,
  pendingFlowFromList: false,
  canvasError: undefined,
  graph: [],
  serverGraph: undefined,
  heldServerGraph: false,
  pendingGraphWrites: {},
}
const CLEAR_GRAPH_WRITES = { pendingGraphWrites: {} as Record<string, true>, heldServerGraph: false } as const

/** flows/fe/state.ts:250: what a graph from the server changes, the flow cleared where it is gone. */
function applyServerGraph(data: Flows['data'], graphData: { nodes: Rows } | null) {
  if (graphData === null) {
    if (data.pendingFlow) {
      return { data: { selectedFlowId: undefined, graph: [], serverGraph: undefined, ...CLEAR_GRAPH_WRITES } }
    }
    return {
      at: 'list' as const,
      data: {
        pendingFlowFromList: false,
        selectedFlowId: undefined,
        graph: [],
        serverGraph: undefined,
        ...CLEAR_GRAPH_WRITES,
      },
    }
  }
  return { data: { graph: graphData.nodes, serverGraph: graphData, heldServerGraph: false } }
}

/** flows/fe/state.ts:445, whose rows reach `applyServerGraph`. */
const selectedGraph = inNet<Flows>()({
  data: { ...flowsData, pendingFlow: { flowId: 'g' } },
  initial: 'canvas',
  states: { list: {}, canvas: {} },
  follows: (follow) => ({
    graph: follow({
      feature: 'flows',
      view: 'graph',
      from: ['selectedFlowId'],
      args: ({ selectedFlowId }) => (selectedFlowId ? { flowId: selectedFlowId } : null),
      updated: (graphData, { data }) => {
        if (!data.selectedFlowId) return
        if (Object.keys(data.pendingGraphWrites).length > 0)
          return { data: { serverGraph: graphData ?? undefined, heldServerGraph: true } }
        return applyServerGraph(data, graphData)
      },
    }),
  }),
})

/** flows/fe/state.ts:460: a flow asked to be opened, cleared in every way through. */
const pendingGraph = inNet<Flows>()({
  data: { ...flowsData, pendingFlow: { flowId: 'g' } },
  initial: 'canvas',
  states: { list: {}, canvas: {} },
  follows: (follow) => ({
    pending: follow({
      feature: 'flows',
      view: 'graph',
      from: ['pendingFlow'],
      args: ({ pendingFlow }) => (pendingFlow ? { flowId: pendingFlow.flowId } : null),
      updated: (graphData, { data }) => {
        if (!data.pendingFlow) return
        const flowId = data.pendingFlow.flowId
        if (graphData === null) {
          const error = `Flow "${flowId}" was deleted before it could be opened.`
          if (!data.selectedFlowId || data.pendingFlowFromList) {
            return { at: 'list', data: { pendingFlow: undefined, pendingFlowFromList: false, canvasError: error } }
          }
          return { data: { pendingFlow: undefined, pendingFlowFromList: false, canvasError: error } }
        }
        return {
          data: {
            pendingFlow: undefined,
            pendingFlowFromList: false,
            selectedFlowId: flowId,
            graph: graphData.nodes,
            serverGraph: graphData,
            ...CLEAR_GRAPH_WRITES,
          },
        }
      },
    }),
  }),
})

// ---- library: the open folder and each expanded one, changed through a `Partial` helper, and a document ----

type Library = {
  data: {
    currentFolderId: string
    expandedFolderIds: Rows
    loadingFolderIds: Rows
    diskFolderIds: Rows
    contents: Rows
    editingDocumentId: string | undefined
    editingDocument: string | undefined
    currentView: string
    writeError: string | null
  }
  initial: 'browser'
  states: { browser: {}; edit: { initial: 'ready'; states: { ready: {}; fetching: {} } } }
}
const folderShown = (_data: Library['data'], contents: Rows): Partial<Library['data']> => ({ contents })

export const library = inNet<Library>()({
  data: {
    currentFolderId: 'root',
    expandedFolderIds: [],
    loadingFolderIds: [],
    diskFolderIds: [],
    contents: [],
    editingDocumentId: undefined,
    editingDocument: undefined,
    currentView: 'browser',
    writeError: null,
  },
  follows: (follow) => ({
    // library/fe/state.ts:355
    currentFolder: follow({
      feature: 'library',
      view: 'folder',
      from: ['currentFolderId'],
      args: ({ currentFolderId }) => ({ folderId: currentFolderId }),
      updated: (folder, { data }) => {
        const folderId = data.currentFolderId
        if (folder.onDisk) {
          if (!data.diskFolderIds.includes(folderId))
            return { data: { diskFolderIds: [...data.diskFolderIds, folderId] } }
          return
        }
        return {
          data: {
            ...(data.diskFolderIds.includes(folderId)
              ? { diskFolderIds: data.diskFolderIds.filter((each) => each !== folderId) }
              : {}),
            ...folderShown(data, folder.contents),
          },
        }
      },
    }),
    // library/fe/state.ts:388
    expanded: follow({
      feature: 'library',
      view: 'folder',
      each: 'expandedFolderIds',
      args: (folderId) => ({ folderId }),
      updated: (folder, { key, data }) => {
        if (key === data.currentFolderId) {
          if (folder.onDisk) return
          return { data: folderShown(data, folder.contents) }
        }
        if (folder.onDisk) {
          if (!data.diskFolderIds.includes(key)) return { data: { diskFolderIds: [...data.diskFolderIds, key] } }
          return
        }
        return {
          data: {
            ...(data.diskFolderIds.includes(key)
              ? { diskFolderIds: data.diskFolderIds.filter((each) => each !== key) }
              : {}),
            ...folderShown(data, folder.contents),
          },
        }
      },
    }),
  }),
  initial: 'browser',
  states: {
    browser: {},
    edit: {
      initial: 'ready',
      states: { ready: {}, fetching: {} },
      follows: (follow) => ({
        // library/fe/state.ts:726
        document: follow({
          feature: 'library',
          view: 'document',
          from: ['editingDocumentId'],
          args: ({ editingDocumentId }) => (editingDocumentId ? { id: editingDocumentId } : null),
          updated: (doc, { data, snapshot }) => {
            if (!doc.onDisk && doc.document === null) {
              return {
                at: 'browser',
                data: { currentView: 'browser', editingDocument: undefined, editingDocumentId: undefined },
              }
            }
            if (doc.onDisk && !data.editingDocument) {
              if (snapshot.at === 'edit.fetching') return
              return { at: 'edit.fetching' }
            }
            if (!doc.onDisk && doc.document) return { data: { editingDocument: doc.document } }
            return
          },
        }),
      }),
    },
  },
})

// ---- notes: two follows changed through a helper whose type the compiler works out ----

type Notes = { data: { currentNoteId: string | null; selectedTaskId: string | null; text: string; held: boolean } }
const applyOrHoldNoteContent = (data: Notes['data'], noteId: string | null, note: { text: string } | null) =>
  noteId === null || note === null ? undefined : data.held ? { data: { held: true } } : { data: { text: note.text } }

export const notes = inNet<Notes>()({
  data: { currentNoteId: null, selectedTaskId: null, text: '', held: false },
  follows: (follow) => ({
    // notes/fe/state.ts:1037
    note: follow({
      feature: 'notes',
      view: 'note',
      from: ['currentNoteId'],
      args: ({ currentNoteId }) => (currentNoteId ? { id: currentNoteId } : null),
      updated: (note, { data }) => applyOrHoldNoteContent(data, data.currentNoteId, note),
    }),
    // notes/fe/state.ts:1042
    task: follow({
      feature: 'notes',
      view: 'note',
      from: ['selectedTaskId'],
      args: ({ selectedTaskId }) => (selectedTaskId ? { id: selectedTaskId } : null),
      updated: (note, { data }) => applyOrHoldNoteContent(data, data.selectedTaskId, note),
    }),
  }),
})

// ---- threads: the active chat, the catalog, the detail and the tab bar ----

type ChatPage = { messageIds: Rows; hasMore: boolean }
type ActiveChat = {
  data: {
    threadId: string
    chatLimit: number
    messageViews: Rows
    messages: Rows
    serverChat: Rows | null
    heldChat: boolean
    writesLocked: boolean
  }
  initial: 'open'
  states: { empty: {}; open: { initial: 'page'; states: { page: { data: ChatPage } } } }
}
type ChatRoot = Pick<ActiveChat['data'], 'threadId' | 'chatLimit' | 'messageViews' | 'messages'>
/** active-chat.ts:131: each way through gives a `Partial` of the fields it may set. */
type ApplyChatPageResult =
  | { readonly at: 'empty'; readonly data: Partial<ChatRoot> }
  | { readonly at: 'open.page'; readonly data: ChatPage & Partial<ChatRoot> }
  | { readonly at?: never; readonly data: Partial<ChatRoot> }
const applyChatPage = (chat: Rows | null): ApplyChatPageResult =>
  chat === null ? { at: 'empty', data: { messages: [] } } : { data: { messages: chat } }
const applyMessageUpdate = (messageId: string, message: string | null) => ({
  messages: message === null ? [] : [messageId],
})

export const activeChat = inNet<ActiveChat>()({
  data: {
    threadId: 't',
    chatLimit: 50,
    messageViews: [],
    messages: [],
    serverChat: null,
    heldChat: false,
    writesLocked: false,
  },
  follows: (follow) => ({
    // active-chat.ts:294
    message: follow({
      feature: 'threads',
      view: 'message',
      each: 'messageViews',
      args: (messageId) => ({ id: messageId }),
      updated: (message, { key: messageId, data }) => {
        if (!data.messageViews.includes(messageId)) return
        return { data: { ...applyMessageUpdate(messageId, message) } }
      },
    }),
  }),
  initial: 'open',
  states: {
    empty: {},
    open: {
      initial: 'page',
      states: {
        page: {
          data: { messageIds: [], hasMore: false },
          follows: (follow) => ({
            // active-chat.ts:422
            chat: follow({
              feature: 'threads',
              view: 'chat',
              from: ['threadId', 'chatLimit'],
              args: ({ threadId, chatLimit }) => (threadId ? { threadId, limit: chatLimit } : false),
              updated: (chat, { data }) => {
                if (data.writesLocked) return { data: { serverChat: chat, heldChat: true } }
                return applyChatPage(chat)
              },
            }),
          }),
        },
      },
    },
  },
})

type Catalog = {
  data: {
    started: boolean
    recentViewArgs: { limit: number; sortOrder: string } | null
    searchQuery: string
    lists: { list: Rows; recent: Rows; archived: Rows }
    held: boolean
    messageSearch: { query: string; results: Rows; searching: boolean }
  }
}
/** catalog.ts:215: the lists, or held, as a `Partial` of the fields. */
const applyOrHoldLists = (data: Catalog['data'], lists: Catalog['data']['lists']): Partial<Catalog['data']> =>
  data.held ? { held: true } : { lists }

export const catalog = inNet<Catalog>()({
  data: {
    started: false,
    recentViewArgs: null,
    searchQuery: '',
    lists: { list: [], recent: [], archived: [] },
    held: false,
    messageSearch: { query: '', results: [], searching: false },
  },
  follows: (follow) => ({
    // catalog.ts:276
    list: follow({
      feature: 'threads',
      view: 'list',
      from: ['started'],
      args: ({ started }) => (started ? {} : false),
      updated: (list, { data }) => ({ data: applyOrHoldLists(data, { ...data.lists, list }) }),
    }),
    // catalog.ts:290
    archived: follow({
      feature: 'threads',
      view: 'archived',
      from: ['recentViewArgs'],
      args: ({ recentViewArgs }) => (recentViewArgs ? { sortOrder: recentViewArgs.sortOrder } : false),
      updated: (archived, { data }) => ({ data: applyOrHoldLists(data, { ...data.lists, archived }) }),
    }),
    // catalog.ts:304
    recent: follow({
      feature: 'threads',
      view: 'recent',
      from: ['recentViewArgs'],
      args: ({ recentViewArgs }) =>
        recentViewArgs ? { limit: recentViewArgs.limit, sortOrder: recentViewArgs.sortOrder } : false,
      updated: (recent, { data }) => ({ data: applyOrHoldLists(data, { ...data.lists, recent }) }),
    }),
    // catalog.ts:319
    search: follow({
      feature: 'threads',
      view: 'messageSearch',
      from: ['searchQuery'],
      args: ({ searchQuery }) => (searchQuery ? { query: searchQuery } : false),
      updated: (results, { data }) => ({
        data: { messageSearch: { query: data.searchQuery, results, searching: false } },
      }),
    }),
  }),
})

type Detail = {
  data: {
    detailThreadId: string | null
    serverDetail: Rows | null
    heldDetail: boolean
    writesLocked: boolean
    messageViews: Rows
    messages: Rows
  }
  initial: 'open'
  states: { closed: {}; open: {} }
}
/** detail.ts:107: one that leaves, or a `Partial` of the fields. */
type ApplyDetailResult = { readonly at: 'closed' } | { readonly at?: never; readonly data: Partial<Detail['data']> }
const applyServerDetail = (detail: Rows | null): ApplyDetailResult =>
  detail === null ? { at: 'closed' } : { data: { serverDetail: detail, heldDetail: false } }

export const detail = inNet<Detail>()({
  data: {
    detailThreadId: 't',
    serverDetail: null,
    heldDetail: false,
    writesLocked: false,
    messageViews: [],
    messages: [],
  },
  initial: 'open',
  states: {
    closed: {},
    open: {
      follows: (follow) => ({
        // detail.ts:167
        detail: follow({
          feature: 'threads',
          view: 'detail',
          from: ['detailThreadId'],
          args: ({ detailThreadId }) => (detailThreadId ? { id: detailThreadId } : false),
          updated: (rows, { data }) => {
            if (data.writesLocked) return { data: { serverDetail: rows, heldDetail: true } }
            return applyServerDetail(rows)
          },
        }),
        // detail.ts:179
        message: follow({
          feature: 'threads',
          view: 'message',
          each: 'messageViews',
          args: (messageId) => ({ id: messageId }),
          updated: (message, { key: messageId, data }) => {
            if (!data.messageViews.includes(messageId)) return
            return { data: { ...applyMessageUpdate(messageId, message) } }
          },
        }),
      }),
    },
  },
})

type TabBar = {
  data: {
    tabs: Rows
    tabIds: Rows
    activeTabId: string
    tabsRead: Rows
    serverTabs: Readonly<Record<string, { topic: string } | null>>
    heldTabIds: Rows
    writesLocked: boolean
  }
}
/** tab-bar.ts:74: the tabs open, and every field kept beside them. */
function syncTabs(
  tabs: Rows,
  activeTabId: string,
  tabsRead: Rows,
  serverTabs: Readonly<Record<string, { topic: string } | null>>,
) {
  const open = [...tabs]
  return {
    tabs: open,
    tabIds: open,
    activeTabId,
    tabsRead: tabsRead.filter((threadId) => open.includes(threadId)),
    serverTabs: Object.fromEntries(Object.entries(serverTabs).filter(([id]) => open.includes(id))),
  }
}
/** tab-bar.ts:118: the tabs without one, or nothing where it is not open. */
function dropTab(data: TabBar['data'], threadId: string) {
  const index = data.tabs.indexOf(threadId)
  if (index === -1) return undefined
  const tabs = data.tabs.filter((tab) => tab !== threadId)
  const activeTabId = data.activeTabId === threadId ? (tabs[index] ?? tabs[index - 1] ?? '') : data.activeTabId
  return syncTabs(tabs, activeTabId, data.tabsRead, data.serverTabs)
}

/** tab-bar.ts:152: a tab whose thread is gone is dropped, its own key with it. */
const tabBar = inNet<TabBar>()({
  data: {
    tabs: ['a', 'b'],
    tabIds: ['a', 'b'],
    activeTabId: 'a',
    tabsRead: [],
    serverTabs: {},
    heldTabIds: [],
    writesLocked: false,
  },
  follows: (follow) => ({
    tabs: follow({
      feature: 'threads',
      view: 'tab',
      each: 'tabIds',
      args: (threadId) => ({ threadId }),
      updated: (tab, { key: threadId, data }) => {
        if (data.writesLocked) {
          return {
            data: {
              serverTabs: { ...data.serverTabs, [threadId]: tab },
              heldTabIds: data.heldTabIds.includes(threadId) ? [...data.heldTabIds] : [...data.heldTabIds, threadId],
            },
          }
        }
        if (tab === null) {
          const dropped = dropTab(data, threadId)
          return dropped ? { data: dropped } : undefined
        }
        if (!data.tabs.includes(threadId)) return
        return { data: { tabsRead: [...data.tabsRead, threadId], serverTabs: { ...data.serverTabs, [threadId]: tab } } }
      },
    }),
  }),
})

// holds: door.circle-at-compile
export const compiled = [
  actions,
  prompts,
  brain,
  commit,
  pullRequests,
  database,
  library,
  notes,
  activeChat,
  catalog,
  detail,
]

// What the kernel keeps of each whose delivery sets a field it is asked from, run on both kernels
export const kept: readonly ApackCase[] = [
  {
    place: 'commit/state.ts:538, a reword whose message could not be read',
    delivers: 'done',
    state: reword,
    handed: { ok: false, failure: { kind: 'failed', message: 'no' } },
    sets: ['rewordHash', null],
  },
  {
    place: 'flows/fe/state.ts:460, a flow gone before it could be opened',
    delivers: 'rows',
    state: pendingGraph,
    handed: null,
    sets: ['pendingFlow', undefined],
  },
  {
    place: 'flows/fe/state.ts:460, a flow opened',
    delivers: 'rows',
    state: pendingGraph,
    handed: { nodes: ['n'] },
    sets: ['pendingFlow', undefined],
  },
  {
    place: 'flows/fe/state.ts:445 through applyServerGraph at :250, the open flow gone while another is asked for',
    delivers: 'rows',
    state: selectedGraph,
    handed: null,
    sets: ['selectedFlowId', undefined],
  },
  {
    place: 'threads/fe/state/tab-bar.ts:152, a tab whose thread is gone',
    delivers: 'rows',
    state: tabBar,
    handed: null,
    sets: ['tabIds', ['b']],
  },
]
