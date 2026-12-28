import { EXCHANGES } from '../core/arb.js'
import { checkCost } from '../core/coverage.js'
import { marketName } from '../core/market.js'
import { clock, euro, percent, when } from '../format.js'
import Leg from './Leg.jsx'

const count = (n, one) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`
const gameCount = (n) => `${n} ${n === 1 ? 'game' : 'games'}`

function Slip({ arb, now, busy, practice, onYes, onNo }) {
  const { event, legs, risk, profit, margin, exposed } = arb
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
      <p className="muted">
        Placed in this order. If a later one is refused, Arby closes off the rest. If even that fails, the most you could
        lose is {euro(exposed)}.
      </p>
      <div className="choice">
        <button className="quiet" disabled={busy} onClick={onNo}>
          No thanks
        </button>
        <button className="go" disabled={busy} onClick={onYes}>
          {busy ? 'Checking…' : 'Yes, place it'}
        </button>
      </div>
      {!practice && <p className="muted">Yes uses 1 credit to check the prices again.</p>}
    </article>
  )
}

function Stopped({ down, stopAt }) {
  return (
    <>
      <h2>Arby has stopped</h2>
      <p>
        You're {euro(down)} down. Another bet could take you past {euro(stopAt)}, so it won't place any more. To carry on,
        clear your results in Settings.
      </p>
    </>
  )
}

function Nothing({ found, unsafe, events, money, now, minStake }) {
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
      {unsafe > 0 && <p>{gameCount(unsafe)} would profit, but didn't pass the safety checks.</p>}
      {suspicious > 0 && <p>{gameCount(suspicious)} left out because the prices looked wrong.</p>}
    </>
  )
}

export default function Finder(props) {
  const { state, practice, money, now, scan, found, current, left, busy, notice, stopped, failing } = props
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
      {practice && current && (
        <div className="chips on-ground" role="group" aria-label="What happens in practice">
          {[[false, 'Bets go through'], [true, 'Last bet refused']].map(([value, label]) => (
            <button key={label} aria-pressed={failing === value} onClick={() => props.onFailing(value)}>
              {label}
            </button>
          ))}
        </div>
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
        <Slip arb={current} {...{ now, practice }} busy={Boolean(busy)} onYes={props.onYes} onNo={props.onNo} />
      )}
      {current && left > 1 && <p className="aside">{left - 1} more after this</p>}

      {!current && (
        <section className="hero">
          {stopped ? (
            <Stopped down={-(money.profit + money.toCome)} stopAt={state.stopAt} />
          ) : scan ? (
            <Nothing {...{ found, money, now }} unsafe={props.unsafe} events={scan.events} minStake={state.minStake} />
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
          {stopped || needsKey || needsLeague ? (
            <button className="go" onClick={props.onSettings}>
              {stopped ? 'Open Settings' : needsKey ? 'Add your odds key' : 'Pick a league'}
            </button>
          ) : (
            <button className="go" disabled={Boolean(busy)} onClick={props.onScan}>
              {busy ? 'Checking prices…' : scan ? 'Check again' : 'Find me a bet'}
            </button>
          )}
          {!practice && !needsKey && !stopped && (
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
