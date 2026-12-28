import { agree, allAgree } from './rules.js'

// Arb maths. All money is in whole cents and all odds are decimal.
//
// A leg is { exchange, side: 'back' | 'lay', outcome, odds, stake, size, updated }.
// For a lay, `stake` is the backer's stake, so the money at risk is stake * (odds - 1).

export const EXCHANGES = {
  betfair: { name: 'Betfair', commission: 0.05 },
  matchbook: { name: 'Matchbook', commission: 0.02 },
  smarkets: { name: 'Smarkets', commission: 0.02 },
}

// Ordinary bookmakers. They take no commission and can't be bet against here.
// Every site here is licensed to take bets from people in Ireland. The README
// says how that was checked, and which sites were left out.
export const BOOKMAKERS = {
  paddypower: 'Paddy Power',
  boylesports: 'BoyleSports',
  ladbrokes: 'Ladbrokes',
  williamhill: 'William Hill',
  betway: 'Betway',
  unibet: 'Unibet',
  sport888: '888sport',
  betfairsportsbook: 'Betfair Sportsbook',
  skybet: 'Sky Bet',
  betvictor: 'BetVictor',
  coral: 'Coral',
  livescorebet: 'LiveScore Bet',
}

export const siteName = (key) => EXCHANGES[key]?.name ?? BOOKMAKERS[key] ?? key
const feeAt = (commissions, key) => commissions[key] ?? 0

// Real gaps between exchanges are small. Anything above this is almost
// certainly a wrong price or two different markets matched together.
export const MAX_BELIEVABLE_MARGIN = 0.1
export const MAX_PRICE_AGE_MS = 3 * 60_000
const KICKOFF_BUFFER_MS = 2 * 60_000

export const legRisk = (leg) =>
  leg.side === 'back' ? leg.stake : Math.ceil(leg.stake * (leg.odds - 1) - 1e-6)

export const totalRisk = (legs) => legs.reduce((sum, leg) => sum + legRisk(leg), 0)

// Profit in cents for each possible result. Commission is charged on the net
// win per exchange, which is how exchanges charge it. Rounded against us.
export function profitByOutcome(legs, outcomes, commissions) {
  return Object.fromEntries(
    outcomes.map((winner) => {
      const net = {}
      for (const { exchange, side, outcome, odds, stake } of legs) {
        const backerWins = outcome === winner
        const backerProfit = backerWins ? stake * (odds - 1) : -stake
        net[exchange] = (net[exchange] ?? 0) + (side === 'back' ? backerProfit : -backerProfit)
      }
      const total = Object.entries(net).reduce(
        (sum, [exchange, amount]) =>
          sum + (amount > 0 ? amount * (1 - feeAt(commissions, exchange)) : amount),
        0,
      )
      return [winner, Math.floor(total + 1e-6)]
    }),
  )
}

export const worstProfit = (legs, outcomes, commissions) =>
  Math.min(...Object.values(profitByOutcome(legs, outcomes, commissions)))

const afterCommission = (odds, commission) => 1 + (odds - 1) * (1 - commission)

// Stake per unit of budget for each leg, so every result pays the same.
function weights(legs, commissions) {
  if (legs.length === 2 && legs[1].side === 'lay') {
    const [back, lay] = legs
    const ratio =
      afterCommission(back.odds, feeAt(commissions, back.exchange)) /
      (lay.odds - feeAt(commissions, lay.exchange))
    const outlay = 1 + ratio * (lay.odds - 1)
    return [1 / outlay, ratio / outlay]
  }
  const inverse = legs.map((leg) => 1 / afterCommission(leg.odds, feeAt(commissions, leg.exchange)))
  const sum = inverse.reduce((a, b) => a + b, 0)
  return inverse.map((value) => value / sum)
}

function stakeLegs(legs, budget, commissions) {
  return weights(legs, commissions).map((weight, i) => ({
    ...legs[i],
    stake: Math.floor(weight * budget + 1e-6),
  }))
}

// Money in per unit paid back, before any saving from netting commission
// within one exchange. Under 1 is a profit.
function cost(legs, commissions) {
  const [first, second] = legs
  if (second.side !== 'lay')
    return legs.reduce((sum, leg) => sum + 1 / afterCommission(leg.odds, feeAt(commissions, leg.exchange)), 0)
  return (
    1 / afterCommission(first.odds, feeAt(commissions, first.exchange)) +
    (second.odds - 1) / (second.odds - feeAt(commissions, second.exchange))
  )
}

// Netting can save a little more than `cost` says, so near misses get a full look.
const NEARLY = 1.03
const ALWAYS_TRY = 3
const BEST_BOOKMAKERS = 2

// The ways worth trying to cover all results of one event across at least two
// sites. With `using: 'bookmakers'`, every one includes a bookmaker. With
// `rulesDiffer`, only the ones whose sites may settle the bet differently, which
// are otherwise left out.
function candidates(event, { commissions, using = 'exchanges', rulesDiffer = false }) {
  if (rulesDiffer && allAgree(event)) return []
  const found = []
  const quotes = (side, outcome) => {
    const all = allQuotes(side, outcome)
    const bookmakers = all.filter((q) => !EXCHANGES[q.exchange]).sort((a, b) => b.odds - a.odds)
    return [...all.filter((q) => EXCHANGES[q.exchange]), ...bookmakers.slice(0, BEST_BOOKMAKERS)]
  }
  const allQuotes = (side, outcome) =>
    event.exchanges
      .filter((x) => x[side][outcome] && (EXCHANGES[x.key] || (using === 'bookmakers' && BOOKMAKERS[x.key])))
      .map((x) => ({
        exchange: x.key,
        side,
        outcome,
        odds: x[side][outcome].odds,
        size: x[side][outcome].size,
        updated: x.updated,
      }))

  for (const outcome of event.outcomes) {
    for (const back of quotes('back', outcome)) {
      for (const lay of quotes('lay', outcome)) {
        if (back.exchange !== lay.exchange) found.push([back, lay])
      }
    }
  }

  const combine = (outcomes) =>
    outcomes.reduce(
      (sets, outcome) => sets.flatMap((set) => quotes('back', outcome).map((q) => [...set, q])),
      [[]],
    )
  for (const legs of combine(event.outcomes)) {
    if (new Set(legs.map((leg) => leg.exchange)).size > 1) found.push(legs)
  }
  const ranked = found
    .filter((legs) => using === 'exchanges' || legs.some((leg) => BOOKMAKERS[leg.exchange]))
    .filter((legs) => agree(event, legs.map((leg) => leg.exchange)) !== rulesDiffer)
    .map((legs) => ({ legs, cost: cost(legs, commissions) }))
    .sort((a, b) => a.cost - b.cost)
  return ranked.filter((c, i) => i < ALWAYS_TRY || c.cost < NEARLY).map((c) => c.legs)
}

function evaluate(event, legs, { budget, commissions, minStake }) {
  // Margin is measured on a large nominal budget so cent rounding doesn't hide it.
  const nominal = stakeLegs(legs, 10_000_000, commissions)
  const margin = worstProfit(nominal, event.outcomes, commissions) / totalRisk(nominal)

  const full = stakeLegs(legs, budget, commissions)
  const fit = Math.min(1, ...full.map((leg) => (leg.size == null ? 1 : leg.size / leg.stake)))
  const staked = fit < 1 ? stakeLegs(legs, Math.floor(budget * fit), commissions) : full

  const smallest = Math.min(...nominal.map((leg) => leg.stake)) / 10_000_000
  return {
    event,
    margin,
    legs: staked,
    risk: totalRisk(staked),
    profit: worstProfit(staked, event.outcomes, commissions),
    placeable: staked.every((leg) => leg.stake >= minStake),
    budgetNeeded: Math.ceil((minStake + 1) / smallest),
    limitedBySize: fit < 1,
    sizeKnown: legs.every((leg) => leg.size != null),
  }
}

// The best option for one event, or null when it can't be compared.
export function bestForEvent(event, options) {
  const all = candidates(event, options).map((legs) => evaluate(event, legs, options))
  if (!all.length) return null
  const byMargin = [...all].sort((a, b) => b.margin - a.margin)
  const usable = all
    .filter((o) => o.placeable && o.profit > 0 && o.margin <= MAX_BELIEVABLE_MARGIN)
    .sort((a, b) => b.profit - a.profit)
  return usable[0] ?? byMargin[0]
}

export const isArb = (option) =>
  Boolean(option) &&
  option.placeable &&
  option.profit > 0 &&
  option.margin <= MAX_BELIEVABLE_MARGIN

// `options` has the best one for every event that could be compared, arb or not.
// `stale` counts events left out only because their prices were too old.
export function findArbs(events, { now, ...options }) {
  const result = { arbs: [], needMoreMoney: [], options: [], suspicious: 0, stale: 0, compared: 0, closest: null }
  for (const event of events) {
    if (event.start <= now + KICKOFF_BUFFER_MS) continue
    const fresh = {
      ...event,
      exchanges: event.exchanges.filter((x) => now - x.updated <= MAX_PRICE_AGE_MS),
    }
    const best = bestForEvent(fresh, options)
    if (!best) {
      if (fresh.exchanges.length < event.exchanges.length && bestForEvent(event, options)) result.stale += 1
      continue
    }
    result.compared += 1
    result.options.push(best)
    if (best.margin > MAX_BELIEVABLE_MARGIN) result.suspicious += 1
    else if (isArb(best)) result.arbs.push(best)
    else {
      if (best.margin > 0 && !best.limitedBySize) result.needMoreMoney.push(best)
      if (!result.closest || best.margin > result.closest.margin) result.closest = best
    }
  }
  result.arbs.sort((a, b) => b.profit - a.profit)
  return result
}

// Whether these exact bets would still make a profit at another set of prices.
export function stillProfitable(legs, event, commissions) {
  const quotes = legs.map((leg) => {
    const quote = event.exchanges.find((x) => x.key === leg.exchange)?.[leg.side][leg.outcome]
    return quote && { ...leg, odds: quote.odds }
  })
  if (!quotes.every(Boolean)) return false
  return worstProfit(stakeLegs(quotes, 10_000_000, commissions), event.outcomes, commissions) > 0
}

// Compares what the user said yes to with the prices a moment later.
export function recheck(shown, freshEvent, options) {
  const latest = freshEvent ? findArbs([freshEvent], options).arbs[0] : null
  if (!latest) return { status: 'gone' }
  const plan = (arb) => arb.legs.map((l) => `${l.exchange}/${l.side}/${l.outcome}`).join()
  const asGood = latest.profit >= shown.profit && plan(latest) === plan(shown)
  return { status: asGood ? 'ok' : 'changed', arb: latest }
}
