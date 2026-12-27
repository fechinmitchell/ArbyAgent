import { useEffect, useState } from 'react'
import { alertServer, phoneSupport, turnOffAlerts, turnOnAlerts } from '../core/alerts.js'

const WHY_NOT = {
  'add-to-home-screen':
    'On an iPhone, alerts only work from the Home Screen. In Safari tap Share, then Add to Home Screen, and open Arby from there. It starts fresh, so add your odds key again.',
  no: "This browser can't show alerts.",
  'no-key': 'Add your odds key above first.',
  off: 'Automatic checks have to be set up first, because they are what finds the bets.',
  'wrong-key': 'The odds key in Vercel is different from the one here. Make them the same.',
}

export default function Alerts({ state, onPatch }) {
  const [server, setServer] = useState({ status: 'checking' })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(null)
  const support = phoneSupport()

  useEffect(() => {
    let open = true
    if (state.oddsKey) alertServer(state.oddsKey).then((answer) => open && setServer(answer))
    return () => {
      open = false
    }
  }, [state.oddsKey])

  const status = support !== 'yes' ? support : state.oddsKey ? server.status : 'no-key'

  async function toggle() {
    setBusy(true)
    setProblem(null)
    try {
      if (state.alerts) await turnOffAlerts(state)
      else await turnOnAlerts(state, server.publicKey)
      onPatch({ alerts: !state.alerts })
    } catch (error) {
      setProblem(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="slip">
      <h2>Phone alerts</h2>
      <p className="muted" role="status">
        {problem ??
          WHY_NOT[status] ??
          (state.alerts
            ? 'On. You get one when an automatic check finds a bet on the exchanges.'
            : 'Get a message when an automatic check finds a bet, so you don\'t have to look.')}
      </p>
      {(status === 'ready' || state.alerts) && (
        <button className={state.alerts ? 'quiet' : 'go'} disabled={busy} onClick={toggle}>
          {busy ? 'One moment…' : state.alerts ? 'Turn alerts off' : 'Turn alerts on'}
        </button>
      )}
    </section>
  )
}
