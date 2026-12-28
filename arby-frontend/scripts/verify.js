import { EXCHANGES, findArbs, MAX_BELIEVABLE_MARGIN, MAX_PRICE_AGE_MS } from '../src/core/arb.js'
import { agree } from '../src/core/rules.js'

// Checks Arby's answers against a second calculation that shares none of its
// arb maths: every way of covering a game, worked out one by one.

const CLOSE = 0.0005
const BIG_BUDGET = 10_000_000

// The best margin over every pair of sites, or null if nothing can be compared.
function bestTheLongWay(event, { commissions, using }) {
  const fee = (site) => commissions[site.key] ?? 0
  const paid = (site, odds) => 1 + (odds - 1) * (1 - fee(site))
  const sites = event.exchanges.filter((x) => using === 'bookmakers' || EXCHANGES[x.key])
  let best = null
  const offer = (used, margin) => {
    const keys = [...new Set(used.map((x) => x.key))]
    if (keys.length < 2 || !agree(event, keys)) return
    if (using === 'bookmakers' && keys.every((key) => EXCHANGES[key])) return
    if (best == null || margin > best) best = margin
  }
  for (const outcome of event.outcomes) {
    for (const one of sites) {
      for (const two of sites) {
        const [back, lay] = [one.back[outcome]?.odds, two.lay[outcome]?.odds]
        if (!back || !lay) continue
        const stake = paid(one, back) / (lay - fee(two))
        offer([one, two], (stake * (1 - fee(two)) - 1) / (1 + stake * (lay - 1)))
      }
    }
  }
  const cover = (i, used, cost) => {
    if (i === event.outcomes.length) return offer(used, 1 / cost - 1)
    for (const site of sites) {
      const odds = site.back[event.outcomes[i]]?.odds
      if (odds) cover(i + 1, [...used, site], cost + 1 / paid(site, odds))
    }
  }
  cover(0, [], 0)
  return best
}

// What an arb's exact bets pay for each result, fees taken from each site's net win.
function payouts({ event, legs }, commissions) {
  return event.outcomes.map((winner) => {
    const net = new Map()
    for (const { exchange, side, outcome, odds, stake } of legs) {
      const won = (side === 'back') === (outcome === winner)
      const amount = side === 'back' ? (won ? stake * (odds - 1) : -stake) : won ? stake : -stake * (odds - 1)
      net.set(exchange, (net.get(exchange) ?? 0) + amount)
    }
    return [...net].reduce((sum, [site, n]) => sum + (n > 0 ? n * (1 - (commissions[site] ?? 0)) : n), 0)
  })
}

const withoutSizes = (side) => Object.fromEntries(Object.entries(side).map(([k, { odds }]) => [k, { odds, size: null }]))

export function verify(checks, { minStake, commissions, using }) {
  const problems = []
  let compared = 0
  for (const { at, events } of checks) {
    for (const event of events) {
      if (event.start <= at + 2 * 60_000) continue
      const exchanges = event.exchanges
        .filter((x) => at - x.updated <= MAX_PRICE_AGE_MS)
        .map((x) => ({ ...x, back: withoutSizes(x.back), lay: withoutSizes(x.lay) }))
      const fresh = { ...event, exchanges }
      const best = bestTheLongWay(fresh, { commissions, using })
      if (best == null) continue
      compared += 1
      const { arbs, options } = findArbs([fresh], { now: at, budget: BIG_BUDGET, minStake, commissions, using })
      const name = `${event.home} v ${event.away}`
      if (!options.length) problems.push(`${name}: not compared`)
      else if (options[0].margin < best - CLOSE) problems.push(`${name}: a better option was missed`)
      if (best > CLOSE && best < MAX_BELIEVABLE_MARGIN - 0.01 && !arbs.length) problems.push(`${name}: an arb was missed`)
      for (const arb of arbs) if (Math.min(...payouts(arb, commissions)) <= 0) problems.push(`${name}: a false arb`)
    }
  }
  return { compared, problems }
}
