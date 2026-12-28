// Phones keep a page open for days, so coming back to it can show an old
// version. This loads the new one, unless something is being typed.

const scriptIn = (page) => page.querySelector('script[type="module"][src]')?.getAttribute('src')

async function reloadIfOld() {
  if (document.visibilityState !== 'visible' || document.activeElement?.matches('input')) return
  try {
    const response = await fetch('./', { cache: 'no-store' })
    if (!response.ok) return
    const latest = scriptIn(new DOMParser().parseFromString(await response.text(), 'text/html'))
    if (latest && latest !== scriptIn(document)) location.reload()
  } catch {
    // Offline. It'll be checked next time.
  }
}

export function keepUpToDate() {
  if (import.meta.env.PROD) document.addEventListener('visibilitychange', reloadIfOld)
}
