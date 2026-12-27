import { findArbs, stillProfitable } from './arb.js'
import { GAME_LENGTH_MS } from './store.js'

// Prices further apart than this say nothing about whether a bet would have held.
const NEXT_CHECK_MS = 90 * 60_000

// 'held' if the same bets still made a profit at the next check, 'moved' if
// not, 'unknown' if there was no later check soon enough before kick-off.
function stillThere(arb, later, { now, commissions }) {
  const next = later.find((s) => s.events.some((e) => e.id === arb.event.id))
  if (!next || next.at - now > NEXT_CHECK_MS || next.at >= arb.event.start) return 'unknown'
  const event = next.events.find((e) => e.id === arb.event.id)
  return stillProfitable(arb.legs, event, commissions) ? 'held' : 'moved'
}

// Replays price snapshots in order, saying yes to every arb the money allows.
// `snapshots` is [{ at, events }]. Money is tied up until each game ends.
export function simulate(snapshots, { startingMoney, minStake, commissions }) {
  const ordered = [...snapshots].sort((a, b) => a.at - b.at)
  const bets = []
  const taken = new Set()
  const spotted = new Set()
  const games = new Set()
  let closest = null
  let anyLay = false

  ordered.forEach((snapshot, i) => {
    const { at, events } = snapshot
    const options = { now: at, minStake, commissions }
    const free = () =>
      bets.reduce((sum, b) => sum + (b.endsAt <= at ? b.profit : -b.risk), startingMoney)

    for (const event of events) {
      games.add(event.id)
      anyLay ||= event.exchanges.some((x) => Object.keys(x.lay).length > 0)
    }
    const all = findArbs(events, { ...options, budget: startingMoney })
    all.arbs.forEach((arb) => spotted.add(arb.event.id))
    if (all.closest && (!closest || all.closest.margin > closest.margin)) closest = all.closest

    for (;;) {
      const open = events.filter((e) => !taken.has(e.id))
      const [arb] = findArbs(open, { ...options, budget: Math.max(0, free()) }).arbs
      if (!arb) break
      taken.add(arb.event.id)
      bets.push({
        id: arb.event.id,
        home: arb.event.home,
        away: arb.event.away,
        at,
        endsAt: arb.event.start + GAME_LENGTH_MS,
        legs: arb.legs,
        risk: arb.risk,
        profit: arb.profit,
        next: stillThere(arb, ordered.slice(i + 1), options),
      })
    }
  })

  const total = (list) => list.reduce((sum, b) => sum + b.profit, 0)
  return {
    bets,
    profit: total(bets),
    heldProfit: total(bets.filter((b) => b.next === 'held')),
    moved: bets.filter((b) => b.next === 'moved').length,
    unknown: bets.filter((b) => b.next === 'unknown').length,
    missed: [...spotted].filter((id) => !taken.has(id)).length,
    games: games.size,
    checks: ordered.length,
    from: ordered[0]?.at ?? null,
    to: ordered.at(-1)?.at ?? null,
    closest,
    anyLay,
  }
}
