import { outcomesOf } from './market.js'

// Price checks as a spreadsheet file that can also be loaded back in.
// One row per price: a game, an exchange, a side and a result.

const COLUMNS = [
  'checked_at', 'game_id', 'sport', 'league', 'home', 'away', 'kick_off',
  'exchange', 'price_updated_at', 'side', 'outcome', 'odds', 'size',
]
const iso = (ms) => new Date(ms).toISOString()
const cell = (value) => (/[",\r\n]/.test(value) ? `"${String(value).replaceAll('"', '""')}"` : String(value))

export function toCsv(checks) {
  const rows = [COLUMNS.join()]
  for (const { at, events } of checks) {
    for (const e of events) {
      for (const x of e.exchanges) {
        for (const side of ['back', 'lay']) {
          for (const [outcome, { odds, size }] of Object.entries(x[side])) {
            rows.push(
              [
                iso(at), e.id, e.sport, e.league, e.home, e.away, iso(e.start),
                x.key, iso(x.updated), side, outcome, odds, size == null ? '' : size / 100,
              ].map(cell).join(),
            )
          }
        }
      }
    }
  }
  return `${rows.join('\r\n')}\r\n`
}

function parseRows(text) {
  const rows = [[]]
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    rows.at(-1).push(quoted?.replaceAll('""', '"') ?? plain)
    if (end !== ',') rows.push([])
  }
  return rows.filter((row) => row.length > 1)
}

export function fromCsv(text) {
  const [header, ...rows] = parseRows(text.replace(/^\uFEFF/, ''))
  if (header?.join() !== COLUMNS.join()) throw new Error("That file isn't a price history from this app.")
  const checks = new Map()
  for (const row of rows) {
    const r = Object.fromEntries(COLUMNS.map((name, i) => [name, row[i]]))
    const [at, start, updated] = [r.checked_at, r.kick_off, r.price_updated_at].map(Date.parse)
    const odds = Number(r.odds)
    if (![at, start, updated].every(Number.isFinite) || !(odds > 1) || !['back', 'lay'].includes(r.side))
      throw new Error('Some rows in that file are damaged, so nothing was loaded.')
    if (!checks.has(at)) checks.set(at, new Map())
    const events = checks.get(at)
    if (!events.has(r.game_id)) {
      const { sport, league, home, away } = r
      const outcomes = outcomesOf({ id: r.game_id, sport, home, away })
      events.set(r.game_id, { id: r.game_id, sport, league, home, away, start, outcomes, exchanges: [] })
    }
    const event = events.get(r.game_id)
    let exchange = event.exchanges.find((x) => x.key === r.exchange)
    if (!exchange) {
      exchange = { key: r.exchange, updated, back: {}, lay: {} }
      event.exchanges.push(exchange)
    }
    exchange[r.side][r.outcome] = { odds, size: r.size === '' ? null : Math.round(Number(r.size) * 100) }
  }
  return [...checks].map(([at, events]) => ({ at, events: [...events.values()] }))
}
