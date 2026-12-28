import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { everyJob, failureNotice, nextJobs } from '../src/core/coverage.js'
import { fromCsv, toCsv } from '../src/core/csv.js'
import { checkKey, creditsEach, fetchPrices, siteCount } from '../src/core/feed.js'
import { findArbs } from '../src/core/arb.js'
import { simulate } from '../src/core/simulate.js'
import { defaults } from '../src/core/store.js'
import { affordable, ALWAYS_LEAVE, limited, MOST_A_RUN } from './limit.js'
import { verify } from './verify.js'

const HELP = `Tests Arby on real prices. It can't place bets.

  npm run try -- prices.csv            replay saved checks (free)
  npm run try -- --live                say what fresh prices would cost (free)
  npm run try -- --live --spend 14     get fresh prices, for 14 credits at most

  --all-sites    check all ${siteCount(true)} sites, for double the credits
  --all-kinds    include over/unders and handicaps
  --save FOLDER  where fresh prices go (default ~/arby-prices, never this repository)

Fresh prices need the odds key in ODDS_API_KEY. A run never spends more than ${MOST_A_RUN}
credits, and always leaves ${ALWAYS_LEAVE} in the account.`

const { minStake, commissions, sim } = defaults()
const USING = { exchanges: 'Exchanges only', bookmakers: 'With bookmakers' }
const percent = (margin) => `${(margin * 100).toFixed(2)}%`
const euro = (cents) => `€${(cents / 100).toFixed(2)}`

function report(checks) {
  let problems = 0
  for (const [using, title] of Object.entries(USING)) {
    const run = simulate(checks, { ...sim, minStake, commissions, using })
    console.log(`\n${title}: ${run.gamesCompared} of ${run.games} games could be compared`)
    console.log(`  Arbs after fees: ${run.all.bets.length}. Realistic with ${euro(sim.money)}: ${run.realistic.bets.length}`)
    for (const bet of run.all.bets)
      console.log(`    ${bet.home} v ${bet.away}: ${percent(bet.margin)}, needs ${euro(bet.risk)}, makes ${euro(bet.profit)}`)
    const differ = run.kinds.reduce((sum, kind) => sum + kind.differ, 0)
    console.log(`  Left out: ${differ} for different rules, ${run.stale} too old, ${run.suspicious} looked wrong`)

    const closest = new Map()
    for (const { at, events } of checks) {
      for (const { event, margin } of findArbs(events, { now: at, budget: sim.perBet, minStake, commissions, using }).options)
        if (margin <= 0 && !(closest.get(event.id)?.margin >= margin)) closest.set(event.id, { event, margin })
    }
    for (const { event, margin } of [...closest.values()].sort((a, b) => b.margin - a.margin).slice(0, 3))
      console.log(`  Close: ${event.home} v ${event.away}, lost ${percent(-margin)}`)

    const second = verify(checks, { minStake, commissions, using })
    problems += second.problems.length
    console.log(`  Second calculation: ${second.problems.length ? 'DISAGREES' : 'agrees'} on ${second.compared} bets`)
    for (const problem of second.problems.slice(0, 10)) console.log(`    ${problem}`)
  }
  return problems
}

const REPO = resolve(import.meta.dirname, '../..')
function saveFolder(asked) {
  const folder = resolve(asked ?? join(homedir(), 'arby-prices'))
  if (!relative(REPO, folder).startsWith('..')) throw new Error('Save prices outside this repository, because it is public.')
  return folder
}

async function live({ spend, allSites, allKinds, save }) {
  const key = process.env.ODDS_API_KEY?.trim()
  if (!key) throw new Error('There is no odds key in ODDS_API_KEY, so only saved prices can be tested.')
  const folder = saveFolder(save)
  const free = limited(0)
  await checkKey(key, free.send)
  const { jobs, creditsLeft } = await everyJob({ key, fetcher: free.send })
  const wanted = allKinds ? jobs : jobs.filter((job) => job.market === 'h2h')
  const each = creditsEach(allSites)
  console.log(`${wanted.length} things to check at ${siteCount(allSites)} sites: ${wanted.length * each} credits. ${creditsLeft} left.`)
  if (!spend) return null

  const limit = affordable(spend, creditsLeft)
  const chosen = nextJobs(wanted, {}, Math.floor(limit / each))
  if (!chosen.length) throw new Error(`Nothing was spent. The limit for this run is ${limit} credits.`)
  const paid = limited(limit)
  const now = Date.now()
  const prices = await fetchPrices({ key, jobs: chosen, allSites, now, fetcher: paid.send })
  const check = { at: Date.now(), events: prices.events }
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `arby-${new Date(now).toISOString().replaceAll(':', '-').slice(0, 19)}.csv`)
  writeFileSync(file, toCsv([check]))
  console.log(`Checked ${chosen.length}, for ${paid.spent()} credits at most. ${prices.creditsLeft} left. Saved to ${file}`)
  const failure = failureNotice(prices.failed)
  if (failure) console.log(`${failure.title} ${failure.body}`)
  return [check]
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      live: { type: 'boolean' },
      spend: { type: 'string' },
      'all-sites': { type: 'boolean', default: false },
      'all-kinds': { type: 'boolean', default: false },
      save: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help || (!values.live && !positionals.length)) return console.log(HELP)
  const spend = values.spend == null ? 0 : Number(values.spend)
  if (!Number.isInteger(spend) || spend < 0) throw new Error('--spend needs a whole number of credits.')
  const checks = values.live
    ? await live({ spend, allSites: values['all-sites'], allKinds: values['all-kinds'], save: values.save })
    : positionals.flatMap((file) => fromCsv(readFileSync(file, 'utf8')))
  if (checks && report(checks)) process.exitCode = 1
}

main().catch((error) => {
  // The key is part of every address, so it is taken out of anything printed.
  const key = process.env.ODDS_API_KEY?.trim()
  console.error(key ? error.message.replaceAll(key, '(key)') : error.message)
  process.exitCode = 1
})
