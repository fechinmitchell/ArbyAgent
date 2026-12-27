import { describe, expect, it } from 'vitest'
import { downloadPast, pastCost, pastTimes } from '../src/core/history.js'
import { practicePrices, practiceRecheck, practiceWeek } from '../src/core/practice.js'
import { simulate } from '../src/core/simulate.js'

const NOW = 1_800_000_000_000
const HOUR = 3600_000
const options = {
  startingMoney: 1000,
  minStake: 200,
  commissions: { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 },
}
const games = practicePrices(1, NOW)
const at = (time, events) => ({
  at: time,
  events: events.map((e) => ({ ...e, exchanges: e.exchanges.map((x) => ({ ...x, updated: time })) })),
})

describe('simulate', () => {
  it('never spends money that is tied up, and reuses it once a game ends', () => {
    const [first, second] = games
    const busy = simulate([at(NOW, [first, second])], options)
    expect(busy.bets).toHaveLength(1)
    expect(busy.missed).toBe(1)

    const later = { ...first, id: 'later', start: NOW + 10 * HOUR }
    const freed = simulate([at(NOW, [second]), at(NOW + 6 * HOUR, [later])], options)
    expect(freed.bets).toHaveLength(2)
    expect(freed.bets[1].risk).toBeGreaterThan(1000)
    expect(freed.profit).toBe(freed.bets[0].profit + freed.bets[1].profit)
  })

  it('bets on a game once, however often it is seen', () => {
    const run = simulate([at(NOW, [games[0]]), at(NOW + 60_000, [games[0]])], { ...options, startingMoney: 100_000 })
    expect(run.bets).toHaveLength(1)
    expect(run.games).toBe(1)
  })

  it('counts a bet as held when a better one appears elsewhere', () => {
    const better = structuredClone(games[0])
    better.exchanges[1].lay['Harbour Town'].odds = 2.13
    better.exchanges[0].back.Northgate.odds = 3.9
    const run = simulate([at(NOW, [games[0]]), at(NOW + 60_000, [better])], options)
    expect(run.bets[0].next).toBe('held')
  })

  it('separates bets that held from bets that went', () => {
    const next = NOW + 20 * 60_000
    const run = (game) => simulate([at(NOW, [game]), at(next, [practiceRecheck(game, next)])], options)
    expect(run(games[0]).bets[0].next).toBe('held')
    expect(run(games[0]).heldProfit).toBe(run(games[0]).profit)
    expect(run(games[2]).bets[0].next).toBe('moved')
    expect(run(games[2]).heldProfit).toBe(0)
    expect(simulate([at(NOW, [games[2]])], options).bets[0].next).toBe('unknown')
  })

  it('reports how close it got when there is nothing', () => {
    const run = simulate([at(NOW, [games[3]])], options)
    expect(run).toMatchObject({ profit: 0, bets: [], games: 1, checks: 1, anyLay: true })
    expect(run.closest.margin).toBeLessThan(0)
    expect(simulate([], options)).toMatchObject({ profit: 0, checks: 0 })
  })

  it('has an example week with bets that hold and bets that go', () => {
    const run = simulate(practiceWeek(NOW), options)
    expect(new Set(run.bets.map((b) => b.next))).toEqual(new Set(['held', 'moved']))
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
    expect(pastCost(7, leagues, NOW)).toBe(times.length * 20)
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
