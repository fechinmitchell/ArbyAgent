// Prices from The Odds API (https://the-odds-api.com). It is called straight
// from the browser, so the user's key stays on their own device.

const BASE = 'https://api.the-odds-api.com/v4'
const BOOKMAKERS = { betfair_ex_eu: 'betfair', matchbook: 'matchbook', smarkets: 'smarkets' }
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
  basketball_nba: 'NBA',
}

export const DEFAULT_LEAGUES = Object.keys(LEAGUES).slice(0, 3)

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

function prices(bookmaker, marketKey) {
  const market = bookmaker.markets?.find((m) => m.key === marketKey)
  const entries = (market?.outcomes ?? [])
    .filter((o) => o.name && Number.isFinite(o.price) && o.price > 1)
    .map((o) => [
      o.name.trim(),
      { odds: o.price, size: Number.isFinite(o.bet_limit) ? Math.floor(o.bet_limit * 100) : null },
    ])
  return Object.fromEntries(entries)
}

const toMs = (time) => (typeof time === 'number' ? time * 1000 : Date.parse(time))

// Turns one feed event into our shape, or null when it can't be compared safely.
export function parseEvent(raw) {
  const exchanges = (raw.bookmakers ?? [])
    .filter((b) => BOOKMAKERS[b.key])
    .map((b) => {
      const h2h = b.markets?.find((m) => m.key === 'h2h')
      return {
        key: BOOKMAKERS[b.key],
        updated: toMs(h2h?.last_update ?? b.last_update),
        back: prices(b, 'h2h'),
        lay: prices(b, 'h2h_lay'),
      }
    })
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

export async function checkKey(key, fetcher = fetch) {
  await get('/sports/', { apiKey: key }, fetcher)
}

const oddsParams = (key) => ({
  apiKey: key,
  bookmakers: Object.keys(BOOKMAKERS).join(),
  markets: 'h2h',
  oddsFormat: 'decimal',
  includeBetLimits: 'true',
})

async function odds(key, league, extra, fetcher) {
  const params = { ...oddsParams(key), ...extra }
  const { body, creditsLeft } = await get(`/sports/${league}/odds/`, params, fetcher)
  return { events: body.map(parseEvent).filter(Boolean), creditsLeft }
}

// One credit per league that has games. Leagues with none are free.
export async function fetchPrices({ key, leagues, now = Date.now(), fetcher = fetch }) {
  const window = {
    commenceTimeFrom: isoSeconds(now),
    commenceTimeTo: isoSeconds(now + LOOKAHEAD_MS),
  }
  const settled = await Promise.allSettled(leagues.map((l) => odds(key, l, window, fetcher)))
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
  const { events, creditsLeft } = await odds(key, event.sport, { eventIds: event.id }, fetcher)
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
