import { describe, expect, it } from 'vitest'
import { BOOKMAKERS, EXCHANGES } from '../src/core/arb.js'
import { creditsEach, fetchEvent, fetchPrices, siteCount } from '../src/core/feed.js'
import { simulate } from '../src/core/simulate.js'
import { defaults } from '../src/core/store.js'

const NOW = 1_800_000_000_000
const seconds = NOW / 1000
const book = (key, home, away) => ({
  key, last_update: seconds,
  markets: [{ key: 'h2h', last_update: seconds, outcomes: [{ name: 'A', price: home }, { name: 'B', price: away }] }],
})
const raw = {
  id: 'g', sport_key: 'basketball_nba', home_team: 'A', away_team: 'B', commence_time: seconds + 7200,
  bookmakers: [book('skybet', 2.1, 1.75), book('betfair_sb_uk', 1.8, 2.06), book('pinnacle', 9, 9), book('betfred_uk', 9, 9)],
}

function feed() {
  const asked = []
  const fetcher = async (url) => {
    asked.push(new URL(url).searchParams.get('bookmakers').split(','))
    return { ok: true, status: 200, headers: new Headers({ 'x-requests-remaining': '400' }), json: async () => [raw] }
  }
  return { asked, fetcher }
}
const jobs = [{ league: 'basketball_nba', market: 'h2h' }]

describe('how many sites to check', () => {
  it('is ten for one credit unless every site is asked for', async () => {
    expect(defaults().allSites).toBe(false)
    expect([siteCount(false), creditsEach(false)]).toEqual([10, 1])
    expect([siteCount(true), creditsEach(true)]).toEqual([15, 2])
    const { asked, fetcher } = feed()
    await fetchPrices({ key: 'k', jobs, now: NOW, fetcher })
    await fetchPrices({ key: 'k', jobs, allSites: true, now: NOW, fetcher })
    await fetchEvent({ key: 'k', event: { id: 'g', sport: 'basketball_nba' }, fetcher })
    expect(asked.map((sites) => sites.length)).toEqual([10, 15, 10])
    expect(asked[1].slice(0, 10)).toEqual(asked[0])
  })

  it('finds arbs at the extra sites, and never at ones that are not licensed in Ireland', async () => {
    const { events } = await fetchPrices({ key: 'k', jobs, allSites: true, now: NOW, fetcher: feed().fetcher })
    const used = events[0].exchanges.map((x) => x.key)
    expect(used).toEqual(['skybet', 'betfairsportsbook'])
    expect(used.every((key) => key in BOOKMAKERS || key in EXCHANGES)).toBe(true)
    const { minStake, commissions, sim } = defaults()
    const { all } = simulate([{ at: NOW, events }], { ...sim, minStake, commissions, using: 'bookmakers' })
    expect(all.bets).toHaveLength(1)
    expect(all.bets[0].legs.map((leg) => leg.exchange).sort()).toEqual(['betfairsportsbook', 'skybet'])
  })
})
