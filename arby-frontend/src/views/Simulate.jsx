import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchPrices } from '../core/feed.js'
import { downloadPast, pastCost } from '../core/history.js'
import { practiceWeek } from '../core/practice.js'
import { addCheck, getChecks, getPast, savePast } from '../core/records.js'
import { simulate } from '../core/simulate.js'
import { euro, percent, when } from '../format.js'
import Leg from './Leg.jsx'

const SOURCES = { today: 'Today', checks: 'My checks', past: 'Past days', example: 'Example' }
const MONEY = [1000, 5000, 10000, 50000]
const DAYS = [1, 3, 7, 14]
const NEXT = {
  held: 'Still there at the next check',
  moved: 'Gone by the next check',
  unknown: 'No later check to compare',
}

const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const startOfDay = (now) => new Date(now).setHours(0, 0, 0, 0)

function Chips({ label, options, value, onPick }) {
  return (
    <div className="chips on-ground" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} aria-pressed={id === value} onClick={() => onPick(id)}>
          {text}
        </button>
      ))}
    </div>
  )
}

function Results({ result, money, now, example }) {
  const { bets, closest } = result
  return (
    <>
      <article className="slip">
        <p className="muted">
          {example ? 'Made-up prices, ' : 'Real prices, '}
          {count(result.checks, 'check')} of {count(result.games, 'game')}
        </p>
        <p className="profit">
          <strong>+{euro(result.profit)}</strong>
          <span>
            on {euro(money)} after fees, if every bet went through ({percent(result.profit / money)})
          </span>
        </p>
        {bets.length > 0 ? (
          <>
            <p>
              <strong>{euro(result.heldProfit)}</strong> of that came from bets still there at the next check.{' '}
              {result.moved > 0 && `${count(result.moved, 'bet')} had gone by then. `}
              {result.unknown > 0 && `${count(result.unknown, 'bet')} had no later check to compare.`}
            </p>
            {result.missed > 0 && (
              <p className="muted">
                {count(result.missed, 'more game')} would have worked, but the money was tied up.
              </p>
            )}
          </>
        ) : (
          <p>
            No bets worth making.
            {closest?.margin <= 0 &&
              ` The closest was ${closest.event.home} v ${closest.event.away}, which would have lost ${percent(-closest.margin)}.`}
            {closest?.margin > 0 &&
              ` ${closest.event.home} v ${closest.event.away} came close, but the stakes were under the minimum bet.`}
          </p>
        )}
        {result.games > 0 && !result.anyLay && (
          <p className="muted">These prices had no "bet against" odds, so only some kinds of arb could be found.</p>
        )}
      </article>
      <p className="mode">
        {example
          ? "This shows how the screen works. It says nothing about whether Arby makes money."
          : "This can't show whether both bets would really have gone through. One that didn't could have lost money."}
      </p>
      {bets.map((bet) => (
        <details className="slip bet" key={bet.id}>
          <summary>
            <span>
              <strong>
                {bet.home} v {bet.away}
              </strong>
              <span className="muted">{when(bet.at, now)}</span>
              <span className="muted">{NEXT[bet.next]}</span>
            </span>
            <strong>+{euro(bet.profit)}</strong>
          </summary>
          <ul className="legs">
            {bet.legs.map((leg) => (
              <Leg key={`${leg.exchange}${leg.side}${leg.outcome}`} leg={leg} />
            ))}
          </ul>
        </details>
      ))}
    </>
  )
}

export default function Simulate({ state, now, onCredits, onAddKey }) {
  const [source, setSource] = useState('today')
  const [money, setMoney] = useState(state.startingMoney)
  const [days, setDays] = useState(7)
  const [checks, setChecks] = useState([])
  const [past, setPast] = useState(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const [example] = useState(() => practiceWeek(now))
  const stop = useRef(null)

  useEffect(() => {
    getChecks().then(setChecks)
    getPast().then(setPast)
    return () => stop.current?.abort()
  }, [])

  const today = startOfDay(now)
  const snapshots = useMemo(
    () =>
      ({
        today: checks.filter((c) => c.at >= today),
        checks,
        past: past?.snapshots ?? [],
        example,
      })[source],
    [source, checks, past, example, today],
  )
  const { minStake, commissions, oddsKey, leagues } = state
  const result = useMemo(
    () => (snapshots.length ? simulate(snapshots, { startingMoney: money, minStake, commissions }) : null),
    [snapshots, money, minStake, commissions],
  )
  const busy = progress != null

  async function checkNow() {
    setError(null)
    setProgress(0)
    try {
      const prices = await fetchPrices({ key: oddsKey, leagues })
      onCredits(prices.creditsLeft)
      setChecks(await addCheck({ at: Date.now(), events: prices.events }))
      if (prices.leaguesFailed) setError(`${count(prices.leaguesFailed, 'league')} couldn't be checked this time.`)
    } catch (e) {
      setError(e.message)
    } finally {
      setProgress(null)
    }
  }

  async function download() {
    const control = new AbortController()
    stop.current = control
    setError(null)
    setProgress(0)
    try {
      const got = await downloadPast({
        key: oddsKey, leagues, days, now: Date.now(), onProgress: setProgress, signal: control.signal,
      })
      onCredits(got.creditsLeft)
      if (got.snapshots.length) {
        const saved = { days, snapshots: got.snapshots, complete: got.complete }
        setPast(saved)
        await savePast(saved)
      }
      if (got.problem) setError(got.problem)
    } catch (e) {
      setError(e.message)
    } finally {
      setProgress(null)
    }
  }

  const ready = oddsKey && leagues.length > 0
  const cost = pastCost(days, leagues, now)
  const intro = {
    today: "What you'd have made today. Each check takes real prices as they are now and adds them to the day.",
    checks: 'Every real price check made on this device, replayed as one run. It covers more the more you check.',
    past: 'Real prices from past days, one check an hour from 9am to 10pm. This needs a paid Odds API plan.',
    example: 'A made-up week, so you can see what the results look like.',
  }[source]

  return (
    <>
      <section className="hero">
        <h2 className="small">What if you'd really bet?</h2>
        <Chips
          label="Prices to use"
          options={Object.entries(SOURCES)}
          value={source}
          onPick={(id) => {
            setSource(id)
            setError(null)
          }}
        />
        <p>{intro}</p>
        {source === 'past' && (
          <Chips
            label="How far back"
            options={DAYS.map((d) => [d, count(d, 'day')])}
            value={days}
            onPick={setDays}
          />
        )}
        {source !== 'example' && !ready && (
          <button className="go" onClick={onAddKey}>
            {oddsKey ? 'Pick a league' : 'Add your odds key'}
          </button>
        )}
        {source === 'today' && ready && (
          <button className="go" disabled={busy} onClick={checkNow}>
            {busy ? 'Checking prices…' : 'Check prices now'}
          </button>
        )}
        {source === 'past' && ready && !busy && (
          <>
            <button className="go" onClick={download}>
              Run {count(days, 'day')}
            </button>
            <p className="aside">
              Uses up to {cost.toLocaleString()} credits
              {state.creditsLeft != null && `. You had ${state.creditsLeft.toLocaleString()} left`}
            </p>
          </>
        )}
        {source === 'past' && busy && (
          <>
            <progress value={progress} aria-label="Download progress" />
            <button className="quiet on-ground" onClick={() => stop.current?.abort()}>
              Stop
            </button>
          </>
        )}
        {error && (
          <div className="notice bad" role="alert">
            <strong>{error}</strong>
          </div>
        )}
      </section>

      {result && (
        <>
          <Chips
            label="Starting money"
            options={[...new Set([state.startingMoney, ...MONEY])].sort((a, b) => a - b).map((m) => [m, `€${m / 100}`])}
            value={money}
            onPick={setMoney}
          />
          {source === 'past' && (
            <p className="mode">
              {when(result.from, now)} to {when(result.to, now)}
              {!past.complete && '. This run stopped early'}
            </p>
          )}
          <Results {...{ result, money, now }} example={source === 'example'} />
        </>
      )}
      {!result && (source === 'today' || source === 'checks') && ready && (
        <p className="aside">No checks {source === 'today' ? 'today' : 'saved'} yet.</p>
      )}
    </>
  )
}
