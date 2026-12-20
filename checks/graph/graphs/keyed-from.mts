// What is loaded and followed one for each key of a field, and again from the fields it names beside it.
import { defineNet } from '../../../package/index.ts'

type Net = {
  here: { repo: { events: never; asks: { DIFF: { args: { path: string; rev: number }; answer: string } } } }
  peers: {}
  views: { repo: { blame: { args: { path: string; rev: number }; rows: string } } }
}
const state = defineNet<Net>().state
export const diffs = state<{
  data: { open: Record<string, string>; blamed: Record<string, string>; rev: number; depth: number }
}>()({
  data: { open: {}, blamed: {}, rev: 0, depth: 0 },
  loads: (load) => ({
    diff: load({
      each: (data) => Object.keys(data.open),
      from: ['rev', 'depth'],
      args: ({ rev }, path) => ({ path, rev }),
      work: async (input: { path: string; rev: number }, { ask }) => ask('repo', 'DIFF', input),
      done: (outcome, { key, data }) =>
        outcome.ok && outcome.value.ok ? { data: { open: { ...data.open, [key]: outcome.value.value } } } : undefined,
    }),
    // Named nothing beside its keys, which is one for each key and no more.
    once: load({
      each: (data) => Object.keys(data.open),
      from: [],
      args: (_, path) => ({ path, rev: 0 }),
      work: async (input: { path: string; rev: number }, { ask }) => ask('repo', 'DIFF', input),
      done: () => {},
    }),
  }),
  follows: (follow) => ({
    blame: follow({
      feature: 'repo',
      view: 'blame',
      each: (data) => Object.keys(data.open),
      from: ['rev'],
      args: ({ rev }, path) => ({ path, rev }),
      updated: (rows, { key, data }) => ({ data: { blamed: { ...data.blamed, [key]: rows } } }),
    }),
  }),
})
