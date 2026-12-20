// One real feature, written through the public package alone: importing a document from a file into a store, with
// optimistic revision checking and a companion state that changes independently.
import { answered, state, type Dropped } from '../../../package/index.ts'

export interface ImportedDocument {
  readonly id: string
  readonly path: string
  readonly text: string
  readonly revision: number
}

export interface ImportDeps {
  readonly read: (path: string, signal: Dropped) => Promise<string>
  readonly save: (doc: ImportedDocument) => void
}

type DocumentShape = {
  data: {
    revision: number
    document: ImportedDocument | null
  }
}

type DocumentEvents = { type: 'BUMP_REVISION' }

type DocumentAsks = {
  IMPORT: {
    args: { path: string }
    answer: ImportedDocument
    refuses: {
      'stale-revision': { expected: number; current: number }
    }
  }
}

export const documents = ({ read, save }: ImportDeps) =>
  state<DocumentShape, DocumentEvents, DocumentAsks>()({
    data: { revision: 0, document: null },
    on: {
      BUMP_REVISION: (_event, { data }) => ({ data: { revision: data.revision + 1 } }),
    },
    answers: (answer) => ({
      IMPORT: answer({
        prepare: ({ path }, { data }) => ({ path, revision: data.revision }),
        work: async ({ path, revision }, { signal }) => ({
          path,
          revision,
          text: await read(path, signal),
        }),
        done: (outcome, { data, refuse }) => {
          if (!outcome.ok) throw new Error(outcome.failure.message)
          if (data.revision !== outcome.value.revision) {
            throw refuse(
              'stale-revision',
              `revision ${outcome.value.revision} is stale; current revision is ${data.revision}`,
              { expected: outcome.value.revision, current: data.revision },
            )
          }
          const revision = data.revision + 1
          const doc: ImportedDocument = {
            id: `doc-${revision}`,
            path: outcome.value.path,
            text: outcome.value.text,
            revision,
          }
          save(doc)
          return answered(doc, { data: { revision, document: doc } })
        },
      }),
    }),
  })

type ActivityShape = { data: { ticks: number } }
type ActivityEvents = { type: 'TICK' }

export const activity = state<ActivityShape, ActivityEvents>()({
  data: { ticks: 0 },
  on: {
    TICK: (_event, { data }) => ({ data: { ticks: data.ticks + 1 } }),
  },
})
