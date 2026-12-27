import { fetchPast, FeedError } from './feed.js'

// Hours of the day worth checking, in local time.
const FIRST_HOUR = 9
const LAST_HOUR = 22
const CREDITS_PER_REQUEST = 10
const AT_ONCE = 4

export function pastTimes(days, now) {
  const times = []
  for (let back = days; back >= 0; back--) {
    for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++) {
      const date = new Date(now)
      date.setDate(date.getDate() - back)
      date.setHours(hour, 0, 0, 0)
      const at = date.getTime()
      if (at >= now - days * 24 * 3600_000 && at < now - 10 * 60_000) times.push(at)
    }
  }
  return times
}

// The most a run can cost. Leagues with no games at a given time are free.
export const pastCost = (days, leagueCount, now) =>
  pastTimes(days, now).length * leagueCount * CREDITS_PER_REQUEST

// Downloads one snapshot per hour. Whatever arrived before a problem or a
// cancel is kept, because it has already been paid for.
export async function downloadPast({ key, leagues, days, now, onProgress, signal, fetcher = fetch }) {
  const times = pastTimes(days, now)
  const jobs = times.flatMap((at) => leagues.map((league) => ({ at, league })))
  const byTime = new Map()
  let done = 0
  let next = 0
  let problem = null
  let creditsLeft = null

  async function worker() {
    while (next < jobs.length && !problem && !signal?.aborted) {
      const { at, league } = jobs[next++]
      try {
        const past = await fetchPast({ key, league, at, fetcher })
        const slot = byTime.get(at) ?? { at: 0, events: [] }
        slot.at = Math.max(slot.at, past.at)
        slot.events.push(...past.events)
        byTime.set(at, slot)
        if (past.creditsLeft != null) creditsLeft = Math.min(creditsLeft ?? Infinity, past.creditsLeft)
        done += 1
        onProgress?.(done / jobs.length)
      } catch (error) {
        problem ??= error instanceof FeedError ? error : new FeedError('Something went wrong reading past prices.')
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))

  const snapshots = [...byTime.values()].sort((a, b) => a.at - b.at)
  if (problem && !snapshots.length) throw problem
  return { snapshots, creditsLeft, complete: done === jobs.length, problem: problem?.message ?? null }
}
