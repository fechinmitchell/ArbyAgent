import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { handleAlerts } from '../server/alerts.js'
import { readChecks, runCheck } from '../server/auto.js'
import { isSetUp } from '../server/http.js'

const env = { ODDS_API_KEY: 'the-real-odds-key', CRON_SECRET: 'cron-secret-of-enough-length' }

describe('a stranger', () => {
  // Any use of the store, the feed or alerts fails the test.
  const untouchable = new Proxy({}, { get: (_, name) => () => { throw new Error(`stranger reached ${String(name)}`) } })
  const tools = { env, store: untouchable, push: untouchable, fetcher: untouchable.fetch }
  const guesses = [undefined, '', 'Bearer ', 'Bearer undefined', 'Bearer null', 'Bearer guess', 'the-real-odds-kez']

  it('is turned away everywhere, before anything is read, saved or spent', async () => {
    for (const authorization of guesses) {
      const ask = (path, method = 'GET') =>
        new Request(`https://x.test${path}`, { method, headers: authorization ? { authorization } : {}, body: method === 'GET' ? undefined : '{}' })
      const answers = await Promise.all([
        runCheck(ask('/api/check'), tools),
        readChecks(ask('/api/checks'), tools),
        readChecks(ask('/api/checks?at=1800000000000'), tools),
        ...['GET', 'POST', 'DELETE'].map((method) => handleAlerts(ask('/api/alerts', method), tools)),
      ])
      expect(answers.map((a) => a.status)).toEqual(Array(6).fill(401))
    }
  })

  it("can't start a check with the odds key, or read prices with the schedule's password", async () => {
    const ask = (secret) => new Request('https://x.test/', { headers: { authorization: `Bearer ${secret}` } })
    expect((await runCheck(ask(env.ODDS_API_KEY), tools)).status).toBe(401)
    expect((await readChecks(ask(env.CRON_SECRET), tools)).status).toBe(401)
  })
})

describe('setting it up', () => {
  it('refuses a password short enough to guess', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(isSetUp(env)).toBe(true)
    expect(isSetUp({ ...env, CRON_SECRET: 'short' })).toBe(false)
    expect(isSetUp({})).toBe(false)
    expect(log.mock.calls.flat().join()).not.toContain(env.ODDS_API_KEY)
    log.mockRestore()
  })

  it('asks search engines to stay away', () => {
    const { headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)))
    expect(headers[0].headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' })
  })
})
