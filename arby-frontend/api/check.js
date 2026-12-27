import { runCheck } from '../server/auto.js'
import { store } from '../server/blob.js'
import { push } from '../server/push.js'

export const GET = (request) => runCheck(request, { env: process.env, store, push })
