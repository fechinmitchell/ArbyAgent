import { generateVAPIDKeys, sendNotification } from 'web-push'

const SUBJECT = 'https://arby-agent.vercel.app'
// Old news is no use, so an alert that can't be delivered within this is dropped.
const TTL_SECONDS = 15 * 60

export const push = {
  newKeys: () => generateVAPIDKeys(),
  send: (subscription, message, { publicKey, privateKey }) =>
    sendNotification(subscription, JSON.stringify(message), {
      vapidDetails: { subject: SUBJECT, publicKey, privateKey },
      TTL: TTL_SECONDS,
      urgency: 'high',
      timeout: 10_000,
    }),
}
