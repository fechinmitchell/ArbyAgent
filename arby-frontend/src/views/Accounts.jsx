import { EXCHANGES } from '../core/arb.js'
import { percent } from '../format.js'

const SITES = {
  betfair: {
    signUp: 'https://register.betfair.com',
    signIn: 'https://www.betfair.com/exchange/plus/',
    ireland: 'Irish betting guides list it for Irish customers.',
  },
  smarkets: {
    signUp: 'https://smarkets.com/signup',
    signIn: 'https://smarkets.com',
    ireland: 'Takes Irish customers. Its terms have a section for the Republic of Ireland.',
  },
  matchbook: {
    signUp: 'https://www.matchbook.com',
    signIn: 'https://www.matchbook.com',
    ireland: "Reported to take Irish customers, but that isn't confirmed on its own site. Check before you pay in.",
  },
}

export default function Accounts({ state, onToggle }) {
  const have = Object.keys(SITES).filter((id) => state.accounts.includes(id)).length
  return (
    <>
      <section className="hero">
        <h2 className="small">Your exchange accounts</h2>
        <p>
          You need two for most arbs. You have {have} of {Object.keys(SITES).length}. There's no need to open any until
          the simulation looks worth it.
        </p>
      </section>
      {Object.entries(SITES).map(([id, { signUp, signIn, ireland }]) => {
        const has = state.accounts.includes(id)
        const { name } = EXCHANGES[id]
        return (
          <section className="slip" key={id}>
            <h2>{name}</h2>
            <p className="muted">
              {ireland} Takes about {percent(state.commissions[id])} of winnings.
            </p>
            <a className="go link" href={has ? signIn : signUp} target="_blank" rel="noopener noreferrer">
              {has ? 'Sign in to' : 'Sign up to'} {name}
            </a>
            <button className="quiet" onClick={() => onToggle(id)}>
              {has ? "I don't have this account" : 'I already have one'}
            </button>
          </section>
        )
      })}
      <section className="slip">
        <h2>Keeping it safe</h2>
        <p>
          Let your phone save each password, then Face ID signs you in. Arby never asks for your passwords. Open one
          account at each site, in your own name.
        </p>
      </section>
    </>
  )
}
