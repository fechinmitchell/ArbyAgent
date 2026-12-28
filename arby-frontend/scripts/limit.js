import { creditsEach } from '../src/core/feed.js'

// The most any one run may spend, whatever is asked for, and what it always
// leaves in the account.
export const MOST_A_RUN = 40
export const ALWAYS_LEAVE = 100

export const affordable = (asked, creditsLeft) =>
  Math.max(0, Math.min(asked, MOST_A_RUN, (creditsLeft ?? 0) - ALWAYS_LEAVE))

// Wraps `fetch` so that the requests sent can never cost more than `limit`.
// Each one is counted before it goes, so a retry counts again even if the feed
// didn't charge for the first try. Lookups are free. Past prices are refused.
export function limited(limit, fetcher = fetch) {
  let spent = 0
  const send = async (url, options) => {
    const { pathname, searchParams } = new URL(url)
    if (pathname.includes('/historical/')) throw new Error('Past prices are not allowed here.')
    if (pathname.endsWith('/odds/')) {
      const sites = searchParams.get('bookmakers').split(',').length
      const cost = searchParams.get('markets').split(',').length * creditsEach(sites > 10)
      if (spent + cost > limit) throw new Error('Over the credit limit.')
      spent += cost
    }
    return fetcher(url, options)
  }
  return { send, spent: () => spent }
}
