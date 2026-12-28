import { isLeaked } from './leaked.js'
import { feedMarket, gameOf, outcomesOf } from './market.js'

// Prices from The Odds API (https://the-odds-api.com). It is called straight
// from the browser, so the user's key stays on their own device.

const BASE = 'https://api.the-odds-api.com/v4'
// The feed's names for the sites we compare. It charges for them in tens, so
// the first ten cost the same as one and the rest double it.
const SITES_PER_CREDIT = 10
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
  betfair_sb_uk: 'betfairsportsbook',
  skybet: 'skybet',
  betvictor: 'betvictor',
  coral: 'coral',
  livescorebet: 'livescorebet',
}
const siteKeys = (allSites) => Object.keys(SITES).slice(0, allSites ? undefined : SITES_PER_CREDIT)
export const siteCount = (allSites) => siteKeys(allSites).length
// What one league and one kind of bet costs.
export const creditsEach = (allSites) => Math.ceil(siteCount(allSites) / SITES_PER_CREDIT)

export const LOOKAHEAD_MS = 3 * 24 * 3600_000

// Names for the leagues we'd rather call something other than the feed does.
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

export class FeedError extends Error {}

const isoSeconds = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

// The feed refuses more than 30 requests a second, and looking up what's on
// takes one for each league.
export const pacing = { gapMs: 60, retryMs: 2000 }
let nextStart = 0

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function paced(send) {
  const start = Math.max(Date.now(), nextStart)
  nextStart = start + pacing.gapMs
  if (start > Date.now()) await wait(start - Date.now())
  return send()
}

// One more try after a pause, if the feed was busy or the connection dropped.
async function patiently(send) {
  const response = await paced(send).catch(() => null)
  if (response && response.status !== 429 && response.status < 500) return response
  await wait(pacing.retryMs)
  return paced(send)
}

export async function get(path, params, fetcher) {
  let response
  try {
    response = await patiently(() => fetcher(`${BASE}${path}?${new URLSearchParams(params)}`))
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
  const count = (name) => {
    const value = response.headers.get(name)
    return value == null ? null : Number(value)
  }
  return { body, creditsLeft: count('x-requests-remaining'), creditsUsed: count('x-requests-used') }
}

const AT_ONCE = 5

// Runs `work` on every item a few at a time, giving { value } or { error } for each.
export async function pool(items, work) {
  const results = Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try {
        results[i] = { value: await work(items[i]) }
      } catch (error) {
        results[i] = { error }
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  return results
}

const toMs = (time) => (typeof time === 'number' ? time * 1000 : Date.parse(time))
const hasPrices = (x) => Object.keys(x.back).length + Object.keys(x.lay).length > 0
const marketIn = (book, key) => book.markets?.find((m) => m.key === key)

function prices(outcomes = [], nameOf = (o) => o.name.trim()) {
  const entries = outcomes
    .filter((o) => o.name && Number.isFinite(o.price) && o.price > 1)
    .map((o) => [
      nameOf(o),
      { odds: o.price, size: Number.isFinite(o.bet_limit) ? Math.floor(o.bet_limit * 100) : null },
    ])
  return Object.fromEntries(entries)
}

const booksIn = (raw) => (raw.bookmakers ?? []).filter((b) => SITES[b.key])

// One of our events, for one bet on a feed game.
function toEvent(raw, bet, exchanges) {
  const event = {
    id: bet ? `${raw.id}:${bet}` : raw.id,
    sport: raw.sport_key,
    league: LEAGUES[raw.sport_key] ?? raw.sport_title ?? '',
    home: raw.home_team,
    away: raw.away_team,
    start: toMs(raw.commence_time),
  }
  return { ...event, outcomes: outcomesOf(event), exchanges: exchanges.filter(hasPrices) }
}

// A site's prices for both sides always add up to about this or more. Less
// means a result is missing, such as a draw, and would look like an arb.
const LEAST_TOTAL = 0.97

// Who wins. Sites that price a draw are never mixed with sites that don't,
// because the bets are settled differently.
export function parseResult(raw) {
  const exchanges = booksIn(raw).map((b) => {
    const market = marketIn(b, 'h2h')
    return {
      key: SITES[b.key],
      updated: toMs(market?.last_update ?? b.last_update),
      back: prices(market?.outcomes),
      lay: prices(marketIn(b, 'h2h_lay')?.outcomes),
    }
  })
  const teams = [raw.home_team, raw.away_team]
  const known = exchanges.filter((x) =>
    [x.back, x.lay].every((side) => Object.keys(side).every((o) => o === 'Draw' || teams.includes(o))),
  )
  const hasDraw = (x) => Boolean(x.back.Draw || x.lay.Draw)
  const complete = (x) => teams.every((t) => x.back[t]) && teams.reduce((sum, t) => sum + 1 / x.back[t].odds, 0) >= LEAST_TOTAL

  if (raw.sport_key?.startsWith('soccer_')) {
    const event = toEvent(raw, null, known)
    const priced = (o) => event.exchanges.some((x) => x.back[o] || x.lay[o])
    return event.outcomes.every(priced) ? [event] : []
  }
  return [
    toEvent(raw, null, known.filter((x) => !hasDraw(x) && complete(x))),
    toEvent(raw, 'draw', known.filter(hasDraw)),
  ].filter((event) => event.exchanges.length)
}

const isHalf = (line) => Math.abs(line % 1) === 0.5

// Over/unders and handicaps, one event per line. Whole-number lines are left
// out because a tie on the line gives the stakes back.
function parseLines(raw, marketKey) {
  const books = booksIn(raw)
  const totals = marketKey === 'totals'
  // Handicaps are grouped by the home side's line.
  const lineOf = (o) => (totals || o.name === raw.home_team ? o.point : -o.point)
  const outcomesAt = (b, line) => marketIn(b, marketKey)?.outcomes?.filter((o) => lineOf(o) === line)
  const lines = new Set(books.flatMap((b) => (marketIn(b, marketKey)?.outcomes ?? []).map(lineOf)))
  return [...lines].filter(isHalf).map((line) =>
    toEvent(
      raw,
      totals ? line : `h${line}`,
      books.map((b) => ({
        key: SITES[b.key],
        updated: toMs(marketIn(b, marketKey)?.last_update ?? b.last_update),
        back: prices(outcomesAt(b, line), (o) => `${o.name.trim()} ${!totals && o.point > 0 ? '+' : ''}${o.point}`),
        lay: {},
      })),
    ),
  )
}

export const parseTotals = (raw) => parseLines(raw, 'totals')
export const parseHandicaps = (raw) => parseLines(raw, 'spreads')

const parseAll = (body) => body.flatMap((raw) => [...parseResult(raw), ...parseTotals(raw), ...parseHandicaps(raw)])

export async function checkKey(key, fetcher = fetch) {
  if (await isLeaked(key)) throw new FeedError('That is the old key that anyone can see on GitHub. Get a new one and use that.')
  await get('/sports/', { apiKey: key }, fetcher)
}

const oddsParams = (key, markets = 'h2h', allSites = false) => ({
  apiKey: key,
  bookmakers: siteKeys(allSites).join(),
  markets,
  oddsFormat: 'decimal',
  includeBetLimits: 'true',
})

async function odds(key, league, markets, extra, fetcher, allSites) {
  const params = { ...oddsParams(key, markets, allSites), ...extra }
  const { body, creditsLeft } = await get(`/sports/${league}/odds/`, params, fetcher)
  return { events: parseAll(body), creditsLeft }
}

// The leagues above with the most games coming up. Looking this up is free.
export async function busiestLeagues({ key, now = Date.now(), count = DEFAULT_LEAGUES.length, fetcher = fetch }) {
  const { body: sports } = await get('/sports/', { apiKey: key }, fetcher)
  const active = Object.keys(LEAGUES).filter((id) => sports.some((s) => s.key === id && s.active !== false))
  const answers = await pool(active, async (id) => {
    const { body } = await get(`/sports/${id}/events/`, { apiKey: key }, fetcher)
    const starts = body.map((e) => toMs(e.commence_time))
    return { id, games: starts.filter((at) => at > now && at <= now + LOOKAHEAD_MS).length }
  })
  return answers
    .filter((a) => a.value?.games)
    .map((a) => a.value)
    .sort((a, b) => b.games - a.games)
    .slice(0, count)
    .map((a) => a.id)
}

// Each job is one league and one kind of bet, and costs `creditsEach` if there
// are games. `empty` lists the jobs that had games but no prices, and `failed`
// the leagues that couldn't be read, as { league, reason }.
export async function fetchPrices({ key, jobs, allSites = false, now = Date.now(), fetcher = fetch }) {
  const window = {
    commenceTimeFrom: isoSeconds(now),
    commenceTimeTo: isoSeconds(now + LOOKAHEAD_MS),
  }
  const byLeague = Map.groupBy(jobs, (job) => job.league)
  const answers = await pool([...byLeague], async ([league, wanted]) => {
    const markets = wanted.map((job) => job.market)
    const { events, creditsLeft } = await odds(key, league, markets.join(), window, fetcher, allSites)
    const priced = new Set(events.filter((e) => e.exchanges.length).map(feedMarket))
    return { events, creditsLeft, empty: wanted.filter((job) => !priced.has(job.market)) }
  })
  const ok = answers.filter((a) => a.value).map((a) => a.value)
  const failed = [...byLeague.keys()].flatMap((league, i) =>
    answers[i].error ? [{ league, reason: answers[i].error.message }] : [],
  )
  if (failed.length && !ok.length) throw answers[0].error
  const credits = ok.map((r) => r.creditsLeft).filter((c) => c != null)
  return {
    events: ok.flatMap((r) => r.events),
    empty: ok.flatMap((r) => r.empty),
    creditsLeft: credits.length ? Math.min(...credits) : null,
    failed,
  }
}

export async function fetchEvent({ key, event, fetcher = fetch }) {
  const { events, creditsLeft } = await odds(
    key, event.sport, feedMarket(event), { eventIds: gameOf(event) }, fetcher,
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
    events: parseAll(body.data ?? []),
    creditsLeft,
  }
}
