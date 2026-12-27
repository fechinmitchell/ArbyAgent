import { createHash, timingSafeEqual } from 'node:crypto'
import { DEFAULT_LEAGUES, fetchPrices } from '../src/core/feed.js'

// Automatic price checks. Off until the Vercel project has ODDS_API_KEY,
// CRON_SECRET and a private Blob store. Nothing here can place a bet.

const FOLDER = 'checks/'
const NAME = /^\d{13}\.json$/

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })

const digest = (text) => createHash('sha256').update(text).digest()

function allowed(request, secret) {
  const sent = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  return timingSafeEqual(digest(sent), digest(secret))
}

// Run by Vercel's schedule, which sends CRON_SECRET. Saves one check.
export async function runCheck(request, { env, store, fetcher = fetch, now = Date.now() }) {
  if (!env.CRON_SECRET || !env.ODDS_API_KEY) return json({ error: 'Automatic checks are not set up.' }, 404)
  if (!allowed(request, env.CRON_SECRET)) return json({ error: 'Not allowed.' }, 401)
  try {
    const { events, leaguesFailed } = await fetchPrices({
      key: env.ODDS_API_KEY, leagues: DEFAULT_LEAGUES, now, fetcher,
    })
    await store.save(`${FOLDER}${now}.json`, JSON.stringify({ at: now, events }))
    return json({ saved: events.length, leaguesFailed })
  } catch (error) {
    console.error('Automatic check failed:', error.message)
    return json({ error: 'The check failed.' }, 502)
  }
}

// Read by the app. The caller proves who they are with the same odds key, so
// there is no second password. `?at=` returns one check, otherwise a list.
export async function readChecks(request, { env, store }) {
  if (!env.CRON_SECRET || !env.ODDS_API_KEY) return json({ error: 'Automatic checks are not set up.' }, 404)
  if (!allowed(request, env.ODDS_API_KEY)) return json({ error: 'Not allowed.' }, 401)
  const at = new URL(request.url).searchParams.get('at')
  if (at == null) {
    const names = (await store.list(FOLDER)).map((path) => path.slice(FOLDER.length))
    return json({ checks: names.filter((name) => NAME.test(name)).map((name) => Number.parseInt(name, 10)) })
  }
  if (!NAME.test(`${at}.json`)) return json({ error: 'No such check.' }, 404)
  const check = await store.read(`${FOLDER}${at}.json`)
  return check ? json(JSON.parse(check)) : json({ error: 'No such check.' }, 404)
}
