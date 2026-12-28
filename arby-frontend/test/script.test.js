import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { fetchPrices } from '../src/core/feed.js'
import { affordable, limited } from '../scripts/limit.js'
import { verify } from '../scripts/verify.js'

const NOW = 1_800_000_000_000
const jobs = ['soccer_epl', 'basketball_nba', 'icehockey_nhl'].map((league) => ({ league, market: 'h2h' }))
const answer = (status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => [] })

describe('the credit limit', () => {
  it('stops requests before they go over, counting double for every site', async () => {
    for (const [allSites, limit, sent] of [[false, 2, 2], [true, 4, 2], [true, 3, 1], [false, 10, 3]]) {
      let calls = 0
      const { send, spent } = limited(limit, async () => (calls++, answer()))
      const { failed } = await fetchPrices({ key: 'k', jobs, allSites, now: NOW, fetcher: send })
      expect([calls, failed.length, spent() <= limit]).toEqual([sent, 3 - sent, true])
    }
  })

  it('counts a retry, because the feed may have charged for the first try', async () => {
    let calls = 0
    const { send, spent } = limited(1, async () => (calls++, answer(500)))
    await expect(fetchPrices({ key: 'k', jobs: jobs.slice(0, 1), now: NOW, fetcher: send })).rejects.toThrow()
    expect([calls, spent()]).toEqual([1, 1])
  })

  it('never spends over 40 a run, or takes the account below 100', () => {
    expect([affordable(14, 441), affordable(500, 441), affordable(30, 110), affordable(30, 90), affordable(30, null)]).toEqual([14, 40, 10, 0, 0])
  })

  it('refuses past prices, which cost ten times as much', async () => {
    await expect(limited(1000, async () => answer()).send('https://x/v4/historical/sports/a/odds/?markets=h2h')).rejects.toThrow()
  })
})

describe('the second calculation', () => {
  const commissions = { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 }
  const site = (key, a, b) => ({ key, updated: NOW, back: { A: { odds: a, size: null }, B: { odds: b, size: null } }, lay: {} })
  const event = (...exchanges) => ({
    id: 'g', sport: 'basketball_nba', home: 'A', away: 'B', start: NOW + 3600_000, outcomes: ['A', 'B'], exchanges,
  })
  it('agrees about a game with an arb and one without', () => {
    const events = [event(site('smarkets', 2.2, 1.7), site('matchbook', 1.7, 2.2)), event(site('smarkets', 1.9, 1.9), site('matchbook', 1.9, 1.9))]
    expect(verify([{ at: NOW, events }], { minStake: 200, commissions, using: 'exchanges' })).toEqual({ compared: 2, problems: [] })
  })
})

describe('the script', () => {
  const run = (args, key) =>
    spawnSync(process.execPath, ['scripts/try-prices.js', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/tmp', ...(key && { ODDS_API_KEY: key }) } })
  it('stops without a key, and will not save prices in the repository', () => {
    expect(run(['--live', '--spend', '5']).stderr).toMatch('no odds key')
    expect(run(['--live', '--save', 'prices'], 'secret-key').stderr).toMatch('outside this repository')
  })
})
