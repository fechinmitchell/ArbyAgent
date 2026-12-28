import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bestForEvent, findArbs, profitByOutcome, totalRisk } from '../src/core/arb.js'
import { fetchPrices, parseResult } from '../src/core/feed.js'
import { practicePrices, practiceRecheck } from '../src/core/practice.js'
import { makeSafe, recheck } from '../src/core/safety.js'
import { addSpotted, defaults, load, placeBet, PRACTICE_GAME_MS, wallet } from '../src/core/store.js'

const NOW = 1_800_000_000_000
const commissions = { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 }
const options = { now: NOW, budget: 1000, minStake: 200, commissions }

const exchange = (key, back, lay = {}, extra = {}) => {
  const quote = (o) => Object.fromEntries(Object.entries(o).map(([k, odds]) => [k, { odds, size: null }]))
  return { key, updated: NOW, back: quote(back), lay: quote(lay), ...extra }
}
const twoWay = (...exchanges) => ({
  id: 'x', sport: 'basketball_nba', home: 'A', away: 'B', start: NOW + 3600_000, outcomes: ['A', 'B'], exchanges,
})

describe('profit', () => {
  it('matches a back and lay worked by hand', () => {
    const legs = [
      { exchange: 'betfair', side: 'back', outcome: 'A', odds: 2.3, stake: 1000 },
      { exchange: 'smarkets', side: 'lay', outcome: 'A', odds: 2.1, stake: 1000 },
    ]
    // A wins: 1300 less 5% = 1235, minus 1100. B wins: 1000 less 2% = 980, minus 1000.
    expect(profitByOutcome(legs, ['A', 'B'], commissions)).toEqual({ A: 135, B: -20 })
    expect(totalRisk(legs)).toBe(2100)
  })

  it('charges commission on the net win when one exchange holds two legs', () => {
    const legs = [
      { exchange: 'betfair', side: 'back', outcome: 'A', odds: 3, stake: 100 },
      { exchange: 'betfair', side: 'back', outcome: 'B', odds: 3, stake: 100 },
    ]
    expect(profitByOutcome(legs, ['A', 'B'], commissions).A).toBe(95)
  })
})

describe('findArbs', () => {
  it('only reports arbs that profit on every result, within budget', () => {
    const { arbs } = findArbs(practicePrices(1, NOW), options)
    expect(arbs).toHaveLength(3)
    for (const arb of arbs) {
      expect(arb.risk).toBeLessThanOrEqual(1000)
      expect(totalRisk(arb.legs)).toBe(arb.risk)
      const profits = Object.values(profitByOutcome(arb.legs, arb.event.outcomes, commissions))
      expect(Math.min(...profits)).toBe(arb.profit)
      expect(arb.profit).toBeGreaterThan(0)
      // Every result should pay nearly the same.
      expect(Math.max(...profits) - arb.profit).toBeLessThan(15)
    }
  })

  it('rejects a gap that commission wipes out', () => {
    const event = twoWay(exchange('betfair', { A: 2.1, B: 1.8 }), exchange('matchbook', { A: 2, B: 1.95 }))
    expect(1 / 2.1 + 1 / 1.95).toBeLessThan(1)
    const result = findArbs([event], options)
    expect(result.arbs).toHaveLength(0)
    expect(result.closest.margin).toBeLessThan(0)
  })

  it('ignores stale prices, started games and unbelievable margins', () => {
    const good = [exchange('betfair', { A: 2.2, B: 1.8 }), exchange('matchbook', { A: 2, B: 2 })]
    expect(findArbs([twoWay(...good)], options).arbs).toHaveLength(1)
    const stale = { ...good[1], updated: NOW - 10 * 60_000 }
    expect(findArbs([twoWay(good[0], stale)], options).arbs).toHaveLength(0)
    expect(findArbs([{ ...twoWay(...good), start: NOW }], options).arbs).toHaveLength(0)
    const silly = twoWay(exchange('betfair', { A: 5, B: 1.8 }), exchange('matchbook', { A: 2, B: 5 }))
    expect(findArbs([silly], options)).toMatchObject({ arbs: [], suspicious: 1 })
  })

  it('says how much money is needed when a leg is under the minimum bet', () => {
    const event = twoWay(exchange('betfair', { A: 11, B: 1.05 }), exchange('matchbook', { A: 8, B: 1.15 }))
    const { arbs, needMoreMoney } = findArbs([event], options)
    expect(arbs).toHaveLength(0)
    const needed = needMoreMoney[0].budgetNeeded
    expect(needed).toBeGreaterThan(1000)
    expect(findArbs([event], { ...options, budget: needed }).arbs).toHaveLength(1)
  })

  it('shrinks stakes to what is available', () => {
    const small = exchange('matchbook', { A: 2, B: 2 })
    small.back.B.size = 300
    const [arb] = findArbs([twoWay(exchange('betfair', { A: 2.2, B: 1.8 }), small)], options).arbs
    expect(arb.limitedBySize).toBe(true)
    expect(arb.legs.find((l) => l.outcome === 'B').stake).toBeLessThanOrEqual(300)
  })
})

describe('recheck', () => {
  const checks = { ...options, allowed: 500 }
  it('spots a price that moved away, and passes one that held', () => {
    const events = practicePrices(1, NOW)
    const statuses = Object.fromEntries(
      findArbs(events, options).arbs.map((arb) => makeSafe(arb, checks)).map((arb) => [
        arb.event.home,
        recheck(arb, practiceRecheck(arb.event, NOW), checks).status,
      ]),
    )
    expect(statuses).toEqual({ 'Harbour Town': 'ok', 'Milltown Rovers': 'ok', Eastfield: 'gone' })
  })

  it('asks again when the arb is still there but worse', () => {
    const deep = (x) => ({ ...x, ...Object.fromEntries(['back', 'lay'].map((side) => [side, Object.fromEntries(Object.entries(x[side]).map(([k, q]) => [k, { ...q, size: 50_000 }]))])) })
    const at = (odds) =>
      twoWay(
        deep(exchange('betfair', { A: odds, B: 1.8 }, { A: 2.3, B: 1.85 })),
        deep(exchange('matchbook', { A: 2, B: 2 }, { A: 2.1, B: 2.1 })),
      )
    const shown = makeSafe(findArbs([at(2.25)], options).arbs[0], checks)
    expect(recheck(shown, at(2.2), checks).status).toBe('changed')
    expect(recheck(shown, null, checks).status).toBe('gone')
  })
})

describe('feed', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/odds-2024-10-06.json', import.meta.url)))

  it('reads real saved data, including lay prices', () => {
    const events = raw.flatMap(parseResult)
    expect(events.length).toBeGreaterThan(0)
    expect(events.some((e) => e.exchanges.some((x) => Object.keys(x.lay).length))).toBe(true)
    for (const e of events) expect(bestForEvent(e, options)?.margin ?? 0).toBeLessThan(0.1)
  })

  it('drops a football match with no draw price', () => {
    const outcomes = [{ name: 'A', price: 3 }, { name: 'B', price: 3 }]
    const event = {
      id: '1', sport_key: 'soccer_epl', home_team: 'A', away_team: 'B', commence_time: '2027-01-01T15:00:00Z',
      bookmakers: [{ key: 'matchbook', last_update: '2027-01-01T12:00:00Z', markets: [{ key: 'h2h', outcomes }] }],
    }
    expect(parseResult(event)).toEqual([])
  })

  const reply = (body, status = 200, headers = {}) =>
    async () => new Response(JSON.stringify(body), { status, headers })
  const ask = (fetcher) => fetchPrices({ key: 'k', jobs: [{ league: 'soccer_epl', market: 'h2h' }], now: NOW, fetcher })

  it('explains feed failures in plain words', async () => {
    await expect(ask(reply({}, 401))).rejects.toThrow("isn't working")
    await expect(ask(reply({ error_code: 'OUT_OF_USAGE_CREDITS' }, 401))).rejects.toThrow('used all this month')
    await expect(ask(async () => { throw new TypeError('x') })).rejects.toThrow("Couldn't reach")
  })

  it('asks for the three exchanges and reports credits left', async () => {
    let asked
    const result = await ask(async (url) => {
      asked = new URL(url)
      return reply(raw, 200, { 'x-requests-remaining': '497' })()
    })
    expect(asked.searchParams.get('bookmakers')).toMatch(/^betfair_ex_eu,matchbook,smarkets,paddypower/)
    // Eleven or more would cost twice as much.
    expect(asked.searchParams.get('bookmakers').split(',')).toHaveLength(10)
    expect(asked.searchParams.get('commenceTimeFrom')).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    expect(result.creditsLeft).toBe(497)
  })
})

describe('pretend money', () => {
  it('ties money up until the game ends, then adds the profit', () => {
    const [arb] = findArbs(practicePrices(1, NOW), options).arbs
    let state = addSpotted(defaults(), [arb], NOW)
    state = placeBet(addSpotted(state, [arb], NOW), arb, NOW)
    expect(state.books.practice.spotted).toHaveLength(1)
    expect(wallet(state, NOW)).toMatchObject({ free: 1000 - arb.risk, toCome: arb.profit, profit: 0 })
    expect(() => placeBet(state, arb, NOW)).toThrow('Not enough')
    expect(wallet(state, NOW + PRACTICE_GAME_MS)).toMatchObject({ free: 1000 + arb.profit, tiedUp: 0 })
    expect(state.books.real.bets).toHaveLength(0)
  })

  it('starts clean when storage is missing or broken', () => {
    expect(load({ getItem: () => 'not json' })).toEqual(defaults())
    expect(load({ getItem: () => null })).toEqual(defaults())
    expect(load(undefined)).toEqual(defaults())
  })

  it('opens what an older version saved', () => {
    const old = { ...defaults(), startingMoney: 2000 }
    delete old.sim
    expect(load({ getItem: () => JSON.stringify(old) })).toEqual({ ...defaults(), startingMoney: 2000 })
  })
})
