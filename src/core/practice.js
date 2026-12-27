// Made-up teams and prices, so the app can be tried with no key.

const MINUTE = 60_000

const GAMES = [
  {
    home: 'Harbour Town', away: 'Northgate',
    betfair: { back: [2.3, 3.35, 3.4], lay: [2.32, 3.45, 3.5] },
    smarkets: { back: [2.1, 3.3, 3.35], lay: [2.14, 3.5, 3.55] },
  },
  {
    home: 'Milltown Rovers', away: 'Castle Park',
    betfair: { back: [2.72, 3.4, 2.7], lay: [2.76, 4.1, 3.06] },
    matchbook: { back: [2.6, 3.9, 2.75], lay: [2.74, 4.0, 3.04] },
    smarkets: { back: [2.62, 3.5, 3.0], lay: [2.74, 4.0, 3.05] },
  },
  {
    home: 'Eastfield', away: 'Lough United',
    matchbook: { back: [1.95, 3.6, 4.2], lay: [1.97, 3.75, 4.4] },
    smarkets: { back: [1.85, 3.55, 4.1], lay: [1.88, 3.7, 4.3] },
    // The price has moved by the time you tap yes.
    later: { matchbook: { back: [1.87, 3.6, 4.2], lay: [1.9, 3.75, 4.4] } },
  },
  {
    home: 'Riverside', away: 'Old Quay',
    betfair: { back: [1.8, 3.7, 4.9], lay: [1.82, 3.85, 5.1] },
    matchbook: { back: [1.79, 3.75, 4.8], lay: [1.81, 3.9, 5.0] },
  },
]

function toEvent(game, index, round, now, later = false) {
  const outcomes = [game.home, 'Draw', game.away]
  const side = (odds) => Object.fromEntries(outcomes.map((o, i) => [o, { odds: odds[i], size: 50_000 }]))
  const books = later ? { ...game, ...game.later } : game
  return {
    id: `practice-${round}-${index}`,
    sport: 'practice',
    league: 'Practice league',
    home: game.home,
    away: game.away,
    start: now + (45 + index * 30) * MINUTE,
    outcomes,
    exchanges: ['betfair', 'matchbook', 'smarkets']
      .filter((key) => books[key])
      .map((key) => ({ key, updated: now, back: side(books[key].back), lay: side(books[key].lay) })),
  }
}

export const practicePrices = (round, now) =>
  GAMES.map((game, index) => toEvent(game, index, round, now))

export function practiceRecheck(event, now) {
  const [, round, index] = event.id.split('-')
  return { ...toEvent(GAMES[index], Number(index), round, now, true), start: event.start }
}
