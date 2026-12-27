import { createHash, timingSafeEqual } from 'node:crypto'

export const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })

export const isSetUp = (env) => Boolean(env.CRON_SECRET && env.ODDS_API_KEY)

const digest = (text) => createHash('sha256').update(text).digest()

export function allowed(request, secret) {
  const sent = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  return timingSafeEqual(digest(sent), digest(secret))
}
