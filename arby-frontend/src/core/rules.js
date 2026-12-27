import { kindOf } from './market.js'

// Two bets only cover each other if both sites settle them the same way. A
// tennis retirement or a tie can pay out at one site and be refunded at
// another. This says which sites are known to agree, for each sport and bet.
//
// Read on 27 December 2026 on Betfair's and Smarkets' own rules pages.
// Matchbook's page couldn't be read, and bookmakers vary, so they are left out
// wherever an unusual finish could matter.

const ANY = 'any'
const NONE = []
const READ = ['betfair', 'smarkets']

export const SPORTS = {
  soccer: { name: 'Football', result: ANY, total: ANY, handicap: ANY },
  basketball: { name: 'Basketball', winner: ANY, total: ANY, handicap: ANY },
  // Overtime counts, and a tie after it is refunded.
  americanfootball: { name: 'American football', winner: READ, total: ANY, handicap: ANY },
  // The player who goes through wins once a set is finished. Before that it's refunded.
  tennis: { name: 'Tennis', winner: READ },
  // Two results include overtime. Three results are for normal time.
  icehockey: { name: 'Ice hockey', winner: READ, result: ANY },
  rugbyunion: { name: 'Rugby union', result: ANY, total: ANY, handicap: ANY },
  handball: { name: 'Handball', result: ANY },
  // A draw is refunded.
  mma: { name: 'MMA', winner: READ },
  boxing: { name: 'Boxing', result: ANY },
  // A tie pays half at both.
  aussierules: { name: 'Aussie rules', winner: READ },
  // Known to differ, or not found: extra time, super overs, changed pitchers.
  rugbyleague: { name: 'Rugby league' },
  cricket: { name: 'Cricket' },
  baseball: { name: 'Baseball' },
  lacrosse: { name: 'Lacrosse' },
}

// College games are played until someone wins, so there is no tie to argue over.
const NO_TIES = new Set(['americanfootball_ncaaf', 'americanfootball_ncaaf_fcs'])

const sportOf = (league) => SPORTS[league.split('_')[0]]
export const sportName = (league) => sportOf(league)?.name ?? 'Example games'

function sitesThatAgree(event) {
  if (event.sport === 'practice') return ANY
  const kind = kindOf(event)
  if (kind === 'winner' && NO_TIES.has(event.sport)) return ANY
  return sportOf(event.sport)?.[kind] ?? NONE
}

export const allAgree = (event) => sitesThatAgree(event) === ANY

export function agree(event, sites) {
  const known = sitesThatAgree(event)
  return known === ANY || sites.every((site) => known.includes(site))
}

// The feed's names for the bets worth asking for in a league.
export function marketsFor(league) {
  const sport = sportOf(league)
  if (!sport) return []
  return ['h2h', ...(sport.total ? ['totals'] : []), ...(sport.handicap ? ['spreads'] : [])]
}

