import { createHash } from 'node:crypto'
import { EXCHANGES, findArbs } from '../src/core/arb.js'
import { euro } from '../src/format.js'
import { allowed, isSetUp, json } from './http.js'

// Phone alerts. Each phone that turns them on is saved in the private store
// with the money and fees to judge arbs by.

const FOLDER = 'alerts/'
const KEYS = 'alert-keys.json'
const MOST_PHONES = 10
const PUSH_HOSTS = /(^fcm\.googleapis\.com|\.push\.apple\.com|\.push\.services\.mozilla\.com|\.notify\.windows\.com)$/

const pathFor = (endpoint) => `${FOLDER}${createHash('sha256').update(endpoint).digest('hex')}.json`

// Made once and kept, because phones only accept alerts signed with the keys
// they signed up with.
async function signingKeys(store, push) {
  const saved = await store.read(KEYS)
  if (saved) return JSON.parse(saved)
  try {
    // Fails if another request got there first, and then theirs is used.
    await store.save(KEYS, JSON.stringify(push.newKeys()))
  } catch (error) {
    if (!(await store.read(KEYS))) throw error
  }
  return JSON.parse(await store.read(KEYS))
}

function readPhone(body) {
  const { endpoint, keys } = body?.subscription ?? {}
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null
  if (url?.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname)) return null
  if (typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') return null
  const { budget, minStake, commissions } = body
  const fees = Object.keys(EXCHANGES).map((id) => [id, commissions?.[id]])
  if (![budget, minStake].every((n) => Number.isInteger(n) && n > 0)) return null
  if (!fees.every(([, fee]) => fee >= 0 && fee <= 0.2)) return null
  return {
    subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
    budget, minStake, commissions: Object.fromEntries(fees),
  }
}

// GET gives the public key, POST saves a phone, DELETE forgets one. The caller
// proves who they are with the same odds key the app already has.
export async function handleAlerts(request, { env, store, push }) {
  if (!isSetUp(env)) return json({ error: 'Automatic checks are not set up.' }, 404)
  if (!allowed(request, env.ODDS_API_KEY)) return json({ error: 'Not allowed.' }, 401)
  const keys = await signingKeys(store, push)
  if (request.method === 'GET') return json({ publicKey: keys.publicKey })

  const body = await request.json().catch(() => null)
  if (request.method === 'DELETE') {
    if (typeof body?.endpoint === 'string') await store.remove(pathFor(body.endpoint))
    return json({ on: false })
  }
  const phone = readPhone(body)
  if (!phone) return json({ error: "That phone's details weren't right." }, 400)
  const path = pathFor(phone.subscription.endpoint)
  const others = (await store.list(FOLDER)).filter((p) => p !== path)
  if (others.length >= MOST_PHONES) return json({ error: 'Too many phones have alerts on.' }, 409)
  if (body.hello) {
    try {
      await push.send(phone.subscription, { title: 'Alerts are on', body: "Arby will tell you when it finds a bet." }, keys)
    } catch (error) {
      console.error('First alert failed:', error.message)
      return json({ error: "The first alert didn't go through." }, 502)
    }
  }
  await store.replace(path, JSON.stringify(phone))
  return json({ on: true })
}

function message(arbs) {
  const [{ event, profit }] = arbs
  return {
    title: arbs.length === 1 ? `Bet found: +${euro(profit)}` : `${arbs.length} bets found, best +${euro(profit)}`,
    body: `${event.home} v ${event.away}. Prices move fast, so open Arby and check again.`,
  }
}

// Exchange arbs only, the same ones the Find tab would show.
export async function sendAlerts({ store, push, events, now }) {
  const paths = await store.list(FOLDER)
  if (!paths.length) return 0
  const keys = await signingKeys(store, push)
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      const { subscription, ...options } = JSON.parse(await store.read(path))
      const { arbs } = findArbs(events, { ...options, now })
      if (!arbs.length) return false
      try {
        await push.send(subscription, message(arbs), keys)
        return true
      } catch (error) {
        // The phone turned alerts off or deleted the app.
        if (error.statusCode === 404 || error.statusCode === 410) await store.remove(path)
        throw error
      }
    }),
  )
  for (const { reason } of results) if (reason) console.error('Alert not sent:', reason.message)
  return results.filter((r) => r.value).length
}
