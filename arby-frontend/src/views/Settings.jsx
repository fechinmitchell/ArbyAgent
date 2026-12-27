import { useState } from 'react'
import { EXCHANGES } from '../core/arb.js'
import { AUTO_LEAGUES, checkCost, checkKey, LEAGUES } from '../core/feed.js'
import { resetBook } from '../core/store.js'
import { euro } from '../format.js'
import Accounts from './Accounts.jsx'
import Alerts from './Alerts.jsx'

// Set for the hosted preview, which isn't allowed to call the price feed.
const PREVIEW = import.meta.env.VITE_PREVIEW === '1'

function RealPrices({ state, change }) {
  const [key, setKey] = useState(state.oddsKey)
  const [status, setStatus] = useState(null)

  async function submit(event) {
    event.preventDefault()
    setStatus('Checking…')
    try {
      await checkKey(key.trim())
      change({ oddsKey: key.trim(), mode: 'real' })
      setStatus('That works. You are on real prices.')
    } catch (error) {
      setStatus(error.message)
    }
  }

  if (PREVIEW) return <p>Real prices aren't available in this preview. They work once the app is on its own web page.</p>
  return (
    <form onSubmit={submit}>
      <label htmlFor="odds-key">Your odds key</label>
      <input
        id="odds-key"
        type="password"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck="false"
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <button className="go" disabled={!key.trim()}>
        {state.oddsKey ? 'Check and save' : 'Use this key'}
      </button>
      <p role="status" className="muted">
        {status ?? (
          <>
            Get a free one at <a href="https://the-odds-api.com/">the-odds-api.com</a>. It gives you 500 price checks a
            month and stays on this device.
          </>
        )}
      </p>
    </form>
  )
}

function Switch({ label, options, value, onPick }) {
  return (
    <div className="switch" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={String(id)} aria-pressed={id === value} onClick={() => onPick(id)}>
          {text}
        </button>
      ))}
    </div>
  )
}

function More({ title, children }) {
  return (
    <details className="slip more">
      <summary>
        <h2>{title}</h2>
      </summary>
      <div>{children}</div>
    </details>
  )
}

function NumberField({ id, label, value, min, max, step, onCommit }) {
  const [text, setText] = useState(String(value))
  const commit = () => {
    const number = Number(text)
    if (text.trim() && number >= min && number <= max) {
      if (number !== value) onCommit(number)
    } else setText(String(value))
  }
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        {...{ min, max, step }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </div>
  )
}

export default function Settings({ state, change, onPatch }) {
  const [confirming, setConfirming] = useState(false)
  const book = state.books[state.mode]
  const toggle = (id) =>
    change({
      leagues: state.leagues.includes(id) ? state.leagues.filter((l) => l !== id) : [...state.leagues, id],
    })

  return (
    <>
      <section className="slip">
        <h2>Prices</h2>
        <Switch
          label="Prices"
          options={[['practice', 'Practice'], ['real', 'Real']]}
          value={state.mode}
          onPick={(mode) => change({ mode })}
        />
        <p className="muted">Bets are pretend either way. This app can't spend money.</p>
        {state.mode === 'real' && <RealPrices {...{ state, change }} />}
      </section>

      {state.mode === 'real' && <Alerts {...{ state, onPatch }} />}

      {state.mode === 'real' && (
        <More title="Games to check">
          <Switch
            label="Leagues"
            options={[[true, 'Pick for me'], [false, 'I\'ll choose']]}
            value={state.autoLeagues}
            onPick={(autoLeagues) => change({ autoLeagues })}
          />
          {state.autoLeagues ? (
            <p className="muted">
              Arby checks the {AUTO_LEAGUES} busiest of {Object.keys(LEAGUES).length} leagues each time.
            </p>
          ) : (
            <div className="chips">
              {Object.entries(LEAGUES).map(([id, name]) => (
                <button key={id} aria-pressed={state.leagues.includes(id)} onClick={() => toggle(id)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <Switch
            label="Kinds of bet"
            options={[[false, 'Who wins'], [true, 'Goals too']]}
            value={state.goals}
            onPick={(goals) => change({ goals })}
          />
          <p className="muted">
            Goals adds over/under bets and doubles the cost. A check now uses up to {checkCost(state)}{' '}
            {checkCost(state) === 1 ? 'credit' : 'credits'}. Automatic checks always use the busiest leagues, without goals.
          </p>
        </More>
      )}

      <More title="Exchange accounts">
        <Accounts
          state={state}
          onToggle={(id) =>
            onPatch({
              accounts: state.accounts.includes(id)
                ? state.accounts.filter((a) => a !== id)
                : [...state.accounts, id],
            })
          }
        />
      </More>

      <More title="Money and fees">
        <NumberField
          id="starting-money"
          label="Starting money (€)"
          value={state.startingMoney / 100}
          min={5}
          max={10000}
          step={1}
          onCommit={(v) => change({ startingMoney: Math.round(v * 100) })}
        />
        <NumberField
          id="min-stake"
          label="Smallest bet allowed (€)"
          value={state.minStake / 100}
          min={0.1}
          max={100}
          step={0.1}
          onCommit={(v) => change({ minStake: Math.round(v * 100) })}
        />
        {Object.entries(EXCHANGES).map(([id, { name }]) => (
          <NumberField
            key={id}
            id={`fee-${id}`}
            label={`${name} commission (%)`}
            value={Number((state.commissions[id] * 100).toFixed(2))}
            min={0}
            max={20}
            step={0.1}
            onCommit={(v) => change({ commissions: { ...state.commissions, [id]: v / 100 } })}
          />
        ))}
      </More>

      <More title="Before you use real money">
        <p>
          The profit is only locked in if every bet goes through. If one does and the other price moves, you're left
          with a normal bet that can lose. You'd also need money sitting in each exchange beforehand.
        </p>
      </More>

      <More title="Start again">
        <p className="muted">
          Clears {book.bets.length} {state.mode === 'practice' ? 'practice' : 'real-price'}{' '}
          {book.bets.length === 1 ? 'bet' : 'bets'} and goes back to {euro(state.startingMoney)}.
        </p>
        <button
          className="quiet"
          onClick={() => {
            if (confirming) change(resetBook(state))
            setConfirming(!confirming)
          }}
        >
          {confirming ? 'Tap again to clear' : 'Clear results'}
        </button>
      </More>
    </>
  )
}
