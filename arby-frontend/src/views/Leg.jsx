import { legRisk, siteName } from '../core/arb.js'
import { euro } from '../format.js'

export default function Leg({ leg }) {
  const name = leg.outcome === 'Draw' ? 'a draw' : leg.outcome
  const back = leg.side === 'back'
  return (
    <li>
      <div>
        <strong>
          {leg.closes && 'Close-off: '}
          {back ? 'Bet on' : 'Bet against'} {name}
        </strong>
        <span>
          {siteName(leg.exchange)}, {back ? 'back' : 'lay'} at {leg.odds.toFixed(2)}
          {!back && `, stake ${euro(leg.stake)}`}
        </span>
        {leg.size != null && <span>{euro(leg.size)} available at this price</span>}
      </div>
      <div className="amount">
        <strong>{euro(legRisk(leg))}</strong>
        <span>{back ? 'stake' : 'at risk'}</span>
      </div>
    </li>
  )
}
