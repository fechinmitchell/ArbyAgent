import { readChecks } from '../server/auto.js'
import { store } from '../server/blob.js'

export const GET = (request) => readChecks(request, { env: process.env, store })
