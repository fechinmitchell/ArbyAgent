import { describe, expect, it } from 'vitest'
import { findArbs } from '../src/core/arb.js'
import { simulate } from '../src/core/simulate.js'

// Nothing that would have paid should go missing without a word.

const NOW = 1_800_000_000_000
const HOUR = 3600_000
const fees = { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 }
const limits = { money: 1000, perBet: 1000, betsPerDay: 5, minStake: 200, commissions: fees }
const side = (o) => Object.fromEntries(Object.entries(o).map(([k, odds]) => [k, { odds, size: null }]))
const site = (key, back, lay = {}, updated = NOW) => ({ key, updated, back: side(back), lay: side(lay) })
const game = (id, ...exchanges) => ({
  id, sport: 'basketball_nba', league: 'NBA', home: 'A', away: 'B', start: NOW + HOUR, outcomes: ['A', 'B'], exchanges,
})
const outsider = game('outsider', site('betfair', { A: 11, B: 1.05 }), site('matchbook', { A: 8, B: 1.15 }))

describe('arbs that need a bigger stake', () => {
  it('count as found, with the stake they need, but not as realistic', () => {
    const run = simulate([{ at: NOW, events: [outsider] }], limits)
    expect(run.all.bets).toHaveLength(1)
    expect(run.all.bets[0].risk).toBeGreaterThan(1000)
    expect(Math.min(...run.all.bets[0].legs.map((l) => l.stake))).toBeGreaterThanOrEqual(200)
    expect([run.realistic.bets, run.best.bets]).toEqual([[], []])
    expect(run.kinds[0]).toMatchObject({ arbs: 1, games: 1 })
  })
})

describe('games that turned up nothing', () => {
  it('say how close they got, and what was left out', () => {
    const dear = game('dear', site('betfair', { A: 1.9, B: 1.9 }), site('smarkets', { A: 1.9, B: 1.9 }))
    const old = game('old', site('betfair', { A: 2.2, B: 1.8 }), site('smarkets', { A: 2, B: 2.1 }, {}, NOW - HOUR))
    const wrong = game('wrong', site('betfair', { A: 5, B: 1.8 }), site('smarkets', { A: 2, B: 5 }))
    const alone = game('alone', site('betfair', { A: 1.9, B: 1.9 }))
    const run = simulate([{ at: NOW, events: [dear, old, wrong, alone] }], limits)
    expect(run).toMatchObject({ games: 4, gamesCompared: 2, stale: 1, suspicious: 1, all: { bets: [] } })
    expect(run.kinds[0].best).toBeLessThan(0)
    expect(run.kinds[0].best).toBeGreaterThan(-0.1)
  })
})

describe('against every combination worked out the long way', () => {
  it('finds each real arb and invents none', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const fee = (key) => fees[key] ?? 0
    const after = (key, odds) => 1 + (odds - 1) * (1 - fee(key))
    const keys = ['betfair', 'matchbook', 'smarkets', 'paddypower', 'betway']
    let real = 0
    for (let n = 0; n < 1500; n++) {
      const chance = 0.1 + random() * 0.8
      const fair = { A: 1 / chance, B: 1 / (1 - chance) }
      const near = (low, high) => ({ A: 1 + (fair.A - 1) * (low + random() * (high - low)), B: 1 + (fair.B - 1) * (low + random() * (high - low)) })
      const sites = keys.map((key) => site(key, near(0.9, 1.05), key in fees ? near(1, 1.08) : {}))
      for (const using of ['exchanges', 'bookmakers']) {
        const allowed = sites.filter((s) => using === 'bookmakers' || s.key in fees)
        const needed = (...used) => using === 'exchanges' || used.some((s) => !(s.key in fees))
        let best = -1
        for (const one of allowed)
          for (const two of allowed) {
            if (one === two || !needed(one, two)) continue
            best = Math.max(best, 1 / (1 / after(one.key, one.back.A.odds) + 1 / after(two.key, two.back.B.odds)) - 1)
            for (const team of ['A', 'B']) {
              if (!two.lay[team]) continue
              const lay = two.lay[team].odds
              const stake = after(one.key, one.back[team].odds) / (lay - fee(two.key))
              best = Math.max(best, (stake * (1 - fee(two.key)) - 1) / (1 + stake * (lay - 1)))
            }
          }
        if (Math.abs(best) < 0.0005 || best > 0.099) continue
        const { arbs } = findArbs([game(`g${n}`, ...sites)], { now: NOW, budget: 1_000_000, minStake: 200, commissions: fees, using })
        expect(arbs.length, `${using} ${best}`).toBe(best > 0 ? 1 : 0)
        real += best > 0
      }
    }
    expect(real).toBeGreaterThan(200)
  })
})
