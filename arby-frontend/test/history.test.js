import { describe, expect, it } from 'vitest'
import { runCheck, readChecks } from '../server/auto.js'
import { fromCsv, toCsv } from '../src/core/csv.js'
import { practicePrices } from '../src/core/practice.js'
import { addChecks } from '../src/core/records.js'
import { fetchNewChecks } from '../src/core/sync.js'

const NOW = 1_800_000_000_000
const events = practicePrices(1, NOW).map((e) => ({ ...e, sport: 'soccer_epl' }))

describe('price history file', () => {
  it('comes back exactly as it was saved', () => {
    const awkward = structuredClone(events[0])
    awkward.home = 'Bray, "The Seasiders"'
    awkward.outcomes[0] = awkward.home
    for (const x of awkward.exchanges)
      for (const side of ['back', 'lay']) {
        x[side] = { [awkward.home]: { odds: 2.5, size: null }, Draw: x[side].Draw, Northgate: x[side].Northgate }
      }
    const checks = [{ at: NOW, events: [awkward, events[1]] }, { at: NOW + 60_000, events: [events[2]] }]
    expect(fromCsv(toCsv(checks))).toEqual(checks)
  })

  it('refuses other files and damaged ones', () => {
    expect(() => fromCsv('a,b\n1,2\n')).toThrow("isn't a price history")
    expect(() => fromCsv('')).toThrow("isn't a price history")
    expect(() => fromCsv(toCsv([{ at: NOW, events }]).replace('2.3,500', 'x,500'))).toThrow('damaged')
  })

  it('merges without doubling up, and drops the very old', async () => {
    const at = (time) => ({ at: time, events: [] })
    await addChecks([at(NOW), at(NOW - 200 * 24 * 3600_000)], NOW)
    const merged = await addChecks([at(NOW), at(NOW - 5000)], NOW)
    expect(merged.map((c) => c.at)).toEqual([NOW - 5000, NOW])
  })
})

describe('automatic checks', () => {
  const env = { ODDS_API_KEY: 'odds', CRON_SECRET: 'cron-secret-of-enough-length' }
  const request = (secret, query = '') =>
    new Request(`https://x.test/api${query}`, { headers: secret ? { authorization: `Bearer ${secret}` } : {} })
  const fakeStore = () => {
    const files = new Map()
    return {
      files,
      save: async (path, body) => files.set(path, body),
      replace: async (path, body) => files.set(path, body),
      read: async (path) => files.get(path) ?? null,
      list: async (prefix) => [...files.keys()].filter((p) => p.startsWith(prefix)),
    }
  }
  const feed = async () => new Response('[]', { headers: { 'x-requests-remaining': '400' } })

  it('does nothing until it is set up, or for a stranger', async () => {
    const store = fakeStore()
    let calls = 0
    const fetcher = async () => (calls++, feed())
    expect((await runCheck(request('cron-secret-of-enough-length'), { env: {}, store, fetcher })).status).toBe(404)
    expect((await runCheck(request('wrong'), { env, store, fetcher })).status).toBe(401)
    expect((await runCheck(request(), { env, store, fetcher })).status).toBe(401)
    expect((await readChecks(request('cron-secret-of-enough-length'), { env, store })).status).toBe(401)
    expect(calls).toBe(0)
    expect(store.files.size).toBe(0)
  })

  it('saves a check that the app then picks up once', async () => {
    const store = fakeStore()
    expect((await runCheck(request('cron-secret-of-enough-length'), { env, store, fetcher: feed, now: NOW })).status).toBe(200)
    const fetcher = (url, { headers }) =>
      readChecks(new Request(new URL(url, 'https://x.test/'), { headers }), { env, store })
    const ask = (have, key = 'odds') => fetchNewChecks({ key, have, since: 0, fetcher })
    expect(await ask([])).toEqual({ on: true, checks: [{ at: NOW, jobs: [], second: false, events: [] }] })
    expect(await ask([NOW])).toEqual({ on: true, checks: [] })
    expect(await ask([], 'wrong')).toEqual({ on: false, checks: [] })
  })

  it('saves nothing when the feed fails, and only reads its own files', async () => {
    const store = fakeStore()
    const down = async () => new Response('{}', { status: 500 })
    expect((await runCheck(request('cron-secret-of-enough-length'), { env, store, fetcher: down })).status).toBe(502)
    expect(store.files.size).toBe(0)
    expect((await readChecks(request('odds', '?at=../secret'), { env, store })).status).toBe(404)
  })

  it('treats a missing API, such as the web page itself, as off', async () => {
    const page = async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
    expect(await fetchNewChecks({ key: 'k', have: [], since: 0, fetcher: page })).toEqual({ on: false, checks: [] })
  })
})
