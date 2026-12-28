import { describe, expect, it } from 'vitest'
import { runCheck } from '../server/auto.js'
import { findArbs } from '../src/core/arb.js'
import { checkCost, everyJob, jobsFor, markChecked, nextJobs } from '../src/core/coverage.js'
import { fromCsv, toCsv } from '../src/core/csv.js'
import { fetchPrices, parseHandicaps, parseResult } from '../src/core/feed.js'
import { kindOf, marketName } from '../src/core/market.js'
import { simulate } from '../src/core/simulate.js'
import { defaults } from '../src/core/store.js'

const NOW = 1_800_000_000_000
const HOUR = 3600_000
const iso = (ms) => new Date(ms).toISOString()
const commissions = { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 }
const options = { now: NOW, budget: 1000, minStake: 200, commissions }

// A feed game from { site: { Name: price } } or, for lines, { site: [[name, point, price]] }.
const raw = (sport, sites, key = 'h2h') => ({
  id: 'g', sport_key: sport, sport_title: 'League', home_team: 'A', away_team: 'B', commence_time: iso(NOW + HOUR),
  bookmakers: Object.entries(sites).map(([site, prices]) => ({
    key: site, last_update: iso(NOW),
    markets: [{
      key, last_update: iso(NOW),
      outcomes: Array.isArray(prices)
        ? prices.map(([name, point, price]) => ({ name, point, price }))
        : Object.entries(prices).map(([name, price]) => ({ name, price })),
    }],
  })),
})
const arbs = (events, extra) => findArbs(events, { ...options, ...extra }).arbs

describe('sports that settle differently', () => {
  const prices = (one, two) => ({ [one]: { A: 2.3, B: 1.72 }, [two]: { A: 1.9, B: 2.1 } })

  it('pairs tennis only where the retirement rules were read and match', () => {
    const agree = parseResult(raw('tennis_atp_dubai', prices('betfair_ex_eu', 'smarkets')))
    expect(arbs(agree)).toHaveLength(1)
    expect(arbs(agree, { rulesDiffer: true })).toHaveLength(0)
    const unread = parseResult(raw('tennis_atp_dubai', prices('matchbook', 'smarkets')))
    expect(arbs(unread)).toHaveLength(0)
    expect(arbs(unread, { rulesDiffer: true })).toHaveLength(1)
  })

  it('never counts cricket or baseball', () => {
    for (const sport of ['cricket_big_bash', 'baseball_mlb'])
      expect(arbs(parseResult(raw(sport, prices('betfair_ex_eu', 'smarkets'))))).toHaveLength(0)
  })

  it('allows bookmakers on college games, which cannot tie, but not the NFL', () => {
    const using = 'bookmakers'
    const sites = prices('paddypower', 'smarkets')
    expect(arbs(parseResult(raw('americanfootball_ncaaf', sites)), { using })).toHaveLength(1)
    expect(arbs(parseResult(raw('americanfootball_nfl', sites)), { using })).toHaveLength(0)
  })

  it('keeps hockey prices with a draw apart from prices without one', () => {
    const events = parseResult(
      raw('icehockey_nhl', { betfair_ex_eu: { A: 2.2, B: 1.8 }, smarkets: { A: 3, Draw: 4.5, B: 2.4 }, matchbook: { A: 2.5, Draw: 4.2, B: 2.6 } }),
    )
    expect(events.map((e) => [marketName(e), e.exchanges.map((x) => x.key)])).toEqual([
      [null, ['betfair']],
      ['Result in normal time', ['smarkets', 'matchbook']],
    ])
  })

  it("ignores a site whose draw price is missing, since it isn't a two-way price", () => {
    const events = parseResult(raw('icehockey_nhl', { betfair_ex_eu: { A: 2.9, B: 2.6 }, smarkets: { A: 2, B: 1.95 } }))
    expect(events.flatMap((e) => e.exchanges.map((x) => x.key))).toEqual(['smarkets'])
  })
})

describe('handicaps', () => {
  const game = raw(
    'basketball_nba',
    {
      smarkets: [['A', -4.5, 2.2], ['B', 4.5, 1.75]],
      matchbook: [['A', -4.5, 1.9], ['B', 4.5, 2.05]],
      paddypower: [['A', 4.5, 5], ['B', -4.5, 5], ['A', -5, 3], ['B', 5, 3]],
    },
    'spreads',
  )

  it('only pairs opposite sides of the same line', () => {
    const events = parseHandicaps(game)
    expect(events.map((e) => e.outcomes)).toEqual([['A -4.5', 'B +4.5'], ['A +4.5', 'B -4.5']])
    const [arb, ...others] = arbs(events)
    expect(others).toEqual([])
    expect(arb.legs.map((l) => `${l.exchange} ${l.outcome}`)).toEqual(['smarkets A -4.5', 'matchbook B +4.5'])
    expect(kindOf(arb.event)).toBe('handicap')
  })

  it('survive being downloaded and loaded', () => {
    const checks = [{ at: NOW, events: [...parseHandicaps(game), ...parseResult(raw('icehockey_nhl', { smarkets: { A: 3, Draw: 4.5, B: 2.4 } }))] }]
    expect(fromCsv(toCsv(checks))).toEqual(checks)
  })
})

const job = (league, market, games) => ({ league, market, games })

describe('taking turns', () => {
  const jobs = [
    job('soccer_epl', 'h2h', 9), job('soccer_epl', 'totals', 9), job('soccer_spl', 'h2h', 6),
    job('tennis_atp_dubai', 'h2h', 2), job('basketball_nba', 'h2h', 8),
  ]
  const names = (list) => list.map((j) => `${j.league}/${j.market}`)

  it("starts with each sport's busiest league, and gets round everything", () => {
    expect(names(nextJobs(jobs, {}))).toEqual(['soccer_epl/h2h', 'basketball_nba/h2h', 'tennis_atp_dubai/h2h'])
    let checked = {}
    const seen = []
    for (let i = 0; i < 2; i++) {
      const next = nextJobs(jobs, checked)
      seen.push(...names(next))
      checked = markChecked(checked, next, { empty: [], failed: [] }, NOW + i)
    }
    expect(new Set(seen).size).toBe(jobs.length)
  })

  it('leaves something that had no prices until last', () => {
    const checked = markChecked({}, jobs, { empty: [jobs[0]], failed: [] }, NOW)
    expect(names(nextJobs(jobs, checked, 5)).at(-1)).toBe('soccer_epl/h2h')
  })

  it('says what a check costs', () => {
    expect(checkCost(defaults())).toBe(3)
    expect(checkCost({ autoLeagues: false, leagues: ['soccer_epl', 'tennis_atp_dubai'], allKinds: true })).toBe(4)
    expect(jobsFor(['cricket_big_bash'], true)).toHaveLength(1)
  })
})

function feed(leagues, { remaining = 400, used = 100 } = {}) {
  const paid = []
  const headers = { 'x-requests-remaining': String(remaining), 'x-requests-used': String(used) }
  const fetcher = async (url) => {
    const { pathname, searchParams } = new URL(url)
    if (pathname.endsWith('/sports/')) return Response.json(leagues, { headers })
    if (pathname.endsWith('/events/')) return Response.json([{ commence_time: iso(NOW + HOUR) }], { headers })
    paid.push(...searchParams.get('markets').split(',').map((m) => `${pathname.split('/')[3]}/${m}`))
    return Response.json([], { headers })
  }
  return { fetcher, paid }
}

describe('what there is to check', () => {
  const season = [
    { key: 'soccer_epl', active: true }, { key: 'tennis_atp_dubai', active: true }, { key: 'soccer_spl', active: false },
    { key: 'golf_masters_tournament_winner', active: true, has_outrights: true }, { key: 'politics_x', active: true },
  ]

  it('is found for free, leaving out tournament winners and politics', async () => {
    const { fetcher, paid } = feed(season)
    const { jobs, quota } = await everyJob({ key: 'k', now: NOW, fetcher })
    expect(jobs.map((j) => `${j.league}/${j.market}`)).toEqual(['soccer_epl/h2h', 'soccer_epl/totals', 'soccer_epl/spreads', 'tennis_atp_dubai/h2h'])
    expect([quota, paid]).toEqual([500, []])
  })

  it('asks for one league once, with all its bets', async () => {
    let calls = 0
    const { fetcher, paid } = feed(season)
    await fetchPrices({ key: 'k', jobs: jobsFor(['soccer_epl'], true), now: NOW, fetcher: (url) => (calls++, fetcher(url)) })
    expect([calls, paid]).toEqual([1, ['soccer_epl/h2h', 'soccer_epl/totals', 'soccer_epl/spreads']])
  })

  it('checks three things on the free plan, and more on a bigger one', async () => {
    const leagues = Array.from({ length: 60 }, (_, i) => ({ key: `soccer_l${i}`, active: true }))
    const paidFor = async (credits) => {
      const store = { list: async () => [], read: async () => null, save: async () => {}, replace: async () => {} }
      const { fetcher, paid } = feed(leagues, credits)
      const request = new Request('https://x.test', { headers: { authorization: 'Bearer cron-secret-of-enough-length' } })
      await runCheck(request, { env: { CRON_SECRET: 'cron-secret-of-enough-length', ODDS_API_KEY: 'k' }, store, fetcher, now: NOW })
      return paid.length
    }
    expect(await paidFor({ remaining: 400, used: 100 })).toBe(3)
    expect(await paidFor({ remaining: 20_000, used: 0 })).toBe(120)
  })
})

describe('where the arbs are', () => {
  it('counts games and arbs for each sport, and the ones with different rules apart', () => {
    const events = [
      ...parseResult(raw('tennis_atp_dubai', { betfair_ex_eu: { A: 2.3, B: 1.72 }, smarkets: { A: 1.9, B: 2.1 } })),
      ...parseResult({ ...raw('cricket_big_bash', { betfair_ex_eu: { A: 2.3, B: 1.72 }, smarkets: { A: 1.9, B: 2.1 } }), id: 'c' }),
    ]
    const run = simulate([{ at: NOW, events }], { ...options, money: 1000, perBet: 1000, betsPerDay: 5 })
    expect(run.all.bets).toHaveLength(1)
    expect(run.kinds).toMatchObject([
      { name: 'Tennis, who wins', games: 1, arbs: 1, differ: 0 },
      { name: 'Cricket, who wins', games: 1, arbs: 0, differ: 1 },
    ])
  })
})
