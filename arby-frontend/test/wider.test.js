import { createECDH, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateRequestDetails } from 'web-push'
import { handleAlerts } from '../server/alerts.js'
import { runCheck } from '../server/auto.js'
import { push as realPush } from '../server/push.js'
import { findArbs, worstProfit } from '../src/core/arb.js'
import { fromCsv, toCsv } from '../src/core/csv.js'
import { busiestLeagues, checkCost, fetchEvent, fetchPrices, parseTotals } from '../src/core/feed.js'
import { marketName } from '../src/core/market.js'
import { practiceWeek } from '../src/core/practice.js'
import { simulate } from '../src/core/simulate.js'
import { defaults, load } from '../src/core/store.js'

const NOW = 1_800_000_000_000
const HOUR = 3600_000
const commissions = { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 }
const options = { now: NOW, budget: 1000, minStake: 200, commissions }
const iso = (ms) => new Date(ms).toISOString()

const book = (key, back, lay = {}) => {
  const side = (o) => Object.fromEntries(Object.entries(o).map(([k, odds]) => [k, { odds, size: null }]))
  return { key, updated: NOW, back: side(back), lay: side(lay) }
}
const game = (...exchanges) => ({
  id: 'x', sport: 'basketball_nba', league: 'NBA', home: 'A', away: 'B', start: NOW + HOUR, outcomes: ['A', 'B'], exchanges,
})

describe('bookmakers', () => {
  const mixed = game(book('paddypower', { A: 2.3, B: 1.6 }), book('smarkets', { A: 2.1, B: 1.8 }, { A: 2.12, B: 1.9 }))

  it('are only used when asked for, and pay no commission', () => {
    expect(findArbs([mixed], options).arbs).toHaveLength(0)
    const [arb] = findArbs([mixed], { ...options, using: 'bookmakers' }).arbs
    expect(arb.legs.some((l) => l.exchange === 'paddypower' && l.side === 'back')).toBe(true)
    expect(arb.profit).toBeGreaterThan(0)
    expect(worstProfit(arb.legs, ['A', 'B'], commissions)).toBe(arb.profit)
  })

  it('leaves exchange-only arbs out of the bookmaker results', () => {
    const exchangesOnly = game(book('betfair', { A: 2.3, B: 1.7 }), book('smarkets', { A: 2, B: 1.9 }, { A: 2.1 }))
    expect(findArbs([exchangesOnly], options).arbs).toHaveLength(1)
    expect(findArbs([exchangesOnly], { ...options, using: 'bookmakers' }).arbs).toHaveLength(0)
  })

  it('can bet at two bookmakers, whichever have the best prices', () => {
    const three = game(book('betway', { A: 2.2, B: 1.7 }), book('unibet', { A: 1.8, B: 2.05 }), book('boylesports', { A: 1.9, B: 1.9 }))
    const [arb] = findArbs([three], { ...options, using: 'bookmakers' }).arbs
    expect(arb.legs.map((l) => l.exchange).sort()).toEqual(['betway', 'unibet'])
  })

  it('show up separately in the example week', () => {
    const settings = { money: 1000, perBet: 1000, betsPerDay: 5, minStake: 200, commissions }
    const run = simulate(practiceWeek(NOW), { ...settings, using: 'bookmakers' })
    expect(run.anyBookmaker).toBe(true)
    expect(run.all.bets.length).toBeGreaterThan(0)
    for (const bet of run.all.bets) expect(bet.legs.some((l) => l.exchange === 'paddypower')).toBe(true)
  })
})

const rawGame = (id, extra = {}) => ({
  id, sport_key: 'soccer_epl', home_team: 'Home', away_team: 'Away', commence_time: iso(NOW + HOUR), bookmakers: [], ...extra,
})
const totals = (...outcomes) => [
  { key: 'totals', last_update: iso(NOW), outcomes: outcomes.map(([name, point, price]) => ({ name, point, price })) },
]
const withGoals = rawGame('g1', {
  bookmakers: [
    { key: 'smarkets', last_update: iso(NOW), markets: totals(['Over', 2.5, 2.2], ['Under', 2.5, 1.75], ['Over', 3, 3], ['Under', 3, 3]) },
    { key: 'matchbook', last_update: iso(NOW), markets: totals(['Over', 2.5, 1.95], ['Under', 2.5, 2.0], ['Over', 3.5, 4], ['Under', 3.5, 1.3]) },
  ],
})

describe('over/under goals', () => {
  it('compares the same line only, and leaves out lines that can tie', () => {
    const events = parseTotals(withGoals)
    expect(events.map(marketName)).toEqual(['Over/under 2.5 goals', 'Over/under 3.5 goals'])
    const { arbs } = findArbs(events, options)
    expect(arbs).toHaveLength(1)
    expect(arbs[0].legs.map((l) => `${l.exchange} ${l.outcome}`)).toEqual(['smarkets Over 2.5', 'matchbook Under 2.5'])
  })

  it('survives being downloaded and loaded', () => {
    const checks = [{ at: NOW, events: parseTotals(withGoals) }]
    expect(fromCsv(toCsv(checks))).toEqual(checks)
  })

  it('is rechecked as the same line of the same game', async () => {
    let asked
    const fetcher = async (url) => {
      asked = new URL(url).searchParams
      return Response.json([withGoals])
    }
    const { event } = await fetchEvent({ key: 'k', event: parseTotals(withGoals)[0], fetcher })
    expect(event.id).toBe('g1:2.5')
    expect(asked.get('eventIds')).toBe('g1')
    expect(asked.get('markets')).toBe('totals')
  })

  it('is only paid for when turned on', async () => {
    const asked = []
    const fetcher = async (url) => (asked.push(new URL(url).searchParams.get('markets')), Response.json([]))
    await fetchPrices({ key: 'k', leagues: ['soccer_epl'], now: NOW, fetcher })
    await fetchPrices({ key: 'k', leagues: ['soccer_epl'], goals: true, now: NOW, fetcher })
    expect(asked).toEqual(['h2h', 'h2h,totals'])
    expect(checkCost(defaults())).toBe(3)
    expect(checkCost({ ...defaults(), goals: true })).toBe(6)
  })
})

// A feed with these games coming up, that counts paid requests.
function feedWith(upcoming, events = []) {
  const paid = []
  const fetcher = async (url) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/sports/')) return Response.json(Object.keys(upcoming).map((key) => ({ key, active: true })))
    const league = pathname.split('/')[3]
    if (pathname.endsWith('/events/')) return Response.json(upcoming[league].map((h) => ({ commence_time: iso(NOW + h * HOUR) })))
    paid.push(league)
    return Response.json(events.filter((e) => e.sport_key === league))
  }
  return { fetcher, paid }
}

describe('choosing leagues', () => {
  it('takes the busiest over the next three days, without spending a credit', async () => {
    const { fetcher, paid } = feedWith({
      soccer_epl: [1], soccer_spl: [1, 2, 3], basketball_nba: [1, 2], soccer_france_ligue_two: [100, 101, 102, 103],
      soccer_efl_champ: [5, 6, 7, 8], handball: [1, 2, 3, 4, 5],
    })
    expect(await busiestLeagues({ key: 'k', now: NOW, fetcher })).toEqual(['soccer_efl_champ', 'soccer_spl', 'basketball_nba'])
    expect(paid).toEqual([])
  })

  it("keeps an older version's own choice of leagues", () => {
    const saved = (leagues) => load({ getItem: () => JSON.stringify({ leagues }) }).autoLeagues
    expect(saved(['soccer_spl'])).toBe(false)
    expect(saved(defaults().leagues)).toBe(true)
  })
})

describe('phone alerts', () => {
  const env = { ODDS_API_KEY: 'odds', CRON_SECRET: 'cron' }
  const fakeStore = () => {
    const files = new Map()
    return {
      files,
      save: async (path, body) => {
        if (files.has(path)) throw new Error('exists')
        files.set(path, body)
      },
      replace: async (path, body) => files.set(path, body),
      remove: async (path) => files.delete(path),
      read: async (path) => files.get(path) ?? null,
      list: async (prefix) => [...files.keys()].filter((p) => p.startsWith(prefix)),
    }
  }
  const fakePush = (fail) => {
    const sent = []
    return { sent, newKeys: () => ({ publicKey: 'pub', privateKey: 'secret' }), send: async (to, message) => {
      if (fail) throw Object.assign(new Error('no'), { statusCode: fail })
      sent.push(message)
    } }
  }
  const subscription = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' } }
  const phone = { subscription, budget: 1000, minStake: 200, commissions }
  const call = (method, body, tools, secret = 'odds') =>
    handleAlerts(
      new Request('https://x.test/api/alerts', { method, headers: { authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) }),
      { env, ...tools },
    )
  const cron = (tools, now = NOW) =>
    runCheck(new Request('https://x.test/api/check', { headers: { authorization: 'Bearer cron' } }), { env, now, ...tools })
  const h2h = (key, home, draw, away) => ({
    key, last_update: iso(NOW),
    markets: [{ key: 'h2h', last_update: iso(NOW), outcomes: [['Home', home], ['Draw', draw], ['Away', away]].map(([name, price]) => ({ name, price })) }],
  })
  const arbGame = rawGame('g2', { bookmakers: [h2h('smarkets', 2.5, 3.6, 3.2), h2h('matchbook', 2.3, 3.9, 3.4)] })

  it('are private, and never give out the signing key', async () => {
    const tools = { store: fakeStore(), push: fakePush() }
    expect((await call('GET', null, tools, 'wrong')).status).toBe(401)
    expect(await (await call('GET', null, tools)).json()).toEqual({ publicKey: 'pub' })
    expect((await handleAlerts(new Request('https://x.test/'), { env: {}, ...tools })).status).toBe(404)
  })

  it('refuse addresses that are not a phone push service', async () => {
    const tools = { store: fakeStore(), push: fakePush() }
    for (const endpoint of ['http://web.push.apple.com/a', 'https://evil.test/?.push.apple.com', 'https://xfcm.googleapis.com/a', 'nope'])
      expect((await call('POST', { ...phone, subscription: { ...subscription, endpoint } }, tools)).status).toBe(400)
    expect(await tools.store.list('alerts/')).toEqual([])
  })

  it('go out when a check finds an exchange arb, until turned off', async () => {
    const tools = { store: fakeStore(), push: fakePush(), ...feedWith({ soccer_epl: [1] }, [arbGame]) }
    await call('POST', { ...phone, hello: true }, tools)
    expect(tools.push.sent.map((m) => m.title)).toEqual(['Alerts are on'])
    expect(await (await cron(tools)).json()).toMatchObject({ saved: 1, alerted: 1 })
    expect(tools.push.sent[1].title).toMatch(/^Bet found: \+€0\.\d\d$/)
    await call('DELETE', { endpoint: subscription.endpoint }, tools)
    expect(await (await cron(tools, NOW + 1)).json()).toMatchObject({ alerted: 0 })
  })

  it('stay quiet when there is nothing', async () => {
    const tools = { store: fakeStore(), push: fakePush(), ...feedWith({ soccer_epl: [1] }, [rawGame('g3', { bookmakers: [h2h('smarkets', 2, 3, 3)] })]) }
    await call('POST', phone, tools)
    expect(await (await cron(tools)).json()).toMatchObject({ saved: 1, alerted: 0 })
    expect(tools.push.sent).toEqual([])
  })

  it('forget a phone that has gone, and still save the check', async () => {
    const tools = { store: fakeStore(), push: fakePush(410), ...feedWith({ soccer_epl: [1] }, [arbGame]) }
    await call('POST', phone, tools)
    expect(await (await cron(tools)).json()).toMatchObject({ saved: 1, alerted: 0 })
    expect(await tools.store.list('alerts/')).toEqual([])
    expect((await call('POST', { ...phone, hello: true }, tools)).status).toBe(502)
  })

  it('look at the same leagues again an hour later, then choose afresh', async () => {
    const store = fakeStore()
    const push = fakePush()
    await cron({ store, push, ...feedWith({ soccer_epl: [1] }) })
    const later = feedWith({ soccer_epl: [10], soccer_spl: [10, 11] })
    await cron({ store, push, ...later }, NOW + HOUR)
    expect(later.paid).toEqual(['soccer_epl'])
    await cron({ store, push, ...later }, NOW + 6 * HOUR)
    expect(later.paid.slice(1).sort()).toEqual(['soccer_epl', 'soccer_spl'])
  })

  it('can be encrypted and signed the way phones need', () => {
    const phoneKeys = createECDH('prime256v1')
    phoneKeys.generateKeys()
    const keys = { p256dh: phoneKeys.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }
    const request = generateRequestDetails({ endpoint: subscription.endpoint, keys }, 'hi', {
      vapidDetails: { subject: 'https://arby-agent.vercel.app', ...realPush.newKeys() }, TTL: 900,
    })
    expect(request.headers['Content-Encoding']).toBe('aes128gcm')
    expect(request.headers.Authorization).toMatch(/^vapid t=/)
  })
})
