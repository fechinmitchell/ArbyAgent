import { pacing } from '../src/core/feed.js'

// No need to go easy on a made-up feed.
Object.assign(pacing, { gapMs: 0, retryMs: 0 })
