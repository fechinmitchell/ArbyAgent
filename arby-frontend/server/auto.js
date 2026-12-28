import { everyJob, JOBS_PER_CHECK, markChecked, nextJobs } from '../src/core/coverage.js'
import { fetchPrices } from '../src/core/feed.js'
import { sendAlerts } from './alerts.js'
import { allowed, isSetUp, json } from './http.js'

// Automatic price checks. Off until the Vercel project has ODDS_API_KEY,
// CRON_SECRET and a private Blob store. Nothing here can place a bet.

const FOLDER = 'checks/'
const NAME = /^\d{13}\.json$/

// Checks run in pairs about an hour apart, to see whether an arb was still
// there. The second one has to look at the same things as the first.
const PAIR_MS = 2 * 3600_000
// When each league and kind of bet was last checked.
const TURNS = 'turns.json'

// Four checks a day use up to three quarters of the plan, whatever its size:
// 3 credits a check on the free 500, and 120 on 20,000.
const CHECKS_A_MONTH = 4 * 31
const creditsPerCheck = (quota) =>
  Math.max(JOBS_PER_CHECK, Math.floor(((quota ?? 0) * 0.75) / CHECKS_A_MONTH))

const savedTimes = async (store) =>
  (await store.list(FOLDER))
    .map((path) => path.slice(FOLDER.length))
    .filter((name) => NAME.test(name))
    .map((name) => Number.parseInt(name, 10))

async function jobsToCheck({ store, key, now, fetcher, turns }) {
  const last = Math.max(0, ...(await savedTimes(store)))
  const earlier = now - last < PAIR_MS ? JSON.parse(await store.read(`${FOLDER}${last}.json`)) : null
  if (earlier?.jobs?.length && !earlier.second) return { jobs: earlier.jobs, second: true }
  const { jobs, quota } = await everyJob({ key, now, fetcher })
  return { jobs: nextJobs(jobs, turns, creditsPerCheck(quota)), second: false }
}

// Run by Vercel's schedule, which sends CRON_SECRET. Saves one check, then
// sends phone alerts for anything it found.
export async function runCheck(request, { env, store, push, fetcher = fetch, now = Date.now() }) {
  if (!isSetUp(env)) return json({ error: 'Automatic checks are not set up.' }, 404)
  if (!allowed(request, env.CRON_SECRET)) return json({ error: 'Not allowed.' }, 401)
  try {
    const key = env.ODDS_API_KEY
    const turns = JSON.parse((await store.read(TURNS)) ?? '{}')
    const { jobs, second } = await jobsToCheck({ store, key, now, fetcher, turns })
    const { events, empty, failed } = await fetchPrices({ key, jobs, now, fetcher })
    await store.save(`${FOLDER}${now}.json`, JSON.stringify({ at: now, jobs, second, events }))
    await store.replace(TURNS, JSON.stringify(markChecked(turns, jobs, { empty, failed }, now)))
    const alerted = await sendAlerts({ store, push, events, now }).catch((error) => {
      console.error('Alerts failed:', error.message)
      return 0
    })
    return json({ saved: events.length, leaguesFailed: failed.length, alerted })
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
