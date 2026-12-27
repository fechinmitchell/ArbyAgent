import { describe, expect, it } from 'vitest'
import { downloadPast, pastCost, pastTimes } from '../src/core/history.js'
import { practicePrices, practiceRecheck, practiceWeek } from '../src/core/practice.js'
import { simulate } from '../src/core/simulate.js'

const NOW = 1_800_000_000_000
const HOUR = 3600_000
const options = {
  money: 1000,
  perBet: 1000,
  betsPerDay: 5,
  minStake: 200,
  commissions: { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 },
}
const games = practicePrices(1, NOW)
const at = (time, events) => ({
  at: time,
  events: events.map((e) => ({ ...e, exchanges: e.exchanges.map((x) => ({ ...x, updated: time })) })),
})

const HOLDS = games[1]
const GOES = games[2]
const moved = (game, time) => practiceRecheck(game, time)
const copies = (n, start) => Array.from({ length: n }, (_, i) => ({ ...games[0], id: `g${i}`, start }))

describe('simulate', () => {
  it('counts every arb once in "all", even with no money for it', () => {
    const run = simulate([at(NOW, games), at(NOW + 60_000, games)], options)
    expect(run.all.bets).toHaveLength(3)
    expect(run.realistic.bets).toHaveLength(1)
    expect(run.games).toBe(4)
  })

  it('ties realistic money up until the game ends, then uses it again', () => {
    const later = { ...games[0], id: 'later', start: NOW + 10 * HOUR }
    const freed = simulate([at(NOW, [HOLDS]), at(NOW + 6 * HOUR, [later])], options)
    expect(freed.realistic.bets).toHaveLength(2)
    const stuck = simulate([at(NOW, [HOLDS]), at(NOW + HOUR, [later])], options)
    expect(stuck.realistic.bets).toHaveLength(1)
  })

  it('keeps to the daily limit and the most per bet', () => {
    const limits = { ...options, money: 50_000, perBet: 2000, betsPerDay: 3 }
    const run = simulate([at(NOW, copies(8, NOW + HOUR))], limits)
    expect(run.all.bets).toHaveLength(8)
    for (const plan of [run.realistic, run.best]) {
      expect(plan.bets).toHaveLength(3)
      expect(plan.bets.every((b) => b.risk <= 2000)).toBe(true)
    }
    const nextDay = copies(8, NOW + 26 * HOUR).map((g) => ({ ...g, id: `n${g.id}` }))
    const two = simulate([at(NOW, copies(8, NOW + HOUR)), at(NOW + 24 * HOUR, nextDay)], limits)
    expect(two.realistic.bets).toHaveLength(6)
  })

  it('leaves arbs that went out of "realistic" and spends the money on another', () => {
    const next = NOW + 20 * 60_000
    const small = games[0]
    const run = simulate([at(NOW, [GOES, small]), at(next, [moved(GOES, next), moved(small, next)])], options)
    expect(run.all).toMatchObject({ held: 1, moved: 1 })
    expect(run.realistic.bets.map((b) => b.home)).toEqual([small.home])
    expect(simulate([at(NOW, [GOES])], options).realistic).toMatchObject({ unknown: 1 })
  })

  it('picks the highest margins for "best", at the best moment, within the money', () => {
    const better = structuredClone(games[0])
    better.exchanges[0].back['Harbour Town'].odds = 2.4
    const run = simulate([at(NOW, [games[0], HOLDS]), at(NOW + HOUR / 2, [better])], options)
    expect(run.best.bets).toHaveLength(1)
    expect(run.best.bets[0]).toMatchObject({ id: better.id, at: NOW + HOUR / 2 })
    expect(run.best.bets[0].margin).toBeGreaterThan(run.realistic.bets[0].margin)
  })

  it('counts a bet as held when a better one appears elsewhere', () => {
    const better = structuredClone(games[0])
    better.exchanges[1].lay['Harbour Town'].odds = 2.13
    better.exchanges[0].back.Northgate.odds = 3.9
    const run = simulate([at(NOW, [games[0]]), at(NOW + 60_000, [better])], options)
    expect(run.all.bets[0].next).toBe('held')
  })

  it('reports how close it got when there is nothing', () => {
    const run = simulate([at(NOW, [games[3]])], options)
    expect(run).toMatchObject({ all: { profit: 0, bets: [] }, games: 1, checks: 1, anyLay: true })
    expect(run.closest.margin).toBeLessThan(0)
    expect(simulate([], options)).toMatchObject({ realistic: { profit: 0 }, checks: 0 })
  })

  it('has an example week with bets that hold and bets that go', () => {
    const run = simulate(practiceWeek(NOW), options)
    expect(run.all.held).toBeGreaterThan(0)
    expect(run.all.moved).toBeGreaterThan(0)
  })
})

describe('past prices', () => {
  const leagues = ['soccer_epl', 'basketball_nba']
  const reply = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'x-requests-remaining': '900' } })

  it('only asks for daytime hours that have already happened', () => {
    const times = pastTimes(7, NOW)
    expect(times.length).toBeGreaterThan(90)
    expect(times.length).toBeLessThanOrEqual(7 * 14 + 1)
    expect(Math.max(...times)).toBeLessThan(NOW)
    expect(times.every((t) => new Date(t).getHours() >= 9 && new Date(t).getHours() <= 22)).toBe(true)
    expect(pastCost(7, leagues.length, NOW)).toBe(times.length * 20)
  })

  it('asks for each hour and league once and merges leagues', async () => {
    const asked = []
    const got = await downloadPast({
      key: 'k', leagues, days: 1, now: NOW,
      fetcher: async (url) => {
        const u = new URL(url)
        asked.push(u.pathname + u.searchParams.get('date'))
        return reply({ timestamp: u.searchParams.get('date'), data: [] })
      },
    })
    const hours = pastTimes(1, NOW).length
    expect(asked).toHaveLength(hours * 2)
    expect(new Set(asked).size).toBe(hours * 2)
    expect(asked[0]).toContain('/v4/historical/sports/soccer_epl/odds/')
    expect(got.snapshots).toHaveLength(hours)
    expect(got).toMatchObject({ complete: true, creditsLeft: 900, problem: null })
  })

  it('keeps what was paid for when credits run out part way', async () => {
    let calls = 0
    const got = await downloadPast({
      key: 'k', leagues, days: 1, now: NOW,
      fetcher: async (url) =>
        ++calls > 10
          ? reply({ error_code: 'OUT_OF_USAGE_CREDITS' }, 401)
          : reply({ timestamp: new URL(url).searchParams.get('date'), data: [] }),
    })
    expect(got.complete).toBe(false)
    expect(got.snapshots.length).toBeGreaterThan(0)
    expect(got.problem).toMatch(/credits|price checks/)
  })

  it('stops straight away on a free key, and says why', async () => {
    let calls = 0
    const run = downloadPast({
      key: 'k', leagues, days: 7, now: NOW,
      fetcher: async () => (calls++, reply({ message: 'no' }, 401)),
    })
    await expect(run).rejects.toThrow('paid Odds API plan')
    expect(calls).toBeLessThanOrEqual(4)
  })
})
