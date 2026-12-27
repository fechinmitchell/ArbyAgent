// Fetches automatic checks that this device doesn't have yet.

const AT_ONCE = 4

// Returns { on, checks }. `on` is false when automatic checks aren't set up.
export async function fetchNewChecks({ key, have, since, fetcher = fetch }) {
  const ask = async (query = '') => {
    const response = await fetcher(`./api/checks${query}`, { headers: { authorization: `Bearer ${key}` } })
    const isJson = response.headers.get('content-type')?.includes('json')
    return response.ok && isJson ? response.json() : null
  }
  try {
    const listed = await ask()
    if (!listed) return { on: false, checks: [] }
    const known = new Set(have)
    const wanted = listed.checks.filter((at) => at >= since && !known.has(at))
    const checks = []
    const worker = async () => {
      while (wanted.length) {
        const check = await ask(`?at=${wanted.pop()}`).catch(() => null)
        if (check) checks.push(check)
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
    return { on: true, checks }
  } catch {
    return { on: false, checks: [] }
  }
}
