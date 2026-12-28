import { FeedError, get, LEAGUES, LOOKAHEAD_MS, pool } from './feed.js'
import { marketsFor, sportName } from './rules.js'

// Working out what there is to check, and taking turns so that a free key
// gets round every sport. A job is one league and one kind of bet, and costs
// one credit, or two with every site.

export const JOBS_PER_CHECK = 3
const EMPTY_WAIT_MS = 30 * 24 * 3600_000

const idOf = ({ league, market }) => `${league}/${market}`

export const jobsFor = (leagues, allKinds) =>
  leagues.flatMap((league) => (allKinds ? marketsFor(league) : ['h2h']).map((market) => ({ league, market })))

// The leagues in season, as { id, name, sport }. Free.
export async function leaguesInSeason({ key, fetcher = fetch }) {
  const { body, creditsLeft, creditsUsed } = await get('/sports/', { apiKey: key }, fetcher)
  const leagues = body
    .filter((s) => s.active !== false && !s.has_outrights && marketsFor(s.key).length)
    .map((s) => ({ id: s.key, name: LEAGUES[s.key] ?? s.title ?? s.key, sport: sportName(s.key) }))
  const quota = creditsLeft != null && creditsUsed != null ? creditsLeft + creditsUsed : null
  return { leagues, quota, creditsLeft }
}

// Every job with games in the next three days. Free.
export async function everyJob({ key, now = Date.now(), fetcher = fetch }) {
  const { leagues, quota, creditsLeft } = await leaguesInSeason({ key, fetcher })
  const answers = await pool(leagues, async ({ id }) => {
    const { body } = await get(`/sports/${id}/events/`, { apiKey: key }, fetcher)
    const starts = body.map((e) => Date.parse(e.commence_time))
    return { league: id, games: starts.filter((at) => at > now && at <= now + LOOKAHEAD_MS).length }
  })
  const found = answers.filter((a) => a.value?.games).map((a) => a.value)
  if (leagues.length && answers.every((a) => a.error)) throw answers[0].error ?? new FeedError('No leagues found.')
  const jobs = found.flatMap(({ league, games }) => marketsFor(league).map((market) => ({ league, market, games })))
  return { jobs, quota, creditsLeft }
}

// Whichever were checked longest ago. Among those never checked, who wins
// comes before other bets, and each sport's busiest league before its others.
export function nextJobs(jobs, checked, count = JOBS_PER_CHECK) {
  const place = new Map()
  const seen = {}
  for (const job of [...jobs].sort((a, b) => b.games - a.games)) {
    const group = `${sportName(job.league)}/${job.market}`
    seen[group] = (seen[group] ?? 0) + 1
    place.set(job, seen[group])
  }
  const order = (job) => [checked[idOf(job)] ?? 0, job.market === 'h2h' ? 0 : 1, place.get(job), -job.games]
  return [...jobs]
    .sort((a, b) => {
      const [x, y] = [order(a), order(b)]
      const i = x.findIndex((value, n) => value !== y[n])
      return i < 0 ? 0 : x[i] - y[i]
    })
    .slice(0, count)
    .map(({ league, market }) => ({ league, market }))
}

// Remembers when each was checked. One that had no prices waits a month, and
// one that failed keeps its place in the queue.
export function markChecked(checked, jobs, { empty, failed }, now) {
  const none = new Set(empty.map(idOf))
  const missed = new Set(failed.map((f) => f.league))
  const added = jobs.filter((job) => !missed.has(job.league)).map((job) => [idOf(job), now + (none.has(idOf(job)) ? EMPTY_WAIT_MS : 0)])
  return { ...checked, ...Object.fromEntries(added) }
}

export const checkCost = ({ autoLeagues, leagues, allKinds }) =>
  autoLeagues ? JOBS_PER_CHECK : jobsFor(leagues, allKinds).length

export async function chooseJobs({ autoLeagues, leagues, allKinds, oddsKey, checked }, options) {
  if (!autoLeagues) return jobsFor(leagues, allKinds)
  return nextJobs((await everyJob({ key: oddsKey, ...options })).jobs, checked)
}

// What to tell someone when some leagues couldn't be read, or null.
export function failureNotice(failed) {
  if (!failed.length) return null
  const names = failed.map(({ league }) => LEAGUES[league] ?? league.replace(/^[a-z]+_/, '').replaceAll('_', ' '))
  return {
    title: names.length > 3 ? `${names.length} leagues couldn't be checked.` : `Couldn't check ${names.join(', ')}.`,
    body: `${failed[0].reason} Everything else was checked.`,
  }
}
