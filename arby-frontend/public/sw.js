// Shows phone alerts. It doesn't store pages or prices.

self.addEventListener('push', (event) => {
  const { title = 'Arby', body = '' } = event.data?.json() ?? {}
  event.waitUntil(self.registration.showNotification(title, { body, icon: 'icon-192.png', tag: 'arb', renotify: true }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(([open]) => (open ? open.focus() : self.clients.openWindow('./'))),
  )
})
