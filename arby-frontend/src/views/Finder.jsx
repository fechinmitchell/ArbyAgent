import { EXCHANGES } from '../core/arb.js'
import { checkCost } from '../core/coverage.js'
import { marketName } from '../core/market.js'
import { clock, euro, percent, when } from '../format.js'
import Leg from './Leg.jsx'

const count = (n, one) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`
const gameCount = (n) => `${n} ${n === 1 ? 'game' : 'games'}`

function Slip({ arb, now, busy, onYes, onNo }) {
  const { event, legs, risk, profit, margin } = arb
  return (
    <article className="slip">
      <p className="muted">
        {event.league}, {when(event.start, now)}
      </p>
      <h2>
        {event.home} v {event.away}
      </h2>
      {marketName(event) && <p>{marketName(event)}</p>}
      <p className="profit">
        <strong>+{euro(profit)}</strong>
        <span>whoever wins, after fees ({percent(margin)})</span>
      </p>
      <ul className="legs">
        {legs.map((leg) => (
          <Leg key={`${leg.exchange}${leg.side}${leg.outcome}`} leg={leg} />
        ))}
      </ul>
      <p className="total">
        <span>You put in {euro(risk)}</span>
        <span>You get back {euro(risk + profit)} or more</span>
      </p>
      {arb.limitedBySize && <p className="muted">Stakes are smaller because that's all the exchange has at this price.</p>}
      {!arb.sizeKnown && <p className="muted">The feed didn't say how much you can bet at these prices.</p>}
      <div className="choice">
        <button className="quiet" disabled={busy} onClick={onNo}>
          No thanks
        </button>
        <button className="go" disabled={busy} onClick={onYes}>
          {busy ? 'Checking price…' : 'Yes, place it'}
        </button>
      </div>
    </article>
  )
}

function Nothing({ found, events, money, now, minStake }) {
  if (money.free < 2 * minStake && money.nextFree)
    return (
      <>
        <h2>Your money is in play</h2>
        <p>
          {euro(money.tiedUp)} is tied up in open bets. The next one is free{' '}
          {money.nextFree - now < 60_000 ? 'in a few seconds' : when(money.nextFree, now).toLowerCase()}.
        </p>
      </>
    )
  const { closest, compared, needMoreMoney, suspicious } = found
  const names = [...new Set(events.map((e) => e.league))]
  const leagues = names.length > 4 ? count(names.length, 'league') : names.join(', ')
  const cheapest = Math.min(...needMoreMoney.map((o) => o.budgetNeeded))
  return (
    <>
      <h2>Nothing worth betting on right now</h2>
      <p>
        {compared ? `Compared ${count(compared, 'bet')} in ${leagues}.` : 'Nothing to compare in the next 3 days.'}{' '}
        {closest && closest.margin <= 0 &&
          `The closest was ${closest.event.home} v ${closest.event.away}, which would lose ${percent(-closest.margin)}.`}
      </p>
      {needMoreMoney.length > 0 && (
        <p>
          {gameCount(needMoreMoney.length)} would profit, but you'd need at least {euro(cheapest)} to cover the
          minimum bets.
        </p>
      )}
      {suspicious > 0 && <p>{gameCount(suspicious)} left out because the prices looked wrong.</p>}
    </>
  )
}

export default function Finder(props) {
  const { state, practice, money, now, scan, found, current, left, busy, notice } = props
  const needsKey = !practice && !state.oddsKey
  const needsLeague = !practice && !state.autoLeagues && state.leagues.length === 0
  return (
    <>
      {practice && (
        <p className="mode">
          Practice: made-up teams and prices.{' '}
          <button onClick={props.onSettings}>Use real prices</button>
        </p>
      )}

      <div aria-live="polite">
        {notice && (
          <div className={`notice ${notice.tone}`}>
            <strong>{notice.title}</strong>
            {notice.body && <p>{notice.body}</p>}
          </div>
        )}
      </div>

      {current && (
        <Slip arb={current} now={now} busy={Boolean(busy)} onYes={props.onYes} onNo={props.onNo} />
      )}
      {current && left > 1 && <p className="aside">{left - 1} more after this</p>}

      {!current && (
        <section className="hero">
          {scan ? (
            <Nothing {...{ found, money, now }} events={scan.events} minStake={state.minStake} />
          ) : (
            <>
              <h2>Same game, different prices</h2>
              <p>
                When {Object.values(EXCHANGES).map((x) => x.name).join(', ').replace(/, (\w+)$/, ' and $1')} disagree
                enough, betting both ways makes a small profit whoever wins. Arby finds those games and works out the
                stakes.
              </p>
            </>
          )}
          {needsKey || needsLeague ? (
            <button className="go" onClick={props.onSettings}>
              {needsKey ? 'Add your odds key' : 'Pick a league'}
            </button>
          ) : (
            <button className="go" disabled={Boolean(busy)} onClick={props.onScan}>
              {busy ? 'Checking prices…' : scan ? 'Check again' : 'Find me a bet'}
            </button>
          )}
          {!practice && !needsKey && (
            <p className="aside">
              Uses up to {checkCost(state)} {checkCost(state) === 1 ? 'credit' : 'credits'}
              {state.creditsLeft != null && `, ${state.creditsLeft} left this month`}
              {scan && `. Last checked ${clock(scan.at)}`}
              {state.autoLeagues && '. Each check moves on to different sports'}
            </p>
          )}
        </section>
      )}
    </>
  )
}
