import { gameOf, lineOf, outcomesOf } from './market.js'

// Prices from The Odds API (https://the-odds-api.com). It is called straight
// from the browser, so the user's key stays on their own device.

const BASE = 'https://api.the-odds-api.com/v4'
// The feed's names for the sites we compare. Up to ten cost the same as one.
const SITES = {
  betfair_ex_eu: 'betfair',
  matchbook: 'matchbook',
  smarkets: 'smarkets',
  paddypower: 'paddypower',
  boylesports: 'boylesports',
  ladbrokes_uk: 'ladbrokes',
  williamhill: 'williamhill',
  betway: 'betway',
  unibet_uk: 'unibet',
  sport888: 'sport888',
}
const LOOKAHEAD_MS = 3 * 24 * 3600_000

// Only sports where the exchanges settle the match result the same way.
// Tennis (retirements), ice hockey (overtime) and NFL (ties) can differ.
export const LEAGUES = {
  soccer_epl: 'Premier League',
  soccer_uefa_champs_league: 'Champions League',
  soccer_spain_la_liga: 'La Liga',
  soccer_italy_serie_a: 'Serie A',
  soccer_germany_bundesliga: 'Bundesliga',
  soccer_france_ligue_one: 'Ligue 1',
  soccer_efl_champ: 'Championship',
  soccer_england_league1: 'League One',
  soccer_england_league2: 'League Two',
  soccer_fa_cup: 'FA Cup',
  soccer_england_efl_cup: 'EFL Cup',
  soccer_spl: 'Scottish Premiership',
  soccer_league_of_ireland: 'League of Ireland',
  soccer_uefa_europa_league: 'Europa League',
  soccer_uefa_europa_conference_league: 'Conference League',
  soccer_netherlands_eredivisie: 'Eredivisie',
  soccer_portugal_primeira_liga: 'Primeira Liga',
  soccer_belgium_first_div: 'Belgian Pro League',
  soccer_turkey_super_league: 'Turkish Super Lig',
  soccer_spain_segunda_division: 'La Liga 2',
  soccer_italy_serie_b: 'Serie B',
  soccer_germany_bundesliga2: 'Bundesliga 2',
  soccer_france_ligue_two: 'Ligue 2',
  basketball_nba: 'NBA',
  basketball_euroleague: 'EuroLeague',
}

export const DEFAULT_LEAGUES = Object.keys(LEAGUES).slice(0, 3)
export const AUTO_LEAGUES = 3

export class FeedError extends Error {}

const isoSeconds = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

async function get(path, params, fetcher) {
  let response
  try {
    response = await fetcher(`${BASE}${path}?${new URLSearchParams(params)}`)
  } catch {
    throw new FeedError("Couldn't reach the price feed. Check your connection and try again.")
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (body?.error_code === 'OUT_OF_USAGE_CREDITS')
      throw new FeedError("You've used all this month's price checks.")
    if (path.startsWith('/historical/') && (response.status === 401 || response.status === 403))
      throw new FeedError('Past prices need a paid Odds API plan, and this key is not on one.')
    if (response.status === 401) throw new FeedError("That odds key isn't working. Check it in Settings.")
    if (response.status === 429) throw new FeedError('Too many checks at once. Wait a minute and try again.')
    throw new FeedError(`The price feed had a problem (${response.status}). Try again shortly.`)
  }
  if (!Array.isArray(body?.data ?? body)) throw new FeedError('The price feed sent something unexpected. Try again shortly.')
  const left = response.headers.get('x-requests-remaining')
  return { body, creditsLeft: left == null ? null : Number(left) }
}

function prices(bookmaker, marketKey, line = null) {
  const market = bookmaker.markets?.find((m) => m.key === marketKey)
  const entries = (market?.outcomes ?? [])
    .filter((o) => o.name && (line == null || o.point === line) && Number.isFinite(o.price) && o.price > 1)
    .map((o) => [
      line == null ? o.name.trim() : `${o.name.trim()} ${line}`,
      { odds: o.price, size: Number.isFinite(o.bet_limit) ? Math.floor(o.bet_limit * 100) : null },
    ])
  return Object.fromEntries(entries)
}

const toMs = (time) => (typeof time === 'number' ? time * 1000 : Date.parse(time))

const hasPrices = (x) => Object.keys(x.back).length + Object.keys(x.lay).length > 0

// Turns one feed event into our shape, or null when it can't be compared safely.
export function parseEvent(raw) {
  const exchanges = (raw.bookmakers ?? [])
    .filter((b) => SITES[b.key])
    .map((b) => {
      const h2h = b.markets?.find((m) => m.key === 'h2h')
      return {
        key: SITES[b.key],
        updated: toMs(h2h?.last_update ?? b.last_update),
        back: prices(b, 'h2h'),
        lay: prices(b, 'h2h_lay'),
      }
    })
    .filter(hasPrices)
  const outcomes = [
    ...new Set(exchanges.flatMap((x) => [...Object.keys(x.back), ...Object.keys(x.lay)])),
  ]
  // Missing a draw price would make a losing set of bets look like an arb.
  const expected = raw.sport_key?.startsWith('soccer_')
    ? [raw.home_team, 'Draw', raw.away_team]
    : [raw.home_team, raw.away_team]
  if (outcomes.length !== expected.length || !expected.every((o) => outcomes.includes(o))) return null
  return {
    id: raw.id,
    sport: raw.sport_key,
    league: LEAGUES[raw.sport_key] ?? raw.sport_title ?? '',
    home: raw.home_team,
    away: raw.away_team,
    start: toMs(raw.commence_time),
    outcomes: expected,
    exchanges,
  }
}

// Over/under bets on the same game, one of our events per line. Whole-number
// lines are left out because a tie on the line gives the stakes back.
export function parseTotals(raw) {
  const books = (raw.bookmakers ?? []).filter((b) => SITES[b.key])
  const totals = (b) => b.markets?.find((m) => m.key === 'totals')
  const lines = new Set(books.flatMap((b) => (totals(b)?.outcomes ?? []).map((o) => o.point)))
  return [...lines]
    .filter((line) => line > 0 && line % 1 === 0.5)
    .map((line) => ({
      id: `${raw.id}:${line}`,
      sport: raw.sport_key,
      league: LEAGUES[raw.sport_key] ?? raw.sport_title ?? '',
      home: raw.home_team,
      away: raw.away_team,
      start: toMs(raw.commence_time),
      outcomes: outcomesOf({ id: `${raw.id}:${line}` }),
      exchanges: books
        .map((b) => ({
          key: SITES[b.key],
          updated: toMs(totals(b)?.last_update ?? b.last_update),
          back: prices(b, 'totals', line),
          lay: {},
        }))
        .filter(hasPrices),
    }))
}

const parseAll = (body) => body.flatMap((raw) => [parseEvent(raw), ...parseTotals(raw)]).filter(Boolean)

export async function checkKey(key, fetcher = fetch) {
  await get('/sports/', { apiKey: key }, fetcher)
}

const oddsParams = (key, markets = 'h2h') => ({
  apiKey: key,
  bookmakers: Object.keys(SITES).join(),
  markets,
  oddsFormat: 'decimal',
  includeBetLimits: 'true',
})

async function odds(key, league, markets, extra, fetcher) {
  const params = { ...oddsParams(key, markets), ...extra }
  const { body, creditsLeft } = await get(`/sports/${league}/odds/`, params, fetcher)
  return { events: parseAll(body), creditsLeft }
}

export const checkCost = ({ autoLeagues, leagues, goals }) =>
  (autoLeagues ? AUTO_LEAGUES : leagues.length) * (goals ? 2 : 1)

// The leagues with the most games coming up. Looking this up is free.
export async function busiestLeagues({ key, now = Date.now(), count = AUTO_LEAGUES, fetcher = fetch }) {
  const { body: sports } = await get('/sports/', { apiKey: key }, fetcher)
  const waiting = Object.keys(LEAGUES).filter((id) => sports.some((s) => s.key === id && s.active !== false))
  const games = new Map()
  const worker = async () => {
    while (waiting.length) {
      const id = waiting.shift()
      const found = await get(`/sports/${id}/events/`, { apiKey: key }, fetcher).catch(() => null)
      const soon = (found?.body ?? []).filter((e) => {
        const start = toMs(e.commence_time)
        return start > now && start <= now + LOOKAHEAD_MS
      })
      if (soon.length) games.set(id, soon.length)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return Object.keys(LEAGUES)
    .filter((id) => games.has(id))
    .sort((a, b) => games.get(b) - games.get(a))
    .slice(0, count)
}

export const chooseLeagues = ({ autoLeagues, leagues, oddsKey }) =>
  autoLeagues ? busiestLeagues({ key: oddsKey }) : leagues

// One credit per league that has games, or two with goals. Leagues with none are free.
export async function fetchPrices({ key, leagues, goals = false, now = Date.now(), fetcher = fetch }) {
  const window = {
    commenceTimeFrom: isoSeconds(now),
    commenceTimeTo: isoSeconds(now + LOOKAHEAD_MS),
  }
  const settled = await Promise.allSettled(leagues.map((l) => odds(key, l, goals ? 'h2h,totals' : 'h2h', window, fetcher)))
  const ok = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value)
  const failed = settled.filter((s) => s.status === 'rejected')
  if (failed.length && !ok.length) throw failed[0].reason
  const credits = ok.map((r) => r.creditsLeft).filter((c) => c != null)
  return {
    events: ok.flatMap((r) => r.events),
    creditsLeft: credits.length ? Math.min(...credits) : null,
    leaguesFailed: failed.length,
  }
}

export async function fetchEvent({ key, event, fetcher = fetch }) {
  const { events, creditsLeft } = await odds(
    key, event.sport, lineOf(event) ? 'totals' : 'h2h', { eventIds: gameOf(event) }, fetcher,
  )
  return { event: events.find((e) => e.id === event.id) ?? null, creditsLeft }
}

// Prices as they were at a past time. Ten credits, and paid plans only.
export async function fetchPast({ key, league, at, fetcher = fetch }) {
  const params = {
    ...oddsParams(key),
    date: isoSeconds(at),
    commenceTimeFrom: isoSeconds(at),
    commenceTimeTo: isoSeconds(at + LOOKAHEAD_MS),
  }
  const { body, creditsLeft } = await get(`/historical/sports/${league}/odds/`, params, fetcher)
  return {
    at: Date.parse(body.timestamp) || at,
    events: (body.data ?? []).map(parseEvent).filter(Boolean),
    creditsLeft,
  }
}
