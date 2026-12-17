// A state held to a contract both ways (`Matches<T, C>`), and what a state's type gives back of itself. Nothing here
// runs: each `Check` that is not `true` fails the build, each `@ts-expect-error` is a line that must not compile, and
// the `Exact` beside it holds the sentence it fails with.
import { given } from '../contract/index.ts'
import { state } from '../door/index.ts'
import {
  Cancelled,
  type AnyState,
  type Asks,
  type AsksOf,
  type Each,
  type EventsOf,
  type Matches,
  type Read,
  type ShapeOf,
  type State,
  type StateContract,
} from '../package/index.ts'

type Check<T extends true> = T
type Exact<Actual, Expected> = [Actual] extends [Expected]
  ? [Expected] extends [Actual]
    ? true
    : ['expected', Expected, 'got', Actual]
  : ['expected', Expected, 'got', Actual]

type HostEvent = { type: 'SEND_STATE' } | { type: 'PACK_CHANGED'; packId: string }
type ChildReport = { type: 'CHILD_READY'; from: string }
type EachChildReport = { type: 'ITEM_DONE'; from: string }
type SiblingReportA = { type: 'SIBLING_A'; value: number }
type SiblingReportB = { type: 'SIBLING_B'; label: string }
type PingEvent = { type: 'PING'; seq: number } | { type: 'RESET' }
type CounterAsks = {
  READ: { args: {}; answer: number }
  ADD: { args: { by: number }; answer: number }
  SAVE: { args: { name: string }; answer: void; refuses: 'conflict' | 'invalid'; progress: number }
}

const singleChild = state<{ reports: ChildReport }>()({})
const keyedChild = state<{ reports: EachChildReport }>()({})
const siblingA = state<{ reports: SiblingReportA }>()({})
const siblingB = state<{ reports: SiblingReportB }>()({})

type FullShape = {
  data: { keys: readonly string[] }
  starts: { one: typeof singleChild; many: Each<typeof keyedChild> }
}
/** What the states it starts report is what it raises for itself, and no event of its contract. */
const fullState = state<FullShape, PingEvent | HostEvent, CounterAsks, ChildReport | EachChildReport>()({
  data: { keys: [] },
  starts: (start) => ({
    one: start({ state: singleChild }),
    many: start({ each: 'keys', state: keyedChild }),
  }),
})
declare const asks: FullAsks
type FullAsks = AsksOf<typeof fullState>

const emptyState = state<{}>()({})

// Two states of different shapes, each held to the same contract
const matchUnionA = state<{ data: { a: number } }, PingEvent, { READ: { args: {}; answer: number } }>()({
  data: { a: 1 },
})
const matchUnionB = state<{ data: { b: string } }, PingEvent, { READ: { args: {}; answer: number } }>()({
  data: { b: 'x' },
})

// Two states that each take half of what the contract says
const onlyAState = state<{}, { type: 'A' }>()({})
const onlyBState = state<{}, { type: 'B' }>()({})

// States inside one, starting under one name states that report different things
type SiblingStartShape = {
  data: { ids: readonly string[] }
  initial: 'first'
  states: {
    first: { starts: { worker: typeof siblingA } }
    second: { starts: { worker: typeof siblingB } }
    third: { starts: { worker: Each<typeof keyedChild> } }
  }
}
const siblingStartState = state<SiblingStartShape, PingEvent, {}, SiblingReportA | SiblingReportB | EachChildReport>()({
  data: { ids: [] },
  initial: 'first',
  states: {
    first: { starts: (start) => ({ worker: start({ state: siblingA }) }) },
    second: { starts: (start) => ({ worker: start({ state: siblingB }) }) },
    third: { starts: (start) => ({ worker: start({ each: 'ids', state: keyedChild }) }) },
  },
})

// A state that reports to whoever started it, and must be given a field
const givenChild = state<{ given: { userId: string }; reports: ChildReport }, { type: 'GO' }>()({
  data: { userId: given },
})

// ---- What a state's type gives back ----
// holds: door.package-types

export type _shapeOf = Check<Exact<ShapeOf<typeof fullState>, FullShape>>
export type _eventsOf = Check<Exact<EventsOf<typeof fullState>, PingEvent | HostEvent>>
export type _asksOf = Check<Exact<AsksOf<typeof fullState>, CounterAsks>>
export const answerOf = asks.ADD.answer satisfies number
// @ts-expect-error what an ask answers is what it declares, exactly
export const notAnswerOf = asks.ADD.answer satisfies string
export type _eventsOfEmpty = Check<Exact<EventsOf<typeof emptyState>, never>>
export type _notAStateHasNoShape = Check<Exact<ShapeOf<{ not: 'state' }>, never>>

// A value as it is read: nothing plain of it assigned, and no list of a field changed in place
type Held = {
  list: string[]
  deep: { inner: { n: number }; items: string[][] }
  byId: Record<string, { n: number }>
  tags: string[]
}
export const reading = (read: Read<Held>): unknown[] => [
  read.list.length satisfies number,
  read.byId['a']?.n satisfies number | undefined,
  // A list further in than a field is as it was declared, so the value is taken wherever its type is asked for
  read.deep.items[0]?.push('a'),
  // @ts-expect-error no field of it is assigned
  (read.list = []),
  // @ts-expect-error nor a field further in
  (read.deep.inner.n = 1),
  // @ts-expect-error nor a list that is a field changed in place
  read.list.push('a'),
  // @ts-expect-error nor an entry of a table a field holds assigned
  (read.byId['a'] = { n: 1 }),
  // @ts-expect-error nor a list field mutated in place
  read.tags.push('a'),
]
export const cancelled: Error = new Cancelled('the listing')

// ---- What matches ----
// holds: door.matches

export type _contractShape = Check<
  { events: PingEvent; asks: CounterAsks; allow: HostEvent; reports: ChildReport; given: never } extends StateContract
    ? true
    : false
>
export type _full = Check<Matches<typeof fullState, { events: PingEvent; asks: CounterAsks; allow: HostEvent }>>
export type _eventAllowOverlap = Check<
  Matches<typeof fullState, { events: PingEvent; asks: CounterAsks; allow: HostEvent | PingEvent }>
>
export type _empty = Check<Matches<typeof emptyState, {}>>
export type _explicitNever = Check<
  Matches<typeof emptyState, { events: never; asks: {}; given: never; reports: never }>
>
export type _matchingUnion = Check<
  Matches<typeof matchUnionA | typeof matchUnionB, { events: PingEvent; asks: { READ: { args: {}; answer: number } } }>
>
export type _siblingStarts = Check<Matches<typeof siblingStartState, { events: PingEvent }>>
export type _refusesNormalized = Check<
  Matches<
    typeof fullState,
    {
      events: PingEvent
      allow: HostEvent
      asks: {
        READ: { args: {}; answer: number }
        ADD: { args: { by: number }; answer: number }
        SAVE: { args: { name: string }; answer: void; refuses: { conflict: {}; invalid: {} }; progress: number }
      }
    }
  >
>
export type _reportsAndGiven = Check<
  Matches<typeof givenChild, { events: { type: 'GO' }; reports: ChildReport; given: 'userId' }>
>
export type _reportsAndGivenLeftOut = Check<Matches<typeof givenChild, { events: { type: 'GO' } }>>

// ---- What does not match, and the sentence it fails with ----

// @ts-expect-error an object is not a state
export type _notAState = Check<Matches<{ not: 'state' }, {}>>
export type _msgNotAState = Check<Exact<Matches<{ not: 'state' }, {}>, 'value is not a State'>>
// @ts-expect-error nor is `never`
export type _neverState = Check<Matches<never, {}>>
export type _msgNeverState = Check<Exact<Matches<never, {}>, 'value is not a State'>>
// @ts-expect-error nor `any`
export type _anyState = Check<Matches<any, {}>>
export type _msgAnyState = Check<Exact<Matches<any, {}>, 'value is not a State'>>
// @ts-expect-error nor `unknown`
export type _unknownState = Check<Matches<unknown, {}>>
export type _msgUnknownState = Check<Exact<Matches<unknown, {}>, 'value is not a State'>>

// @ts-expect-error any state is no state a contract can be said of
export type _untypedAnyState = Check<Matches<AnyState, { events: PingEvent; asks: CounterAsks }>>
export type _msgUntypedAnyState = Check<
  Exact<Matches<AnyState, { events: PingEvent; asks: CounterAsks }>, 'state is untyped (AnyState or any events/asks)'>
>
// @ts-expect-error nor a state that takes `any` event
export type _anyEventsState = Check<Matches<State<{}, any, CounterAsks>, { events: PingEvent; asks: CounterAsks }>>
export type _msgAnyEventsState = Check<
  Exact<
    Matches<State<{}, any, CounterAsks>, { events: PingEvent; asks: CounterAsks }>,
    'state is untyped (AnyState or any events/asks)'
  >
>
// @ts-expect-error nor one that answers `any` ask
export type _anyAsksState = Check<Matches<State<{}, PingEvent, any>, { events: PingEvent; asks: CounterAsks }>>
export type _msgAnyAsksState = Check<
  Exact<
    Matches<State<{}, PingEvent, any>, { events: PingEvent; asks: CounterAsks }>,
    'state is untyped (AnyState or any events/asks)'
  >
>
type EveryAsk = State<{ data: { n: number } }, { type: 'A' }, Asks>
// @ts-expect-error nor one that answers any ask at all
export type _everyAskState = Check<Matches<EveryAsk, { events: { type: 'A' } }>>
export type _msgEveryAskState = Check<
  Exact<Matches<EveryAsk, { events: { type: 'A' } }>, 'state is untyped (AnyState or any events/asks)'>
>
type Counter = { events: PingEvent; asks: CounterAsks }
type AnyShape = State<any, PingEvent, CounterAsks>
// @ts-expect-error nor one of `any` shape
export type _anyShapeState = Check<Matches<AnyShape, Counter>>
export type _msgAnyShapeState = Check<
  Exact<Matches<AnyShape, Counter>, 'state is untyped (AnyState or any events/asks)'>
>
type AnyGiven = State<{ given: any }, PingEvent, CounterAsks>
// @ts-expect-error nor one that is given `any`
export type _anyGivenState = Check<Matches<AnyGiven, Counter & { given: 'x' }>>
export type _msgAnyGivenState = Check<
  Exact<Matches<AnyGiven, Counter & { given: 'x' }>, 'state is untyped (AnyState or any events/asks)'>
>

// @ts-expect-error a contract whose events are `any` says nothing
export type _anyContractEvents = Check<Matches<typeof emptyState, { events: any }>>
export type _msgAnyContractEvents = Check<
  Exact<Matches<typeof emptyState, { events: any }>, 'contract is untyped (any)'>
>
// @ts-expect-error nor one whose asks are
export type _anyContractAsks = Check<Matches<typeof emptyState, { asks: any }>>
export type _msgAnyContractAsks = Check<Exact<Matches<typeof emptyState, { asks: any }>, 'contract is untyped (any)'>>
// @ts-expect-error nor one whose allowed events are
export type _anyContractAllow = Check<Matches<typeof emptyState, { allow: any }>>
export type _msgAnyContractAllow = Check<Exact<Matches<typeof emptyState, { allow: any }>, 'contract is untyped (any)'>>
// @ts-expect-error nor one that is `any`
export type _anyContract = Check<Matches<typeof emptyState, any>>
// @ts-expect-error nor `never`
export type _neverContract = Check<Matches<typeof emptyState, never>>
export type _msgNeverContract = Check<Exact<Matches<typeof emptyState, never>, 'contract is untyped (never)'>>

// @ts-expect-error a state that starts any state still takes no event its contract does not name
export type _anyStartedChild = Check<Matches<State<{ starts: { c: AnyState } }, { type: 'SNEAKY' }, {}>, {}>>
export type _msgAnyStartedChild = Check<
  Exact<
    Matches<State<{ starts: { c: AnyState } }, { type: 'SNEAKY' }, {}>, {}>,
    'state accepts unexpected event "SNEAKY"'
  >
>

type Halves = typeof onlyAState | typeof onlyBState
type Both = { events: { type: 'A' } | { type: 'B' } }
// @ts-expect-error a union of states each of which takes half the contract
export type _splitUnion = Check<Matches<Halves, Both>>
export type _msgSplitUnion = Check<
  Exact<Matches<Halves, Both>, 'state is missing contract event "B"' | 'state is missing contract event "A"'>
>

type Missing = { events: PingEvent | { type: 'MISSING' }; asks: CounterAsks; allow: HostEvent }
// @ts-expect-error a contract event the state does not take
export type _missingEvent = Check<Matches<typeof fullState, Missing>>
export type _msgMissingEvent = Check<
  Exact<Matches<typeof fullState, Missing>, 'state is missing contract event "MISSING"'>
>

// @ts-expect-error events the state takes that the contract neither names nor allows
export type _extraEvent = Check<Matches<typeof fullState, { events: PingEvent; asks: CounterAsks }>>
export type _msgExtraEvent = Check<
  Exact<
    Matches<typeof fullState, { events: PingEvent; asks: CounterAsks }>,
    'state accepts unexpected event "SEND_STATE"' | 'state accepts unexpected event "PACK_CHANGED"'
  >
>

type Drifted = { events: { type: 'PING'; seq: string } | { type: 'RESET' }; asks: CounterAsks; allow: HostEvent }
// @ts-expect-error an event whose fields differ from the contract's
export type _badEventPayload = Check<Matches<typeof fullState, Drifted>>
export type _msgBadEventPayload = Check<
  Exact<Matches<typeof fullState, Drifted>, 'state event "PING" payload does not match the contract'>
>
type AllowDrifted = {
  events: PingEvent
  asks: CounterAsks
  allow: { type: 'SEND_STATE' } | { type: 'PACK_CHANGED'; packId: number }
}
// @ts-expect-error and an allowed one
export type _badAllowPayload = Check<Matches<typeof fullState, AllowDrifted>>
export type _msgBadAllowPayload = Check<
  Exact<Matches<typeof fullState, AllowDrifted>, 'state event "PACK_CHANGED" payload does not match the contract'>
>
type MoreOnState = State<{}, { type: 'SEND_STATE'; bogus: number }, {}>
// @ts-expect-error an allowed event the state takes with a field more
export type _extraFieldOnAllowEvent = Check<Matches<MoreOnState, { allow: HostEvent }>>
export type _msgExtraFieldOnAllowEvent = Check<
  Exact<Matches<MoreOnState, { allow: HostEvent }>, 'state event "SEND_STATE" payload does not match the contract'>
>
type MoreAllowed = { allow: { type: 'SEND_STATE'; bogus: number } }
// @ts-expect-error and one the contract allows with a field more
export type _fieldLessOnAllowEvent = Check<Matches<State<{}, { type: 'SEND_STATE' }, {}>, MoreAllowed>>

// @ts-expect-error a contract ask the state does not answer
export type _missingAsk = Check<Matches<typeof emptyState, { asks: { PING: { args: {}; answer: void } } }>>
export type _msgMissingAsk = Check<
  Exact<
    Matches<typeof emptyState, { asks: { PING: { args: {}; answer: void } } }>,
    'state is missing contract ask "PING"'
  >
>

type ExtraAsk = { events: PingEvent; asks: Pick<CounterAsks, 'READ' | 'SAVE'>; allow: HostEvent }
// @ts-expect-error an ask the state answers that the contract does not name
export type _extraAsk = Check<Matches<typeof fullState, ExtraAsk>>
export type _msgExtraAsk = Check<Exact<Matches<typeof fullState, ExtraAsk>, 'state answers unexpected ask "ADD"'>>

type AsksWith<K extends keyof CounterAsks, Q> = {
  events: PingEvent
  asks: Omit<CounterAsks, K> & { readonly [P in K]: Q }
  allow: HostEvent
}
type WrongArgs = AsksWith<'ADD', { args: { by: string }; answer: number }>
// @ts-expect-error an ask whose arguments differ
export type _wrongAskArgs = Check<Matches<typeof fullState, WrongArgs>>
export type _msgWrongAskArgs = Check<
  Exact<Matches<typeof fullState, WrongArgs>, 'state ask "ADD" args do not match the contract'>
>
type WrongAnswer = AsksWith<'READ', { args: {}; answer: string }>
// @ts-expect-error an ask whose answer differs
export type _wrongAskAnswer = Check<Matches<typeof fullState, WrongAnswer>>
export type _msgWrongAskAnswer = Check<
  Exact<Matches<typeof fullState, WrongAnswer>, 'state ask "READ" answer does not match the contract'>
>
type WrongRefuses = AsksWith<'SAVE', { args: { name: string }; answer: void; refuses: 'conflict'; progress: number }>
// @ts-expect-error an ask whose refusals differ
export type _wrongAskRefuses = Check<Matches<typeof fullState, WrongRefuses>>
export type _msgWrongAskRefuses = Check<
  Exact<Matches<typeof fullState, WrongRefuses>, 'state ask "SAVE" refuses do not match the contract'>
>
type WrongProgress = AsksWith<
  'SAVE',
  { args: { name: string }; answer: void; refuses: 'conflict' | 'invalid'; progress: string }
>
// @ts-expect-error an ask whose progress differs
export type _wrongAskProgress = Check<Matches<typeof fullState, WrongProgress>>
export type _msgWrongAskProgress = Check<
  Exact<Matches<typeof fullState, WrongProgress>, 'state ask "SAVE" progress does not match the contract'>
>
type AnyArgs = State<{}, never, { ADD: { args: any; answer: number } }>
// @ts-expect-error an ask whose arguments are `any` matches no arguments
export type _anyAskArgs = Check<Matches<AnyArgs, { asks: { ADD: { args: { by: number }; answer: number } } }>>
export type _msgAnyAskArgs = Check<
  Exact<
    Matches<AnyArgs, { asks: { ADD: { args: { by: number }; answer: number } } }>,
    'state ask "ADD" args do not match the contract'
  >
>

// @ts-expect-error a contract report the state does not declare
export type _missingReport = Check<Matches<typeof emptyState, { reports: ChildReport }>>
export type _msgMissingReport = Check<
  Exact<Matches<typeof emptyState, { reports: ChildReport }>, 'state is missing contract report "CHILD_READY"'>
>
// @ts-expect-error a report the state declares, where the contract says it reports nothing
export type _extraReport = Check<Matches<typeof givenChild, { events: { type: 'GO' }; reports: never }>>
export type _msgExtraReport = Check<
  Exact<
    Matches<typeof givenChild, { events: { type: 'GO' }; reports: never }>,
    'state declares unexpected report "CHILD_READY"'
  >
>
type DriftedReport = { events: { type: 'GO' }; reports: { type: 'CHILD_READY'; from: number } }
// @ts-expect-error a report whose fields differ
export type _badReportPayload = Check<Matches<typeof givenChild, DriftedReport>>
export type _msgBadReportPayload = Check<
  Exact<Matches<typeof givenChild, DriftedReport>, 'state report "CHILD_READY" payload does not match the contract'>
>

// @ts-expect-error a field the state must be given, where the contract says it is given nothing
export type _extraGiven = Check<Matches<typeof givenChild, { events: { type: 'GO' }; given: never }>>
export type _msgExtraGiven = Check<
  Exact<
    Matches<typeof givenChild, { events: { type: 'GO' }; given: never }>,
    'state requires unexpected given field "userId"'
  >
>
// @ts-expect-error a field the contract says it is given that the state does not ask for
export type _missingGiven = Check<Matches<typeof givenChild, { events: { type: 'GO' }; given: 'userId' | 'orgId' }>>
export type _msgMissingGiven = Check<
  Exact<
    Matches<typeof givenChild, { events: { type: 'GO' }; given: 'userId' | 'orgId' }>,
    'state is missing contract given field "orgId"'
  >
>
