// An over/under bet is its own event, with the line added to the game's id,
// such as "abc123:2.5". Anything else is a bet on the match result.

export const gameOf = ({ id }) => id.split(':')[0]
export const lineOf = ({ id }) => id.split(':')[1] ?? null

export function outcomesOf({ id, sport, home, away }) {
  const line = lineOf({ id })
  if (line) return [`Over ${line}`, `Under ${line}`]
  return sport.startsWith('soccer_') ? [home, 'Draw', away] : [home, away]
}

// "Over/under 2.5 goals", or null for the match result.
export function marketName({ id, sport }) {
  const line = lineOf({ id })
  return line && `Over/under ${line} ${sport?.startsWith('basketball_') ? 'points' : 'goals'}`
}
