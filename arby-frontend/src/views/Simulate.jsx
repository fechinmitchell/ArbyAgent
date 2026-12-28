import { useEffect, useMemo, useRef, useState } from 'react'
import { fromCsv, toCsv } from '../core/csv.js'
import { checkCost, everyJob, failureNotice } from '../core/coverage.js'
import { busiestLeagues, creditsEach, DEFAULT_LEAGUES, siteCount } from '../core/feed.js'
import { downloadPast, pastCost } from '../core/history.js'
import { marketName } from '../core/market.js'
import { practiceWeek } from '../core/practice.js'
import { addChecks, getChecks, getPast, KEEP_MS, savePast } from '../core/records.js'
import { simulate } from '../core/simulate.js'
import { fetchNewChecks } from '../core/sync.js'
import { euro, percent, when } from '../format.js'
import { saveFile } from '../save-file.js'
import Leg from './Leg.jsx'

const SOURCES = { today: 'Today', checks: 'My checks', past: 'Past days', example: 'Example' }
const USING = { exchanges: 'Exchanges only', bookmakers: 'With bookmakers' }
const DAYS = [1, 3, 7, 14]
const CHOICES = {
  money: { label: 'Money to start with', values: [1000, 5000, 10000, 50000], show: (v) => `€${v / 100}` },
  perBet: { label: 'Most on each bet', values: [1000, 2000, 5000, 10000], show: (v) => `€${v / 100}` },
  betsPerDay: { label: 'Bets a day', values: [1, 3, 5, 10], show: String },
}
const PLANS = {
  all: {
    name: 'Every one found',
    about: 'Every bet with an arb, once each. It ignores your limits, and some need more than your usual stake to meet the smallest bet allowed.',
  },
  realistic: {
    name: 'Realistic',
    about: 'Taken as they appeared, within your money and daily limit. Money is tied up until each game ends, and arbs gone by the next check are left out.',
  },
  best: {
    name: 'Best priced',
    about: 'The highest profit percentages, within the same limits. Picked with hindsight, so you would only have known afterwards.',
  },
}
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

function Nothing({ closest }) {
  return (
    <p>
      No bets worth making.
      {closest?.margin <= 0 &&
        ` The closest was ${closest.event.home} v ${closest.event.away}, which would have lost ${percent(-closest.margin)}.`}
      {closest?.margin > 0 &&
        ` ${closest.event.home} v ${closest.event.away} came close, but the stakes were under the minimum bet.`}
    </p>
  )
}

function Kinds({ kinds }) {
  const differ = kinds.some((k) => k.differ > 0)
  return (
    <article className="slip">
      <h2>Where the arbs are</h2>
      <ul className="legs">
        {kinds.map(({ name, games, arbs, best, differ: other }) => (
          <li key={name}>
            <div>
              <strong>{name}</strong>
              <span>
                {count(games, 'game')} compared
                {other > 0 && `, ${other} with different rules`}
              </span>
            </div>
            <div className="amount">
              <strong>{count(arbs, 'arb')}</strong>
              {Number.isFinite(best) && <span>{best > 0 ? `best ${percent(best)}` : `closest lost ${percent(-best)}`}</span>}
            </div>
          </li>
        ))}
      </ul>
      {differ && (
        <p className="muted">
          "Different rules" looked like arbs, but the sites may settle them differently, for example if a tennis player
          retires. One bet could lose while the other is refunded, so they aren't counted.
        </p>
      )}
    </article>
  )
}

// Checks every sport in one go, after saying what it costs.
function Everything({ oddsKey, creditsLeft, each, busy, onRun }) {
  const [jobs, setJobs] = useState(null)
  const [status, setStatus] = useState(null)
  async function look() {
    setStatus('Looking up what is on…')
    try {
      setJobs((await everyJob({ key: oddsKey })).jobs)
      setStatus(null)
    } catch (error) {
      setStatus(error.message)
    }
  }
  if (!jobs)
    return (
      <button className="quiet on-ground" disabled={busy || status?.endsWith('…')} onClick={look}>
        {status ?? 'Check every sport at once'}
      </button>
    )
  const winners = jobs.filter((job) => job.market === 'h2h')
  const option = (label, list) => {
    const cost = list.length * each
    return (
      <button
        className="quiet on-ground"
        disabled={busy || !list.length || (creditsLeft != null && creditsLeft < cost)}
        onClick={() => {
          setJobs(null)
          onRun(list)
        }}
      >
        {label}: up to {count(cost, 'credit')}
      </button>
    )
  }
  return (
    <>
      <p className="aside">
        {count(winners.length, 'league')} with games in the next 3 days
        {creditsLeft != null && `. You have ${count(creditsLeft, 'credit')} left`}
      </p>
      {option('Who wins', winners)}
      {option('Every kind of bet', jobs)}
    </>
  )
}

function Results({ result, now, example, using, onUsing, children }) {
  const [plan, setPlan] = useState('realistic')
  const { bets, staked, moved, unknown } = result[plan]
  return (
    <>
      <Chips label="Sites to compare" options={Object.entries(USING)} value={using} onPick={onUsing} />
      <article className="slip">
        <p className="muted">
          {example ? 'Made-up prices, ' : 'Real prices, '}
          {count(result.checks, 'check')} of {count(result.games, 'game')}. Profit is after fees.
        </p>
        <div className="plans" role="group" aria-label="Which bets to count">
          {Object.entries(PLANS).map(([id, { name }]) => (
            <button key={id} aria-pressed={id === plan} onClick={() => setPlan(id)}>
              <span>
                {name}
                <small>{count(result[id].bets.length, 'bet')}</small>
              </span>
              <strong>+{euro(result[id].profit)}</strong>
            </button>
          ))}
        </div>
        {using === 'bookmakers' && (
          <p>
            {result.anyBookmaker
              ? 'These bets each use at least one bookmaker, such as Paddy Power. Bookmakers can limit or close accounts that do this, so it may not last.'
              : 'There are no bookmaker prices in these checks. New checks include them.'}
          </p>
        )}
        <p className="muted">{PLANS[plan].about}</p>
        {result.all.bets.length === 0 ? (
          <Nothing closest={result.closest} />
        ) : bets.length === 0 ? (
          <p>None of the bets found fit these limits.</p>
        ) : (
          <p>
            {euro(staked)} bet in total.{' '}
            {moved > 0 && `${count(moved, 'bet')} had gone by the next check. `}
            {unknown > 0 && `${count(unknown, 'bet')} had no later check to compare.`}
          </p>
        )}
        {result.games > 0 && (
          <p className="muted">
            {count(result.gamesCompared, 'game')} had prices at two or more of these sites to compare.
            {result.stale > 0 && ` ${count(result.stale, 'bet')} left out because the prices were over 3 minutes old.`}
            {result.suspicious > 0 && ` ${count(result.suspicious, 'bet')} left out because the prices looked wrong.`}
          </p>
        )}
        {result.games > 0 && !result.anyLay && (
          <p className="muted">These prices had no "bet against" odds, so only some kinds of arb could be found.</p>
        )}
      </article>
      {children}
      {!example && result.kinds.length > 0 && <Kinds kinds={result.kinds} />}
      <p className="mode">
        {example
          ? 'This shows how the screen works. It says nothing about whether Arby makes money.'
          : "This can't show whether both bets would really have gone through. One that didn't could have lost money."}
      </p>
      {bets.map((bet) => (
        <details className="slip bet" key={bet.id}>
          <summary>
            <span>
              <strong>
                {bet.home} v {bet.away}
              </strong>
              {marketName(bet) && <span className="muted">{marketName(bet)}</span>}
              <span className="muted">{when(bet.at, now)}</span>
              <span className="muted">{NEXT[bet.next]}</span>
            </span>
            <span className="amount">
              <strong>+{euro(bet.profit)}</strong>
              <span className="muted">{percent(bet.margin)}</span>
            </span>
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

export default function Simulate({ state, now, onCheck, onAllSites, onSim, onCredits, onAddKey }) {
  const [source, setSource] = useState('today')
  const [using, setUsing] = useState('exchanges')
  const [days, setDays] = useState(7)
  const [checks, setChecks] = useState([])
  const [automatic, setAutomatic] = useState(false)
  const [message, setMessage] = useState(null)
  const [past, setPast] = useState(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const [example] = useState(() => practiceWeek(now))
  const stop = useRef(null)

  useEffect(() => {
    let open = true
    async function loadChecks() {
      const saved = await getChecks()
      if (open) setChecks(saved)
      if (!state.oddsKey) return
      const have = saved.map((c) => c.at)
      const synced = await fetchNewChecks({ key: state.oddsKey, have, since: Date.now() - KEEP_MS })
      const all = synced.checks.length ? await addChecks(synced.checks) : null
      if (!open) return
      setAutomatic(synced.on)
      if (all) setChecks(all)
    }
    loadChecks()
    getPast().then((saved) => open && setPast(saved))
    return () => {
      open = false
      stop.current?.abort()
    }
  }, [state.oddsKey])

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
  const { sim, minStake, commissions, oddsKey, leagues } = state
  const result = useMemo(
    () => (snapshots.length ? simulate(snapshots, { ...sim, minStake, commissions, using }) : null),
    [snapshots, sim, minStake, commissions, using],
  )
  const busy = progress != null

  async function checkNow(jobs) {
    setError(null)
    setProgress(0)
    try {
      const prices = await onCheck(jobs)
      setChecks(await addChecks([{ at: Date.now(), events: prices.events }]))
      const failure = failureNotice(prices.failed)
      if (failure) setError(`${failure.title} ${failure.body}`)
    } catch (e) {
      setError(e.message)
    } finally {
      setProgress(null)
    }
  }

  async function loadFile(event) {
    const [file] = event.target.files
    event.target.value = ''
    if (!file) return
    setError(null)
    setMessage(null)
    try {
      const added = fromCsv(await file.text())
      setChecks(await addChecks(added))
      setMessage(`Loaded ${count(added.length, 'check')}.`)
    } catch (e) {
      setError(e.message)
    }
  }

  async function download() {
    const control = new AbortController()
    stop.current = control
    setError(null)
    setProgress(0)
    try {
      const got = await downloadPast({
        key: oddsKey, leagues: state.autoLeagues ? await busiestLeagues({ key: oddsKey }) : leagues, days, now: Date.now(), onProgress: setProgress, signal: control.signal,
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

  const ready = oddsKey && (state.autoLeagues || leagues.length > 0)
  const each = creditsEach(state.allSites)
  const checkUses = checkCost(state) * each
  const cost = pastCost(days, state.autoLeagues ? DEFAULT_LEAGUES.length : leagues.length, now)
  const intro = {
    today: "What you'd have made today. Each check takes real prices as they are now and adds them to the day.",
    checks: 'Your free price history. Every check is saved with all its prices, and replayed here as one run.',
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
            setMessage(null)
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
        {(source === 'today' || source === 'past') && !ready && (
          <button className="go" onClick={onAddKey}>
            {oddsKey ? 'Pick a league' : 'Add your odds key'}
          </button>
        )}
        {source === 'today' && ready && (
          <>
            <Chips
              label="How many sites to check"
              options={[[false, `${siteCount(false)} sites`], [true, `All ${siteCount(true)}, double credits`]]}
              value={state.allSites}
              onPick={onAllSites}
            />
            <button className="go" disabled={busy} onClick={() => checkNow()}>
              {busy ? 'Checking prices…' : 'Check prices now'}
            </button>
            <p className="aside">Uses up to {count(checkUses, 'credit')}</p>
            <Everything {...{ oddsKey, busy, each }} creditsLeft={state.creditsLeft} onRun={checkNow} />
          </>
        )}
        {source === 'checks' && (
          <>
            <button
              className="go"
              disabled={!checks.length}
              onClick={() => saveFile('arby-prices.csv', toCsv(checks))}
            >
              Download {checks.length ? count(checks.length, 'check') : 'prices'}
            </button>
            <label className="file">
              Load a downloaded file
              <input id="load-prices" type="file" accept=".csv,text/csv" onChange={loadFile} />
            </label>
            <p className="aside" role="status">
              {message ?? `Automatic checks are ${automatic ? 'on, four times a day' : 'off'}.`}
            </p>
          </>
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
          {source === 'past' && (
            <p className="mode">
              {when(result.from, now)} to {when(result.to, now)}
              {!past.complete && '. This run stopped early'}
            </p>
          )}
          <Results {...{ result, now }} example={source === 'example'} using={using} onUsing={setUsing}>
            <details className="limits">
              <summary>
                €{sim.money / 100} in total, up to €{sim.perBet / 100} a bet, {sim.betsPerDay} a day. Change
              </summary>
              {Object.entries(CHOICES).map(([id, { label, values, show }]) => (
                <div key={id}>
                  <p>{label}</p>
                  <Chips
                    label={label}
                    options={values.map((v) => [v, show(v)])}
                    value={sim[id]}
                    onPick={(v) => onSim({ [id]: v })}
                  />
                </div>
              ))}
            </details>
          </Results>
        </>
      )}
      {!result && source === 'today' && ready && (
        <p className="aside">No checks today yet.</p>
      )}
    </>
  )
}
