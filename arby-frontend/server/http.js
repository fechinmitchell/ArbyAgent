import { createHash, timingSafeEqual } from 'node:crypto'
import { LEAKED_KEY_HASH } from '../src/core/leaked.js'

export const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })

const digest = (text) => createHash('sha256').update(text).digest()

// These two are the only things keeping strangers out, so a password short
// enough to guess, or the odds key that is already public, counts as not set up.
const SHORTEST_SECRET = 16

export function isSetUp({ CRON_SECRET, ODDS_API_KEY }) {
  if (!CRON_SECRET || !ODDS_API_KEY) return false
  const problem =
    CRON_SECRET.length < SHORTEST_SECRET
      ? `CRON_SECRET needs at least ${SHORTEST_SECRET} characters.`
      : digest(ODDS_API_KEY).toString('hex') === LEAKED_KEY_HASH &&
        'ODDS_API_KEY is the old key from the public git history. Use a new one.'
  if (problem) console.error(`Automatic checks are off: ${problem}`)
  return !problem
}

export function allowed(request, secret) {
  const sent = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  return timingSafeEqual(digest(sent), digest(secret))
}
