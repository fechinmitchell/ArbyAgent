// SHA-256 of an odds key that was committed to this public repository in 2024.
// Anyone can find that key in the git history, so it can't protect anything.
export const LEAKED_KEY_HASH = 'f98d2c75f0d37ca647f81618d4c174979db1e23e0479e7662c5b6c720eef27e0'

export async function isLeaked(key) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('') === LEAKED_KEY_HASH
}
