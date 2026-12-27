import { EXCHANGES, legRisk } from '../core/arb.js'
import { euro } from '../format.js'

export default function Leg({ leg }) {
  const name = leg.outcome === 'Draw' ? 'a draw' : leg.outcome
  const back = leg.side === 'back'
  return (
    <li>
      <div>
        <strong>
          {back ? 'Bet on' : 'Bet against'} {name}
        </strong>
        <span>
          {EXCHANGES[leg.exchange].name}, {back ? 'back' : 'lay'} at {leg.odds.toFixed(2)}
          {!back && `, stake ${euro(leg.stake)}`}
        </span>
      </div>
      <div className="amount">
        <strong>{euro(legRisk(leg))}</strong>
        <span>{back ? 'stake' : 'at risk'}</span>
      </div>
    </li>
  )
}
