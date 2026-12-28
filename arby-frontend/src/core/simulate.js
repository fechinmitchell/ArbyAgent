import { BOOKMAKERS, findArbs, MAX_BELIEVABLE_MARGIN, stillProfitable } from './arb.js'
import { gameOf, KINDS, kindOf } from './market.js'
import { sportName } from './rules.js'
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

// What each sport and kind of bet turned up, most arbs first. `best` is the
// nearest it got, which is negative when every option would have lost.
// `differ` counts games that only looked like arbs between sites that may
// settle them differently.
function tally(ordered, compared, bets, options) {
  const rows = new Map()
  const rowFor = (event) => {
    const name = `${sportName(event.sport)}, ${KINDS[kindOf(event)]}`
    if (!rows.has(name)) rows.set(name, { name, games: new Set(), arbs: 0, best: -Infinity, differ: new Set() })
    return rows.get(name)
  }
  for (const { at, events } of ordered) {
    for (const arb of findArbs(events, { ...options, now: at, rulesDiffer: true }).arbs)
      rowFor(arb.event).differ.add(arb.event.id)
  }
  for (const { event, margin } of compared) {
    const row = rowFor(event)
    row.games.add(gameOf(event))
    if (margin <= MAX_BELIEVABLE_MARGIN) row.best = Math.max(row.best, margin)
  }
  for (const bet of bets) rowFor(bet).arbs += 1
  return [...rows.values()]
    .map((row) => ({ ...row, games: row.games.size, differ: row.differ.size }))
    .sort((a, b) => b.arbs - a.arbs || b.differ - a.differ || b.games - a.games)
}

// Replays price snapshots, [{ at, events }], three ways:
//   all        every game with an arb, once, with a bigger stake than `perBet`
//              where the smallest bet allowed calls for it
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
    const toBet = (arb) => ({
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
    })
    return { ...found, compared: found.options, settings: options, bets: found.arbs.map(toBet), toBet }
  }

  const compared = []
  let stale = 0
  let suspicious = 0
  const affordable = []
  const seen = ordered.map(({ events }, i) => {
    for (const event of events) {
      games.add(gameOf(event))
      anyBookmaker ||= event.exchanges.some((x) => BOOKMAKERS[x.key])
      anyLay ||= event.exchanges.some((x) => Object.keys(x.lay).length > 0)
    }
    const found = arbsAt(i, events, perBet)
    if (found.closest && (!closest || found.closest.margin > closest.margin)) closest = found.closest
    compared.push(...found.compared)
    stale += found.stale
    suspicious += found.suspicious
    affordable.push(...found.bets)
    const dearer = found.needMoreMoney.flatMap(
      ({ event, budgetNeeded }) => findArbs([event], { ...found.settings, budget: budgetNeeded }).arbs,
    )
    return [...found.bets, ...dearer.map(found.toBet)]
  })

  const first = new Map()
  const highest = new Map()
  for (const bet of seen.flat()) if (!first.has(bet.id)) first.set(bet.id, bet)
  for (const bet of affordable) {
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
    kinds: tally(ordered, compared, [...first.values()], { minStake, commissions, using, budget: perBet }),
    games: games.size,
    gamesCompared: new Set(compared.map((option) => gameOf(option.event))).size,
    stale,
    suspicious,
    checks: ordered.length,
    from: ordered[0]?.at ?? null,
    to: ordered.at(-1)?.at ?? null,
    closest,
    anyLay,
    anyBookmaker,
  }
}
