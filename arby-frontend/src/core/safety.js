import { findArbs, worstProfit } from './arb.js'

// Everything that stands between an arb and a bet. The danger is one bet being
// accepted and the next refused, so what is already accepted can never risk
// more than the money left before the stop.

const quoteFor = (event, { exchange, outcome }, side) =>
  event.exchanges.find((x) => x.key === exchange)?.[side][outcome]

// What could still be lost before you're `stopAt` down. Winnings don't raise it.
export const allowance = (bets, stopAt) =>
  Math.min(stopAt, stopAt + bets.reduce((sum, bet) => sum + bet.profit, 0))

export const hasStopped = ({ allowed, minStake }) => allowed < minStake

// The opposite bet at the same site, which cancels an accepted one for a small
// loss. It needs no extra money there. Null if there is no price to do it at.
export function closing(leg, event, minStake) {
  const side = leg.side === 'back' ? 'lay' : 'back'
  const quote = quoteFor(event, leg, side)
  if (!quote) return null
  const stake = Math.max(minStake, Math.round((leg.stake * leg.odds) / quote.odds))
  return { ...leg, side, odds: quote.odds, size: quote.size, stake, closes: true }
}

const canClose = (leg, event, minStake) => {
  const close = closing(leg, event, minStake)
  return close?.size != null && close.size >= close.stake
}

// Thinnest first: the less money there is behind a price, the likelier it is to go.
const likeliestToFail = (legs) => [...legs].sort((a, b) => a.size / a.stake - b.size / b.stake)

// The most that could be lost if the last bet failed and nothing could be closed.
const exposure = (legs, outcomes, commissions) => Math.max(0, -worstProfit(legs.slice(0, -1), outcomes, commissions))

// An arb's bets in the order to place them, or null if it can't be done safely.
// Tries the likeliest to fail first, then the orders that leave less exposed.
function inOrder(arb, { allowed, minStake, commissions }) {
  const { event } = arb
  const legs = likeliestToFail(arb.legs)
  const orders = legs.map((_, i) => {
    const last = legs.length - 1 - i
    const order = [...legs.filter((leg) => leg !== legs[last]), legs[last]]
    return { order, exposed: exposure(order, event.outcomes, commissions) }
  })
  const closable = orders.filter(({ order }) => order.slice(0, -1).every((leg) => canClose(leg, event, minStake)))
  if (!closable.length) return null
  return closable.find(({ exposed }) => exposed <= allowed) ?? closable.reduce((a, b) => (b.exposed < a.exposed ? b : a))
}

// The arb with its bets in order and `exposed` added, with smaller stakes if
// that's what it takes. Null if it can't be made safe.
export function makeSafe(arb, options) {
  let latest = arb
  while (latest) {
    if (!latest.sizeKnown) return null
    const plan = inOrder(latest, options)
    if (!plan) return null
    if (plan.exposed <= options.allowed) return { ...latest, legs: plan.order, exposed: plan.exposed }
    const budget = Math.min(latest.risk - 1, Math.floor((latest.risk * options.allowed) / plan.exposed))
    latest = findArbs([latest.event], { ...options, budget }).arbs[0]
  }
  return null
}

// Compares what the user said yes to with the prices a moment later, putting
// it through every check again.
export function recheck(shown, freshEvent, options) {
  const arb = freshEvent ? findArbs([freshEvent], options).arbs[0] : null
  const latest = arb && makeSafe(arb, options)
  if (!latest) return { status: 'gone' }
  const plan = (a) => a.legs.map((l) => `${l.exchange}/${l.side}/${l.outcome}`).sort().join()
  const asGood = latest.profit >= shown.profit && plan(latest) === plan(shown)
  return { status: asGood ? 'ok' : 'changed', arb: latest }
}

// Places the bets one at a time, each only once the one before is accepted.
// `accepts(leg, i)` says whether the site takes it. If one is refused, whatever
// was accepted is closed off at the prices in `event`.
export function carryOut(arb, { accepts, event, minStake, commissions }) {
  const accepted = []
  for (const [i, leg] of arb.legs.entries()) {
    if (accepts(leg, i)) {
      accepted.push(leg)
      continue
    }
    if (!accepted.length) return { status: 'refused' }
    const legs = [...accepted, ...accepted.map((l) => closing(l, event, minStake)).filter(Boolean)]
    return { status: 'closed', legs, profit: worstProfit(legs, arb.event.outcomes, commissions) }
  }
  return { status: 'placed', legs: accepted, profit: arb.profit }
}
