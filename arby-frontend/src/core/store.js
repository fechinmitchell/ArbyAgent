import { EXCHANGES } from './arb.js'
import { DEFAULT_LEAGUES } from './feed.js'

const STORAGE_KEY = 'arby-agent'
export const GAME_LENGTH_MS = 3 * 3600_000
export const PRACTICE_GAME_MS = 20_000

const emptyBook = () => ({ bets: [], spotted: [], gone: 0 })

export const defaults = () => ({
  mode: 'practice',
  oddsKey: '',
  creditsLeft: null,
  startingMoney: 1000,
  minStake: 200,
  // The most on one bet, both sides together, and the most you can be down.
  maxBet: 1000,
  stopAt: 500,
  commissions: Object.fromEntries(Object.entries(EXCHANGES).map(([k, x]) => [k, x.commission])),
  autoLeagues: true,
  leagues: DEFAULT_LEAGUES,
  allKinds: false,
  // Only for checks made in Simulate, the one place bookmakers are used.
  allSites: false,
  checked: {},
  alerts: false,
  sim: { money: 1000, perBet: 1000, betsPerDay: 5 },
  accounts: [],
  round: 0,
  books: { practice: emptyBook(), real: emptyBook() },
})

// Reading localStorage itself throws when a browser blocks it, so it stays inside `try`.
export function load(storage) {
  try {
    storage ??= globalThis.localStorage
    const saved = JSON.parse(storage.getItem(STORAGE_KEY))
    const base = defaults()
    // Before there was an automatic choice, someone who changed the leagues meant it.
    const picked = saved?.leagues && saved.leagues.join() !== DEFAULT_LEAGUES.join()
    return {
      ...base,
      autoLeagues: !picked,
      ...saved,
      sim: { ...base.sim, ...saved?.sim },
      commissions: { ...base.commissions, ...saved?.commissions },
      books: { ...base.books, ...saved?.books },
    }
  } catch {
    return defaults()
  }
}

export function save(state, storage) {
  try {
    storage ??= globalThis.localStorage
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export const isFinished = (bet, now) => now >= bet.endsAt

export function wallet(state, now) {
  const { bets } = state.books[state.mode]
  const open = bets.filter((bet) => !isFinished(bet, now))
  const done = bets.filter((bet) => isFinished(bet, now))
  const sum = (list, field) => list.reduce((total, bet) => total + bet[field], 0)
  return {
    free: state.startingMoney + sum(done, 'profit') - sum(open, 'risk'),
    tiedUp: sum(open, 'risk'),
    profit: sum(done, 'profit'),
    toCome: sum(open, 'profit'),
    nextFree: open.length ? Math.min(...open.map((bet) => bet.endsAt)) : null,
  }
}

const withBook = (state, change) => ({
  ...state,
  books: { ...state.books, [state.mode]: { ...state.books[state.mode], ...change } },
})

export function addSpotted(state, arbs, now) {
  const { spotted } = state.books[state.mode]
  const known = new Set(spotted.map((s) => s.id))
  const fresh = arbs
    .filter((arb) => !known.has(arb.event.id))
    .map((arb) => ({ id: arb.event.id, margin: arb.margin, profit: arb.profit, at: now }))
  return fresh.length ? withBook(state, { spotted: [...spotted, ...fresh] }) : state
}

export const addGone = (state) =>
  withBook(state, { gone: state.books[state.mode].gone + 1 })

export function placeBet(state, arb, now) {
  const { event, legs, risk, profit } = arb
  if (risk > wallet(state, now).free) throw new Error('Not enough free pretend money')
  const { bets } = state.books[state.mode]
  const bet = {
    id: event.id,
    home: event.home,
    away: event.away,
    league: event.league,
    sport: event.sport,
    start: event.start,
    endsAt: state.mode === 'practice' ? now + PRACTICE_GAME_MS : event.start + GAME_LENGTH_MS,
    legs,
    risk,
    profit,
    placedAt: now,
  }
  return withBook(state, { bets: [bet, ...bets] })
}

// The first bet was accepted and a later one wasn't, so it was closed off.
// The result is known at once and nothing stays tied up.
export function placeClosed(state, { event }, { legs, profit }, now) {
  const { id, home, away, league, sport, start } = event
  const bet = { id, home, away, league, sport, start, endsAt: now, legs, risk: Math.max(0, -profit), profit, placedAt: now, closed: true }
  return withBook(state, { bets: [bet, ...state.books[state.mode].bets] })
}

export const resetBook = (state) => withBook(state, emptyBook())
