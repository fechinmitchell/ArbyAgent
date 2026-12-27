import { useState } from 'react'
import { EXCHANGES } from '../core/arb.js'
import { checkKey, LEAGUES } from '../core/feed.js'
import { resetBook } from '../core/store.js'
import { euro } from '../format.js'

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

export default function Settings({ state, change }) {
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
        <div className="switch" role="group" aria-label="Prices">
          <button aria-pressed={state.mode === 'practice'} onClick={() => change({ mode: 'practice' })}>
            Practice
          </button>
          <button aria-pressed={state.mode === 'real'} onClick={() => change({ mode: 'real' })}>
            Real
          </button>
        </div>
        <p className="muted">Bets are pretend either way. This app can't spend money.</p>
        {state.mode === 'real' && <RealPrices {...{ state, change }} />}
      </section>

      {state.mode === 'real' && (
        <section className="slip">
          <h2>Leagues</h2>
          <p className="muted">Each one uses one price check when it has games.</p>
          <div className="chips">
            {Object.entries(LEAGUES).map(([id, name]) => (
              <button key={id} aria-pressed={state.leagues.includes(id)} onClick={() => toggle(id)}>
                {name}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="slip">
        <h2>Money and fees</h2>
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
      </section>

      <section className="slip">
        <h2>Before you use real money</h2>
        <p>
          The profit is only locked in if every bet goes through. If one does and the other price moves, you're left
          with a normal bet that can lose. You'd also need money sitting in each exchange beforehand.
        </p>
      </section>

      <section className="slip">
        <h2>Start again</h2>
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
      </section>
    </>
  )
}
