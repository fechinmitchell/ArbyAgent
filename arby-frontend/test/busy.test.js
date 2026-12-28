import { afterEach, describe, expect, it } from 'vitest'
import { everyJob, failureNotice, markChecked, nextJobs } from '../src/core/coverage.js'
import { fetchPrices, pacing } from '../src/core/feed.js'

const NOW = 1_800_000_000_000
const busy = () => new Response('{"error_code":"EXCEEDED_FREQ_LIMIT"}', { status: 429 })
const leagueIn = (url) => new URL(url).pathname.split('/')[3]
const jobs = ['soccer_epl', 'soccer_fa_cup'].map((league) => ({ league, market: 'h2h' }))

describe('when the feed is busy', () => {
  const settings = { ...pacing }
  afterEach(() => Object.assign(pacing, settings))

  it('tries once more, and then has everything', async () => {
    const tries = {}
    const fetcher = async (url) => {
      const league = leagueIn(url)
      tries[league] = (tries[league] ?? 0) + 1
      if (league === 'soccer_epl' && tries[league] === 1) return busy()
      if (league === 'soccer_fa_cup' && tries[league] === 1) throw new TypeError('connection lost')
      return Response.json([])
    }
    expect((await fetchPrices({ key: 'k', jobs, now: NOW, fetcher })).failed).toEqual([])
    expect(tries).toEqual({ soccer_epl: 2, soccer_fa_cup: 2 })
  })

  it('does not retry a wrong key', async () => {
    let calls = 0
    const fetcher = async () => (calls++, new Response('{}', { status: 401 }))
    await expect(fetchPrices({ key: 'k', jobs: jobs.slice(0, 1), now: NOW, fetcher })).rejects.toThrow("isn't working")
    expect(calls).toBe(1)
  })

  it('names the league and the reason, and checks it first next time', async () => {
    const fetcher = async (url) => (leagueIn(url) === 'soccer_fa_cup' ? busy() : Response.json([]))
    const result = await fetchPrices({ key: 'k', jobs, now: NOW, fetcher })
    expect(failureNotice(result.failed)).toEqual({
      title: "Couldn't check FA Cup.",
      body: 'Too many checks at once. Wait a minute and try again. Everything else was checked.',
    })
    const checked = markChecked({}, jobs, result, NOW)
    expect(nextJobs(jobs.map((j) => ({ ...j, games: 1 })), checked, 1)).toEqual([jobs[1]])
    expect(failureNotice([])).toBeNull()
  })

  it('stays under 30 requests a second', async () => {
    pacing.gapMs = settings.gapMs || 60
    const started = []
    const leagues = Array.from({ length: 12 }, (_, i) => ({ key: `soccer_l${i}`, active: true }))
    const fetcher = async (url) => {
      started.push(performance.now())
      return Response.json(url.includes('/events/') ? [] : leagues)
    }
    await everyJob({ key: 'k', now: NOW, fetcher })
    expect(started).toHaveLength(13)
    expect(started.at(-1) - started[0]).toBeGreaterThan(12 * (1000 / 30))
  })
})
