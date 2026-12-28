import { describe, expect, it } from 'vitest'
import { findArbs, profitByOutcome, worstProfit } from '../src/core/arb.js'
import { practiceBadMove, practicePrices } from '../src/core/practice.js'
import { allowance, carryOut, closing, hasStopped, makeSafe, recheck } from '../src/core/safety.js'
import { defaults, placeBet, placeClosed, resetBook, wallet } from '../src/core/store.js'

const NOW = 1_800_000_000_000
const commissions = { betfair: 0.05, matchbook: 0.02, smarkets: 0.02 }
const options = { now: NOW, budget: 1000, allowed: 500, minStake: 200, commissions }
const side = (o) => Object.fromEntries(Object.entries(o).map(([k, [odds, size]]) => [k, { odds, size }]))
const site = (key, back, lay = {}) => ({ key, updated: NOW, back: side(back), lay: side(lay) })
const game = (...exchanges) => ({
  id: 'x', sport: 'basketball_nba', home: 'A', away: 'B', start: NOW + 3600_000, outcomes: ['A', 'B'], exchanges,
})
const DEEP = 50_000
const lays = (a = DEEP, b = DEEP) => ({ A: [2.3, a], B: [2.3, b] })
const good = (back = DEEP, lay = lays()) =>
  game(site('smarkets', { A: [2.2, back], B: [1.7, DEEP] }, lay), site('matchbook', { A: [1.7, DEEP], B: [2.2, DEEP] }, lays()))
const safe = (event, extra) => {
  const [arb] = findArbs([event], { ...options, ...extra }).arbs
  return arb && makeSafe(arb, { ...options, ...extra })
}

describe('before a bet', () => {
  it('puts the bet with the least money behind it first', () => {
    expect(safe(good(900)).legs.map((l) => l.exchange)).toEqual(['smarkets', 'matchbook'])
    const other = game(...good(900).exchanges.toReversed())
    expect(safe(other).legs.map((l) => l.exchange)).toEqual(['smarkets', 'matchbook'])
  })

  it('refuses when nobody said how much can be bet', () => {
    expect(findArbs([good(null)], options).arbs).toHaveLength(1)
    expect(safe(good(null))).toBeNull()
  })

  it('needs a way out of whichever bet goes first', () => {
    // Smarkets can't be closed, so Matchbook goes first even though it has more behind it.
    expect(safe(good(900, {})).legs.map((l) => l.exchange)).toEqual(['matchbook', 'smarkets'])
    const thin = game(...good(900, lays(100, 100)).exchanges.map((x) => ({ ...x, lay: side(lays(100, 100)) })))
    expect(safe(thin)).toBeNull()
  })

  it('shrinks the bet so the first one alone never risks more than is left', () => {
    const arb = safe(good(), { allowed: 300 })
    expect(arb.exposed).toBeLessThanOrEqual(300)
    expect(arb.legs[0].stake).toBeLessThanOrEqual(300)
    expect(arb.legs.every((l) => l.stake >= 200)).toBe(true)
    expect(safe(good(), { allowed: 190 })).toBeFalsy()
  })

  it('goes through every check again when you say yes', () => {
    const shown = safe(good())
    expect(recheck(shown, good(), options).status).toBe('ok')
    expect(recheck(shown, good(null), options).status).toBe('gone')
    const wrong = game(site('smarkets', { A: [5, DEEP], B: [1.7, DEEP] }, lays()), good().exchanges[1])
    expect(recheck(shown, wrong, options).status).toBe('gone')
    expect(recheck(shown, { ...good(), sport: 'cricket_big_bash' }, options).status).toBe('gone')
  })
})

describe('while betting', () => {
  const run = (arb, accepts, event = good()) => carryOut(arb, { ...options, accepts, event })

  it('only asks for the next bet once the one before is accepted', () => {
    const asked = []
    const arb = safe(good())
    expect(run(arb, (leg) => (asked.push(leg.exchange), false))).toEqual({ status: 'refused' })
    expect(asked).toEqual([arb.legs[0].exchange])
    expect(run(arb, () => true)).toMatchObject({ status: 'placed', profit: arb.profit })
  })

  it('closes off a bet for the same small loss whoever wins', () => {
    const arb = safe(good())
    const result = run(arb, (_, i) => i === 0)
    expect(result.status).toBe('closed')
    expect(result.legs).toHaveLength(2)
    expect(result.legs[1]).toMatchObject({ exchange: arb.legs[0].exchange, side: 'lay', outcome: arb.legs[0].outcome, closes: true })
    const each = Object.values(profitByOutcome(result.legs, ['A', 'B'], commissions))
    expect(Math.abs(each[0] - each[1])).toBeLessThanOrEqual(2)
    expect(result.profit).toBeLessThan(0)
    expect(result.profit).toBeGreaterThan(-60)
  })

  it('closes a bet against a result by betting on it', () => {
    const leg = { exchange: 'smarkets', side: 'lay', outcome: 'A', odds: 2, stake: 400, size: DEEP }
    const event = game(site('smarkets', { A: [1.9, DEEP] }))
    const both = [leg, closing(leg, event, 200)]
    expect(both[1]).toMatchObject({ side: 'back', stake: 421 })
    const each = Object.values(profitByOutcome(both, ['A', 'B'], commissions))
    expect(Math.abs(each[0] - each[1])).toBeLessThanOrEqual(2)
  })

  it('counts the whole bet as lost if there is no price to close it at', () => {
    const arb = safe(good())
    expect(run(arb, (_, i) => i === 0, game()).profit).toBe(-arb.exposed)
  })

  it('closes both of the first two when the third is refused', () => {
    const three = practicePrices(1, NOW).flatMap((e) => findArbs([e], options).arbs).find((a) => a.legs.length === 3)
    const arb = makeSafe(three, options)
    const { legs, profit } = carryOut(arb, { ...options, accepts: (_, i) => i < 2, event: arb.event })
    expect(legs).toHaveLength(4)
    expect(profit).toBeGreaterThan(-100)
    expect(arb.exposed).toBeLessThanOrEqual(500)
  })
})

describe('the €5 stop', () => {
  const arbsNow = (state, round) => {
    const { bets } = state.books.practice
    const checks = { ...options, budget: Math.min(wallet(state, NOW).free, state.maxBet), allowed: allowance(bets, state.stopAt) }
    if (hasStopped(checks)) return { checks, arbs: null }
    return { checks, arbs: findArbs(practicePrices(round, NOW), checks).arbs.map((arb) => makeSafe(arb, checks)).filter(Boolean) }
  }

  it('is reached after a few refused bets, and clearing results starts again', () => {
    let state = defaults()
    let tries = 0
    for (; tries < 20; tries++) {
      const { checks, arbs } = arbsNow(state, tries)
      if (!arbs) break
      const result = carryOut(arbs[0], { ...checks, accepts: (_, i, ) => i < arbs[0].legs.length - 1, event: practiceBadMove(arbs[0].event) })
      state = placeClosed(state, arbs[0], result, NOW)
    }
    expect(tries).toBeGreaterThan(1)
    expect(tries).toBeLessThan(7)
    const down = -wallet(state, NOW).profit
    expect(down).toBeGreaterThan(300)
    expect(down).toBeLessThanOrEqual(500)
    expect(wallet(state, NOW)).toMatchObject({ tiedUp: 0, free: 1000 - down })
    expect(arbsNow(resetBook(state), 1).arbs.length).toBeGreaterThan(0)
  })

  it('holds even if every close-off fails too', () => {
    let state = defaults()
    for (let round = 0; round < 20; round++) {
      const { checks, arbs } = arbsNow(state, round)
      if (!arbs?.length) break
      const result = carryOut(arbs[0], { ...checks, accepts: (_, i) => i < arbs[0].legs.length - 1, event: game() })
      state = placeClosed(state, arbs[0], result, NOW)
      expect(wallet(state, NOW).profit).toBeGreaterThanOrEqual(-500)
    }
    expect(wallet(state, NOW).profit).toBeLessThan(0)
  })

  it('does not let winnings raise the risk', () => {
    expect(allowance([{ profit: 300 }], 500)).toBe(500)
    expect(allowance([{ profit: 300 }, { profit: -400 }], 500)).toBe(400)
    const arb = safe(good())
    const state = placeBet(defaults(), arb, NOW)
    expect(allowance(state.books.practice.bets, 500)).toBe(500)
    expect(worstProfit(arb.legs, ['A', 'B'], commissions)).toBe(arb.profit)
  })
})
