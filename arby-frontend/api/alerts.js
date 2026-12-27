import { handleAlerts } from '../server/alerts.js'
import { store } from '../server/blob.js'
import { push } from '../server/push.js'

const handle = (request) => handleAlerts(request, { env: process.env, store, push })

export { handle as GET, handle as POST, handle as DELETE }
