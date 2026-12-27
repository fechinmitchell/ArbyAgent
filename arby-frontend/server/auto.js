import { busiestLeagues, fetchPrices } from '../src/core/feed.js'
import { sendAlerts } from './alerts.js'
import { allowed, isSetUp, json } from './http.js'

// Automatic price checks. Off until the Vercel project has ODDS_API_KEY,
// CRON_SECRET and a private Blob store. Nothing here can place a bet.

const FOLDER = 'checks/'
const NAME = /^\d{13}\.json$/

// Checks run in pairs about an hour apart, to see whether an arb was still
// there. The second one has to look at the same leagues as the first.
const PAIR_MS = 2 * 3600_000

const savedTimes = async (store) =>
  (await store.list(FOLDER))
    .map((path) => path.slice(FOLDER.length))
    .filter((name) => NAME.test(name))
    .map((name) => Number.parseInt(name, 10))

async function leaguesToCheck({ store, key, now, fetcher }) {
  const last = Math.max(0, ...(await savedTimes(store)))
  const earlier = now - last < PAIR_MS ? JSON.parse(await store.read(`${FOLDER}${last}.json`)) : null
  return earlier?.leagues?.length ? earlier.leagues : busiestLeagues({ key, now, fetcher })
}

// Run by Vercel's schedule, which sends CRON_SECRET. Saves one check, then
// sends phone alerts for anything it found.
export async function runCheck(request, { env, store, push, fetcher = fetch, now = Date.now() }) {
  if (!isSetUp(env)) return json({ error: 'Automatic checks are not set up.' }, 404)
  if (!allowed(request, env.CRON_SECRET)) return json({ error: 'Not allowed.' }, 401)
  try {
    const key = env.ODDS_API_KEY
    const leagues = await leaguesToCheck({ store, key, now, fetcher })
    const { events, leaguesFailed } = await fetchPrices({ key, leagues, now, fetcher })
    await store.save(`${FOLDER}${now}.json`, JSON.stringify({ at: now, leagues, events }))
    const alerted = await sendAlerts({ store, push, events, now }).catch((error) => {
      console.error('Alerts failed:', error.message)
      return 0
    })
    return json({ saved: events.length, leaguesFailed, alerted })
  } catch (error) {
    console.error('Automatic check failed:', error.message)
    return json({ error: 'The check failed.' }, 502)
  }
}

// Read by the app. The caller proves who they are with the same odds key, so
// there is no second password. `?at=` returns one check, otherwise a list.
export async function readChecks(request, { env, store }) {
  if (!isSetUp(env)) return json({ error: 'Automatic checks are not set up.' }, 404)
  if (!allowed(request, env.ODDS_API_KEY)) return json({ error: 'Not allowed.' }, 401)
  const at = new URL(request.url).searchParams.get('at')
  if (at == null) return json({ checks: await savedTimes(store) })
  if (!NAME.test(`${at}.json`)) return json({ error: 'No such check.' }, 404)
  const check = await store.read(`${FOLDER}${at}.json`)
  return check ? json(JSON.parse(check)) : json({ error: 'No such check.' }, 404)
}
