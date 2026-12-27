// Price snapshots kept on this device, in IndexedDB because they outgrow
// localStorage. Falls back to memory when the browser blocks storage.

export const KEEP_MS = 180 * 24 * 3600_000
const memory = new Map()
let opening = null

function open() {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open('arby-agent', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('records')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

async function run(mode, action) {
  const db = await open()
  if (!db) return undefined
  return new Promise((resolve) => {
    const transaction = db.transaction('records', mode)
    const request = action(transaction.objectStore('records'))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = transaction.onabort = () => resolve(undefined)
  })
}

async function read(name) {
  return memory.get(name) ?? (await run('readonly', (store) => store.get(name))) ?? null
}

async function write(name, value) {
  memory.set(name, value)
  await run('readwrite', (store) => store.put(value, name))
}

export const getChecks = async () => (await read('checks')) ?? []

// Adds checks, skipping any already saved, and drops the oldest.
export async function addChecks(added, now = Date.now()) {
  const byTime = new Map([...added, ...(await getChecks())].map((c) => [c.at, c]))
  const checks = [...byTime.values()].filter((c) => now - c.at < KEEP_MS).sort((a, b) => a.at - b.at)
  await write('checks', checks)
  return checks
}

// The last download of past prices: { days, snapshots, complete, problem }.
export const getPast = () => read('past')
export const savePast = (past) => write('past', past)
