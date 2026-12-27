import { BOOKMAKERS, findArbs, stillProfitable } from './arb.js'
import { gameOf } from './market.js'
import { GAME_LENGTH_MS } from './store.js'

// Prices further apart than this say nothing about whether a bet would have held.
const NEXT_CHECK_MS = 90 * 60_000

const dayOf = (ms) => new Date(ms).toDateString()

// 'held' if the same bets still made a profit at the next check, 'moved' if
// not, 'unknown' if there was no later check soon enough before kick-off.
function stillThere(arb, later, { now, commissions }) {
  const next = later.find((s) => s.events.some((e) => e.id === arb.event.id))
  if (!next || next.at - now > NEXT_CHECK_MS || next.at >= arb.event.start) return 'unknown'
  const event = next.events.find((e) => e.id === arb.event.id)
  return stillProfitable(arb.legs, event, commissions) ? 'held' : 'moved'
}

const summary = (bets) => ({
  bets: [...bets].sort((a, b) => a.at - b.at),
  profit: bets.reduce((sum, b) => sum + b.profit, 0),
  staked: bets.reduce((sum, b) => sum + b.risk, 0),
  held: bets.filter((b) => b.next === 'held').length,
  moved: bets.filter((b) => b.next === 'moved').length,
  unknown: bets.filter((b) => b.next === 'unknown').length,
})

// Replays price snapshots, [{ at, events }], three ways:
//   all        every game with an arb, once, ignoring how much money there is
//   realistic  in the order they appeared, within the money and daily limit,
//              leaving out arbs that had gone by the next check
//   best       the highest profit percentages, picked with hindsight, within
//              the same money and daily limit
export function simulate(snapshots, { money, perBet, betsPerDay, minStake, commissions, using = 'exchanges' }) {
  const ordered = [...snapshots].sort((a, b) => a.at - b.at)
  const games = new Set()
  let closest = null
  let anyLay = false
  let anyBookmaker = false

  const arbsAt = (i, events, budget) => {
    const options = { now: ordered[i].at, minStake, commissions, budget, using }
    const found = findArbs(events, options)
    const bets = found.arbs.map((arb) => ({
      id: arb.event.id,
      sport: arb.event.sport,
      home: arb.event.home,
      away: arb.event.away,
      at: options.now,
      endsAt: arb.event.start + GAME_LENGTH_MS,
      legs: arb.legs,
      risk: arb.risk,
      profit: arb.profit,
      margin: arb.margin,
      next: stillThere(arb, ordered.slice(i + 1), options),
    }))
    return { bets, closest: found.closest }
  }

  const seen = ordered.map(({ events }, i) => {
    for (const event of events) {
      games.add(gameOf(event))
      anyBookmaker ||= event.exchanges.some((x) => BOOKMAKERS[x.key])
      anyLay ||= event.exchanges.some((x) => Object.keys(x.lay).length > 0)
    }
    const found = arbsAt(i, events, perBet)
    if (found.closest && (!closest || found.closest.margin > closest.margin)) closest = found.closest
    return found.bets
  })

  const first = new Map()
  const highest = new Map()
  for (const bet of seen.flat()) {
    if (!first.has(bet.id)) first.set(bet.id, bet)
    if (!(highest.get(bet.id)?.margin >= bet.margin)) highest.set(bet.id, bet)
  }

  const realistic = []
  const full = (list, at) => list.filter((b) => dayOf(b.at) === dayOf(at)).length >= betsPerDay
  ordered.forEach(({ at, events }, i) => {
    const tried = new Set(realistic.map((b) => b.id))
    while (!full(realistic, at)) {
      const free = realistic.reduce((sum, b) => sum + (b.endsAt <= at ? b.profit : -b.risk), money)
      const open = events.filter((e) => !tried.has(e.id))
      const [bet] = arbsAt(i, open, Math.max(0, Math.min(perBet, free))).bets
      if (!bet) break
      tried.add(bet.id)
      if (bet.next !== 'moved') realistic.push(bet)
    }
  })

  const best = []
  for (const bet of [...highest.values()].sort((a, b) => b.margin - a.margin)) {
    const overlapping = best.filter((b) => b.at < bet.endsAt && bet.at < b.endsAt)
    const tiedUp = overlapping.reduce((sum, b) => sum + b.risk, 0)
    if (!full(best, bet.at) && tiedUp + bet.risk <= money) best.push(bet)
  }

  return {
    all: summary([...first.values()]),
    realistic: summary(realistic),
    best: summary(best),
    games: games.size,
    checks: ordered.length,
    from: ordered[0]?.at ?? null,
    to: ordered.at(-1)?.at ?? null,
    closest,
    anyLay,
    anyBookmaker,
  }
}
