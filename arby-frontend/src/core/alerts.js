// Turning phone alerts on and off. The server side is in server/alerts.js.

const PATH = './api/alerts'

const ask = (key, method, body) =>
  fetch(PATH, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  })

export const phoneSupport = () => {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'yes'
  return /iPhone|iPad/.test(navigator.userAgent) ? 'add-to-home-screen' : 'no'
}

// { status: 'ready', publicKey }, or 'off' when automatic checks aren't set up,
// or 'wrong-key' when Vercel has a different odds key.
export async function alertServer(key) {
  try {
    const response = await ask(key, 'GET')
    if (response.status === 401) return { status: 'wrong-key' }
    const isJson = response.headers.get('content-type')?.includes('json')
    return response.ok && isJson ? { status: 'ready', ...(await response.json()) } : { status: 'off' }
  } catch {
    return { status: 'off' }
  }
}

const toBytes = (base64url) =>
  Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

const details = (state) => ({
  budget: state.startingMoney, minStake: state.minStake, commissions: state.commissions,
})

const currentSubscription = async () =>
  (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null

// Has to be called straight from a tap, or phones refuse to ask.
export async function turnOnAlerts(state, publicKey) {
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error("Your phone isn't letting Arby send alerts. Allow them in your phone's settings, then try again.")
  await navigator.serviceWorker.register('./sw.js')
  const registration = await navigator.serviceWorker.ready
  await (await registration.pushManager.getSubscription())?.unsubscribe()
  const subscription = await registration.pushManager
    .subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) })
    .catch(() => {
      throw new Error("This phone couldn't sign up for alerts. Check your connection and try again.")
    })
  const response = await ask(state.oddsKey, 'POST', { subscription, hello: true, ...details(state) })
  if (!response.ok) {
    await subscription.unsubscribe()
    throw new Error("Alerts couldn't be turned on. Try again in a minute.")
  }
}

export async function turnOffAlerts(state) {
  const subscription = await currentSubscription()
  if (!subscription) return
  await subscription.unsubscribe()
  await ask(state.oddsKey, 'DELETE', { endpoint: subscription.endpoint }).catch(() => {})
}

// Keeps the saved money and fees the same as the app's. False if this phone
// no longer has alerts.
export async function updateAlerts(state) {
  const subscription = await currentSubscription()
  if (!subscription) return false
  await ask(state.oddsKey, 'POST', { subscription, ...details(state) }).catch(() => {})
  return true
}
