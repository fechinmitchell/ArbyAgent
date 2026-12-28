import { useEffect, useRef, useState } from 'react'
import { findArbs } from './core/arb.js'
import { updateAlerts } from './core/alerts.js'
import { chooseJobs, failureNotice, markChecked } from './core/coverage.js'
import { fetchEvent, fetchPrices } from './core/feed.js'
import { practiceBadMove, practicePrices, practiceRecheck } from './core/practice.js'
import { addChecks } from './core/records.js'
import { allowance, carryOut, hasStopped, makeSafe, recheck } from './core/safety.js'
import { addGone, addSpotted, load, placeBet, placeClosed, save, wallet } from './core/store.js'
import { euro } from './format.js'
import Bets from './views/Bets.jsx'
import Finder from './views/Finder.jsx'
import Settings from './views/Settings.jsx'
import Simulate from './views/Simulate.jsx'

const TABS = { find: 'Find', simulate: 'Simulate', bets: 'Bets', settings: 'Settings' }

const optionsFor = (state, now) => ({
  now,
  budget: Math.max(0, Math.min(wallet(state, now).free, state.maxBet)),
  allowed: allowance(state.books[state.mode].bets, state.stopAt),
  minStake: state.minStake,
  commissions: state.commissions,
})

export default function App() {
  const [state, setState] = useState(load)
  const [tab, setTab] = useState('find')
  const [now, setNow] = useState(Date.now)
  // { events, at, skipped } from the latest check, or null before the first one.
  const [scan, setScan] = useState(null)
  const [busy, setBusy] = useState(null)
  const [notice, setNotice] = useState(null)
  // An arb whose price moved, shown again at its new price.
  const [updated, setUpdated] = useState(null)
  // Practice only: pretend the second bet is refused.
  const [failing, setFailing] = useState(false)
  // Answers that arrive after the user has moved on are dropped.
  const session = useRef(0)

  useEffect(() => {
    save(state)
  }, [state])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const { alerts, oddsKey, startingMoney, minStake, commissions } = state
  useEffect(() => {
    if (!alerts) return
    updateAlerts({ oddsKey, startingMoney, minStake, commissions })
      .then((still) => still || setState((s) => ({ ...s, alerts: false })))
      .catch(() => {})
  }, [alerts, oddsKey, startingMoney, minStake, commissions])

  const practice = state.mode === 'practice'
  const money = wallet(state, now)

  const options = optionsFor(state, now)
  const stopped = hasStopped(options)
  const found = scan && findArbs(scan.events, { ...options, now: scan.at })
  const waiting = found ? found.arbs.filter((arb) => !scan.skipped.includes(arb.event.id)) : []
  const queue = stopped ? [] : waiting.map((arb) => makeSafe(arb, { ...options, now: scan.at })).filter(Boolean)
  const current = stopped ? null : (updated ?? queue[0] ?? null)

  function forgetScan() {
    session.current += 1
    setScan(null)
    setUpdated(null)
    setNotice(null)
    setBusy(null)
  }

  function change(patch) {
    forgetScan()
    setState((s) => ({ ...s, ...patch }))
  }

  // Checks whatever is next in turn, and remembers that it was checked.
  async function checkPrices(settings, jobs, allSites = false) {
    const wanted = jobs ?? (await chooseJobs(settings))
    const result = await fetchPrices({ key: settings.oddsKey, jobs: wanted, allSites })
    setState((s) => ({
      ...s,
      checked: markChecked(s.checked, wanted, result, Date.now()),
      creditsLeft: result.creditsLeft ?? s.creditsLeft,
    }))
    return result
  }

  async function runScan() {
    const mine = ++session.current
    setBusy('scan')
    setNotice(null)
    setUpdated(null)
    try {
      const round = state.round + 1
      const result = practice
        ? { events: practicePrices(round, Date.now()), creditsLeft: state.creditsLeft, failed: [] }
        : await checkPrices(state)
      if (mine !== session.current) return
      const at = Date.now()
      setNow(at)
      if (!practice) addChecks([{ at, events: result.events }])
      setScan({ events: result.events, at, skipped: [] })
      setState((s) => {
        const next = { ...s, round, creditsLeft: result.creditsLeft ?? s.creditsLeft }
        // Counted against the full starting money, so results don't depend on what's tied up.
        const options = { ...optionsFor(next, at), budget: Math.min(next.startingMoney, next.maxBet) }
        return addSpotted(next, findArbs(result.events, options).arbs, at)
      })
      const failure = failureNotice(result.failed)
      if (failure) setNotice({ tone: 'bad', ...failure })
    } catch (error) {
      if (mine === session.current) setNotice({ tone: 'bad', title: error.message })
    } finally {
      if (mine === session.current) setBusy(null)
    }
  }

  const skip = (id) => {
    setUpdated(null)
    setScan((s) => ({ ...s, skipped: [...s.skipped, id] }))
  }

  async function sayYes(arb) {
    const mine = session.current
    setBusy('place')
    setNotice(null)
    try {
      const fresh = practice
        ? { event: practiceRecheck(arb.event, Date.now()), creditsLeft: state.creditsLeft }
        : await fetchEvent({ key: state.oddsKey, event: arb.event })
      if (mine !== session.current) return
      const at = Date.now()
      const checks = optionsFor(state, at)
      const answer = recheck(arb, fresh.event, checks)
      const credited = { ...state, creditsLeft: fresh.creditsLeft ?? state.creditsLeft }
      setNow(at)

      if (answer.status === 'ok') {
        // Real prices can't say whether a site would have refused, so only practice bets fail.
        const fails = practice && failing
        const result = carryOut(answer.arb, {
          ...checks,
          accepts: (_, i) => !(fails && i === answer.arb.legs.length - 1),
          event: fails ? practiceBadMove(fresh.event) : fresh.event,
        })
        skip(arb.event.id)
        if (result.status === 'closed') {
          setState(placeClosed(credited, answer.arb, result, at))
          setNotice({
            tone: 'bad',
            title: `The last bet was refused. Closing off cost ${euro(-result.profit)}.`,
            body: 'Arby cancelled out what was already placed, so the game can\'t cost you any more.',
          })
        } else {
          setState(placeBet(credited, answer.arb, at))
          setNotice({
            tone: 'good',
            title: `Pretend bets placed. ${euro(answer.arb.profit)} locked in.`,
            body: `${arb.event.home} v ${arb.event.away}. Your money comes back when the game ends.`,
          })
        }
      } else if (answer.status === 'changed') {
        setState(credited)
        setUpdated(answer.arb)
        setNotice({
          tone: 'bad',
          title: 'The price moved, so nothing was placed.',
          body: `It still works at the new price below, for ${euro(answer.arb.profit)}.`,
        })
      } else {
        setState(addGone(credited))
        skip(arb.event.id)
        setNotice({
          tone: 'bad',
          title: 'Too late, it no longer passes the checks.',
          body: 'The price moved, so nothing was placed and you lost nothing. This happens a lot in real life too.',
        })
      }
    } catch (error) {
      if (mine === session.current)
        setNotice({ tone: 'bad', title: error.message, body: 'Nothing was placed.' })
    } finally {
      if (mine === session.current) setBusy(null)
    }
  }

  return (
    <div className="app">
      <header>
        <h1>Arby</h1>
        <p className="purse">
          <strong>{euro(money.free)}</strong> free
          <span>pretend money</span>
        </p>
      </header>

      <main>
        {tab === 'find' && (
          <Finder
            {...{ state, practice, money, now, scan, found, current, busy, notice }}
            {...{ stopped, failing }}
            unsafe={waiting.length - queue.length}
            left={queue.length}
            onFailing={setFailing}
            onScan={runScan}
            onYes={() => sayYes(current)}
            onNo={() => {
              setNotice(null)
              skip(current.event.id)
            }}
            onSettings={() => setTab('settings')}
          />
        )}
        {tab === 'simulate' && (
          <Simulate
            {...{ state, now }}
            onCheck={(jobs) => checkPrices(state, jobs, state.allSites)}
            onAllSites={(allSites) => setState((s) => ({ ...s, allSites }))}
            onSim={(patch) => setState((s) => ({ ...s, sim: { ...s.sim, ...patch } }))}
            onCredits={(creditsLeft) =>
              creditsLeft != null && setState((s) => ({ ...s, creditsLeft }))
            }
            onAddKey={() => {
              change({ mode: 'real' })
              setTab('settings')
            }}
          />
        )}
        {tab === 'bets' && <Bets {...{ state, money, now, practice }} />}
        {tab === 'settings' && (
          <Settings {...{ state, change }} onPatch={(patch) => setState((s) => ({ ...s, ...patch }))} />
        )}
      </main>

      <nav aria-label="Main">
        {Object.entries(TABS).map(([id, label]) => (
          <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
    </div>
  )
}
