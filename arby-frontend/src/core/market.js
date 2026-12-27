// One game can have several bets on it, and each is its own event. Anything
// but the feed's usual match bet adds to the game's id:
//   abc        who wins, or win/draw/win in football
//   abc:draw   win/draw/win in a sport that usually has two results
//   abc:2.5    over/under 2.5
//   abc:h-1.5  handicap, home side -1.5

export const gameOf = ({ id }) => id.split(':')[0]
const betOf = ({ id }) => id.split(':')[1] ?? ''

export function kindOf(event) {
  const bet = betOf(event)
  if (bet.startsWith('h')) return 'handicap'
  if (bet && bet !== 'draw') return 'total'
  return bet === 'draw' || event.sport?.startsWith('soccer_') || event.sport === 'practice' ? 'result' : 'winner'
}

// The feed's name for the market an event came from.
export const feedMarket = (event) => ({ handicap: 'spreads', total: 'totals' })[kindOf(event)] ?? 'h2h'

const signed = (line) => (line > 0 ? `+${line}` : String(line))

export function outcomesOf(event) {
  const { home, away } = event
  const bet = betOf(event)
  switch (kindOf(event)) {
    case 'handicap': {
      const line = Number(bet.slice(1))
      return [`${home} ${signed(line)}`, `${away} ${signed(-line)}`]
    }
    case 'total':
      return [`Over ${bet}`, `Under ${bet}`]
    case 'result':
      return [home, 'Draw', away]
    default:
      return [home, away]
  }
}

export const KINDS = { winner: 'who wins', result: 'who wins', total: 'over/under', handicap: 'handicap' }

const UNITS = { soccer: 'goals', icehockey: 'goals', handball: 'goals' }

// What to call the bet on screen, or null when it's simply who wins.
export function marketName(event) {
  const kind = kindOf(event)
  if (kind === 'handicap') return 'Handicap'
  if (kind === 'total') return `Over/under ${betOf(event)} ${UNITS[event.sport?.split('_')[0]] ?? 'points'}`
  return betOf(event) === 'draw' ? 'Result in normal time' : null
}
