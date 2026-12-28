import { isFinished } from '../core/store.js'
import { marketName } from '../core/market.js'
import { clock, euro, when } from '../format.js'
import Leg from './Leg.jsx'

export default function Bets({ state, money, now, practice }) {
  const { bets, spotted, gone } = state.books[state.mode]
  const figures = [
    [euro(money.profit), 'made so far'],
    [euro(money.toCome), 'still to come'],
    [spotted.length, 'spotted'],
    [gone, 'gone too fast'],
  ]
  return (
    <>
      <section className="hero">
        <h2>{practice ? 'Practice results' : 'Results at real prices'}</h2>
        <dl className="figures">
          {figures.map(([value, label]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {bets.length === 0 && <p className="aside">Bets you say yes to show up here.</p>}
      {bets.map((bet) => {
        const done = isFinished(bet, now)
        return (
          <details className="slip bet" key={`${bet.id}${bet.placedAt}`}>
            <summary>
              <span>
                <strong>
                  {bet.home} v {bet.away}
                </strong>
                {marketName(bet) && <span className="muted">{marketName(bet)}</span>}
                <span className="muted">
                  {bet.closed ? `Last bet refused, closed off ${when(bet.placedAt, now).toLowerCase()}` : done ? `Finished, placed ${when(bet.placedAt, now).toLowerCase()}` : practice ? 'Playing now, ends in a few seconds' : `Money back about ${when(bet.endsAt, now).toLowerCase()}`}
                </span>
              </span>
              <strong className={done && bet.profit > 0 ? 'won' : ''}>
                {bet.profit > 0 && '+'}
                {euro(bet.profit)}
              </strong>
            </summary>
            <ul className="legs">
              {bet.legs.map((leg) => (
                <Leg key={`${leg.exchange}${leg.side}${leg.outcome}`} leg={leg} />
              ))}
            </ul>
            <p className="muted">
              {bet.closed ? `Cancelled out at ${clock(bet.placedAt)}` : `${euro(bet.risk)} put in at ${clock(bet.placedAt)}`}
            </p>
          </details>
        )
      })}
    </>
  )
}
